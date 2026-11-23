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
