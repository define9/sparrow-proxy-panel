package coreinstall

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"sort"
	"strings"
	"time"

	"sparrow/agent/internal/update"
)

const (
	manifestTimeout  = 30 * time.Second
	maxManifestBytes = 1 << 20
)

// Asset 是面板清单里单个平台的产物。
type Asset struct {
	// URL 是面板中转下载地址（可能是相对路径，例如 /api/v1/public/core/download/...）。
	URL string `json:"url"`
	// Upstream 是上游 GitHub 直链，面板中转失败时作为兜底。
	Upstream string `json:"upstream,omitempty"`
	SHA256   string `json:"sha256"`
	Size     int64  `json:"size,omitempty"`
	Archive  string `json:"archive,omitempty"`
	Binary   string `json:"binary,omitempty"`
}

// Manifest 是 `GET {panel}/api/v1/public/core/release?kind=` 的响应。
type Manifest struct {
	Kind    string           `json:"kind"`
	Version string           `json:"version"`
	Tag     string           `json:"tag"`
	Source  string           `json:"source"`
	Repo    string           `json:"repo"`
	Assets  map[string]Asset `json:"assets"`
}

// Pick 取当前平台的产物。
func (m *Manifest) Pick(platform string) (Asset, error) {
	if m == nil {
		return Asset{}, errors.New("coreinstall: 清单为空")
	}
	asset, ok := m.Assets[platform]
	if !ok || strings.TrimSpace(asset.URL) == "" {
		return Asset{}, fmt.Errorf(
			"当前平台 %s 不在 %s 的发布清单里\n可用平台：%s",
			platform, m.Kind, strings.Join(sortedKeys(m.Assets), ", "),
		)
	}
	if len(asset.SHA256) != 64 {
		return Asset{}, fmt.Errorf("清单里 %s 的 sha256 无效，拒绝安装", platform)
	}
	return asset, nil
}

// FetchManifest 从面板拉取内核发布清单。
func FetchManifest(ctx context.Context, panelURL, kind string) (*Manifest, error) {
	base := strings.TrimRight(strings.TrimSpace(panelURL), "/")
	if base == "" {
		return nil, errors.New("coreinstall: 面板地址为空（检查 panel.url 或 --url）")
	}
	url := fmt.Sprintf("%s/api/v1/public/core/release?kind=%s", base, strings.TrimSpace(kind))

	ctx, cancel := context.WithTimeout(ctx, manifestTimeout)
	defer cancel()

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, fmt.Errorf("构造清单请求失败: %w", err)
	}
	req.Header.Set("User-Agent", "sparrow-agent/coreinstall")
	req.Header.Set("Accept", "application/json")

	resp, err := httpClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("请求内核清单失败 %s: %w", url, err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		return nil, fmt.Errorf("请求内核清单失败 %s: HTTP %d %s", url, resp.StatusCode, strings.TrimSpace(string(body)))
	}

	var manifest Manifest
	if err := json.NewDecoder(io.LimitReader(resp.Body, maxManifestBytes)).Decode(&manifest); err != nil {
		return nil, fmt.Errorf("解析内核清单失败: %w", err)
	}
	if manifest.Source == "none" || len(manifest.Assets) == 0 {
		return nil, fmt.Errorf("面板没有取到 %s 的可用发布产物（可能 GitHub 不可达或触发限流）", kind)
	}
	return &manifest, nil
}

// InstallFromPanel 按面板清单安装/升级当前平台的内核。
//
// dest 为空时返回清单里的最新版本信息而不安装（供 `core status --check` 使用）。
func InstallFromPanel(ctx context.Context, panelURL string, kind Kind, dest string) (*Result, error) {
	manifest, err := FetchManifest(ctx, panelURL, string(kind))
	if err != nil {
		return nil, err
	}

	platform := update.PlatformKey()
	asset, err := manifest.Pick(platform)
	if err != nil {
		return nil, err
	}

	spec := Spec{
		Kind:        kind,
		Version:     manifest.Version,
		URL:         resolveURL(panelURL, asset.URL),
		FallbackURL: strings.TrimSpace(asset.Upstream),
		SHA256:      strings.ToLower(asset.SHA256),
		Archive:     asset.Archive,
		Binary:      firstNonEmpty(asset.Binary, BinaryName(kind)),
	}
	return Install(ctx, dest, spec)
}

// resolveURL 把清单里的相对路径补成绝对地址。
func resolveURL(panelURL, raw string) string {
	value := strings.TrimSpace(raw)
	if strings.HasPrefix(value, "http://") || strings.HasPrefix(value, "https://") {
		return value
	}
	base := strings.TrimRight(strings.TrimSpace(panelURL), "/")
	if value == "" {
		return ""
	}
	if !strings.HasPrefix(value, "/") {
		value = "/" + value
	}
	return base + value
}

func firstNonEmpty(values ...string) string {
	for _, value := range values {
		if strings.TrimSpace(value) != "" {
			return value
		}
	}
	return ""
}

func sortedKeys(m map[string]Asset) []string {
	keys := make([]string, 0, len(m))
	for key := range m {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	return keys
}
