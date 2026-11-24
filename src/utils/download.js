/**
 * 前端导出统一入口。
 *
 * 三处导出（笔记 .md / 图谱 PNG+JSON / 问答记录 .md）都走这里，
 * 避免每个页面各写一份「建 a、点 a、摘 a、回收 URL」的样板代码——
 * 那段样板最容易漏掉 revokeObjectURL，反复导出几次就会一直占着内存。
 */

/**
 * 触发浏览器下载一个 Blob。
 *
 * 不能立即 revokeObjectURL：Safari 与部分安卓浏览器在下载真正开始前就失效，
 * 会得到一个空文件。延迟回收是通行做法。
 */
export function downloadBlob(filename, blob) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.style.display = 'none'
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** 下载纯文本（默认按 Markdown，带 charset 才能保证中文不乱码） */
export function downloadText(filename, text, mime = 'text/markdown;charset=utf-8') {
  downloadBlob(filename, new Blob([text], { type: mime }))
}

/** 文件名用的时间戳：20261124-1440 */
export function timestamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0')
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    '-',
    pad(date.getHours()),
    pad(date.getMinutes()),
  ].join('')
}

/**
 * 清洗文件名。
 *
 * 笔记标题是用户自己起的，可能带 / : * ? 这些 Windows 不允许的字符，
 * 也可能长到超过 255 字节的文件名上限，所以统一洗一遍并截断。
 */
export function sanitizeFilename(name) {
  const cleaned = String(name ?? '')
    .replace(/[\\/:*?"<>|\r\n\t]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60)
  return cleaned || 'untitled'
}
