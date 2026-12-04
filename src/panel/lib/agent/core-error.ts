// 内核（sing-box / xray）的 FATAL 输出带 ANSI 颜色码，原样存进库里会在
// 节点详情页显示成「[31mFATAL[0m」这种乱码，落库前先剥掉。

const ANSI_ESCAPE = /\u001b\[[0-9;]*[A-Za-z]/g

/** 保留可读的诊断文本：去掉终端控制字符、行尾空白和连续空行 */
export function cleanCoreError(raw: string, max = 4000): string {
  const text = raw
    .replace(ANSI_ESCAPE, '')
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line, index, lines) => line !== '' || lines[index - 1] !== '')
    .join('\n')
    .trim()
  return text.slice(0, max)
}
