package core

import (
	"context"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"sparrow/agent/internal/model"
)

const (
	// startupProbeWindow：内核启动后等这么久，确认它没有立刻 FATAL 退出。
	//
	// 内核自带的 check 子命令只校验语法；端口被占用、证书无效、协议组合非法
	// （如 tuic + REALITY）这类问题只有真正 run 起来才会暴露，而且是在
	// 启动后几百毫秒内以 FATAL 退出。不等这一段，Apply 会「成功」返回，
	// 面板会以为配置生效了，节点一直显示在线但内核根本没在跑。
	startupProbeWindow = 1500 * time.Millisecond
	// exitGracePeriod：重启/停止时等旧进程退出的上限。
	exitGracePeriod = 2 * time.Second
	// maxCoreErrorBytes：保留内核输出尾部这么多字节用于上报。
	maxCoreErrorBytes = 2000
)

// coreExit 是后台 goroutine 观察到的进程退出结果。
type coreExit struct {
	err  error
	tail string
}

// processCore 是 sing-box / xray 共用的进程管理骨架。
// 差异点通过嵌入结构体覆盖（见 singbox.go / xray.go）。
type processCore struct {
	kind    string
	opts    Options
	mu      sync.Mutex
	cmd     *exec.Cmd
	backup  []byte
	started bool

	// 进程退出由后台 goroutine 通过 exitCh（容量 1，不会阻塞）通知。
	// goroutine 绝不碰 p.mu：restartLocked 持有锁时还要 select 等退出结果，
	// goroutine 若也要锁就会死锁。
	exitCh chan coreExit
	exited bool
	tail   *tailBuffer
}

func newProcessCore(kind string, opts Options) *processCore {
	return &processCore{kind: kind, opts: opts}
}

func (p *processCore) Name() string { return p.kind }

func (p *processCore) Version(ctx context.Context) (string, error) {
	out, err := exec.CommandContext(ctx, p.opts.Binary, "version").CombinedOutput()
	if err != nil {
		return "", fmt.Errorf("执行 %s version 失败: %w", p.opts.Binary, err)
	}
	// sing-box: "sing-box version 1.12.0"，xray: "Xray 1.8.24 ..."
	fields := strings.Fields(string(out))
	for _, field := range fields {
		if _, err := strconv.Atoi(strings.Split(field, ".")[0]); err == nil && strings.Contains(field, ".") {
			return strings.TrimPrefix(field, "v"), nil
		}
	}
	return strings.TrimSpace(strings.SplitN(string(out), "\n", 2)[0]), nil
}

// Apply 写配置 → 校验 → 重启（热重载在具体实现里覆盖）。
func (p *processCore) Apply(ctx context.Context, config []byte) error {
	p.mu.Lock()
	defer p.mu.Unlock()

	if err := os.MkdirAll(filepath.Dir(p.opts.ConfigPath), 0o755); err != nil {
		return err
	}

	// 备份当前配置，校验失败时回滚
	if current, err := os.ReadFile(p.opts.ConfigPath); err == nil {
		p.backup = current
	}

	tmp := p.opts.ConfigPath + ".tmp"
	if err := os.WriteFile(tmp, config, 0o600); err != nil {
		return err
	}
	if err := os.Rename(tmp, p.opts.ConfigPath); err != nil {
		return err
	}

	if err := p.check(ctx); err != nil {
		p.rollback()
		return fmt.Errorf("配置校验失败: %w", err)
	}
	// 已经持有 p.mu，必须走 locked 版本，否则会自锁死。
	return p.restartLocked()
}

func (p *processCore) rollback() {
	if p.backup == nil {
		return
	}
	_ = os.WriteFile(p.opts.ConfigPath, p.backup, 0o600)
}

// check 调用内核自带的配置校验子命令。
func (p *processCore) check(ctx context.Context) error {
	var args []string
	if p.kind == "xray" {
		args = []string{"run", "-test", "-c", p.opts.ConfigPath}
	} else {
		args = []string{"check", "-c", p.opts.ConfigPath}
	}
	out, err := exec.CommandContext(ctx, p.opts.Binary, args...).CombinedOutput()
	if err != nil {
		return fmt.Errorf("%s: %s", err, strings.TrimSpace(string(out)))
	}
	return nil
}

func (p *processCore) Restart(ctx context.Context) error {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.restartLocked()
}

