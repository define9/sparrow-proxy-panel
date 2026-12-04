package coreinstall

import (
	"archive/tar"
	"archive/zip"
	"bytes"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// 假内核：一个只会响应 `version` 的 shell 脚本。probe 走的是 `<bin> version`，
// 所以这里用脚本模拟真实二进制，不需要真的编译 sing-box。
const fakeCoreScript = "#!/bin/sh\necho \"fake-core version 9.9.9\"\n"

func sha256Of(data []byte) string {
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

func makeTarGz(t *testing.T, dir, name, content string) []byte {
	t.Helper()
	var buf bytes.Buffer
	gz := gzip.NewWriter(&buf)
	tw := tar.NewWriter(gz)
	body := []byte(content)
	if err := tw.WriteHeader(&tar.Header{
		Name:     dir + "/" + name,
		Mode:     0o755,
		Size:     int64(len(body)),
		Typeflag: tar.TypeReg,
	}); err != nil {
		t.Fatalf("写 tar 头失败: %v", err)
	}
	if _, err := tw.Write(body); err != nil {
		t.Fatalf("写 tar 内容失败: %v", err)
	}
	if err := tw.Close(); err != nil {
		t.Fatalf("关闭 tar 失败: %v", err)
	}
	if err := gz.Close(); err != nil {
		t.Fatalf("关闭 gzip 失败: %v", err)
	}
	return buf.Bytes()
}

func makeZip(t *testing.T, name, content string) []byte {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	w, err := zw.Create(name)
	if err != nil {
		t.Fatalf("创建 zip 条目失败: %v", err)
	}
	if _, err := w.Write([]byte(content)); err != nil {
		t.Fatalf("写 zip 内容失败: %v", err)
	}
	if err := zw.Close(); err != nil {
		t.Fatalf("关闭 zip 失败: %v", err)
	}
	return buf.Bytes()
}

func serve(t *testing.T, payload []byte) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write(payload)
	}))
	t.Cleanup(srv.Close)
	return srv
}

func TestInstallTarGzReplacesBinaryAndBacksUp(t *testing.T) {
	payload := makeTarGz(t, "sing-box-9.9.9-linux-amd64", "sing-box", fakeCoreScript)
	srv := serve(t, payload)

	dir := t.TempDir()
	dest := filepath.Join(dir, "sing-box")
	if err := os.WriteFile(dest, []byte("old-binary"), 0o755); err != nil {
		t.Fatalf("准备旧二进制失败: %v", err)
	}

	result, err := Install(context.Background(), dest, Spec{
		Kind:    KindSingBox,
		Version: "9.9.9",
		URL:     srv.URL,
		SHA256:  sha256Of(payload),
		Archive: ArchiveTarGz,
		Binary:  "sing-box",
	})
	if err != nil {
		t.Fatalf("安装应成功，实际失败: %v", err)
	}

	if result.Version != "9.9.9" || !strings.Contains(result.VersionOut, "9.9.9") {
		t.Fatalf("结果版本不对: %+v", result)
	}
	if result.Backup != dest+".bak" {
		t.Fatalf("备份路径不对: %+v", result)
	}

	got, err := os.ReadFile(dest)
	if err != nil {
		t.Fatalf("读取新二进制失败: %v", err)
	}
	if string(got) != fakeCoreScript {
		t.Fatalf("二进制内容没有被替换")
	}

	backup, err := os.ReadFile(dest + ".bak")
	if err != nil {
		t.Fatalf("读取备份失败: %v", err)
	}
	if string(backup) != "old-binary" {
		t.Fatalf("备份内容不对: %q", string(backup))
	}

	info, err := os.Stat(dest)
	if err != nil {
		t.Fatalf("stat 失败: %v", err)
	}
	if info.Mode().Perm()&0o111 == 0 {
		t.Fatalf("新二进制没有可执行权限: %v", info.Mode())
	}
}

func TestInstallZip(t *testing.T) {
	payload := makeZip(t, "xray", fakeCoreScript)
	srv := serve(t, payload)

	dest := filepath.Join(t.TempDir(), "xray")
	result, err := Install(context.Background(), dest, Spec{
		Kind:    KindXray,
		Version: "9.9.9",
		URL:     srv.URL,
		SHA256:  sha256Of(payload),
		Archive: ArchiveZip,
		Binary:  "xray",
	})
	if err != nil {
		t.Fatalf("zip 安装应成功，实际失败: %v", err)
	}
	if result.Backup != "" {
		t.Fatalf("原本没有二进制，不该产生备份: %+v", result)
	}
	if _, err := os.Stat(dest); err != nil {
		t.Fatalf("目标不存在: %v", err)
	}
}

func TestInstallRejectsBadSHA(t *testing.T) {
	payload := makeTarGz(t, "pkg", "sing-box", fakeCoreScript)
	srv := serve(t, payload)

	dir := t.TempDir()
	dest := filepath.Join(dir, "sing-box")
	if err := os.WriteFile(dest, []byte("old-binary"), 0o755); err != nil {
		t.Fatalf("准备旧二进制失败: %v", err)
	}

	_, err := Install(context.Background(), dest, Spec{
		Kind:    KindSingBox,
		Version: "9.9.9",
		URL:     srv.URL,
		SHA256:  strings.Repeat("0", 64),
		Archive: ArchiveTarGz,
		Binary:  "sing-box",
	})
	if err == nil || !strings.Contains(err.Error(), "sha256") {
		t.Fatalf("期望 sha256 校验失败，实际 %v", err)
	}

	// 校验失败不能动现有二进制。
	got, readErr := os.ReadFile(dest)
	if readErr != nil {
		t.Fatalf("读取原二进制失败: %v", readErr)
	}
	if string(got) != "old-binary" {
		t.Fatalf("校验失败却改动了现有二进制: %q", string(got))
	}
}

func TestInstallFallsBackToSecondaryURL(t *testing.T) {
	payload := makeTarGz(t, "pkg", "sing-box", fakeCoreScript)
	good := serve(t, payload)

	broken := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		http.Error(w, "boom", http.StatusBadGateway)
	}))
	t.Cleanup(broken.Close)

	dest := filepath.Join(t.TempDir(), "sing-box")
	_, err := Install(context.Background(), dest, Spec{
		Kind:        KindSingBox,
		Version:     "9.9.9",
		URL:         broken.URL,
		FallbackURL: good.URL,
		SHA256:      sha256Of(payload),
		Archive:     ArchiveTarGz,
		Binary:      "sing-box",
	})
	if err != nil {
		t.Fatalf("应回退到备用地址并成功，实际 %v", err)
	}
}

func TestNormalizeKind(t *testing.T) {
	cases := map[string]Kind{
		"":          KindSingBox,
		"sing-box":  KindSingBox,
		"xray":      KindXray,
		"Xray":      KindXray,
		"xray-core": KindXray,
		"xrayr":     KindXray,
	}
	for input, want := range cases {
		if got := NormalizeKind(input); got != want {
			t.Fatalf("NormalizeKind(%q) = %q，期望 %q", input, got, want)
		}
	}
	if BinaryName(KindXray) != "xray" || BinaryName(KindSingBox) != "sing-box" {
		t.Fatalf("BinaryName 不对")
	}
}
