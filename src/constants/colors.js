/**
 * 实体标签配色：图谱、图例与统计图表共用一份。
 * 以前 GraphView 和 DashboardView 各写一份，改一处漏一处。
 */
export const LABEL_COLORS = {
  Concept: '#4e79a7',
  Document: '#f28e2b',
  Person: '#e15759',
  Event: '#76b7b2'
}

/** 图谱里实际出现的实体类型（Document 是笔记本身，不进图，所以不做图例） */
export const GRAPH_LABELS = ['Concept', 'Person', 'Event']

export const FALLBACK_COLOR = '#999999'

export function colorOf(label) {
  return LABEL_COLORS[label] || FALLBACK_COLOR
}

/**
 * 主题聚簇配色：按主题 id 循环取色。
 *
 * 20 色取自 Tableau/D3 分类色板——相邻色相差异足够大，
 * 30 多个主题循环使用时相邻簇撞色的概率也可接受。
 */
export const TOPIC_COLORS = [
  '#4e79a7', '#f28e2b', '#e15759', '#76b7b2', '#59a14f',
  '#edc948', '#b07aa1', '#ff9da7', '#9c755f', '#bab0ac',
  '#86bcb6', '#8cd17d', '#b6992d', '#499894', '#e377c2',
  '#7f7f7f', '#bcdd69', '#d62728', '#17becf', '#aec7e8'
]

/** 未归类（topicId = -1 或没有归属）统一灰色 */
export const UNASSIGNED_COLOR = '#d8dee5'

export function topicColorOf(topicId) {
  if (topicId == null || topicId < 0) return UNASSIGNED_COLOR
  return TOPIC_COLORS[topicId % TOPIC_COLORS.length]
}
/**
 * 掌握度配色：图谱页「按掌握度着色」与统计页掌握度条共用。
 *
 * 五档语义来自后端 `MasteryQuery`（MASTERED / SHAKY / WEAK / PROBING）加前端补的 UNTESTED：
 * 「未测」必须单独一档——把它混进「薄弱」会让整张图看起来一片红，
 * 而真实情况是「大部分概念根本没考过」，这两件事对用户的行动含义完全不同。
 */
export const MASTERY_COLORS = {
  MASTERED: '#3f9e6a',
  SHAKY: '#e8b44a',
  WEAK: '#d9534f',
  PROBING: '#9aa4af',
  UNTESTED: '#c9d2db'
}

export const MASTERY_LABELS = {
  MASTERED: '掌握',
  SHAKY: '凑合',
  WEAK: '薄弱',
  PROBING: '待测',
  UNTESTED: '未测'
}

export function masteryColorOf(level) {
  return MASTERY_COLORS[level] || MASTERY_COLORS.UNTESTED
}

/**
 * 缺口配色：图谱页「按缺口着色」用。
 *
 * 三档按节点度数（去掉 CONTAINS 之后的实体间关系数）分：
 * 0 度 = 完全孤立，1—2 度 = 单线概念，>=3 = 正常。
 * 这里刻意不用「红黄绿」：缺口不是一个分数，而是「这块还没连上」，
 * 所以孤立/单线用暖色提示，正常的用中性灰，把注意力留给缺口本身。
 */
export const GAP_COLORS = {
  ISOLATED: '#d1495b',
  LEAF: '#e8b44a',
  OK: '#aab4c0'
}

export function gapColorOf(degree) {
  const d = degree || 0
  if (d <= 0) return GAP_COLORS.ISOLATED
  if (d <= 2) return GAP_COLORS.LEAF
  return GAP_COLORS.OK
}
