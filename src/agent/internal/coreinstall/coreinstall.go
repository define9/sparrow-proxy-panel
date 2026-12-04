// Package coreinstall 负责内核二进制（sing-box / xray）的下载、校验与原子替换。
//
// 为什么放在 Agent 里而不是 install.sh 里：
//   - 内核要能随时升级（面板下发 upgrade_core 命令），不能绑死在安装脚本；
//   - 下载源由面板提供（/api/v1/public/core/release + /download），install.sh 只需
//     调一次 `sparrow-agent core install`，不必在 shell 里重复实现 sha256 校验、
//     解压和回滚。
//
// 安全边界：
//   - 只信任清单里的 sha256，缺 sha256 一律拒绝安装；
//   - 解压只按文件名匹配、不拼路径（天然免疫 zip-slip）；
//   - 替换前先执行 `<bin> version` 自检，失败自动回滚到 .bak。
package coreinstall

import (
	"archive/tar"
	"archive/zip"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
)

// Kind 是内核类型，与 config.Core.Type、面板 nodes.core 取值一致。
type Kind string

const (
	KindSingBox Kind = "sing-box"
	KindXray    Kind = "xray"
)

// 压缩包格式，与面板清单里的 archive 字段一致。
const (
	ArchiveTarGz = "tar.gz"
	ArchiveZip   = "zip"
)

const (
	// maxDownloadBytes 是内核产物上限（200 MiB）：sing-box 约 20MB、Xray 约 30MB。
	maxDownloadBytes = 200 << 20
	// downloadTimeout 是单次下载的总超时。
	downloadTimeout = 5 * time.Minute
	// probeTimeout 是 `<bin> version` 自检超时。
	probeTimeout = 20 * time.Second
)

var httpClient = &http.Client{Timeout: 0} // 超时由每个请求的 context 控制

// Spec 是一次安装所需的全部输入，通常来自面板清单里的平台产物。
type Spec struct {
	Kind    Kind
	Version string
	// URL 是实际下载地址（面板中转或 GitHub 直链）。
	URL string
	// FallbackURL 是主地址失败时的备选（通常是 GitHub 直链）。可为空。
	FallbackURL string
	// SHA256 是小写 64 位十六进制，必填。
	SHA256  string
	Archive string // tar.gz | zip
	// Binary 是压缩包内的可执行文件名，同时也是安装后的文件名。
	Binary string
}

// Result 是安装结果，供命令回执与 CLI 输出。
type Result struct {
	Kind       string `json:"kind"`
	Version    string `json:"version"`
	Binary     string `json:"binary"`
	Backup     string `json:"backup,omitempty"`
	Bytes      int64  `json:"bytes,omitempty"`
	VersionOut string `json:"versionOutput,omitempty"`
}

// NormalizeKind 把面板/配置里的字符串归一化成 Kind。
func NormalizeKind(raw string) Kind {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case string(KindXray), "xray-core", "xrayr":
		return KindXray
	default:
		return KindSingBox
	}
}

// BinaryName 返回该内核的可执行文件名。
func BinaryName(kind Kind) string {
	if kind == KindXray {
		return "xray"
	}
	return "sing-box"
}

