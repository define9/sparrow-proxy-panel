//go:build linux

package sysinfo

import (
	"os"
	"sync"
	"syscall"
)

var (
	mu       sync.Mutex
	lastCPU  cpuTimes
	hasLast  bool
	cpuPath  = "/proc/stat"
	memPath  = "/proc/meminfo"
	netPath  = "/proc/net/dev"
	diskPath = "/"
)

// Sample 读取一次节点指标。任何一项读取失败都只是让该项保持 0，不影响心跳。
func Sample() Snapshot {
	var snap Snapshot

	if data, err := os.ReadFile(cpuPath); err == nil {
		if cur, ok := parseProcStat(data); ok {
			mu.Lock()
			if hasLast {
				snap.CPU = lastCPU.percent(cur)
			}
			lastCPU = cur
			hasLast = true
			mu.Unlock()
		}
	}

	if data, err := os.ReadFile(memPath); err == nil {
		if pct, ok := parseMeminfo(data); ok {
			snap.Memory = pct
		}
	}

	snap.Disk = diskPercent(diskPath)

	if data, err := os.ReadFile(netPath); err == nil {
		snap.NetRx, snap.NetTx = parseNetDev(data)
	}

	return snap
}

// diskPercent 返回根分区的已用比例。df 的口径是 used/(used+avail)，
// 这样保留给 root 的 5% 预留空间不会被算成「空闲」。
func diskPercent(path string) float64 {
	var stat syscall.Statfs_t
	if err := syscall.Statfs(path, &stat); err != nil {
		return 0
	}
	blockSize := float64(stat.Bsize)
	used := (float64(stat.Blocks) - float64(stat.Bfree)) * blockSize
	avail := float64(stat.Bavail) * blockSize
	if used < 0 {
		return 0
	}
	denominator := used + avail
	if denominator <= 0 {
		return 0
	}
	return used * 100 / denominator
}
