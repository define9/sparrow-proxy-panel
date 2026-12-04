package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"os/signal"
	"runtime"
	"strings"
	"syscall"

	"sparrow/agent/internal/agent"
	"sparrow/agent/internal/client"
	"sparrow/agent/internal/config"
	"sparrow/agent/internal/coreinstall"
	"sparrow/agent/internal/health"
	"sparrow/agent/internal/logger"
	"sparrow/agent/internal/model"
	"sparrow/agent/internal/update"
)

const defaultConfigPath = "/etc/sparrow-agent/config.yaml"

func main() {
	if len(os.Args) < 2 {
		usage()
		os.Exit(2)
	}

	var err error
	switch os.Args[1] {
	case "run":
		err = cmdRun(os.Args[2:])
	case "register":
		err = cmdRegister(os.Args[2:])
	case "status":
		err = cmdStatus(os.Args[2:])
	case "config":
		err = cmdConfig(os.Args[2:])
	case "doctor":
		err = cmdDoctor(os.Args[2:])
	case "update":
		err = cmdUpdate(os.Args[2:])
	case "core":
		err = cmdCore(os.Args[2:])
	case "version", "-v", "--version":
		fmt.Printf("sparrow-agent %s (%s/%s, go %s)\n", model.Version, runtime.GOOS, runtime.GOARCH, runtime.Version())
	case "help", "-h", "--help":
		usage()
	default:
		fmt.Fprintf(os.Stderr, "未知子命令 %q\n\n", os.Args[1])
		usage()
		os.Exit(2)
	}

	if err != nil {
		fmt.Fprintf(os.Stderr, "错误: %v\n", err)
		os.Exit(1)
	}
}

func usage() {
	fmt.Fprint(os.Stderr, `sparrow-agent —— 节点侧代理程序

用法:
  sparrow-agent run [-c config.yaml]              前台运行（systemd ExecStart）
  sparrow-agent register --url URL --token TOKEN  注册节点并写入配置
  sparrow-agent status [-c config.yaml]           本地状态
  sparrow-agent config [-c config.yaml]           打印生效配置（密钥脱敏）
  sparrow-agent doctor [-c config.yaml]           自检：配置 / 内核 / 面板连通性
  sparrow-agent core status [-c config.yaml]      查看内核版本（本地 + 面板最新）
  sparrow-agent core install [-c config.yaml]     安装 / 升级内核（sing-box 或 xray）
  sparrow-agent update [--check]                 自更新
  sparrow-agent version                           版本信息
`)
}