// Install 下载并替换目标内核二进制。
//
// 目标路径 dest 通常是 /usr/local/bin/sing-box；备份写到 dest + ".bak"。
// 任一步失败都不会留下半成品或损坏现有二进制。
func Install(ctx context.Context, dest string, spec Spec) (*Result, error) {
	if strings.TrimSpace(dest) == "" {
		return nil, errors.New("coreinstall: 目标路径不能为空")
	}
	if strings.TrimSpace(spec.URL) == "" && strings.TrimSpace(spec.FallbackURL) == "" {
		return nil, errors.New("coreinstall: 下载地址不能为空")
	}
	if len(spec.SHA256) != 64 {
		return nil, errors.New("coreinstall: 清单缺少有效的 sha256，拒绝安装")
	}
	if spec.Binary == "" {
		spec.Binary = BinaryName(spec.Kind)
	}
	if spec.Archive == "" {
		spec.Archive = ArchiveTarGz
	}

	dir := filepath.Dir(dest)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, fmt.Errorf("创建目录 %s 失败: %w", dir, err)
	}

	// 临时目录与目标同分区，最后一步 os.Rename 才是原子的。
	tmpDir, err := os.MkdirTemp(dir, ".sparrow-core-*")
	if err != nil {
		return nil, fmt.Errorf("创建临时目录失败: %w", err)
	}
	defer os.RemoveAll(tmpDir)

	archivePath := filepath.Join(tmpDir, "archive")
	sum, size, err := download(ctx, spec.URL, archivePath)
	if err != nil && strings.TrimSpace(spec.FallbackURL) != "" && spec.FallbackURL != spec.URL {
		slog.Warn("主下载地址失败，改用备用地址", "primary", spec.URL, "fallback", spec.FallbackURL, "err", err)
		sum, size, err = download(ctx, spec.FallbackURL, archivePath)
	}
	if err != nil {
		return nil, err
	}
	if !strings.EqualFold(sum, spec.SHA256) {
		return nil, fmt.Errorf("sha256 校验失败：期望 %s，实际 %s（已丢弃下载内容）", spec.SHA256, sum)
	}
	slog.Info("内核产物校验通过", "kind", spec.Kind, "version", spec.Version, "bytes", size, "sha256", sum)

	binPath := filepath.Join(tmpDir, spec.Binary)
	if err := extract(spec.Archive, archivePath, spec.Binary, binPath); err != nil {
		return nil, err
	}
	if err := os.Chmod(binPath, 0o755); err != nil {
		return nil, fmt.Errorf("设置可执行权限失败: %w", err)
	}

	versionOut, err := probe(ctx, binPath)
	if err != nil {
		return nil, fmt.Errorf("新内核自检失败，未改动现有二进制: %w", err)
	}

	backup := ""
	if _, statErr := os.Stat(dest); statErr == nil {
		backup = dest + ".bak"
		_ = os.Remove(backup)
		if err := os.Rename(dest, backup); err != nil {
			return nil, fmt.Errorf("备份现有内核失败: %w", err)
		}
	}
	if err := os.Rename(binPath, dest); err != nil {
		if backup != "" {
			_ = os.Rename(backup, dest)
		}
		return nil, fmt.Errorf("替换内核失败，已回滚: %w", err)
	}
	slog.Info("内核已安装", "kind", spec.Kind, "version", spec.Version, "path", dest, "backup", backup)

	return &Result{
		Kind:       string(spec.Kind),
		Version:    spec.Version,
		Binary:     dest,
		Backup:     backup,
		Bytes:      size,
		VersionOut: versionOut,
	}, nil
}

// InstalledVersion 读取已安装内核的版本（`<bin> version` 的原始输出）。
func InstalledVersion(ctx context.Context, bin string) (string, error) {
	if strings.TrimSpace(bin) == "" {
		return "", errors.New("coreinstall: 内核路径为空")
	}
	if _, err := os.Stat(bin); err != nil {
		return "", fmt.Errorf("内核不存在（%s）: %w", bin, err)
	}
	return probe(ctx, bin)
}

func probe(ctx context.Context, bin string) (string, error) {
	probeCtx, cancel := context.WithTimeout(ctx, probeTimeout)
	defer cancel()

	// sing-box 与 Xray 都支持 `version` 子命令；`--version` 只有 Xray 认。
	cmd := exec.CommandContext(probeCtx, bin, "version")
	out, err := cmd.CombinedOutput()
	text := strings.TrimSpace(string(out))
	if err != nil {
		return text, fmt.Errorf("执行 %s version 失败: %w（输出: %s）", bin, err, text)
	}
	if text == "" {
		return "", fmt.Errorf("%s version 没有输出", bin)
	}
	return firstLine(text), nil
}

func firstLine(text string) string {
	if i := strings.IndexByte(text, '\n'); i >= 0 {
		return strings.TrimSpace(text[:i])
	}
	return text
}

