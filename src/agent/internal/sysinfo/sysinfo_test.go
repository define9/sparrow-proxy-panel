package sysinfo

import "testing"

func TestParseProcStat(t *testing.T) {
	// 首行是汇总行，后面每个核各一行，只取首行。
	data := []byte("cpu  100 20 30 800 50 0 0 0 0 0\ncpu0 50 10 15 400 25 0 0 0 0 0\n")

	cur, ok := parseProcStat(data)
	if !ok {
		t.Fatal("解析失败")
	}
	// idle = idle(800) + iowait(50) = 850
	if cur.idle != 850 {
		t.Fatalf("idle 期望 850，得到 %d", cur.idle)
	}
	// total 只累加前 8 项，guest 不再重复计入
	if cur.total != 1000 {
		t.Fatalf("total 期望 1000，得到 %d", cur.total)
	}
}

func TestParseProcStatRejectsGarbage(t *testing.T) {
	for _, raw := range []string{"", "not a cpu line", "cpu  1 2 3"} {
		if _, ok := parseProcStat([]byte(raw)); ok {
			t.Fatalf("%q 不应被解析成功", raw)
		}
	}
}

func TestCPUTimesPercent(t *testing.T) {
	prev := cpuTimes{idle: 1000, total: 2000}
	// 新增 total 1000，其中 idle 增加 250 → 使用率 75%
	cur := cpuTimes{idle: 1250, total: 3000}
	if got := prev.percent(cur); got < 74.9 || got > 75.1 {
		t.Fatalf("期望 75%%，得到 %f", got)
	}

	// 首次采样没有基线，返回 0
	if got := (cpuTimes{}).percent(cur); got != 0 {
		t.Fatalf("首次采样期望 0，得到 %f", got)
	}

	// 计数回绕（total 不增）时返回 0，不能算出负数
	if got := prev.percent(cpuTimes{idle: 900, total: 1900}); got != 0 {
		t.Fatalf("计数回退期望 0，得到 %f", got)
	}

	// 全程忙 → 100%
	if got := prev.percent(cpuTimes{idle: 1000, total: 3000}); got != 100 {
		t.Fatalf("期望 100，得到 %f", got)
	}
}

func TestParseMeminfo(t *testing.T) {
	data := []byte(`MemTotal:       16000000 kB
MemFree:         1000000 kB
MemAvailable:    4000000 kB
Buffers:          100000 kB
`)
	got, ok := parseMeminfo(data)
	if !ok {
		t.Fatal("解析失败")
	}
	// (16M - 4M) / 16M = 75%
	if got < 74.9 || got > 75.1 {
		t.Fatalf("期望 75%%，得到 %f", got)
	}
}

func TestParseMeminfoMissingFields(t *testing.T) {
	if _, ok := parseMeminfo([]byte("MemTotal: 1000 kB\n")); ok {
		t.Fatal("缺 MemAvailable 时应失败")
	}
	// 老内核没有 MemAvailable 之外的异常值：available 大于 total 时按 0 处理
	got, ok := parseMeminfo([]byte("MemTotal: 1000 kB\nMemAvailable: 2000 kB\n"))
	if !ok || got != 0 {
		t.Fatalf("期望 0，得到 %f (%v)", got, ok)
	}
}

func TestParseNetDev(t *testing.T) {
	data := []byte(`Inter-|   Receive                                                |  Transmit
 face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed
    lo: 5000000 1000 0 0 0 0 0 0 5000000 1000 0 0 0 0 0 0
  eth0: 1000 10 0 0 0 0 0 0 2000 20 0 0 0 0 0 0
  eth1: 3000 30 0 0 0 0 0 0 4000 40 0 0 0 0 0 0
`)
	rx, tx := parseNetDev(data)
	if rx != 4000 {
		t.Fatalf("rx 期望 4000（不含 lo），得到 %d", rx)
	}
	if tx != 6000 {
		t.Fatalf("tx 期望 6000（不含 lo），得到 %d", tx)
	}
}