func cmdRun(args []string) error {
	fs := flag.NewFlagSet("run", flag.ExitOnError)
	path := fs.String("c", defaultConfigPath, "配置文件路径")
	_ = fs.Parse(args)

	cfg, err := config.Load(*path)
	if err != nil {
		return err
	}
	if !cfg.Registered() {
		return fmt.Errorf("尚未注册：先执行 sparrow-agent register --url <panel> --token <token>")
	}

	log, closer, err := logger.New(cfg.Agent.LogLevel, cfg.Agent.LogFile)
	if err != nil {
		return err
	}
	defer closer.Close()

	runner, err := agent.New(cfg, log)
	if err != nil {
		return err
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	if os.Getenv("SPARROW_METRICS_ADDR") != "" {
		go func() {
			_ = health.Serve(ctx, os.Getenv("SPARROW_METRICS_ADDR"), func(ctx context.Context) map[string]any {
				return runner.Status(ctx)
			})
		}()
	}

	return runner.Run(ctx)
}

func cmdRegister(args []string) error {
	fs := flag.NewFlagSet("register", flag.ExitOnError)
	path := fs.String("c", defaultConfigPath, "配置文件路径")
	panelURL := fs.String("url", "", "面板地址（省略时用配置文件里 panel.url）")
	token := fs.String("token", "", "管理端生成的一次性注册令牌")
	_ = fs.Parse(args)

	if *token == "" {
		return fmt.Errorf("--token 是必填（面板「节点管理 → 新建节点」里的一次性令牌）")
	}

	cfg, err := config.Load(*path)
	if err != nil {
		return err
	}
	// --url 可省略：配置文件里已写 panel.url 时直接复用
	if *panelURL != "" {
		cfg.Panel.URL = *panelURL
	}
	if cfg.Panel.URL == "" {
		return fmt.Errorf("缺少面板地址：加 --url https://你的面板域名，或在 %s 里设置 panel.url", cfg.Path())
	}

	hostname, _ := os.Hostname()
	c := client.New(cfg.Panel.URL, "", "", nil)

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	resp, err := c.Register(ctx, *token, model.RegisterRequest{
		Hostname:     hostname,
		AgentVersion: model.Version,
		OS:           runtime.GOOS,
		Arch:         runtime.GOARCH,
	})
	if err != nil {
		return err
	}

	if err := cfg.Save(resp.NodeID, resp.NodeSecret); err != nil {
		return fmt.Errorf("注册成功但写入配置失败: %w", err)
	}

	fmt.Printf("注册成功\n  node_id: %s\n  配置已写入: %s\n  心跳间隔: %ds\n",
		resp.NodeID, cfg.Path(), resp.HeartbeatInterval)
	return nil
}

func cmdStatus(args []string) error {
	fs := flag.NewFlagSet("status", flag.ExitOnError)
	path := fs.String("c", defaultConfigPath, "配置文件路径")
	_ = fs.Parse(args)

	cfg, err := config.Load(*path)
	if err != nil {
		return err
	}
	// 不连面板：只读 data_dir/state.json + 探测内核进程，面板不可达时也能用。
	out := agent.LocalStatus(cfg)
	encoded, _ := json.MarshalIndent(out, "", "  ")
	fmt.Println(string(encoded))
	return nil
}

func cmdConfig(args []string) error {
	fs := flag.NewFlagSet("config", flag.ExitOnError)
	path := fs.String("c", defaultConfigPath, "配置文件路径")
	_ = fs.Parse(args)

	cfg, err := config.Load(*path)
	if err != nil {
		return err
	}
	cfg.Panel.NodeSecret = "••••••••"
	encoded, _ := json.MarshalIndent(cfg, "", "  ")
	fmt.Println(string(encoded))
	return nil
}

func cmdDoctor(args []string) error {
	fs := flag.NewFlagSet("doctor", flag.ExitOnError)
	path := fs.String("c", defaultConfigPath, "配置文件路径")
	_ = fs.Parse(args)

	cfg, err := config.Load(*path)
	if err != nil {
		return err
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	checks := health.Run(ctx, cfg)
	failed := 0
	for _, check := range checks {
		mark := "✓"
		if !check.OK {
			mark = "✗"
			failed++
		}
		fmt.Printf("%s %-14s %s\n", mark, check.Name, check.Detail)
	}
	if failed > 0 {
		return fmt.Errorf("%d 项检查未通过", failed)
	}
	return nil
}

func cmdUpdate(args []string) error {
	fs := flag.NewFlagSet("update", flag.ExitOnError)
	path := fs.String("c", defaultConfigPath, "配置文件路径")
	checkOnly := fs.Bool("check", false, "只检查是否有新版本")
	_ = fs.Parse(args)

	cfg, err := config.Load(*path)
	if err != nil {
		return err
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	release, err := update.Check(ctx, cfg)
	if err != nil {
		return err
	}
	if *checkOnly {
		fmt.Printf("当前版本 %s，最新版本 %s\n", update.CurrentVersion(), release.Version)
		return nil
	}

	current, err := os.Executable()
	if err != nil {
		return err
	}
	if err := update.Apply(ctx, cfg, current, release); err != nil {
		return err
	}
	fmt.Printf("已更新到 %s，请重启服务\n", release.Version)
	return nil
}

func cmdCore(args []string) error {
	if len(args) == 0 {
		return fmt.Errorf("用法：sparrow-agent core status|install [-c config.yaml]")
	}
	switch args[0] {
	case "status":
		return cmdCoreStatus(args[1:])
	case "install", "upgrade":
		return cmdCoreInstall(args[1:])
	default:
		return fmt.Errorf("未知的 core 子命令 %q（支持 status / install）", args[0])
	}
}

// cmdCoreStatus 只读：本地已安装版本 + 面板提供的最新版本，不下载任何东西。
func cmdCoreStatus(args []string) error {
	fs := flag.NewFlagSet("core status", flag.ExitOnError)
	path := fs.String("c", defaultConfigPath, "配置文件路径")
	kind := fs.String("kind", "", "内核类型：sing-box / xray（省略时用配置里的 core.type）")
	_ = fs.Parse(args)

	cfg, err := config.Load(*path)
	if err != nil {
		return err
	}

	k := coreinstall.NormalizeKind(firstNonEmpty(*kind, cfg.Core.Type))
	binary := firstNonEmpty(cfg.Core.Binary, "/usr/local/bin/"+coreinstall.BinaryName(k))

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	fmt.Printf("内核类型     %s\n", k)
	fmt.Printf("可执行路径   %s\n", binary)
	if version, versionErr := coreinstall.InstalledVersion(ctx, binary); versionErr != nil {
		fmt.Printf("已安装版本   （无：%v）\n", versionErr)
	} else {
		fmt.Printf("已安装版本   %s\n", version)
	}

	// 面板不可达只提示，不影响 status 的退出码。
	manifest, manifestErr := coreinstall.FetchManifest(ctx, cfg.Panel.URL, string(k))
	if manifestErr != nil {
		fmt.Printf("面板最新版本 （取不到：%v）\n", manifestErr)
		return nil
	}
	fmt.Printf("面板最新版本 %s（当前平台 %s）\n", manifest.Version, update.PlatformKey())
	return nil
}

func cmdCoreInstall(args []string) error {
	fs := flag.NewFlagSet("core install", flag.ExitOnError)
	path := fs.String("c", defaultConfigPath, "配置文件路径")
	kind := fs.String("kind", "", "内核类型：sing-box / xray（省略时用配置里的 core.type）")
	dest := fs.String("dest", "", "安装路径（省略时用配置里的 core.binary）")
	fromURL := fs.String("from-url", "", "手动指定产物地址（离线/镜像场景），需同时给 --sha256")
	sha256Sum := fs.String("sha256", "", "产物 sha256（配合 --from-url）")
	archive := fs.String("archive", "", "压缩格式：tar.gz / zip（省略时按 URL 后缀推断）")
	binary := fs.String("binary", "", "压缩包内可执行文件名（省略时按内核类型推断）")
	checkOnly := fs.Bool("check", false, "只检查面板上的最新版本，不下载")
	ifMissing := fs.Bool("if-missing", false, "目标内核已存在且可用时直接退出（安装脚本用）")
	_ = fs.Parse(args)

	cfg, err := config.Load(*path)
	if err != nil {
		return err
	}

	k := coreinstall.NormalizeKind(firstNonEmpty(*kind, cfg.Core.Type))
	target := firstNonEmpty(*dest, cfg.Core.Binary, "/usr/local/bin/"+coreinstall.BinaryName(k))

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	// install.sh 用：已装好的内核不重复下载（避免重跑安装脚本就偷偷升级）。
	if *ifMissing {
		if version, versionErr := coreinstall.InstalledVersion(ctx, target); versionErr == nil {
			fmt.Printf("内核已存在（%s），跳过安装\\n", version)
			return nil
		}
	}

	if *fromURL != "" {
		if *sha256Sum == "" {
			return fmt.Errorf("--from-url 需要同时提供 --sha256（否则无法校验完整性）")
		}
		result, err := coreinstall.Install(ctx, target, coreinstall.Spec{
			Kind:    k,
			Version: "custom",
			URL:     *fromURL,
			SHA256:  strings.ToLower(strings.TrimSpace(*sha256Sum)),
			Archive: firstNonEmpty(*archive, guessArchive(*fromURL)),
			Binary:  firstNonEmpty(*binary, coreinstall.BinaryName(k)),
		})
		if err != nil {
			return err
		}
		fmt.Printf("已安装 %s → %s（%s）\n", result.Version, result.Binary, result.VersionOut)
		return nil
	}

	if *checkOnly {
		manifest, err := coreinstall.FetchManifest(ctx, cfg.Panel.URL, string(k))
		if err != nil {
			return err
		}
		fmt.Printf("面板最新版本 %s（当前平台 %s）\n", manifest.Version, update.PlatformKey())
		return nil
	}

	result, err := coreinstall.InstallFromPanel(ctx, cfg.Panel.URL, k, target)
	if err != nil {
		return err
	}
	fmt.Printf("已安装 %s %s → %s（%s）\n", result.Kind, result.Version, result.Binary, result.VersionOut)
	if result.Backup != "" {
		fmt.Printf("旧版本备份在 %s\n", result.Backup)
	}
	return nil
}

func firstNonEmpty(values ...string) string {
	for _, value := range values {
		if strings.TrimSpace(value) != "" {
			return value
		}
	}
	return ""
}

// guessArchive 从 URL 后缀推断压缩格式；推断不出来按 tar.gz（sing-box 的主流派发方式）。
func guessArchive(raw string) string {
	if strings.HasSuffix(strings.ToLower(strings.TrimSpace(raw)), ".zip") {
		return coreinstall.ArchiveZip
	}
	return coreinstall.ArchiveTarGz
}
