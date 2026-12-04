// Package sysinfo 采集节点自身的资源指标（CPU / 内存 / 磁盘 / 网卡累计流量），
// 供心跳上报给面板。
//
// 不引第三方依赖：Linux 下直接读 /proc 与 statfs，其它平台返回零值
// （Agent 的主要运行环境是 Linux 节点；darwin 只用于本地开发）。
package sysinfo

import (
	"strconv"
	"strings"
)

// Snapshot 是一次采样的结果。百分比均为 0-100，NetRx/NetTx 是开机以来的累计字节数。
type Snapshot struct {
	CPU    float64
	Memory float64
	Disk   float64
	NetRx  int64
	NetTx  int64
}

// cpuTimes 是 /proc/stat 首行的累计计数。
type cpuTimes struct {
	idle  uint64
	total uint64
}

// percent 返回两次采样之间的 CPU 使用率。首次采样（prev.total == 0）返回 0，
// 因为还没有基线可减。
func (prev cpuTimes) percent(cur cpuTimes) float64 {
	if prev.total == 0 || cur.total <= prev.total {
		return 0
	}
	deltaTotal := cur.total - prev.total
	if cur.idle <= prev.idle {
		return 100
	}
	deltaIdle := cur.idle - prev.idle
	if deltaIdle > deltaTotal {
		return 0
	}
	used := deltaTotal - deltaIdle
	return float64(used) * 100 / float64(deltaTotal)
}

// parseProcStat 解析 /proc/stat 的首行：
//
//	cpu  user nice system idle iowait irq softirq steal guest guest_nice
//
// idle 取 idle + iowait（iowait 期间 CPU 实际空闲），total 取前 8 项之和。
// guest/guest_nice 已经包含在 user/nice 里，不能重复相加。
func parseProcStat(data []byte) (cpuTimes, bool) {
	line := data
	if idx := strings.IndexByte(string(data), '\n'); idx >= 0 {
		line = data[:idx]
	}
	fields := strings.Fields(string(line))
	if len(fields) < 5 || fields[0] != "cpu" {
		return cpuTimes{}, false
	}
	var values []uint64
	for _, f := range fields[1:] {
		v, err := strconv.ParseUint(f, 10, 64)
		if err != nil {
			return cpuTimes{}, false
		}
		values = append(values, v)
	}
	if len(values) < 4 {
		return cpuTimes{}, false
	}
	var total uint64
	for i, v := range values {
		if i >= 8 {
			break
		}
		total += v
	}
	idle := values[3]
	if len(values) > 4 {
		idle += values[4]
	}
	return cpuTimes{idle: idle, total: total}, true
}

// parseMeminfo 从 /proc/meminfo 里取 MemTotal 与 MemAvailable（单位 kB）。
func parseMeminfo(data []byte) (usedPercent float64, ok bool) {
	var total, available uint64
	var hasTotal, hasAvailable bool

	for _, line := range strings.Split(string(data), "\n") {
		key, rest, found := strings.Cut(line, ":")
		if !found {
			continue
		}
		switch strings.TrimSpace(key) {
		case "MemTotal":
			total, hasTotal = firstNumber(rest)
		case "MemAvailable":
			available, hasAvailable = firstNumber(rest)
		}
	}
	if !hasTotal || !hasAvailable || total == 0 {
		return 0, false
	}
	if available > total {
		return 0, true
	}
	return float64(total-available) * 100 / float64(total), true
}

func firstNumber(raw string) (uint64, bool) {
	fields := strings.Fields(strings.TrimSpace(raw))
	if len(fields) == 0 {
		return 0, false
	}
	v, err := strconv.ParseUint(fields[0], 10, 64)
	if err != nil {
		return 0, false
	}
	return v, true
}

// parseNetDev 累加 /proc/net/dev 里所有网卡的收发字节数，跳过回环口。
//
// 格式（冒号后 16 个计数）：
//
//	eth0: rx_bytes rx_packets ... | tx_bytes tx_packets ...
func parseNetDev(data []byte) (rx, tx int64) {
	for _, line := range strings.Split(string(data), "\n") {
		name, rest, found := strings.Cut(line, ":")
		if !found {
			continue
		}
		name = strings.TrimSpace(name)
		if name == "" || name == "lo" || strings.Contains(name, "|") {
			continue // 表头行没有冒号，这里再兜一层
		}
		fields := strings.Fields(rest)
		if len(fields) < 9 {
			continue
		}
		received, err := strconv.ParseInt(fields[0], 10, 64)
		if err != nil {
			continue
		}
		sent, err := strconv.ParseInt(fields[8], 10, 64)
		if err != nil {
			continue
		}
		rx += received
		tx += sent
	}
	return rx, tx
}
