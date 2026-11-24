/**
 * 导出内容的纯格式化函数（#27）。
 *
 * 刻意与 download.js 分开：这里不碰 DOM、不碰 Vue，只是「数据 → 字符串」，
 * 所以可以脱离浏览器直接用 Node 跑一遍验证，页面里也更好复用。
 */

/** 笔记状态 → 中文，导出时写进元信息那一行 */
export const NOTE_STATUS_TEXT = {
  draft: '未解析',
  parsing: '解析中',
  parsed: '已解析',
  archived: '已归档',
}

export function statusText(status) {
  return NOTE_STATUS_TEXT[status] || status || ''
}

/** 2026-11-24 14:40 */
export function formatDateTime(value) {
  const d = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** 一篇笔记 → Markdown：标题做一级标题，元信息放引用块，正文原样保留 */
export function noteToMarkdown(note) {
  const meta = [
    note.fileType || 'markdown',
    statusText(note.status),
    note.createdAt ? `创建于 ${formatDateTime(note.createdAt)}` : '',
    note.sourceUrl ? `来源 ${note.sourceUrl}` : '',
  ].filter(Boolean).join(' · ')
  return `# ${note.title}\n\n> ${meta}\n\n${note.content || ''}\n`
}

/** 多篇笔记 → 一个 Markdown 文件：总标题 + 每篇二级标题（避免弹 N 次下载） */
export function notesToMarkdown(list, exportedAt = new Date()) {
  const head = `# 我的笔记\n\n> 导出时间：${formatDateTime(exportedAt)} · 共 ${list.length} 篇\n`
  const body = list.map((note) => {
    const meta = [
      note.fileType || 'markdown',
      statusText(note.status),
      note.createdAt ? `创建于 ${formatDateTime(note.createdAt)}` : '',
    ].filter(Boolean).join(' · ')
    return `---\n\n## ${note.title}\n\n> ${meta}\n\n${note.content || ''}`
  }).join('\n\n')
  return `${head}\n${body}\n`
}

/** 一条链路 → 一行文本，方向与页面一致（反向边写 ←） */
export function chainToText(c) {
  const nodes = c.nodes || []
  const edges = c.edges || []
  let text = ''
  nodes.forEach((name, i) => {
    text += name
    const edge = edges[i]
    if (edge) {
      text += edge.forward === false
          ? ` ←[${edge.relation}]- `
          : ` -[${edge.relation}]→ `
    }
  })
  return text
}

/**
 * 一个会话 → Markdown。
 *
 * messages 是页面里的消息数组（user / ai 交替，ai 可能还在 loading）。
 * 落单的提问（没有回答）也导出，标注「未生成」，不能悄悄丢。
 */
export function conversationToMarkdown({ title, messages, exportedAt = new Date() }) {
  const list = messages || []
  const lines = []
  const rounds = list.filter((m) => m.role === 'user').length
  lines.push(`# ${title || '新对话'}`, '')
  lines.push(`> 导出时间：${formatDateTime(exportedAt)} · 共 ${rounds} 轮`, '')

  let round = 0
  for (let i = 0; i < list.length; i++) {
    const msg = list[i]
    if (msg.role !== 'user') continue
    const next = list[i + 1]
    const answer = next && next.role === 'ai' && !next.loading ? next : null
    round++

    lines.push('---', '', `## 问 ${round}`, '')
    lines.push('**问题**', '', msg.content || '', '')
    lines.push('**回答**', '', answer ? (answer.content || '') : '（未生成）', '')

    if (answer && answer.hasEvidence) {
      const sources = answer.sources || []
      const entities = answer.hitEntities || []
      const notes = []
      if (entities.length) notes.push(`命中实体：${entities.join('、')}`)
      notes.push(`来源 ${sources.length} 篇`)
      lines.push(`**依据**：${notes.join(' · ')}`, '')
      sources.forEach((s) => {
        if (!s.snippet) return
        const score = s.score != null ? ` 匹配度 ${Number(s.score).toFixed(2)}` : ''
        lines.push(`- 《${s.noteTitle || '未命名笔记'}》${score}`)
        lines.push(`  > ${String(s.snippet).replace(/\s+/g, ' ').slice(0, 200)}`)
      })
      const chains = answer.chains || []
      if (chains.length) {
        lines.push('', `**链路**（${chains.length} 条，只列前 10 条）`)
        chains.slice(0, 10).forEach((c) => lines.push(`- ${chainToText(c)}`))
      }
    } else if (answer) {
      lines.push('**依据**：无（图谱中未检索到相关内容）', '')
    }

    if (answer) {
      const meta = []
      if (answer.latencyMs) meta.push(`耗时 ${(answer.latencyMs / 1000).toFixed(1)}s`)
      if (answer.usedHistory) meta.push('结合上文')
      if (meta.length) lines.push('', `> ${meta.join(' · ')}`, '')
    }
  }
  return lines.join('\n') + '\n'
}