// download 流式下载到 dest 并返回 sha256 与字节数。
func download(ctx context.Context, url, dest string) (string, int64, error) {
	ctx, cancel := context.WithTimeout(ctx, downloadTimeout)
	defer cancel()

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return "", 0, fmt.Errorf("构造下载请求失败: %w", err)
	}
	req.Header.Set("User-Agent", "sparrow-agent/coreinstall")
	req.Header.Set("Accept", "application/octet-stream")

	resp, err := httpClient.Do(req)
	if err != nil {
		return "", 0, fmt.Errorf("下载失败 %s: %w", url, err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return "", 0, fmt.Errorf("下载失败 %s: HTTP %d", url, resp.StatusCode)
	}
	if resp.ContentLength > maxDownloadBytes {
		return "", 0, fmt.Errorf("产物 %d 字节超过上限 %d 字节，拒绝下载", resp.ContentLength, maxDownloadBytes)
	}

	file, err := os.OpenFile(dest, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
	if err != nil {
		return "", 0, fmt.Errorf("创建临时文件 %s 失败: %w", dest, err)
	}

	hash := sha256.New()
	written, copyErr := io.Copy(io.MultiWriter(file, hash), io.LimitReader(resp.Body, maxDownloadBytes+1))
	syncErr := file.Sync()
	closeErr := file.Close()

	switch {
	case copyErr != nil:
		return "", written, fmt.Errorf("写入临时文件失败（已写入 %d 字节）: %w", written, copyErr)
	case written > maxDownloadBytes:
		return "", written, fmt.Errorf("产物超过 %d 字节上限，拒绝安装", maxDownloadBytes)
	case syncErr != nil:
		return "", written, fmt.Errorf("落盘失败: %w", syncErr)
	case closeErr != nil:
		return "", written, fmt.Errorf("关闭临时文件失败: %w", closeErr)
	}

	return hex.EncodeToString(hash.Sum(nil)), written, nil
}

// extract 从压缩包里取出指定文件名，写到 outPath。
func extract(archive, archivePath, binary, outPath string) error {
	switch archive {
	case ArchiveZip:
		return extractZip(archivePath, binary, outPath)
	case ArchiveTarGz, "tgz", "":
		return extractTarGz(archivePath, binary, outPath)
	default:
		return fmt.Errorf("不支持的压缩格式 %q（支持 tar.gz / zip）", archive)
	}
}

func extractTarGz(archivePath, binary, outPath string) error {
	file, err := os.Open(archivePath)
	if err != nil {
		return fmt.Errorf("打开压缩包失败: %w", err)
	}
	defer file.Close()

	gz, err := gzip.NewReader(file)
	if err != nil {
		return fmt.Errorf("解压 gzip 失败: %w", err)
	}
	defer gz.Close()

	reader := tar.NewReader(gz)
	for {
		hdr, err := reader.Next()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return fmt.Errorf("读取 tar 失败: %w", err)
		}
		if hdr.Typeflag != tar.TypeReg {
			continue
		}
		if filepath.Base(hdr.Name) != binary {
			continue
		}
		return writeExecutable(outPath, reader)
	}
	return fmt.Errorf("压缩包里没有找到 %s", binary)
}

func extractZip(archivePath, binary, outPath string) error {
	reader, err := zip.OpenReader(archivePath)
	if err != nil {
		return fmt.Errorf("打开 zip 失败: %w", err)
	}
	defer reader.Close()

	for _, entry := range reader.File {
		if entry.FileInfo().IsDir() {
			continue
		}
		if filepath.Base(entry.Name) != binary {
			continue
		}
		rc, err := entry.Open()
		if err != nil {
			return fmt.Errorf("读取 zip 条目 %s 失败: %w", entry.Name, err)
		}
		defer rc.Close()
		return writeExecutable(outPath, rc)
	}
	return fmt.Errorf("压缩包里没有找到 %s", binary)
}

func writeExecutable(outPath string, src io.Reader) error {
	out, err := os.OpenFile(outPath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o700)
	if err != nil {
		return fmt.Errorf("创建 %s 失败: %w", outPath, err)
	}
	_, copyErr := io.Copy(out, io.LimitReader(src, maxDownloadBytes))
	syncErr := out.Sync()
	closeErr := out.Close()
	if copyErr != nil {
		return fmt.Errorf("写入 %s 失败: %w", outPath, copyErr)
	}
	if syncErr != nil {
		return fmt.Errorf("落盘 %s 失败: %w", outPath, syncErr)
	}
	if closeErr != nil {
		return fmt.Errorf("关闭 %s 失败: %w", outPath, closeErr)
	}
	return nil
}
