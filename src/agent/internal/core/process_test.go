package core

import (
	"context"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

// fakeCore 写一个假内核脚本：version/check 成功，run 的行为由 body 决定。
func fakeCore(t *testing.T, runBody string) (*processCore, string) {
	t.Helper()
	if runtime.GOOS == "windows" {
		t.Skip("假内核脚本依赖 POSIX shell")
	}
	dir := t.TempDir()
	binary := filepath.Join(dir, "fake-sing-box")
	script := "#!/bin/sh\n" +
		"case \"$1\" in\n" +
		"  version) echo 'sing-box version 1.12.0' ;;\n" +
		"  check) exit 0 ;;\n" +
		"  run) " + runBody + " ;;\n" +
		"esac\n"
	if err := os.WriteFile(binary, []byte(script), 0o755); err != nil {
		t.Fatalf("写假内核: %v", err)
	}
	return newProcessCore("sing-box", Options{
		Binary:     binary,
		ConfigPath: filepath.Join(dir, "core.json"),
		WorkDir:    dir,
	}), dir
}

// 内核启动后立刻 FATAL（端口被占用就是这种表现）时，Apply 必须报错，
// 而不是像旧实现那样 cmd.Start() 一返回就当作成功——那会造成「面板显示在线、
// 实际一个连接都进不来」的假在线。
func TestApplyFailsWhenCoreExitsAtStartup(t *testing.T) {
	pc, _ := fakeCore(t, `echo 'FATAL start inbound: bind: address already in use' >&2; exit 1`)

	err := pc.Apply(context.Background(), []byte(`{"log":{}}`))
	if err == nil {
		t.Fatal("内核启动即退出时 Apply 应返回错误")
	}
	if !strings.Contains(err.Error(), "address already in use") {
		t.Fatalf("错误信息应带上内核输出: %v", err)
	}
	if pc.Alive(context.Background()) {
		t.Fatal("启动即退出的内核不应被判为存活")
	}
	if got := pc.LastError(); !strings.Contains(got, "address already in use") {
		t.Fatalf("LastError 应保留内核输出，得到 %q", got)
	}
}

// 内核起得来时 Apply 成功、Alive 为 true、LastError 为空。
func TestApplySucceedsWhenCoreStaysUp(t *testing.T) {
	pc, _ := fakeCore(t, `exec sleep 60`)
	defer func() {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = pc.Stop(ctx)
	}()

	if err := pc.Apply(context.Background(), []byte(`{"log":{}}`)); err != nil {
		t.Fatalf("Apply: %v", err)
	}
	if !pc.Alive(context.Background()) {
		t.Fatal("内核在跑时 Alive 应为 true")
	}
	if got := pc.LastError(); got != "" {
		t.Fatalf("内核正常时 LastError 应为空，得到 %q", got)
	}
}

// 内核跑着的时候自己崩溃，Alive 必须能反映出来（旧实现永远返回 true）。
func TestAliveDetectsCrashAfterStartup(t *testing.T) {
	pc, _ := fakeCore(t, `echo running; sleep 2; exit 1`)

	if err := pc.Apply(context.Background(), []byte(`{"log":{}}`)); err != nil {
		t.Fatalf("启动阶段应成功: %v", err)
	}
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		if !pc.Alive(context.Background()) {
			return
		}
		time.Sleep(50 * time.Millisecond)
	}
	t.Fatal("内核崩溃后 Alive 仍然返回 true")
}
