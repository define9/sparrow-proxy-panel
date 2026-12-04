//go:build !linux

package sysinfo

// Sample 在非 Linux 平台（主要是 darwin 开发机）返回零值。
// 心跳字段会保持 0，面板显示为 0.0%，不影响 Agent 的其他功能。
func Sample() Snapshot {
	return Snapshot{}
}