// restartLocked 拉起新进程，并等 startupProbeWindow 确认它没有立刻退出。
//
// 不等待的旧实现只调 cmd.Start()：端口被占时 sing-box 会在几百毫秒后 FATAL，
// 但 Apply 早已返回 nil，Alive() 又因为没人调 cmd.Wait() 永远返回 true，
// 于是面板看到的是「节点在线、内核正常」——实际一个连接都进不来。
//
// 启动失败时**不**回滚配置：这类失败（端口占用、证书无效）回滚也修不好，
// 只有管理员在面板改了配置才会好；把新配置留在盘上，Agent 下次心跳会
// 重新拉取并重试，改完端口 30 秒内自愈，不需要人工上机器。
func (p *processCore) restartLocked() error {
	p.stopLocked()

	cmd := exec.Command(p.opts.Binary, "run", "-c", p.opts.ConfigPath)
	tail := newTailBuffer(maxCoreErrorBytes)
	cmd.Stdout = io.MultiWriter(os.Stdout, tail)
	cmd.Stderr = io.MultiWriter(os.Stderr, tail)
	if err := cmd.Start(); err != nil {
		return err
	}

	exitCh := make(chan coreExit, 1)
	go func() {
		err := cmd.Wait()
		exitCh <- coreExit{err: err, tail: tail.String()}
	}()

	p.cmd = cmd
	p.tail = tail
	p.exitCh = exitCh
	p.exited = false
	p.started = true

	select {
	case res := <-exitCh:
		p.exited = true
		return fmt.Errorf("内核启动失败: %s", errorText(res))
	case <-time.After(startupProbeWindow):
		return nil
	}
}

// stopLocked 杀掉当前进程并等它退出（调用方必须持有 p.mu）。
func (p *processCore) stopLocked() {
	if p.cmd == nil || p.cmd.Process == nil || p.exited {
		return
	}
	_ = p.cmd.Process.Kill()
	select {
	case <-p.exitCh:
		p.exited = true
	case <-time.After(exitGracePeriod):
		// 进程赖着不走（内核卡在某个 syscall）：不等了，新进程照常启动。
	}
}

// pollExitLocked 非阻塞地同步「进程是否已退出」（调用方必须持有 p.mu）。
func (p *processCore) pollExitLocked() {
	if p.exited || p.exitCh == nil {
		return
	}
	select {
	case <-p.exitCh:
		p.exited = true
	default:
	}
}

func (p *processCore) Alive(ctx context.Context) bool {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.pollExitLocked()
	return p.cmd != nil && !p.exited
}

// LastError 返回内核最近一次退出前写到 stdout/stderr 的尾部内容。
//
// 心跳把它带给面板，节点详情页就能直接显示「listen tcp 0.0.0.0:443:
// address already in use」这类只有 run 才会暴露的失败原因。
func (p *processCore) LastError() string {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.pollExitLocked()
	if p.tail == nil {
		return ""
	}
	return p.tail.String()
}

func (p *processCore) Stop(ctx context.Context) error {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.started = false
	if p.cmd == nil || p.cmd.Process == nil || p.exited {
		return nil
	}
	if err := p.cmd.Process.Signal(os.Interrupt); err != nil {
		return err
	}
	select {
	case <-p.exitCh:
		p.exited = true
	case <-time.After(exitGracePeriod):
		p.exited = true
	}
	return nil
}

func (p *processCore) Stats(ctx context.Context) ([]model.UserStat, error) {
	return nil, fmt.Errorf("%s: Stats 未实现", p.kind)
}

func (p *processCore) OnlineUsers(ctx context.Context) (int, error) {
	return 0, nil
}

// errorText 优先用内核自己的输出（信息量大得多），退而求其次用退出码。
func errorText(res coreExit) string {
	if text := strings.TrimSpace(res.tail); text != "" {
		return text
	}
	if res.err != nil {
		return res.err.Error()
	}
	return "未知错误"
}

// tailBuffer 只保留最后 max 字节：内核的诊断信息（端口占用、证书解析失败）
// 都在输出末尾，开头的启动横幅没有价值。
type tailBuffer struct {
	mu  sync.Mutex
	buf []byte
	max int
}

func newTailBuffer(max int) *tailBuffer {
	return &tailBuffer{max: max}
}

func (t *tailBuffer) Write(p []byte) (int, error) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.buf = append(t.buf, p...)
	if len(t.buf) > t.max {
		t.buf = append([]byte(nil), t.buf[len(t.buf)-t.max:]...)
	}
	return len(p), nil
}

func (t *tailBuffer) String() string {
	t.mu.Lock()
	defer t.mu.Unlock()
	return strings.TrimSpace(string(t.buf))
}
