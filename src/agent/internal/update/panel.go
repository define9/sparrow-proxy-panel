package update

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"

	"sparrow/agent/internal/config"
)

// panelRelease 是面板 GET /api/v1/public/agent/release 的响应。
//
// 面板侧（src/panel/lib/services/agent-release.ts）把 GitHub Release 归一化成
// 「平台 → 下载地址 + sha256」，Agent 不需要知道 GitHub 的资产命名规则。
type panelRelease struct {
	Version   string `json:"version"`
	Channel   string `json:"channel"`
	Source    string `json:"source"`
	Tag       string `json:"tag"`
	Signature string `json:"signature"`
	Assets    map[string]struct {
		URL    string `json:"url"`
		SHA256 string `json:"sha256"`
		Size   int64  `json:"size"`
	} `json:"assets"`
}

// fetchPanelRelease 从面板拉取 Agent 发布元信息。
//
// 这是 update.source=panel（默认值）的实现：节点只要能连上自己的面板就能升级，
// 不需要额外配置 latest.json，也不需要在节点上放 GITHUB_TOKEN。
func fetchPanelRelease(ctx context.Context, cfg *config.Config) (*Release, error) {
	base := strings.TrimRight(strings.TrimSpace(cfg.Panel.URL), "/")
	if base == "" {
		return nil, errors.New("update.source=panel 需要配置 panel.url")
	}
	url := base + "/api/v1/public/agent/release"

	ctx, cancel := context.WithTimeout(ctx, manifestTimeout)
	defer cancel()

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, fmt.Errorf("构造清单请求失败: %w", err)
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", "sparrow-agent/"+CurrentVersion())

	resp, err := httpClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("拉取面板版本清单失败 %s: %w", url, err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		return nil, fmt.Errorf("拉取面板版本清单失败 %s: HTTP %d %s", url, resp.StatusCode, strings.TrimSpace(string(body)))
	}

	var payload panelRelease
	if err := json.NewDecoder(io.LimitReader(resp.Body, maxManifestBytes)).Decode(&payload); err != nil {
		return nil, fmt.Errorf("解析面板版本清单失败: %w", err)
	}

	if payload.Source == "none" || len(payload.Assets) == 0 {
		return nil, errors.New("面板没有取到 Agent 发布产物（面板访问不到 GitHub API，或 Release 里没有可用资产）")
	}

	release := &Release{
		Version: payload.Version,
		Channel: payload.Channel,
		Sig:     payload.Signature,
		Assets:  make(map[string]string, len(payload.Assets)),
		SHA256:  make(map[string]string, len(payload.Assets)),
	}
	for platform, asset := range payload.Assets {
		if strings.TrimSpace(asset.URL) == "" || strings.TrimSpace(asset.SHA256) == "" {
			continue
		}
		release.Assets[platform] = asset.URL
		release.SHA256[platform] = asset.SHA256
	}
	if release.Channel == "" {
		release.Channel = "stable"
	}
	normalize(release)
	return release, nil
}
