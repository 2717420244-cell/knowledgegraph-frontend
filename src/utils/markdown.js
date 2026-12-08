/**
 * 极简 Markdown 渲染器（零依赖，约 110 行）。
 *
 * 为什么不用 marked / markdown-it：
 * 1. 只为「阅读自己写的笔记」这一种场景服务，语法覆盖到标题、列表、代码、引用、
 *    粗斜体、行内代码、链接、分割线就够了；
 * 2. 少一个依赖就少一条 XSS 攻击面与一次构建风险，答辩时也讲得清取舍。
 *
 * 安全模型：**先整体 HTML 转义，再按行拼标签**。
 * 用户正文里的 <script>、onerror= 之类只会以纯文本出现在页面上，
 * 因为所有输出标签都由本文件产出，正文内容一律经过 escapeHtml。
 */

const ESCAPE_MAP = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
}

function escapeHtml(text) {
  return String(text == null ? '' : text).replace(/[&<>"']/g, ch => ESCAPE_MAP[ch])
}

/** 只允许 http(s)、mailto 和站内相对路径，挡住 javascript: 这类伪协议 */
function safeUrl(raw) {
  const url = String(raw || '').trim()
  if (!url) return ''
  if (/^(https?:\/\/|mailto:|\/|#)/i.test(url)) return url
  return ''
}

/**
 * 行内语法：行内代码 → 链接 → 粗体 → 斜体。
 * 输入必须是已经转义过的文本，所以这里只会新增 <code>/<a>/<strong>/<em> 四种标签。
 */
function renderInline(escaped) {
  const codes = []
  // 先把行内代码抠出来占位，避免里面的 * 和 [ 被当成强调/链接
  let text = escaped.replace(/`([^`]+)`/g, (_, code) => {
    codes.push(code)
    return `\u0000${codes.length - 1}\u0000`
  })

  text = text.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (whole, label, url) => {
    const href = safeUrl(url)
    if (!href) return whole
    const external = /^https?:\/\//i.test(href)
    const attrs = external ? ' target="_blank" rel="noopener noreferrer"' : ''
    return `<a href="${href}"${attrs}>${label}</a>`
  })

  text = text.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  text = text.replace(/(^|[^*])\*([^*\n]+)\*/g, (whole, lead, body) => `${lead}<em>${body}</em>`)
  text = text.replace(/~~([^~]+)~~/g, '<del>$1</del>')

  return text.replace(/\u0000(\d+)\u0000/g, (_, index) => `<code>${codes[Number(index)]}</code>`)
}

const HEADING = /^(#{1,6})\s+(.*)$/
const UL_ITEM = /^\s*[-*+]\s+(.*)$/
const OL_ITEM = /^\s*\d+[.)]\s+(.*)$/
const HR = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/
const QUOTE = /^\s*>\s?(.*)$/
const REF_DEF = /^\s*\[[^\]]+\]:\s*\S+/

/**
 * 把 Markdown 文本渲染成 HTML 字符串。
 *
 * @param {string} source Markdown 原文
 * @returns {string} 可直接 v-html 的 HTML
 */
export function renderMarkdown(source) {
  const lines = String(source == null ? '' : source).replace(/\r\n?/g, '\n').split('\n')
  const html = []
  let index = 0

  while (index < lines.length) {
    const line = lines[index]

    // 空行
    if (!line.trim()) {
      index++
      continue
    }

    // 围栏代码块 ``` 或 ~~~
    const fence = line.match(/^\s*(`{3,}|~{3,})\s*([\w+-]*)\s*$/)
    if (fence) {
      const marker = fence[1][0]
      const lang = fence[2]
      const body = []
      index++
      while (index < lines.length && !new RegExp(`^\\s*${marker}{3,}\\s*$`).test(lines[index])) {
        body.push(lines[index])
        index++
      }
      index++ // 跳过结束围栏
      const langAttr = lang ? ` class="lang-${escapeHtml(lang)}"` : ''
      html.push(`<pre><code${langAttr}>${escapeHtml(body.join('\n'))}</code></pre>`)
      continue
    }

    // 分割线
    if (HR.test(line)) {
      html.push('<hr>')
      index++
      continue
    }

    // 标题
    const heading = line.match(HEADING)
    if (heading) {
      const level = Math.min(heading[1].length, 6)
      html.push(`<h${level}>${renderInline(escapeHtml(heading[2].trim()))}</h${level}>`)
      index++
      continue
    }

    // 引用块：连续的 > 行合并成一段
    if (QUOTE.test(line)) {
      const body = []
      while (index < lines.length && QUOTE.test(lines[index])) {
        body.push(lines[index].match(QUOTE)[1])
        index++
      }
      html.push(`<blockquote>${renderInline(escapeHtml(body.join(' ')))}</blockquote>`)
      continue
    }

    // 无序列表
    if (UL_ITEM.test(line)) {
      const items = []
      while (index < lines.length && UL_ITEM.test(lines[index])) {
        items.push(renderInline(escapeHtml(lines[index].match(UL_ITEM)[1])))
        index++
      }
      html.push(`<ul>${items.map(item => `<li>${item}</li>`).join('')}</ul>`)
      continue
    }

    // 有序列表
    if (OL_ITEM.test(line)) {
      const items = []
      while (index < lines.length && OL_ITEM.test(lines[index])) {
        items.push(renderInline(escapeHtml(lines[index].match(OL_ITEM)[1])))
        index++
      }
      html.push(`<ol>${items.map(item => `<li>${item}</li>`).join('')}</ol>`)
      continue
    }

    // 链接引用定义（[1]: https://...）：跳过，不渲染成正文
    if (REF_DEF.test(line)) {
      index++
      continue
    }

    // 普通段落：一直吃到空行或下一个块级标记
    const paragraph = []
    while (index < lines.length && lines[index].trim() &&
           !HEADING.test(lines[index]) && !UL_ITEM.test(lines[index]) &&
           !OL_ITEM.test(lines[index]) && !QUOTE.test(lines[index]) &&
           !HR.test(lines[index]) && !/^\s*(`{3,}|~{3,})/.test(lines[index])) {
      paragraph.push(renderInline(escapeHtml(lines[index].trim())))
      index++
    }
    html.push(`<p>${paragraph.join('<br>')}</p>`)
  }

  return html.join('\n')
}

/**
 * 取正文纯文本的前 N 个字，用于列表摘要。
 * 去掉 Markdown 标记（标题井号、列表符号、强调符、代码围栏），把换行压成空格。
 */
export function plainExcerpt(source, length = 90) {
  const text = String(source == null ? '' : source)
    // 正文首行通常就是与标题重复的一级标题，摘要里再念一遍没有信息量
    .replace(/^\s*#{1,6}\s+.*\n+/, '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*\d+[.)]\s+/gm, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_~]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  return text.length > length ? text.slice(0, length) + '…' : text
}
