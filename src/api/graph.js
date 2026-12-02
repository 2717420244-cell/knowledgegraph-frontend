import request from './request'

/** 全图概览 */
export const getOverview = (limit = 200) =>
  request.get('/graph/overview', { params: { limit } })

/** N 跳子图 */
export const getSubgraph = (name, depth = 2) =>
  request.get('/graph/subgraph', { params: { name, depth } })

/** 节点详情 */
export const getNodeDetail = (name) =>
  request.get('/graph/node', { params: { name } })

/** 关键词搜索节点 */
export const searchNodes = (keyword, limit = 20) =>
  request.get('/graph/search', { params: { keyword, limit } })

/** 图谱统计 */
export const getStats = () =>
  request.get('/graph/stats')

/** 知识缺口（断层诊断）：悬空概念 / 被提到却没连 / 割点 / 知识碎片 */
export const getGaps = () =>
  request.get('/graph/gaps')

/**
 * 主题聚簇：标签传播把概念分成 N 个主题。
 *
 * 返回每个主题的规模/桥概念/top 概念、跨主题桥，以及概念→主题 id 的
 * assignments 映射（图谱按主题着色要用它）。纯结构计算，不调大模型，结果可复现。
 */
export const getTopics = () =>
  request.get('/graph/topics')

/**
 * 学习路径：以目标概念为终点，沿 DEPENDS_ON 反向找出全部前置知识，
 * 按依赖分层排序（level 0 = 没有前置，可以最先学）。
 * cycles 列出互相依赖成环的概念（先后无所谓）。纯结构计算，不调大模型。
 */
export const getLearningPath = (target) =>
  request.get('/graph/path', { params: { target } })

/**
 * 全量图导出（不截断）。
 *
 * 与 getOverview 的区别：overview 为了力导向渲染性能把节点截到 300，
 * 导出要的是完整数据，所以走这个独立接口。
 */
export const exportGraph = () =>
  request.get('/graph/export')

// ==================== 人工纠错（#24） ====================

/** 可选的关系类型（改类型下拉用，与后端白名单同源） */
export const getRelations = () =>
  request.get('/graph/relations')

/** 改一条关系的类型：用 (起点, 原类型, 终点) 定位边 */
export const updateEdge = ({ source, relation, target, newRelation }) =>
  request.patch('/graph/edge', { source, relation, target, newRelation })

/** 删一条关系 */
export const deleteEdge = ({ source, relation, target }) =>
  request.delete('/graph/edge', { params: { source, relation, target } })

/** 删一个实体节点（连带它的所有关系） */
export const deleteNode = (name) =>
  request.delete('/graph/node', { params: { name } })

/** 合并重复实体：把 from 合并到 to，返回重连的关系条数 */
export const mergeNode = (from, to) =>
  request.post('/graph/node/merge', { from, to })