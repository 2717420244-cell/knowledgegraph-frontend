<script setup>
import { computed, ref, onMounted, onUnmounted, nextTick, watch } from 'vue'
import { useRouter } from 'vue-router'
import * as d3 from 'd3'
import ModalShell from '@/components/ModalShell.vue'
import {
  getOverview,
  getSubgraph,
  getNodeDetail,
  searchNodes,
  getRelations,
  getTopics,
  updateEdge,
  deleteEdge,
  deleteNode,
  mergeNode,
  exportGraph
} from '@/api/graph'
import { createNote, getNote } from '@/api/notes'
import { LABEL_COLORS, GRAPH_LABELS, colorOf, topicColorOf, MASTERY_COLORS, MASTERY_LABELS, masteryColorOf, GAP_COLORS, gapColorOf } from '@/constants/colors'
import { getReviewMastery } from '@/api/review'
import { renderMarkdown } from '@/utils/markdown'
import { masteryText } from '@/utils/mastery'
import { downloadText, timestamp } from '@/utils/download'
import { exportSvgToPng } from '@/utils/export-image'
import { useUiStore } from '@/stores/ui'
import { useAuthStore } from '@/stores/auth'

const ui = useUiStore()
const auth = useAuthStore()
const router = useRouter()

/** 抽屉里的「打开概念页」：把当前选中的节点带到独立页面，读完能顺手开笔记 */
function openConceptPage(name) {
  if (!name) return
  router.push(`/concepts/${encodeURIComponent(name)}`)
}

/** 笔记正文开头常重复一遍标题，就地阅读时去掉，否则一进来先看到两遍同名标题 */
function stripLeadingTitle(content, title) {
  const m = content.match(/^\s*#{1,2}\s+(.+?)\s*\n+/)
  if (!m) return content
  const heading = m[1].trim()
  const pageTitle = (title || '').trim()
  if (pageTitle && (heading === pageTitle || heading.startsWith(pageTitle))) return content.slice(m[0].length)
  return content
}

/**
 * 点「出自笔记」：把这篇笔记的正文拉进右侧面板就地读。
 * 只发一次 GET /notes/{id}，不跳路由 —— 复习到一半点开原文，视线和聚光灯都不丢。
 */
async function openSourceNote(sn) {
  if (!sn || !sn.noteId || drawerNoteLoading.value) return
  drawerNoteLoading.value = true
  try {
    const note = await getNote(sn.noteId)
    drawerNote.value = note || null
  } catch (e) {
    console.error('[graph] 读取笔记失败', e)
    ui.toast('笔记正文加载失败，可点「阅读页打开」', 'error')
  } finally {
    drawerNoteLoading.value = false
  }
}

/** 回到概念视图（面板不关，只是换回上一屏） */
function backToConcept() {
  drawerNote.value = null
}

/** 关闭抽屉：概念、笔记正文、悬停高亮一起清掉，聚光灯保持不变 */
function closeDrawer() {
  selectedNode.value = null
  drawerNote.value = null
  clearHighlight()
}

/** 笔记视图里的「阅读页打开」：需要看右侧小图 / 编辑时再跳整页 */
function openNotePage(id) {
  if (!id) return
  router.push(`/notes/${id}`)
}

const svgRef = ref(null)
/** 当前画出来的节点集合（过滤后），凸包按它们的坐标重算 */
let drawnNodes = []
/** 簇凸包层（与 drawGraph 同生命周期） */
let hullGroupEl = null
/** 最近一次参与聚类布局的簇列表：切换聚焦时要用它重画药丸（不重算布局） */
let lastClusterLabelList = null
// 簇名药丸单独一层，追加在图例/节点之后，保证压在节点上
let clusterLabelEl = null
// 下一次仿真结束是否自动「适配窗口」：切分区/改过滤后内容会撑出边界，固定 1.0 会切边
let fitOnNextEnd = false
/** 当前布局的簇矩形（主题分区用），凸包画簇名时取它 */
let cellById = new Map()
const loading = ref(false)
const errorMsg = ref('')
const graphNotice = ref('')
const selectedNode = ref(null)
/** 抽屉第二视图：点「出自笔记」后就地把正文铺在面板里（null = 回到概念视图） */
const drawerNote = ref(null)
const drawerNoteLoading = ref(false)
const noteBodyHtml = computed(() => renderMarkdown(stripLeadingTitle(drawerNote.value?.content || '', drawerNote.value?.title || '')))

// ==================== 人工纠错状态（#24）====================
/** 当前选中的边：{ source, relation, target }，三要素即后端的边标识 */
const selectedEdge = ref(null)
/** 后端白名单里的关系类型，改类型下拉用 */
const relations = ref([])
/** 改类型的弹窗：{ source, relation, target, newRelation } | null */
const editEdge = ref(null)
/** 合并弹窗：{ keyword, candidates, busy, moved, error } | null；from 取当前抽屉节点 */
const mergePanel = ref(null)

async function loadRelations() {
  try {
    relations.value = await getRelations()
  } catch (e) {
    // 拉不到就先空着：下拉会没有选项，但删除、合并不受影响
    relations.value = []
  }
}

/** 点连线：选中并在底部浮出操作条 */
function selectEdge(link) {
  selectedEdge.value = {
    source: link.source?.name ?? link.source,
    relation: link.relation,
    target: link.target?.name ?? link.target
  }
  selectedNode.value = null
  applyEdgeSelection()
}

/**
 * 选中某条边 —— 这里只告诉统一的视觉出口「现在选的是谁」，不再自己算 stroke。
 *
 * 上一版在这里同时负责「默认态」：取消选中时把连线一律重置成 #aaa，把
 * 「簇内深一点、跨簇浅一点」两档打回一个白底上看不见的灰。原因是样式有两个入口
 * （创建时一处、状态切换时一处），改一处就会出现「初始正确、一交互就回退」。
 */
function applyEdgeSelection() {
  applyVisualState()
}

function clearEdgeSelection() {
  if (!selectedEdge.value) return
  selectedEdge.value = null
  applyEdgeSelection()
}

/** 抽屉里的一行邻居 → 一条边的三要素（方向跟着 nb.outgoing 走） */
function edgeOfNeighbor(nb) {
  const me = selectedNode.value?.name
  return nb.outgoing
      ? { source: me, relation: nb.relation, target: nb.otherName }
      : { source: nb.otherName, relation: nb.relation, target: me }
}

function openEdgeEditor(edge) {
  if (!edge) return
  editEdge.value = { ...edge, newRelation: edge.relation }
}

async function submitEdgeEdit() {
  const form = editEdge.value
  if (!form || !form.newRelation) return
  try {
    await updateEdge(form)
    editEdge.value = null
    selectedEdge.value = null
    selectedNode.value = null
    ui.toast(`已改为 ${form.newRelation}`, 'success')
    await loadOverview()
  } catch (e) {
    ui.toast('改类型失败：' + (e.message || '未知错误'), 'error')
  }
}

async function confirmDeleteEdge(edge) {
  if (!edge) return
  const ok = await ui.confirm({
    title: '删除关系',
    message: `将删除「${edge.source} -[${edge.relation}]→ ${edge.target}」。这只影响图谱，笔记原文不变。`,
    confirmText: '删除',
    danger: true
  })
  if (!ok) return
  try {
    await deleteEdge(edge)
    selectedEdge.value = null
    selectedNode.value = null
    ui.toast('关系已删除', 'success')
    await loadOverview()
  } catch (e) {
    ui.toast('删除失败：' + (e.message || '未知错误'), 'error')
  }
}

async function confirmDeleteNode() {
  const node = selectedNode.value
  if (!node) return
  const ok = await ui.confirm({
    title: '删除实体',
    message: `将删除「${node.name}」及其 ${node.neighbors.length} 条关系。`
        + `重新解析相关笔记会让它再被抽出来。`,
    confirmText: '删除',
    danger: true
  })
  if (!ok) return
  try {
    await deleteNode(node.name)
    selectedNode.value = null
    ui.toast('实体已删除，重新解析笔记会重新抽到它', 'success')
    await loadOverview()
  } catch (e) {
    ui.toast('删除失败：' + (e.message || '未知错误'), 'error')
  }
}

function openMergePanel() {
  if (!selectedNode.value) return
  mergePanel.value = { keyword: '', candidates: [], busy: false, moved: 0 }
}

async function searchMergeCandidates() {
  const panel = mergePanel.value
  if (!panel) return
  const kw = panel.keyword.trim()
  if (!kw) {
    panel.candidates = []
    return
  }
  try {
    const list = await searchNodes(kw, 10)
    // 不能合并到自己
    panel.candidates = (list || []).filter(n => n.name !== selectedNode.value?.name)
  } catch (e) {
    panel.candidates = []
    ui.toast('搜索失败：' + (e.message || '未知错误'), 'error')
  }
}

async function submitMerge(target) {
  const from = selectedNode.value?.name
  if (!from || !target) return
  const ok = await ui.confirm({
    title: '合并实体',
    message: `「${from}」会合并到「${target}」，它的关系会重连到目标上，`
        + `重复的边自动去重，合并后「${from}」不再存在。`,
    confirmText: '合并',
    danger: true
  })
  if (!ok) return
  try {
    const moved = await mergeNode(from, target)
    mergePanel.value = null
    selectedNode.value = null
    ui.toast(`已合并到「${target}」，重连 ${moved} 条关系`, 'success')
    await loadOverview()
  } catch (e) {
    ui.toast('合并失败：' + (e.message || '未知错误'), 'error')
  }
}

async function selectNode(d) {
  // Document 等非实体节点没有 name，按 name 查详情只会拿到 404
  if (!d || !d.name) {
    ui.toast('该节点不是实体，没有详情可查', 'warning')
    return
  }
  clearEdgeSelection()
  // 换节点时回到概念视图：否则会看到新概念的头衔配上一篇旧笔记的正文
  drawerNote.value = null
  try {
    selectedNode.value = await getNodeDetail(d.name)
  } catch (e) {
    selectedNode.value = null
    ui.toast('节点详情加载失败：' + (e.message || '未知错误'), 'error')
  }
}

async function expandNode(d) {
  if (!d || !d.name) {
    ui.toast('该节点不是实体，无法展开', 'warning')
    return
  }
  loading.value = true
  try {
    const data = await getSubgraph(d.name, 2)
    // 子图为空时不要重画：否则会清空已有画布，
    // 结果就是"双击一下，整张图没了"
    if (!data || !data.nodes || data.nodes.length === 0) {
      ui.toast(`「${d.name}」暂无关联实体`, 'info')
      return
    }
    // 增量合并，而不是用子图替换整张图 —— 否则双击后其它节点全消失
    const { addedNodes, addedEdges } = mergeSubgraph(data, d)
    if (addedNodes === 0 && addedEdges === 0) {
      ui.toast(`「${d.name}」的邻居已经都在图上了`, 'info')
    } else {
      ui.toast(`已展开「${d.name}」：新增 ${addedNodes} 个实体、${addedEdges} 条关系`, 'success')
    }
  } catch (e) {
    ui.toast('加载子图失败：' + (e.message || '未知错误'), 'error')
  } finally {
    loading.value = false
  }
}

const keyword = ref('')

async function handleSearch() {
  if (!keyword.value.trim()) return
  try {
    const results = await searchNodes(keyword.value.trim())
    if (results.length === 0) {
      ui.toast('没找到相关知识点', 'warning')
      return
    }
    if (results.length > 1) {
      ui.toast(`找到 ${results.length} 个相关知识点，先展示「${results[0].name}」`, 'info')
    }
    await expandNode({ name: results[0].name })
  } catch (e) {
    ui.toast('搜索失败：' + (e.message || '未知错误'), 'error')
  }
}

const showCreateDialog = ref(false)
const creating = ref(false)
const newNote = ref({ title: '', content: '' })

/** 新建笔记：写库即返回，解析由后台队列接手，这里只看图谱什么时候长出节点 */
async function createNoteAndQueue() {
  if (!newNote.value.title.trim() || !newNote.value.content.trim()) {
    ui.toast('标题和正文都要填', 'warning')
    return
  }
  creating.value = true
  try {
    await createNote({
      title: newNote.value.title,
      content: newNote.value.content
    })
    showCreateDialog.value = false
    newNote.value = { title: '', content: '' }
    ui.toast('已创建，后台正在解析（约 10~30 秒），解析完节点会自己出现', 'success', 6000)
  } catch (e) {
    ui.toast('失败：' + (e.message || '未知错误'), 'error')
    return
  } finally {
    creating.value = false
  }
  // 队列是异步的：先等 6 秒再拉一次，没出来就再试两次，避免用户以为没反应
  for (let i = 0; i < 3; i++) {
    await new Promise(r => setTimeout(r, i === 0 ? 6000 : 8000))
    await loadOverview()
  }
}

let simulation = null
let resizeObserver = null
/** zoom 行为与 svg 选择集：给右下角的「放大/缩小/复位」按钮复用，避免第二次 d3.select */
let zoomBehavior = null
// 画布尺寸的上一帧值：抽屉开关会让 <svg> 变窄/变宽，用它区分「窗口真的变了」和「自己人动了布局」
let lastCanvasW = 0
let lastCanvasH = 0
let zoomTarget = null

// 被隐藏的标签集合（点击图例切换）
const hiddenLabels = ref(new Set())

// ==================== 着色模式：类型 / 主题 / 掌握度 ====================
/**
 * 'label' = 按实体类型（默认）；'topic' = 按聚簇主题；'mastery' = 按答题记录。
 *
 * 掌握度原本只在统计页上有一张图，和图谱是两套东西：用户看见「Harness 薄弱」还得自己
 * 回图谱里找 Harness。放到同一张图上之后，「哪一块没吃透」才和「它连着谁」在同一个视野里。
 */
const colorMode = ref('label')
/** 概念名 → 主题 id，切到主题模式时才拉一次 */
let topicAssignments = null
/** 主题 id → { id, name, size, ... }，画簇名用 */
let topicMeta = null
/** 概念名 → 掌握度记录（{ name, total, correct, rate, level }），切到掌握度模式时才拉一次 */
let masteryByName = null
/** 掌握度汇总（已测/总数），给工具栏提示与图例用 */
const masterySummary = ref(null)

// ==================== 布局降噪：最小度数过滤 + 主题分区 ====================
/** 只画度数 ≥ minDegree 的节点（0 = 全部）。集合连边太多时，先砍叶子再看结构 */
const minDegree = ref(3)
/** 进「缺口」模式前的最小度数：离开时要还回去，见 setColorMode */
let minDegreeBeforeGap = null
/** 进聚光灯前的最小度数：聚光灯可能临时放开过滤让邻居显形，退出时也要还回去 */
let minDegreeBeforeSpotlight = null
/** 主题分区布局：同簇节点被拉向同一锚点，簇之间用凸包圈出来 */
const clusterLayout = ref(false)

/** topicMeta 是模块级普通对象（不算响应式），用一个版本号驱动筛选条重算 */
const topicVersion = ref(0)

/** 当前聚焦的主题（null = 全部）；聚焦时其余簇压暗，用来单看一块 */
const focusedTopic = ref(null)

/** 筛选条上的主题：按规模取前 12 个 */
const focusChips = computed(() => {
  topicVersion.value // 依赖：loadTopics 完成后要重算
  if (!topicMeta) return []
  return [...topicMeta.values()]
      .sort((a, b) => (b.size || 0) - (a.size || 0))
      .slice(0, 12)
})

function colorOfTopic(id) {
  return topicColorOf(id)
}

function setFocusTopic(id) {
  focusedTopic.value = focusedTopic.value === id ? null : id
  applyLabelFilter()
  paintHulls()
  if (lastClusterLabelList) paintClusterLabels(lastClusterLabelList)
}

/** 拉一次聚簇归属：主题着色与「主题分区布局」共用（409/411 个概念有归属，少数未归类为 -1） */
async function loadTopics() {
  if (topicAssignments) return true
  try {
    const data = await getTopics()
    topicAssignments = data.assignments || {}
    topicMeta = new Map((data.topics || []).map(tp => [tp.id, tp]))
  topicVersion.value++
    return true
  } catch (e) {
    ui.toast('加载主题失败：' + (e.message || '未知错误'), 'error')
    return false
  }
}

async function setColorMode(mode) {
  if (colorMode.value === mode) return
  if (mode === 'topic' && !(await loadTopics())) return
  if (mode === 'mastery' && !masteryByName) {
    try {
      const data = await getReviewMastery()
      masteryByName = new Map()
      for (const item of data.testedConcepts || []) {
        masteryByName.set(item.name, item)
      }
      masterySummary.value = data
    } catch (e) {
      ui.toast('加载掌握度失败：' + (e.message || '未知错误'), 'error')
      return
    }
  }
  // 缺口模式要看的就是低度数节点，而默认过滤是「度数 ≥ 3」——不先卸掉过滤，
  // 点开缺口模式会得到一张「一个缺口都没有」的图。
  // 离开时必须把它还回去：否则切回「类型」后 200 多个低度数节点全冒出来，
  // 看起来像「凭空多了一堆不明节点」（缺陷 P-04），而且过滤变了要重画、布局也跟着变。
  if (mode === 'gap') {
    if (minDegree.value !== 0) {
      minDegreeBeforeGap = minDegree.value
      minDegree.value = 0
      colorMode.value = mode
      redrawByFilter()
      return
    }
  } else if (colorMode.value === 'gap' && minDegreeBeforeGap != null && minDegree.value === 0) {
    // 只在用户没有在缺口模式里手动改过过滤时才恢复，改过就尊重他的选择
    minDegree.value = minDegreeBeforeGap
    minDegreeBeforeGap = null
    colorMode.value = mode
    redrawByFilter()
    return
  }
  colorMode.value = mode
  applyNodeColors()
  // 掌握度模式要压暗未测节点，这一步在 applyLabelFilter 里，必须一起刷
  applyLabelFilter()
}

/** 节点填充色：主题模式看 assignments，掌握度模式看答题记录，其余按实体类型 */
function nodeFill(d) {
  if (colorMode.value === 'topic') {
    const topicId = topicAssignments?.[d.name]
    return topicColorOf(topicId == null ? -1 : topicId)
  }
  if (colorMode.value === 'mastery') {
    return masteryColorOf(masteryByName?.get(d.name)?.level)
  }
  if (colorMode.value === 'gap') {
    return gapColorOf(d.degree)
  }
  return colorOf(d.label)
}

/** 当前节点在掌握度模式下的记录（没测过返回 null） */
function masteryOf(name) {
  return masteryByName?.get(name) || null
}

/** 去练这一块：带上概念名跳自测页，出题会聚焦到它的邻域 */
function orderReview(name) {
  // 顺序由后端按图的前置关系算：目标排最后，越远的前置越靠前
  router.push({ path: '/review', query: { target: name } })
}

function practiceConcept(name) {
  // 严格单概念复习：只考这一个概念，素材不足就少出题，不拿邻居凑数
  router.push({ path: '/review', query: { concept: name } })
}

/** 顶部提示：三种模式各说各的，缺口模式要顺带告诉用户「已临时显示全部节点」 */
const hintText = computed(() => {
  if (colorMode.value === 'mastery') {
    return `颜色 = 掌握度 · 已测 ${masterySummary?.testedCount ?? 0} / ${masterySummary?.conceptCount ?? 0} 个概念 · 灰 = 还没考过`
  }
  if (colorMode.value === 'gap') {
    const low = graphNodes.filter(n => (n.degree || 0) <= 2).length
    return `颜色 = 缺口 · 孤立/单线 ${low} 个（已临时显示全部节点）· 点红黄节点看它只连了谁`
  }
  return '单击查看详情 · 双击展开邻居 · 点连线可纠错 · 滚轮缩放'
})

/** 从画布上取度数：抽屉里的详情接口不带 degree，图上这份才有 */
function degreeOf(name) {
  const n = graphNodes.find(x => x.name === name)
  return n ? (n.degree || 0) : null
}

/** 「问它」：带着概念名跳问答页，那边会开新对话直接提问 */
function askAbout(name) {
  router.push({ path: '/chat', query: { q: `「${name}」是什么？它在我的笔记里和哪些概念相关？` } })
}

// applyNodeColors 已并入 applyVisualState（见下）：颜色、透明度、半径、选中态、悬停态
// 现在只有一个出口，否则每加一个视觉维度就要在四处各改一遍。

/** 图例点击：隐藏/显示某类实体 */
function toggleLabel(label) {
  if (hiddenLabels.value.has(label)) {
    hiddenLabels.value.delete(label)
  } else {
    hiddenLabels.value.add(label)
  }
  // 触发响应式更新（Set 原地修改不会触发，需整体替换）
  hiddenLabels.value = new Set(hiddenLabels.value)
  applyLabelFilter()
}

/** 判断节点当前是否可见（未隐藏标签） */
function isNodeVisible(d) {
  return !hiddenLabels.value.has(d.label)
}

/**
 * 是否显示文字标签 —— 跟着缩放层级走。
 *
 * 300 多个节点全部画名字会互相压住，只剩一团灰；但固定阈值（原来一律度数 ≥4）在
 * 放大后又会显得「怎么这么空」。所以按当前缩放比例给三档：
 *   k < 1.4  → 只留枢纽（度数 ≥4）
 *   k < 2.4  → 放宽到度数 ≥3
 *   其余     → 度数 ≥2（放大后空间够，次要概念也该有名字）
 * 悬停时 highlightNeighbors 会点亮整片邻居，不受这个阈值限制。
 */
/** 固定种子：同一份数据每次打开都得同一张图，截图可对比、演示时位置可复述 */
const LAYOUT_SEED = 20261208

/** mulberry32：小而稳的 32 位 PRNG（d3 的 jiggle 需要 randomSource） */
function mulberry32(seed) {
  let a = seed >>> 0
  return function () {
    a = (a + 0x6D2B79F5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

let currentZoomK = 1

/**
 * 固定度数阈值（≥5）在 133 个点的大簇里仍然印出几十个名字，中心区照旧糊。
 * 所以再叠一层「全局配额」：默认视图最多约 20% 的节点带标签，按度数从高到低取，
 * 取到配额那一名的度数就是这一档的下限；放大后再放宽。
 */
let hubLabelThreshold = 5

function recountLabelQuota() {
  const degrees = graphNodes.map(n => n.degree || 0).sort((a, b) => b - a)
  const quota = Math.max(18, Math.round(graphNodes.length * 0.12))
  hubLabelThreshold = degrees.length ? Math.max(3, degrees[Math.min(quota, degrees.length - 1)]) : 5
}

function labelThreshold() {
  if (currentZoomK < 1.4) return hubLabelThreshold
  if (currentZoomK < 2.4) return Math.max(2, hubLabelThreshold - 2)
  return 2
}

function isLabelNode(d) {
  return (d.degree || 0) >= labelThreshold()
}

/** 缩放跨过阈值时重刷标签，用 rAF 合并同一帧内的连续滚轮事件 */
let labelTickPending = false
function refreshLabelsOnZoom() {
  if (labelTickPending) return
  labelTickPending = true
  requestAnimationFrame(() => {
    labelTickPending = false
    if (!svgRef.value) return
    if (svgRef.value) applyLabelFilter()
  })
}

// ---------- 统一视觉出口 ----------
// 节点透明度由四个维度相乘：掌握度（未测压暗）、缺口（连接充分压暗）、主题聚焦（簇外压暗）、
// 悬停邻居（非邻居压暗），后面还要叠「聚光灯」一档。这些以前散在
// applyLabelFilter / applyNodeColors / highlightNeighbors / applyEdgeSelection 四处各写一遍，
// 每加一个维度就要改四遍，漏一处就是「初始正确、一交互就回退」。
/** 掌握度：没考过的节点压暗（411 个概念只测过 10 个，不压暗就看不出重点是哪儿） */
function masteryFade(d) { return colorMode.value === 'mastery' && !masteryOf(d.name) ? 0.6 : 1 }
/** 缺口：只让「孤立/单线」的节点保持正常亮度，连接充分的压暗 */
function gapFade(d) { return colorMode.value !== 'gap' || (d.degree || 0) <= 2 ? 1 : 0.35 }
/** 主题聚焦：簇外压到 0.12、标签直接隐藏 */
function focusFade(d) { return focusedTopic.value == null || clusterOf(d) === focusedTopic.value ? 1 : 0.12 }

// ==================== 聚光灯：三档视野 ====================
/**
 * 0 = 全图；1 = 本主题（一个簇）；2 = 纵列（目标 + 前置 / 后继）；3 = 单节点（+ 一跳邻居）。
 *
 * 聚光灯不是「最小度数过滤」的替代，它回答的是另一个问题：过滤回答「谁重要」，
 * 聚光灯回答「我现在在讲哪一块」。演示时从全图收进一块、再收进一条链，
 * 是同一个动作的三档，不用换页面，也不用再造第二张图。
 */
const spotlightTier = ref(0)
const spotlightName = ref('')
const railRef = ref(null)
/** 光里的节点数（Set 本身不是响应式，单独记一个数字给状态条用） */
const spotlightSize = ref(0)
/** 允许保持亮度的节点名；null = 全部正常 */
let spotlightSet = null

/**
 * 纵列面板：画布只排「一层」，更深的层不折叠、也不铺到画布上，
 * 而是单独列在右侧面板里（可点、可换排序）——折叠会让人以为「下面没有了」，
 * 铺在画布上又会把「一次走一步」变回「一次看一整片」。
 */
const columnState = ref(null)
const panelSort = ref('degree')
const PANEL_SORTS = [
  { key: 'degree', label: '度数' },
  { key: 'name', label: '名字' },
  { key: 'mastery', label: '掌握度' }
]
/**
 * 走廊里「已经走过」的条目：走一步它自己沉下去，下一步自然浮上来。
 *
 * 存在 localStorage 里、按用户名隔离——以前只存在内存里，刷新或重进图谱就全丢，
 * 用户会看到「刚走过的又排在前面」，等于每次都要从头再走一遍。
 */
const VISITED_KEY_PREFIX = 'kg:rail-visited:'
const railVisited = ref(loadVisited())

function visitedKey() {
  return VISITED_KEY_PREFIX + (auth.username || 'anon')
}

function loadVisited() {
  try {
    const raw = JSON.parse(localStorage.getItem(visitedKey()) || '{}')
    return new Set(Object.keys(raw || {}))
  } catch {
    return new Set()
  }
}

/** 存「名字 → 时间」，时间先留着：以后要做「看过多久之后又该复习」的过期 */
function saveVisited(set) {
  try {
    const obj = {}
    for (const name of set) obj[name] = Date.now()
    localStorage.setItem(visitedKey(), JSON.stringify(obj))
  } catch {
    // 隐私模式 / 配额满：退化成「本会话内存」，不影响功能
  }
}

/** 清空已看：走廊回到「全员按档位排」的初始状态 */
function clearRailVisited() {
  railVisited.value = new Set()
  saveVisited(railVisited.value)
}

function inSpotlight(d) { return spotlightSet == null || spotlightSet.has(d.name) }
function spotlightFade(d) { return inSpotlight(d) ? 1 : 0.04 }

/** 连线：两端都在光里才亮；只有一端在时压到 0.08（桥线还看得出方向，但不抢视线） */
function linkSpotFade(l) {
  if (!spotlightSet) return 1
  const s = l.source?.name ?? idToName.get(l.source)
  const t = l.target?.name ?? idToName.get(l.target)
  return spotlightSet.has(s) && spotlightSet.has(t) ? 1 : 0.08
}

/** 数据换了一批（重画 / 下钻）后，优先级走廊要跟着重算 */
const graphVersion = ref(0)

/** 进纵列时节点被 fx/fy 钉死，退出必须放开，否则再也不能拖动、布局也不再自适应 */
function unfreezeAll() {
  for (const n of graphNodes) { n.fx = null; n.fy = null }
  simulation?.alpha(0.5).restart()
}

function clearSpotlight() {
  if (spotlightTier.value === 0) return
  spotlightTier.value = 0
  spotlightName.value = ''
  spotlightSet = null
  spotlightSize.value = 0
  columnState.value = null
  unfreezeAll()
  // 聚光灯放开过的度数过滤要还原，否则退出后凭空多出两百多个节点
  // （和缺口模式那个 P-04 是同一个坑：临时改过过滤就得负责改回来）
  if (minDegreeBeforeSpotlight != null && minDegree.value === 0) {
    minDegree.value = minDegreeBeforeSpotlight
    minDegreeBeforeSpotlight = null
    drawGraph({ resetView: false })
  }
  applyVisualState()
  if (clusterLayout.value) paintHulls()
}

/** 两张按关系类型算的邻接表：out = 「我依赖谁」，inc = 「谁依赖我」 */
function typedAdjacency() {
  const out = new Map()
  const inc = new Map()
  // 端点可能解析不出名字：概览只返回度数最高的 300 个节点，指向「没画出来的概念」的边
  // 其 source/target 还是 Neo4j 的 elementId。这类边直接跳过，否则两跳列表里会冒出 UUID
  const nm = v => {
    if (v && typeof v === 'object') return v.name || null
    return idToName.get(v) ?? null
  }
  for (const l of graphLinks) {
    if (!TYPED_RELATIONS.has(l.relation)) continue
    const s = nm(l.source)
    const t = nm(l.target)
    if (!s || !t) continue
    if (!out.has(s)) out.set(s, new Set())
    out.get(s).add(t)
    if (!inc.has(t)) inc.set(t, new Set())
    inc.get(t).add(s)
  }
  return { out, inc }
}

/** 从 start 沿 map 走 depth 层，返回逐层的名字（不含 start，不重复） */
function walkLevels(start, map, depth) {
  const seen = new Set()
  const rows = []
  let frontier = [start]
  for (let d = 0; d < depth; d++) {
    const next = []
    for (const cur of frontier) {
      for (const nb of map.get(cur) || []) {
        if (nb === start || seen.has(nb)) continue
        seen.add(nb)
        next.push(nb)
      }
    }
    if (!next.length) break
    rows.push(next)
    frontier = next
  }
  return rows
}

/** 档 1：一个主题（簇）。复用主题聚簇的 assignments，不再算第二套分组 */
async function spotlightTopic(id, name) {
  if (id == null || id === -1) {
    ui.toast('这个概念没有归入任何主题（未归类），先看它的单节点视图', 'warning')
    return
  }
  if (!(await loadTopics())) return
  const names = new Set(
      Object.entries(topicAssignments || {}).filter(([, v]) => v === id).map(([k]) => k)
  )
  if (!names.size) {
    ui.toast('这个主题还没有概念', 'warning')
    return
  }
  spotlightTier.value = 1
  spotlightName.value = name || topicMeta?.get(id)?.name || '主题'
  spotlightSet = names
  spotlightSize.value = names.size
  applyVisualState()
  // 一簇 133 个点在原布局里是散在四周的，不拉近就等于「什么都没突出」
  nextTick(() => fitNodeSet(graphNodes.filter(n => names.has(n.name)), 80, 0.8))
  if (clusterLayout.value) paintHulls()
}

/**
 * 档 2/3：目标 + 前置（沿 out 出边）在上、后继（沿 inc 入边）在下，竖排成一条「纵列」。
 * 档 3 只留一跳邻居，用来看「这一个点到底连着谁」。
 *
 * 档 2 刻意只把「直接一层」排到画布上（每侧最多 5 个），两跳及超出的部分进右侧面板：
 * 画布表达「这一步」，面板表达「再往下还有多深」，两者不挤在同一张图上。
 */
function spotlightAround(name, tier = 2) {
  const self = graphNodes.find(n => n.name === name)
  if (!self) {
    ui.toast('这个节点当前没画出来，先点「显示全图」', 'warning')
    return
  }
  const { out, inc } = typedAdjacency()
  const CAP = 5
  let up = []
  let down = []
  let farUp = []
  let farDown = []
  if (tier === 2) {
    const upRows = walkLevels(name, out, 2)
    const downRows = walkLevels(name, inc, 2)
    const up1 = upRows[0] || []
    const up2 = (upRows[1] || []).filter(n => !up1.includes(n))
    const upAll = [...up1, ...up2]
    // 两个方向都有边的概念（如 MCP 与 Harness 同时有 USED_IN / DEPENDS_ON）只放上游，
    // 否则同一个名字会在「更远的上游」「更远的下游」各出现一次
    const down1 = (downRows[0] || []).filter(n => !upAll.includes(n))
    const down2 = (downRows[1] || []).filter(n => !upAll.includes(n) && !down1.includes(n))
    up = up1.slice(0, CAP)
    down = down1.slice(0, CAP)
    // 超出 5 个的「这一层剩余」与「第二层」都进面板，不丢信息也不堵画布
    farUp = [...up1.slice(CAP), ...up2]
    farDown = [...down1.slice(CAP), ...down2]
  }
  const names = new Set([name, ...up, ...down])
  if (tier === 3) {
    for (const nb of out.get(name) || []) names.add(nb)
    for (const nb of inc.get(name) || []) names.add(nb)
  }

  // 目标的一跳邻居可能因为「度数 ≥ 3」根本没画出来；聚光灯要先保证人在画布上
  const onCanvas = new Set(drawnNodes.map(n => n.name))
  if ([...names].some(n => !onCanvas.has(n)) && minDegree.value !== 0) {
    minDegreeBeforeSpotlight = minDegree.value
    minDegree.value = 0
    drawGraph({ resetView: false })
  }

  spotlightTier.value = tier
  spotlightName.value = name
  spotlightSet = names
  spotlightSize.value = names.size
  columnState.value = tier === 2
    ? { name, up, down, farUp, farDown }
    : null
  if (tier === 2 && (up.length || down.length)) {
    // 纵列排好后再推镜头，两段动作同时发生（点往列里滑、相机同时拉近），
    // 时间设成和坐标过渡一样的 460ms，否则会出现「点先到位、镜头后追」的二段感
    nextTick(() => arrangeColumn(name, [up], [down]))
  }
  applyVisualState()
  // 档 3 只剩目标与一跳邻居，视口不拉近的话画面大半是空的
  if (tier === 3) nextTick(() => fitNodeSet(graphNodes.filter(n => names.has(n.name)), 90, 0.9))
  // 档 2 也推一次：纵列按「画布中央」算，但相机可能在别处，不推就只看到列的一半
  if (tier === 2) nextTick(() => fitNodeSet(graphNodes.filter(n => names.has(n.name)), 84, 0.85, 460))
}

/** 纵列排布：前置在上、目标居中、后继在下，同层横向摊开，全部 fx/fy 钉住 */
function arrangeColumn(name, up, down) {
  const el = svgRef.value
  if (!el) return
  const box = el.getBoundingClientRect()
  // 抽屉是 flex 子项，画布本身已经变窄（el.clientWidth 就是剩下的那块）；
  // 只剩「走廊」是浮层，要从左边让开，否则第一层的名字会被它压住
  const railEl = document.querySelector('.rail')
  const insL = railEl ? Math.max(48, railEl.getBoundingClientRect().right - box.left + 16) : 48
  // 右侧留出 110 给节点名（名字一律画在圆点右边，不留就会在抽屉边缘被截断）
  const avail = Math.max(240, box.width - insL - 150)
  const cx = insL + avail / 2
  const cy = box.height / 2
  const rowH = 92
  const place = (rows, sign) => {
    rows.forEach((row, depth) => {
      const y = cy + sign * rowH * (depth + 1)
      // 同层按名字排序：同一份数据两次排出来必须一模一样，否则演示时「刚才那个在右边」说不出口
      const sorted = [...row].sort((a, b) => a.localeCompare(b, 'zh'))
      // 抽屉占掉小半屏后画布只剩 ~760：一行 7 个点按单行排必然压字。
      // 一行放几个，取决于「这一层最长的名字有多宽」（中文按 13px/字估），
      // 只按节点数交错，会在长名字那层出现「文字压住下一个圆点」
      const laneNeed = Math.max(...sorted.map(n => n.length * 13)) + 20
      const perLane = Math.max(1, Math.floor(Math.max(220, avail - 40) / laneNeed))
      const lanes = Math.max(1, Math.min(3, Math.ceil(sorted.length / perLane)))
      const staggered = lanes > 1
      const spacing = Math.min(112, (avail - 90) / Math.max(1, Math.ceil(sorted.length / lanes) - 1))
      const laneGap = lanes >= 3 ? 34 : 44
      sorted.forEach((n, i) => {
        const node = graphNodes.find(x => x.name === n)
        if (!node) return
        const lane = staggered ? i % lanes : 0
        const idx = staggered ? Math.floor(i / lanes) : i
        const count = staggered ? Math.ceil((sorted.length - lane) / lanes) : sorted.length
        const x = cx + (idx - (count - 1) / 2) * spacing
        const yy = y + lane * laneGap
        // 这里算出来的是「屏幕」坐标：打开抽屉时画布变窄，ResizeObserver 会把相机往左平一半，
        // 直接把屏幕坐标当图坐标用，整列会贴到画布左缘（实测偏 -340px）
        const t = d3.zoomTransform(svgRef.value)
        const gx = (x - t.x) / t.k
        const gy = (yy - t.y) / t.k
        node.fx = gx
        node.fy = gy
        node.x = gx
        node.y = gy
      })
    })
  }
  place(up, -1)
  place(down, 1)
  const target = graphNodes.find(n => n.name === name)
  if (target) {
    // cx/cy 是屏幕坐标，和上面 place() 一样要换算回图坐标；
    // 不换算的话，相机不在原点时目标会被钉到画面外（缩放后尤其明显）
    const t = d3.zoomTransform(svgRef.value)
    const gx = (cx - t.x) / t.k
    const gy = (cy - t.y) / t.k
    target.fx = gx
    target.fy = gy
    target.x = gx
    target.y = gy
  }
  // 直接停仿真、自己把坐标写进 DOM。交给 tick 不行：重画后那次 normalizeLayout
  // 会按 bbox 重新压缩所有坐标，刚排好的纵列会被重新压成一团（第一版就是这么没的）
  simulation?.stop()
  settled = true
  // 从「当前散落的位置」滑到纵列，而不是瞬移过去：读者要看清「是这几个点挪过去了」。
  // 刚重画完的画布还没有 cx/cy（首个 tick 是异步的），那时没有起点可比，直接落位
  if (!morphToColumn()) applyPositionsNow()
  // 目标脉冲：告诉眼睛「从这一颗开始看」
  pulseTarget(target)
}

/**
 * 把节点从当前位置 d3 过渡到它们的新坐标（arrangeColumn 刚钉好的 fx/fy）。
 *
 * 为什么不用 tick：纵列是人工指定坐标，一旦让 tick 跑，normalizeLayout 会按 bbox
 * 重新压一遍，列就散了。所以「位移」这件事只能由 d3 的 attr 过渡来做：
 * 起点是 DOM 上此刻的 cx/cy，终点是 node.x/node.y（applyPositionsNow 写的同一批值）。
 */
function morphToColumn() {
  if (!svgRef.value) return false
  const svg = d3.select(svgRef.value)
  const circles = svg.selectAll('circle.node')
  // 刚重画完的画布还没写 cx（tick 是异步的）：没有起点，过渡会从 0,0 飞出来
  if (circles.empty() || circles.attr('cx') == null) return false
  const DUR = 460
  const ease = d3.easeCubicInOut
  // 半路被打断（抽屉开合、再次点别的行）时把终点补齐：
  // 过渡被 interrupt 会停在中间值，节点对象上的 x/y 却已经是终点，不止一次就永久错位
  const settle = () => applyPositionsNow()

  const ends = new Map(drawnNodes.map(n => [n.name, { x: n.x, y: n.y }]))
  circles
      .interrupt('column')
      .transition('column')
      .duration(DUR)
      .ease(ease)
      .attr('cx', d => ends.get(d.name)?.x ?? d.x)
      .attr('cy', d => ends.get(d.name)?.y ?? d.y)
      .on('end interrupt', settle)

  svg.selectAll('text.nl')
      .interrupt('column')
      .transition('column')
      .duration(DUR)
      .ease(ease)
      .attr('x', d => ends.get(d.name)?.x ?? d.x)
      .attr('y', d => ends.get(d.name)?.y ?? d.y)
      // 明暗交给 CSS 过渡（见 <style> 里的 circle.node / text.nl）：
      // d3 与 CSS 各管一半属性，互不打断——两个都动 opacity 会互相覆盖成闪烁

  // 线的端点要跟着两端的点走。line 的过渡起点是此刻的 DOM 属性，
  // 终点用 linkEndPoint 再算一次（箭头要收在圆边上）
  svg.selectAll('g > line')
      .interrupt('column')
      .transition('column')
      .duration(DUR)
      .ease(ease)
      .attr('x1', d => d.source.x)
      .attr('y1', d => d.source.y)
      .attr('x2', d => linkEndPoint(d).x)
      .attr('y2', d => linkEndPoint(d).y)

  return true
}

/**
 * 目标节点的脉冲环：在 zoom 层里插两圈 diverging 的圆，900ms 后自己删掉。
 *
 * 不改节点自身的 r：r 是 nodeRadius 算出来的，改它会被 applyPositionsNow
 * 下次刷回原值，动画半路「停住」；而且 r 参与 collide 力，动它会扰乱布局。
 */
let pulseTimer = null
function pulseTarget(node) {
  const layer = d3.select(svgRef.value).select('g.zoom-layer')
  if (!layer.size() || !node || node.x == null) return
  // 连点时旧环可能还没走完：先清干净，避免画布上叠着三四圈
  if (pulseTimer) clearTimeout(pulseTimer)
  layer.selectAll('circle.pulse-ring').interrupt().remove()
  for (let i = 0; i < 2; i++) {
    layer.append('circle')
        .attr('class', 'pulse-ring')
        .attr('cx', node.x)
        .attr('cy', node.y)
        .attr('r', nodeRadius(node) + 2)
        .attr('fill', 'none')
        .attr('stroke', '#3268a8')
        .attr('stroke-width', 2)
        .attr('pointer-events', 'none')
        .style('opacity', 0)
        .transition()
        .delay(i * 180)
        .duration(700)
        .ease(d3.easeCubicOut)
        .attrTween('r', function (d, idx, a) {
          const self = this
          const interpolateR = d3.interpolate(a, nodeRadius(node) + 34)
          return t => {
            // 每帧重读 node.x/y：坐标过渡期间点还在动，环不跟就会脱靶
            d3.select(self).attr('cx', node.x).attr('cy', node.y)
            return interpolateR(t)
          }
        })
        .style('opacity', 0.75)
        .transition()
        .duration(260)
        .style('opacity', 0)
        .remove()
  }
  pulseTimer = setTimeout(() => {
    layer.selectAll('circle.pulse-ring').remove()
    pulseTimer = null
  }, 1300)
}

/*
 * 状态序 WEAK → SHAKY → PROBING → UNTESTED；已掌握的直接不进队列。
 * 空账号（全未测）时自动退化成「桥多的先测」——这正是冷启动该问的第一个问题：
 * 「哪一块答对答错都能说明一片」。
 *
 * 这里返回的是「一名一行」的原始候选池；走廊真正显示的行由 priorityQueue 在它之上
 * 折叠同族下位节点得到（见 isaParentOf / isaChildrenOf）。分两步是为了避免 priorityQueue 自引用成环。
 */
const priorityRows = computed(() => {
  graphVersion.value
  topicVersion.value
  masterySummary.value
  const clusterIdOf = n => {
    const id = topicAssignments?.[n]
    return id == null ? -1 : id
  }
  const cross = new Map()
  for (const node of graphNodes) {
    const own = clusterIdOf(node.name)
    const set = new Set()
    for (const l of graphLinks) {
      const s = l.source?.name ?? idToName.get(l.source) ?? l.source
      const t = l.target?.name ?? idToName.get(l.target) ?? l.target
      const other = s === node.name ? t : t === node.name ? s : null
      if (!other) continue
      const id = clusterIdOf(other)
      if (id !== -1 && id !== own) set.add(id)
    }
    cross.set(node.name, set.size)
  }

  return graphNodes
      .map(n => {
        const m = masteryOf(n.name)
        return {
          name: n.name,
          level: m ? m.level : 'UNTESTED',
          degree: n.degree || 0,
          cross: cross.get(n.name) || 0,
          rate: m?.rate ?? null,
          total: m?.total ?? 0
        }
      })
      .filter(r => r.level !== 'MASTERED')
      .sort(prioritySort)
})

/**
 * 走廊的排序规则，折叠前后共用一份：折叠会把「一族里最该补的那条」的百分比提到父行上，
 * 排序必须跟着换，否则父行还按自己的高百分比沉在下面，弱的下位就被藏起来看不见了。
 */
function prioritySort(a, b) {
  return railPercent(a) - railPercent(b)
      // 同一个百分比，样本多的排前面：0% 里「测过 3 题全错」比「一题没测」更该先补；
      // 100% 里「5 题全对」比「蒙对 1 题」更可信
      || (b.total || 0) - (a.total || 0)
      // 本会话看过的沉到同档末尾：走一步，下一步自己浮上来。
      // 展开成 300 行时不做这件事——点第 150 行会把它甩到第 296 行，用户当场丢失位置。
      || (railStableOrder() ? 0 : (railVisited.value.has(a.name) ? 1 : 0) - (railVisited.value.has(b.name) ? 1 : 0))
      || b.cross - a.cross
      || b.degree - a.degree
      || a.name.localeCompare(b.name, 'zh')
}

/*
 * ==================== 折叠：被 IS_A 收进某个概念的节点不再单独占一行 ====================
 *
 * 「球菌 / 杆菌 / 螺旋菌 / 弧菌」在图里本来就各挂一条 IS_A 指向「细菌」，
 * 平铺时却是四行，读起来像四件不同的事，复习起来也是同一块内容问四遍。
 * 折叠之后「细菌 1 行 · 含 4 个下位」，点开才展开——行数从 117 条降到 92 条（test2 实测）。
 *
 * 三条约束，每条都对着一个具体的坏结果：
 * 1. 只在同一个主题里折。跨主题折会把「细菌的形态」这一类的成员全收进 0 号簇的「原核生物」，
 *    那一类会整类变空、从大类页直接消失（实测正是如此）。
 * 2. 上位自己已掌握/不在队列时不折。上位不出现在走廊里，下位再被藏起来就彻底没入口了。
 * 3. 折叠只影响「谁占一行」，不影响可达性：父行右侧的「含 N」点开就是这几个下位，
 *    一个不少，也一个不漏。所以这不是删数据，是排版。
 */
const ISA_RELATION = 'IS_A'
/** true = 折叠（默认）；false = 一名一行。偏好存本机，按用户名隔离，和「已看」同一套做法 */
const RAIL_FOLD_KEY = 'kg:rail-isa-fold:'
const railFold = ref(loadRailFold())

function railFoldKey() {
  return RAIL_FOLD_KEY + (auth.username || 'anon')
}

function loadRailFold() {
  try {
    // 没存过就走折叠：117 行的第一眼体验就是这个功能要解决的问题
    return localStorage.getItem(railFoldKey()) !== '0'
  } catch {
    return true
  }
}

function toggleRailFold() {
  railFold.value = !railFold.value
  try {
    localStorage.setItem(railFoldKey(), railFold.value ? '1' : '0')
  } catch {
    // 隐私模式：只在本会话生效
  }
}

function endName(v) {
  if (v && typeof v === 'object') return v.name || null
  return allNodesById.value.get(v) ?? idToName.get(v) ?? null
}

/**
 * 全部节点的 id → 名字，与「画不画」无关。
 *
 * 不能用模块级 idToName：那张表在 drawGraph 里按**过滤后**的节点建（默认度数 ≥ 3，只有 37 条），
 * 而 graphLinks 里 155 条边的端点都是 Neo4j elementId。拿 37 条的表去解析「球菌 IS_A 细菌」这种
 * 两端都低于阈值的边，两端都查不到名字、整条边被丢掉，折叠就只剩零星两族（实测折叠前后只差 2 行）。
 */
const allNodesById = computed(() => {
  graphVersion.value
  return new Map(graphNodes.map(n => [n.id, n.name]))
})

/**
 * 当前图里真实出现的实体类型及其数量。
 *
 * <p>类型图例原本固定列 Concept / Person / Event 三个可点项，但本语料 411 个实体全是 Concept，
 * 另外两个点了什么也不会发生——图例变成了三行装饰。改成只列真的有的类型，
 * 只剩一种时不再可点（点击隐藏唯一一类等于把图画空），只显示名字与数量。
 */
const presentLabels = computed(() => {
  graphVersion.value
  const count = new Map()
  for (const n of graphNodes) {
    const label = n.label || 'Concept'
    count.set(label, (count.get(label) || 0) + 1)
  }
  return GRAPH_LABELS.filter(l => count.has(l)).map(l => ({ label: l, count: count.get(l) }))
})

/**
 * 图例是否值得显示。类型/主题模式下图例就是「按实体类型过滤」，只有一类时既滤不出东西、
 * 又会和左侧走廊面板互相压住，直接不画；缺口/掌握度模式的图例是颜色含义说明，始终保留。
 */
const showLegend = computed(() => {
  if (colorMode.value === 'label' || colorMode.value === 'topic') return presentLabels.value.length > 1
  return true
})

/** 下位 → 上位（只认同一主题、且两端都还在候选池里的 IS_A 边） */
const isaParentOf = computed(() => {
  graphVersion.value
  topicVersion.value
  const inQueue = new Set(priorityRows.value.map(r => r.name))
  const topicOf = n => topicAssignments?.[n] ?? -1
  const pairs = new Map()
  for (const l of graphLinks) {
    if (l.relation !== ISA_RELATION) continue
    const child = endName(l.source)
    const parent = endName(l.target)
    if (!child || !parent || child === parent) continue
    if (!inQueue.has(child) || !inQueue.has(parent)) continue
    if (topicOf(child) !== topicOf(parent)) continue
    if (!pairs.has(child)) pairs.set(child, new Set())
    pairs.get(child).add(parent)
  }
  // 一个下位只挂一个上位：优先度数高的（它更可能是这一族的代表），再按名字，保证同一份数据每次结果一样。
  // 蓝细菌同时 IS_A 原核生物 / 单细胞生物 / 自养生物，挂到度数最高的「原核生物」。
  const deg = new Map(priorityRows.value.map(r => [r.name, r.degree || 0]))
  const parentOf = new Map()
  for (const [child, ps] of pairs) {
    parentOf.set(child, [...ps].sort((a, b) => (deg.get(b) - deg.get(a)) || a.localeCompare(b, 'zh'))[0])
  }
  // 破环：抽取器偶尔把「记忆 ⇄ 长期记忆」这类互相包含也标成 IS_A（实测 demo 账号就有）。
  // 不处理的话两边都算出「我的父类是对方」，于是互为下位、一起被藏起来——两行同时从走廊消失，
  // 这是真丢数据，不是排版。环里只保留度数最高的那个当父，其余断开挂到它下面。
  for (const child of [...parentOf.keys()]) {
    const seen = [child]
    let cur = child
    for (;;) {
      const p = parentOf.get(cur)
      if (!p) break
      if (p === child) {
        // 回到起点 = 找到一个环；环上度数最高的那个当「根」，其余全部指向它。
        // 根自己必须断开（否则环上还留着「根 → 某个已被指回根的节点」的半条边）
        const ring = seen
        const root = ring.slice().sort((a, b) => (deg.get(b) - deg.get(a)) || a.localeCompare(b, 'zh'))[0]
        for (const n of ring) {
          if (n === root) parentOf.delete(n)
          else parentOf.set(n, root)
        }
        break
      }
      if (seen.includes(p)) break // 撞上别的环，交给它自己那轮处理
      seen.push(p)
      cur = p
    }
  }
  return parentOf
})

/** 上位 → 它要收起来的全部下位（沿 IS_A 一路往上归到最顶那个还站得住的祖先） */
const isaChildrenOf = computed(() => {
  const parentOf = isaParentOf.value
  // 链式 IS_A：噬菌体 → 细菌病毒 → 病毒。中间那层也被折走了，所以要一路走到顶，
  // 否则噬菌体挂在一个不在列表里的父行下，等于凭空消失。
  const rootOf = name => {
    const seen = new Set([name])
    let cur = name
    for (;;) {
      const p = parentOf.get(cur)
      if (!p || seen.has(p)) return cur // seen 兜环：脏数据里 IS_A 自己绕回自己时不能死循环
      seen.add(p)
      cur = p
    }
  }
  const out = new Map()
  for (const child of parentOf.keys()) {
    const root = rootOf(child)
    if (root === child) continue // 成环且自己就是顶：不折，宁可多一行
    if (!out.has(root)) out.set(root, [])
    out.get(root).push(child)
  }
  return out
})

/** 折叠后的一族里「最该补的那条」：百分比最低，同百分比看得多（样本足）的 */
function weakestOf(rows) {
  let w = rows[0]
  for (const r of rows) {
    const d = railPercent(r) - railPercent(w)
    if (d < 0 || (d === 0 && (r.total || 0) > (w.total || 0))) w = r
  }
  return w
}

/**
 * 走廊真正显示的行：一名一行池 → 折叠 → 按「这一族最该补的那条」重新排序。
 * 每行多出 children（被收起来的下位，仍是原来那批对象，点开可单独点进去）。
 */
const priorityQueue = computed(() => {
  const rows = priorityRows.value
  if (!railFold.value || !isaChildrenOf.value.size) return rows
  const byName = new Map(rows.map(r => [r.name, r]))
  const childrenOf = isaChildrenOf.value
  const hidden = new Set()
  for (const list of childrenOf.values()) for (const c of list) hidden.add(c)
  const out = []
  for (const r of rows) {
    if (hidden.has(r.name)) continue
    const kids = (childrenOf.get(r.name) || []).map(n => byName.get(n)).filter(Boolean)
    if (!kids.length) {
      out.push(r)
      continue
    }
    // 行上显示的是这一族的「最该补」那条（可能就是某个下位），但点进去的对象仍是本体：
    // name 保持父类（点击、高亮、「已看」都按父类记），百分比与圆点色取 worst
    // ——这样「这族里有一条 0%」不会被父类自己的 80% 盖住。
    const worst = weakestOf([r, ...kids])
    out.push({ ...worst, name: r.name, worst, children: kids })
  }
  return out.sort(prioritySort)
})

/** 展开过的族（只存父行名字；折叠开关关掉时这份状态留着，重新打开还能接上） */
const expandedFamilies = ref(new Set())

function toggleFamily(name) {
  const next = new Set(expandedFamilies.value)
  if (next.has(name)) next.delete(name)
  else next.add(name)
  expandedFamilies.value = next
}

/** 被折叠起来的总行数：脚注上要说清「还有 N 条不是没了，是被收进父行」 */
const foldedCount = computed(() => {
  let n = 0
  for (const list of isaChildrenOf.value.values()) n += list.length
  return railFold.value ? n : 0
})

/**
 * 走廊按簇分大类。
 *
 * 117 行平铺时，「杆菌 / 球菌 / 螺旋菌 / 弧菌」各占一行，读起来像四件不同的事；
 * 它们其实是「原核生物」这一族的成员，排四遍就等于同一块内容问四遍。
 * 分簇之后一屏是「细胞的结构与统一性 33 条 · 显微镜与操作 30 条 …」，
 * 展开某一类，里面仍是原来那套掌握度排序——只是先分成大类，再在类里排先后。
 *
 * 簇归属来自后端 /graph/topics（标签传播），主题着色与分区布局也在用同一份，
 * 这里只是把它多接了一条线，没有新增算法。
 */

/**
 * 后端用「度数最高的那个概念」给簇命名（GraphTopicAlgorithm#buildTopic），
 * 于是装着整块细胞结构的 0 号簇叫「蓝细菌」、装着生命系统层次的 3 号簇叫「器官」。
 * 这里给已知的簇换一个人能看懂的名字；表里没有的新簇原样显示，不会显示成空白。
 */
const TOPIC_ALIAS = {
  '蓝细菌': '细胞的结构与统一性',
  '光学显微镜': '显微镜与操作',
  '病毒': '病毒与寄生',
  '器官': '生命系统的结构层次',
  '细胞多样性': '细胞的多样性',
  '细胞学说': '细胞学说与人物',
  '真菌': '真菌',
  '细胞': '细胞与显微发现',
  '细菌': '细菌的形态',
  '未归类': '未归类'
}

function topicDisplayName(id) {
  const raw = topicMeta?.get(id)?.name || '未归类'
  return TOPIC_ALIAS[raw] || raw
}

/**
 * 走廊是「进入式」的两级：先看大类，点进去只看这一类。
 *
 * 折叠版试过一版：10 个类都挂在同一张卡里，开一个就把相邻的类挤下去，
 * 想比「这一类还剩几条」得反复开合，卡片高度也跟着跳。
 * 分级之后一屏只有一层信息：大类页永远 10 行，类内页永远只有这一类的成员。
 */

/** 'groups' = 大类页；'group' = 某一类的类内页；'flat' = 不分大类的平铺列表 */
const railView = ref('groups')
/** 进类内页时记住是哪一类（存 id，不存对象——刷新或重算后对象会换新引用） */
const railGroupId = ref(null)

const railGroups = computed(() => {
  topicVersion.value // 依赖：loadTopics 完成后要重算
  const buckets = new Map()
  for (const r of priorityQueue.value) {
    const id = topicAssignments?.[r.name] ?? -1
    if (!buckets.has(id)) buckets.set(id, [])
    buckets.get(id).push(r)
  }
  const groups = []
  for (const [id, rows] of buckets) {
    const pcts = rows.map(railPercent)
    groups.push({
      id,
      name: topicDisplayName(id),
      rows,
      size: rows.length,
      // 这一类里有几行是「一族」、一共收了多少个下位：大类页上不摊开，但得让人知道没丢
      folded: rows.reduce((a, r) => a + (r.children?.length || 0), 0),
      // 组间排序看「最该补的那条有多低」：哪一类里躺着 0% 的漏网之鱼，就先开哪一类
      best: Math.min(...pcts),
      avg: Math.round(pcts.reduce((a, b) => a + b, 0) / rows.length)
    })
  }
  // 组间排序：先看「最该补的那条有多低」，再看整类平均——两类都有 0% 的漏网之鱼时，
  // 整类平均 0% 的那一类显然更该先开，而不是按名字碰运气
  groups.sort((a, b) => a.best - b.best || a.avg - b.avg || b.size - a.size || a.name.localeCompare(b.name, 'zh'))
  return groups
})

/** 当前打开的类；它已经从候选池里消失（比如整类都掌握了）时返回 null，模板会退回大类页 */
const currentGroup = computed(() =>
    railView.value === 'group'
        ? railGroups.value.find(g => g.id === railGroupId.value) || null
        : null)

/** 类内页底部的「下一个大类」：按大类页的排序取下一个，末尾回到第一个 */
const nextGroup = computed(() => {
  if (!currentGroup.value || railGroups.value.length < 2) return null
  const i = railGroups.value.findIndex(g => g.id === currentGroup.value.id)
  return railGroups.value[(i + 1) % railGroups.value.length]
})

function openGroup(id) {
  railGroupId.value = id
  railView.value = 'group'
}

function backToGroups() {
  railView.value = 'groups'
  railGroupId.value = null
}

function openNextGroup() {
  if (nextGroup.value) openGroup(nextGroup.value.id)
}

/** 平铺入口：不分大类，直接看全部候选。类名认不出来时给一条退路 */
function openFlat() {
  railView.value = 'flat'
  railGroupId.value = null
}

/**
 * 要不要让「看过的沉底」失效（返回 true = 保持稳定顺序，不许重新排序）。
 *
 * 只有类内页做沉底：类内页就是「按顺序把这一类过完」，走一条沉一条才接得上；
 * 大类页要的是稳定的类顺序，类名跟着跳会让人找不回刚才那一类。
 * 注意这里读 railView 而不是 railGroups——否则 priorityQueue → railGroups → priorityQueue 成环。
 */
function railStableOrder() {
  return railView.value !== 'group'
}

/**
 * 走廊右侧只显示百分比：12 行要能横着一眼比出先后，「待测 2/3」这种写法读起来像状态、
 * 不像分数。代价是「没测过」和「测了全错」都显示 0%——这一点由左侧圆点颜色区分
 * （灰 = 未测、红 = 薄弱），鼠标悬停还能看到「测过几题、对几题」。
 */
function railPercent(r) {
  return Math.round((r.total ? (r.rate || 0) : 0) * 100)
}

function railMetaTitle(r) {
  // 族行显示的是「这一族里最该补的那条」的百分比，名字却是父类，
  // 所以 tooltip 必须点明这个分数属于谁，否则「原核生物 0%」会被读成原核生物自己没掌握。
  if (r.children?.length) {
    const worstName = r.worst?.name || r.name
    const kids = r.children.map(c => `${c.name} ${railPercent(c)}%`).join('、')
    return `这一族 ${r.children.length + 1} 个概念，最低的是「${worstName} ${railPercent(r)}%」\n下位：${kids}`
  }
  if (!r.total) return `还没测过 · ${r.cross ? r.cross + ' 个跨主题桥' : '度数 ' + r.degree}`
  return `测过 ${r.total} 题，对 ${Math.round((r.rate || 0) * r.total)} 题`
}

/** 走廊里点一行：进纵列聚光灯 + 打开抽屉（抽屉里能直接「考它」「按顺序复习」） */
async function pickPriority(row) {
  const node = drawnNodes.find(n => n.name === row.name)
  // 先开抽屉再取景：抽屉是 flex 子项，它挂上去画布才变窄，
  // 顺序反了会按「全宽画布」排纵列，右半列直接跑到面板底下
  // 注意：走廊里的概念可能低于当前「度数 ≥ 3」过滤、还没画出来，
  // 这时也要能开抽屉（详情按名字查，不依赖画布），否则点一行只会亮一个点、没有面板
  await selectNode(node || { name: row.name })
  await nextTick()
  spotlightAround(row.name, 2)
  markRailVisited(row.name)
}

/** 画布上走过一条，就把它在走廊里沉下去：下一步自然浮上来 */
function markRailVisited(name) {
  if (!name || railVisited.value.has(name)) return
  const next = new Set(railVisited.value)
  next.add(name)
  railVisited.value = next
  saveVisited(next)
}

/** 面板里「更远的结构」按所选口径排序：度数 / 名字 / 掌握度 */
function sortPanel(list) {
  const rank = n => {
    const lv = masteryOf(n)?.level || 'UNTESTED'
    return lv === 'WEAK' ? 0 : lv === 'SHAKY' ? 1 : lv === 'PROBING' ? 2 : lv === 'UNTESTED' ? 3 : 4
  }
  const deg = n => degreeOf(n) || 0
  const arr = [...list]
  if (panelSort.value === 'name') return arr.sort((a, b) => a.localeCompare(b, 'zh'))
  if (panelSort.value === 'mastery') {
    return arr.sort((a, b) => rank(a) - rank(b) || deg(b) - deg(a) || a.localeCompare(b, 'zh'))
  }
  return arr.sort((a, b) => deg(b) - deg(a) || a.localeCompare(b, 'zh'))
}

/** 面板里点一个更远的概念：以它为中心重排，并把上一个目标记进走廊的「已看」 */
async function focusFromPanel(name) {
  const node = drawnNodes.find(n => n.name === name)
  if (!node) {
    ui.toast('这个节点当前不在画布上，先点「显示全图」再试', 'warning')
    return
  }
  markRailVisited(spotlightName.value)
  await selectNode(node)
  await nextTick()
  spotlightAround(name, 2)
}

/** 聚光灯切换到另一条时，把走廊里对应的行滚进可视区（走廊现在常驻，方便连续切换） */
watch(spotlightName, async () => {
  await nextTick()
  const row = railRef.value?.querySelector('.rail-row.on')
  row?.scrollIntoView({ block: 'nearest' })
})
/** 光里有多少个节点：状态条上给一个具体数字，避免「压暗了但还是满屏」的错觉 */
const spotlightCount = computed(() => (spotlightTier.value > 0 ? spotlightSize.value : nodeCount.value))
/** 面板里「更远的结构」有多少个（状态条上说明它不是丢了，而是挪到右侧了） */
const farCount = computed(() => {
  const c = columnState.value
  if (!c) return 0
  return (c.farUp?.length || 0) + (c.farDown?.length || 0)
})

/** 簇名（给「本主题」按钮做提示文本；未归类时退回节点名） */
function clusterNameOf(d) {
  const id = clusterOf(d)
  return (id != null && id !== -1 && topicMeta?.get(id)?.name) || d.name
}

/** 悬停：只记录「谁被悬停 + 它的邻居」，样式统一由 applyVisualState 给 */
let hoverId = null
let hoverNeighbors = null
function hoverFade(d) {
  if (hoverId == null || !hoverNeighbors) return 1
  return hoverNeighbors.has(d.id) ? 1 : 0.12
}

function nodeOpacity(d) {
  if (!isNodeVisible(d)) return 0.08
  const base = masteryFade(d) * gapFade(d) * focusFade(d) * spotlightFade(d)
  if (hoverId == null || !hoverNeighbors) return base
  // 悬停只「压暗」不「点亮」：和聚光灯叠加时取更暗的那一档。
  // 原来是把 hoverFade 乘上去，鼠标一进一出背景会在 0.04 与 0.0048 之间跳，
  // 观感就是「点了节点之后背景整个变了」。
  return hoverNeighbors.has(d.id) ? base : Math.min(base, 0.12)
}

/** 连线两档默认态：簇内深、跨簇浅（跨簇边是「桥」，有联系就够了，全画实线会变毛线团） */
function linkBaseColor(l) { return l.cross ? '#b9c4d0' : '#6f7f90' }
function linkBaseOpacity(l) { return l.cross ? 0.18 : 0.55 }
function isSelectedLink(l) {
  const sel = selectedEdge.value
  if (!sel) return false
  return sel.relation === l.relation &&
      sel.source === (l.source?.name ?? l.source) &&
      sel.target === (l.target?.name ?? l.target)
}

/**
 * 画布的视觉状态只有一个出口：填充、外圈、透明度、标签去重叠、连线的颜色与粗细。
 * 任何交互（切模式、悬停、选中边、缩放跨档）都只改状态，再调它一次。
 */
function applyVisualState() {
  // 卸载后可能还有排队的一帧 rAF 回调，此时 svgRef 已是 null
  if (!svgRef.value) return
  const svg = d3.select(svgRef.value)

  svg.selectAll('circle.node')
      .attr('fill', nodeFill)
      // 测过的节点外圈带掌握度色：不进「掌握度」模式也能一眼看到「这几个是考过的」
      .attr('stroke', d => { const m = masteryOf(d.name); return m ? masteryColorOf(m.level) : '#fff' })
      .attr('stroke-width', d => (masteryOf(d.name) ? 3 : 2))
      .style('opacity', nodeOpacity)
      .style('pointer-events', d => (isNodeVisible(d) ? 'auto' : 'none'))

  // 标签去重叠：按度数从高到低依次摆放，与已摆下的标签框相交就这一次不画。
  // 只靠「度数阈值」管不住大簇中心那几十个名字互相压字。
  // 缺口模式也不给低度数节点加标签：200 个单线概念全标出来会把画布铺满小字，
  // 颜色已经能看出缺口在哪，点开抽屉再说它叫什么、只连了谁。
  const candidates = []
  svg.selectAll('text.nl').each(function (d) { candidates.push({ el: this, d }) })
  candidates.sort((a, b) => (b.d.degree || 0) - (a.d.degree || 0))
  const taken = []
  for (const c of candidates) {
    const d = c.d
    let opacity = 0
    // 聚光灯里所有节点都要有名字：这一档的作用就是「只看这几个」，还不标名字等于没看
    const spotLabel = spotlightTier.value > 0 && inSpotlight(d)
    if (isNodeVisible(d) && (isLabelNode(d) || spotLabel) && focusFade(d) === 1 && hoverFade(d) === 1 && inSpotlight(d)) {
      opacity = Math.min(masteryFade(d), gapFade(d)) < 1 ? 0.45 : 1
    }
    if (opacity > 0) {
      const size = (d.degree || 0) >= 10 ? 13 : 12
      const left = (d.x || 0) + nodeRadius(d) + 4
      const top = (d.y || 0) - size * 0.8
      const w = Math.max(14, [...String(d.name)].reduce((acc, ch) => acc + (ch.codePointAt(0) > 255 ? 1 : 0.58), 0) * size)
      const hit = taken.some(b => !(left + w < b.left || b.left + b.w < left || top + size < b.top || b.top + size < top))
      if (hit) opacity = 0
      else taken.push({ left, top, w })
    }
    c.el.style.opacity = opacity
  }

  const linkOpacity = l => {
    if (!isNodeVisible(l.source) || !isNodeVisible(l.target)) return 0.03
    const inFocus = focusFade(l.source) === 1 && focusFade(l.target) === 1
    const base = linkBaseOpacity(l) * (inFocus ? 1 : 0.1) * linkSpotFade(l)
    if (hoverId == null) return base
    // 同节点：悬停只压暗，不把聚光灯已经压暗的线再乘一次
    return (l.source.id === hoverId || l.target.id === hoverId) ? base : Math.min(base, 0.04)
  }
  svg.selectAll('g > line')
      .attr('stroke', l => (isSelectedLink(l) ? '#e8590c' : linkBaseColor(l)))
      .attr('stroke-width', l => (isSelectedLink(l) ? 3 : (l.cross ? 1 : 1.2)))
      .attr('stroke-opacity', linkOpacity)
      // 线被压暗时把箭头摘掉：SVG marker 不继承 stroke-opacity，留着就是「一排浮空的箭头」
      .attr('marker-end', l => (arrowed(l) && linkOpacity(l) >= 0.12 ? 'url(#arrow-head)' : null))
}

/** 旧名字保留为别名：调用点有十几处，逐个改容易漏 */
function applyLabelFilter() { applyVisualState() }
function applyNodeColors() { applyVisualState() }

/** 悬停高亮：只记录悬停目标与邻居，样式交给统一出口 */
function highlightNeighbors(d) {
  if (!svgRef.value) return
  hoverId = d.id
  hoverNeighbors = new Set([d.id])
  // d3 把 link 的 source/target 替换成了节点对象，直接可用
  d3.select(svgRef.value).selectAll('g > line').each(function (l) {
    if (l.source.id === d.id) hoverNeighbors.add(l.target.id)
    if (l.target.id === d.id) hoverNeighbors.add(l.source.id)
  })
  applyVisualState()
}

/** 取消悬停 */
function clearHighlight() {
  hoverId = null
  hoverNeighbors = null
  applyVisualState()
}

/** 最小度数变了：按新集合重画，已有位置保留，不会整张图跳走 */
function redrawByFilter() {
  fitOnNextEnd = true
  drawGraph({ resetView: false })
}

/** 主题分区开关：切回自由布局时把坐标清掉，让仿真重新铺开（否则旧位置会把新力「拖住」） */
async function toggleClusterLayout() {
  fitOnNextEnd = true
  if (!clusterLayout.value && !(await loadTopics())) return
  clusterLayout.value = !clusterLayout.value
  if (clusterLayout.value) {
    for (const n of graphNodes) {
      n.x = null
      n.y = null
      n.fx = null
      n.fy = null
    }
    drawGraph({ resetView: true })
  } else {
    if (hullGroupEl) hullGroupEl.selectAll('*').remove()
    drawGraph({ resetView: false })
  }
}

onMounted(async () => {
  // 先拿聚簇归属：首次绘制就要按主题分区铺开，晚了会先画一版毛线团再跳
  await loadTopics()
  await loadOverview()
  loadRelations()
  observeCanvasResize()
  // 预先拉一次掌握度：节点外圈的「考过没有」不依赖用户切到掌握度模式
  try {
    const data = await getReviewMastery()
    masteryByName = new Map()
    for (const item of data.testedConcepts || []) {
      masteryByName.set(item.name, item)
    }
    masterySummary.value = data
    applyNodeColors()
  } catch (e) {
    // 拉不到就当「全部未测」，不影响看图
  }
})

onUnmounted(() => {
  // 组件销毁时必须停掉仿真，否则它会在后台一直算，内存泄漏
  simulation?.stop()
  resizeObserver?.disconnect()
})

async function loadOverview() {
  loading.value = true
  errorMsg.value = ''
  // 重新拉全图 = 换了一整套数据，聚光灯的节点集合已经没意义了
  spotlightTier.value = 0
  spotlightName.value = ''
  spotlightSet = null
  spotlightSize.value = 0
  try {
    const data = await getOverview(300)
    // 节点过多时后端只返回关联度最高的一批，这里明说一句，避免用户以为图谱漏了东西
    graphNotice.value = data.truncated
      ? `图谱共 ${data.totalNodes} 个实体，服务端按关联度返回前 ${data.nodes.length} 个（双击节点可下钻查看局部）`
      : ''
    graphNodes = (data.nodes || []).map(n => ({ ...n }))
  recountLabelQuota()
    graphLinks = (data.edges || []).map(e => ({ ...e }))
    drawGraph({ resetView: true })
  } catch (e) {
    errorMsg.value = e.message || '加载图谱失败'
  } finally {
    loading.value = false
  }
}

/* ---------------- 导出（#27，纯前端） ---------------- */

/**
 * 导出画布为 PNG。
 *
 * 细节（命名空间、viewBox、白底、2x 像素）都在 utils/export-image.js 里，
 * 那边不依赖 Vue 状态，可以在浏览器里单独验证。
 */
async function exportGraphPng() {
  if (!graphNodes.length || !svgRef.value) {
    ui.toast('当前图谱为空，先加载数据再导出', 'warning')
    return
  }
  try {
    const { width, height } = await exportSvgToPng(svgRef.value, `知识图谱-${timestamp()}.png`)
    ui.toast(`已导出 PNG（${width}×${height}）`, 'success')
  } catch (e) {
    ui.toast('导出 PNG 失败：' + (e.message || '未知错误'), 'error')
  }
}

/**
 * 导出图谱为结构化 JSON。
 *
 * 之前这里直接序列化 graphNodes —— 那是**画布上的数据**，最多 300 个节点，
 * 而库里可能是 459 个。文件名却只叫「知识图谱」，等于把「视图」当「全量」交付。
 *
 * 现在优先调 /api/graph/export 拿全量；失败（后端没升级 / 图太大 / 断网）时
 * 退回画布数据，但会在文件里写 scope=view 并在 toast 里说清楚，
 * 让拿到文件的人不用猜。
 *
 * 注意 d3 会把 source/target 从 id 改写成节点对象，直接 JSON.stringify
 * 会得到循环引用，所以画布分支必须用 idOf 还原。
 */
async function exportGraphJson() {
  if (!graphNodes.length) {
    ui.toast('当前图谱为空，先加载数据再导出', 'warning')
    return
  }

  let payload
  try {
    const full = await exportGraph()
    payload = {
      exportedAt: new Date().toISOString(),
      scope: 'full',
      truncated: false,
      nodeCount: full.nodes.length,
      edgeCount: full.edges.length,
      nodes: full.nodes.map((n) => ({
        id: n.id,
        name: n.name,
        label: n.label,
        description: n.description ?? null,
        degree: n.degree ?? null,
      })),
      edges: full.edges.map((e) => ({
        source: e.source,
        target: e.target,
        relation: e.relation,
      })),
    }
    downloadText(
        `知识图谱-全量-${timestamp()}.json`,
        JSON.stringify(payload, null, 2),
        'application/json;charset=utf-8',
    )
    ui.toast(`已导出全量 JSON（${payload.nodeCount} 节点 / ${payload.edgeCount} 关系）`, 'success')
  } catch (e) {
    // 降级：至少把当前视图交出去，但必须标注清楚这不是全量
    const nodes = graphNodes.map((n) => ({
      id: n.id,
      name: n.name,
      label: n.label,
      description: n.description ?? null,
    }))
    const edges = graphLinks.map((e) => ({
      source: idOf(e.source),
      target: idOf(e.target),
      relation: e.relation,
    }))
    payload = {
      exportedAt: new Date().toISOString(),
      scope: 'view',
      truncated: true,
      note: '全量导出接口不可用，本文件仅为当前画布视图',
      nodeCount: nodes.length,
      edgeCount: edges.length,
      nodes,
      edges,
    }
    downloadText(
        `知识图谱-当前视图-${timestamp()}.json`,
        JSON.stringify(payload, null, 2),
        'application/json;charset=utf-8',
    )
    ui.toast(`全量导出失败（${e.message || '未知错误'}），已改为导出当前视图 ${nodes.length} 个节点`, 'warning', 5000)
  }
}

/**
 * 窗口尺寸变化时重排力导向图。
 * 原先 forceCenter 只在 render 时取一次画布尺寸，改窗口/切全屏后整张图会偏在一角。
 */
function observeCanvasResize() {
  const el = svgRef.value
  if (!el || typeof ResizeObserver === 'undefined') return

  resizeObserver?.disconnect()
  resizeObserver = new ResizeObserver(() => {
    if (!simulation) return
    const width = el.clientWidth
    const height = el.clientHeight
    if (!width || !height) return
    const dw = width - lastCanvasW
    const dh = height - lastCanvasH
    lastCanvasW = width
    lastCanvasH = height
    simulation
        .force('center', d3.forceCenter(width / 2, height / 2))
        .force('x', d3.forceX(width / 2).strength(0.05))
        .force('y', d3.forceY(height / 2).strength(0.05))
    // 已经停稳时绝不能在这里 alpha 重启 —— 右侧抽屉一开，<svg> 会窄掉约 250px，
    // 重启仿真等于整张图重新漂一遍，聚光灯里刚排好的纵列也会被打散。
    // 还在收敛（首屏 / 换过滤重布局）时也不重启：力已经改成新中心，下一帧自然生效。
    //
    // 也不在这里平移相机：抽屉开合会把相机平移画布宽度的一半（-340px），而聚光灯纵列
    // 是按「当前相机」算坐标再排的，平移发生在它之后，整列就被推到画布左缘。
    // 画布变窄时宁可让右侧内容被裁掉一半，也不要让坐标和相机打架。
  })
  resizeObserver.observe(el)
}

// 画布上的数据：下钻时只做增量合并，不整张替换
let graphNodes = []
let graphLinks = []
/** id → 概念名：graphLinks 上的 source/target 仍是 id（forceLink 只改它自己的拷贝），
 *  聚光灯按名字找邻居，必须先把 id 翻回来，否则永远查出 0 个邻居 */
let idToName = new Map()
// 当前缩放状态：合并后保持视角，显示全图时重置
let graphTransform = null
// 画布上已有的节点数（模板里要禁用「显示全图」，所以需要响应式）
const nodeCount = ref(0)

const idOf = v => (v && typeof v === 'object' ? v.id : v)
const edgeKey = e => `${idOf(e.source)}||${e.relation}||${idOf(e.target)}`

/**
 * 把下钻得到的子图合并进当前画布（已存在的节点/关系不重复添加）。
 * anchor 是触发下钻的节点：新节点从它周围冒出来，而不是从画布中心乱入。
 * 返回 { addedNodes, addedEdges } 供提示文案使用。
 */
function mergeSubgraph(data, anchor) {
  const byId = new Map(graphNodes.map(n => [n.id, n]))
  let addedNodes = 0
  ;(data.nodes || []).forEach(n => {
    const exist = byId.get(n.id)
    if (exist) {
      // 已知节点只更新属性，位置保留，避免整张图重新抖散
      exist.name = n.name ?? exist.name
      exist.label = n.label ?? exist.label
      exist.degree = n.degree ?? exist.degree
    } else {
      const angle = Math.random() * Math.PI * 2
      const radius = 40 + Math.random() * 40
      const copy = {
        ...n,
        x: (anchor?.x ?? 0) + Math.cos(angle) * radius,
        y: (anchor?.y ?? 0) + Math.sin(angle) * radius
      }
      graphNodes.push(copy)
      byId.set(copy.id, copy)
      addedNodes++
    }
  })

  const seen = new Set(graphLinks.map(edgeKey))
  let addedEdges = 0
  ;(data.edges || []).forEach(e => {
    const key = edgeKey(e)
    if (seen.has(key)) return
    graphLinks.push({ ...e })
    seen.add(key)
    addedEdges++
  })

  if (addedNodes || addedEdges) drawGraph({ resetView: false })
  return { addedNodes, addedEdges }
}

/** 连线端点可能是 id，也可能已被仿真替换成节点对象 */
function linkEndId(x) {
  return (typeof x === 'object' && x !== null) ? x.id : x
}

/** 概念名所属簇（未归类 = -1） */
function topicOfName(name) {
  const id = topicAssignments?.[name]
  return id == null ? -1 : id
}

/** 节点所属簇 */
function clusterOf(d) {
  return topicOfName(d.name)
}

function sameCluster(l) {
  return clusterOf(l.source) === clusterOf(l.target)
}

/**
 * 簇锚点：用 treemap 按簇规模分配矩形区域，锚点 = 区域中心。
 *
 * 为什么不是「网格 + 力」：网格是等分的，133 个点的簇和 4 个点的簇拿到一样大的地，
 * 大簇必然溢出到邻格，凸包互相压住。treemap 让面积 ∝ 节点数，再在 tick 里把节点
 * 夹在自己的矩形内，簇与簇就不会重叠——这是「分区」真正的含义。
 */
function buildAnchors(nodes, width, height) {
  const groups = new Map()
  for (const n of nodes) {
    const id = clusterOf(n)
    if (!groups.has(id)) groups.set(id, [])
    groups.get(id).push(n)
  }
  const list = [...groups.entries()].sort((a, b) => b[1].length - a[1].length)
  if (!list.length) return { anchors: new Map(), sizes: new Map(), cells: new Map() }

  // 每个簇至少按 10 个点算面积：3 个点的簇如果按真实比例只拿到一条细缝，
  // 节点会被挤成一列「珠子」，既不美观也看不出是个簇
  const root = d3.hierarchy({ children: list.map(([id, members]) => ({ id, value: Math.max(members.length, 10) })) })
      .sum(d => d.value)
  d3.treemap()
      .size([width, height])
      .paddingOuter(4)
      .paddingInner(12)
      .round(true)(root)

  const anchors = new Map()
  const sizes = new Map()
  const cells = new Map()
  root.leaves().forEach(leaf => {
    const { x0, y0, x1, y1 } = leaf
    const id = leaf.data.id
    anchors.set(id, { x: (x0 + x1) / 2, y: (y0 + y1) / 2 })
    sizes.set(id, leaf.value)
    cells.set(id, { x0, y0, x1, y1 })
  })
  return { anchors, sizes, cells }
}
/** 凸包路径：以质心为原点外扩 16px，避免包住节点边缘 */
function convexHullPath(points) {
  const hull = d3.polygonHull(points)
  if (!hull) return null
  const cx = d3.mean(hull, p => p[0])
  const cy = d3.mean(hull, p => p[1])
  const padded = hull.map(([x, y]) => {
    const dx = x - cx
    const dy = y - cy
    const len = Math.hypot(dx, dy) || 1
    const k = (len + 16) / len
    return [cx + dx * k, cy + dy * k]
  })
  return d3.line().curve(d3.curveCatmullRomClosed.alpha(0.6))(padded)
}

/** 重画簇凸包与簇名：仿真结束后画，拖完节点也重画一次（拖动会改变形状） */
function paintHulls() {
  // 缺口模式不画凸包：凸包讲「这块属于哪个主题」，而这一模式看「谁只连了一两根线」
  if (colorMode.value === 'gap') {
    if (hullGroupEl) hullGroupEl.selectAll('*').remove()
    return
  }
  const layer = hullGroupEl
  if (!layer) return
  const groups = new Map()
  for (const n of drawnNodes) {
    if (n.x == null) continue
    const id = clusterOf(n)
    if (!groups.has(id)) groups.set(id, [])
    groups.get(id).push([n.x, n.y])
  }
  const data = [...groups.entries()]
      .filter(([, pts]) => pts.length >= 3)
      .map(([id, pts]) => ({
        id,
        pts,
        size: pts.length,
        path: convexHullPath(pts),
        cx: d3.mean(pts, p => p[0]),
        cy: d3.mean(pts, p => p[1]),
        // 簇名要贴在「团块」的左上角，而不是 treemap 格子的左上角：
        // 格子比团块大一圈，名字会飘在空处，看不出它属于哪一块
        minX: d3.min(pts, p => p[0]),
        maxX: d3.max(pts, p => p[0]),
        minY: d3.min(pts, p => p[1]),
        maxY: d3.max(pts, p => p[1]),
        cell: cellById.get(id)
      }))
      .filter(d => d.path)

  layer.selectAll('path.hull')
      .data(data, d => d.id)
      .join('path')
      .attr('class', 'hull')
      .attr('d', d => d.path)
      .attr('fill', d => topicColorOf(d.id))
      .attr('fill-opacity', d => (focusedTopic.value == null || focusedTopic.value === d.id) ? 0.10 : 0.03)
      .attr('stroke', d => topicColorOf(d.id))
      .attr('stroke-opacity', d => (focusedTopic.value == null || focusedTopic.value === d.id) ? 0.55 : 0.18)
      .attr('stroke-width', 1.2)

  paintClusterLabels(data.filter(d => d.size >= 3))
}

/**
 * 簇名药丸：贴在团块左上角、带簇色圆点与节点数。
 * 早先只画一行浅灰字，结果「RAG」既是节点名又是簇名，读者分不清哪行是区域标签；
 * 加药丸底色 + 圆点 + 「· 133」之后，它一眼就是「这一块的名字和规模」。
 */
function paintClusterLabels(list) {
  if (colorMode.value === 'gap') {
    if (clusterLabelEl) clusterLabelEl.selectAll('*').remove()
    return
  }
  const layer = clusterLabelEl
  if (!layer) return
  lastClusterLabelList = list
  const nameOf = d => topicMeta?.get(d.id)?.name || ''
  const sizeOf = d => topicMeta?.get(d.id)?.size ?? d.size
  // 只给「成规模」的簇挂药丸：20 多个小簇每个都挂一个，药丸本身就成了噪声，
  // 小簇由上方筛选条列名就够了
  const shown = list.filter(d => sizeOf(d) >= 12)
  if (!shown.length) {
    layer.selectAll('*').remove()
    return
  }
  const widthOf = d => Math.max(64, [...nameOf(d)].length * 11 + String(sizeOf(d)).length * 7 + 44)

  // 药丸会互相压住（相邻簇的左上角很近）：按 y 排序后逐个往下让，
  // 让出 4px 间隙即可，比「按簇大小挑着画」信息损失小
  const ordered = [...shown].sort((a, b) => a.minY - b.minY)
  const placed = []
  const posOf = new Map()
  for (const d of ordered) {
    const w = widthOf(d)
    // 优先「贴在团块外侧左边」：节点标签都画在节点右下，外侧是空的，
    // 药丸放这里不会压住任何一个概念名；左边放不下就往右外放，再不行才回到上边
    let x
    let y
    const leftX = d.minX - w - 10
    const rightX = d.maxX + 10
    if (leftX >= 8) {
      x = leftX
      y = Math.max(8, d.minY + 2)
    } else if (rightX + w <= 1412) {
      x = rightX
      y = Math.max(8, d.minY + 2)
    } else {
      x = Math.max(8, Math.min(d.minX - 4, 1412 - w))
      y = Math.max(8, d.minY - 26)
    }
    for (let guard = 0; guard < 40; guard++) {
      const hit = placed.find(r => !(x + w < r.x || r.x + r.w < x || y + 20 < r.y || r.y + 20 < y))
      if (!hit) break
      y = hit.y + hit.h + 4
    }
    placed.push({ x, y, w, h: 20 })
    posOf.set(d.id, { x, y })
  }

  const g = layer.selectAll('g.cl-name').data(ordered, d => d.id).join('g')
      .attr('class', 'cl-name')
      .attr('transform', d => {
        const pos = posOf.get(d.id)
        return `translate(${pos.x},${pos.y})`
      })
  g.selectAll('rect').data(d => [d]).join('rect')
      .attr('x', 0).attr('y', 0)
      .attr('rx', 10)
      .attr('width', widthOf)
      .attr('height', 20)
      .attr('fill', '#ffffff')
      .attr('fill-opacity', 0.94)
      .attr('stroke', d => topicColorOf(d.id))
      .attr('stroke-opacity', 0.6)
      .attr('stroke-width', 1)
  g.selectAll('circle.cl-dot').data(d => [d]).join('circle')
      .attr('class', 'cl-dot')
      .attr('cx', 11).attr('cy', 10).attr('r', 3.5)
      .attr('fill', d => topicColorOf(d.id))
  g.selectAll('text').data(d => [d]).join('text')
      .attr('x', 19).attr('y', 14)
      .attr('font-size', 11)
      .attr('font-weight', 600)
      .attr('fill', '#46586b')
      .text(d => `${nameOf(d)} · ${sizeOf(d)}`)
  // 聚焦时非当前主题的药丸淡出，避免「已经只看一块了，旁边还挂着一堆名字」
  g.attr('opacity', d => (focusedTopic.value == null || focusedTopic.value === d.id) ? 1 : 0.28)
  // 药丸图层要压在节点标签之上，否则密集处会被标签盖掉
  layer.raise()
}
/**
 * 重画力导向图，复用 graphNodes / graphLinks，已有节点位置保留。
 * resetView=true 用于「显示全图」和首次加载，把缩放重置回 100%。
 */
function drawGraph({ resetView = false } = {}) {
  const el = svgRef.value
  if (!el) return
  layoutScale = 1
  if (resetView) fitOnNextEnd = true

  const width = el.clientWidth
  const height = el.clientHeight
  lastCanvasW = width
  lastCanvasH = height

  // 重新渲染前先停掉旧的仿真并清空画布
  simulation?.stop()
  d3.select(el).selectAll('*').remove()

  // 最小度数过滤：411 个概念时全画就是毛线团，先让用户把「叶子」砍掉
  const threshold = minDegree.value || 0
  const nodes = threshold > 0 ? graphNodes.filter(n => (n.degree || 0) >= threshold) : graphNodes
  const keep = new Set(nodes.map(n => n.id))
  const clustered = clusterLayout.value && !!topicAssignments
  const nameById = new Map(nodes.map(n => [n.id, n.name]))
  idToName = nameById
  // forceLink 会把 source/target 换成节点对象，所以连线每次重画都用新拷贝
  const links = graphLinks
      .filter(e => keep.has(linkEndId(e.source)) && keep.has(linkEndId(e.target)))
      .map(e => {
        const link = { ...e }
        // 跨簇的边压到 0.18：它们本来就是「桥」，说明簇间有联系就够了，
        // 全都画成实线会让整张图重新变回毛线团；悬停时仍会亮起。
        // 不管当前是不是分区布局都算一次——否则从分区切回自由布局后，cross 是上一轮
        // 留下的旧值，线的深浅与「是不是桥」就对不上了
        const sn = nameById.get(linkEndId(link.source))
        const tn = nameById.get(linkEndId(link.target))
        link.cross = topicOfName(sn) !== topicOfName(tn)
        return link
      })
  nodeCount.value = nodes.length
  drawnNodes = nodes
  // 走廊与聚光灯都按这一批节点算，换了一批就要让 computed 失效
  graphVersion.value++

  const svg = d3.select(el)

  // 缩放容器（后面加 zoom 用）。加 class：目标脉冲环要往这一层插，
  // 不能往 svg 顶层插——顶层不在 zoom 变换里，相机一动环就跟节点分家
  const container = svg.append('g').attr('class', 'zoom-layer')
  // 簇凸包要画在连线下面：先建层，再依次建连线/节点/标签
  hullGroupEl = container.append('g').attr('class', 'hulls').style('pointer-events', 'none')
  const hullGroup = hullGroupEl

  const zoom = d3.zoom()
      .scaleExtent([0.2, 5])          // 缩放范围
      .on('zoom', (event) => {
        graphTransform = event.transform
        container.attr('transform', event.transform)
        // 只有跨过档位才重刷标签：滚轮一秒几十个事件，每次遍历全部 text 太重
        const prevThreshold = labelThreshold()
        currentZoomK = event.transform.k
        if (labelThreshold() !== prevThreshold) refreshLabelsOnZoom()
      })

  svg.call(zoom)
  zoomBehavior = zoom
  zoomTarget = svg
  // 双击节点要用来下钻，必须禁掉 d3 默认的「双击放大」，否则会同时缩放
  svg.on('dblclick.zoom', null)
  // 点空白处取消连线选中（连线自己的 click 会 stopPropagation，不会走到这里）
  svg.on('click', () => {
    clearEdgeSelection()
    // 节点和连线的 click 都 stopPropagation 了，能走到这里的只有背景：顺手关掉抽屉
    if (selectedNode.value) closeDrawer()
  })

  // 加载全图时视角归位；下钻合并时沿用当前缩放，画面不跳
  if (resetView) {
    graphTransform = null
    svg.call(zoom.transform, d3.zoomIdentity)
  } else if (graphTransform) {
    svg.call(zoom.transform, graphTransform)
  }

  // ---------- 力学仿真 ----------
  const { anchors, sizes, cells } = clustered ? buildAnchors(nodes, width, height) : { anchors: new Map(), sizes: new Map(), cells: new Map() }
  cellById = cells
  const anchorOf = d => anchors.get(clusterOf(d)) || { x: width / 2, y: height / 2 }
  // 大簇压得更松（内部本来就要占更大面积），小簇压得紧一点才不会飘散
  const anchorStrength = d => {
    const size = sizes.get(clusterOf(d)) || 0
    if (!size) return 0.05
    // 锚点必须够硬，否则跨簇长链会把各簇拉回中心，格子空了、图缩在中间
    return size > 40 ? 0.42 : size > 15 ? 0.52 : 0.62
  }

  settled = false
  simulation = d3.forceSimulation(nodes)
      // 固定随机源：d3 的 manyBody/link/collide 在退化情形下会用 jiggle 打散对称，
      // 默认走 Math.random → 每次刷新布局都不一样。给定种子后同一份数据位置可复现
      .randomSource(mulberry32(LAYOUT_SEED))
      .force('link', d3.forceLink(links).id(d => d.id)
          // 簇内短、簇间长：这是「分区」和「不分簇」最大的区别，靠距离差把两块拉开
          .distance(l => (clustered ? (sameCluster(l) ? 38 : 220) : 120))
          .strength(l => (clustered ? (sameCluster(l) ? 0.9 : 0.01) : 1)))
      .force('charge', d3.forceManyBody().strength(clustered ? -55 : -400))   // 负值 = 互相排斥
      .force('collide', d3.forceCollide().radius(d => nodeRadius(d) + 4))
      .force('x', clustered
          ? d3.forceX(d => anchorOf(d).x).strength(anchorStrength)
          : d3.forceX(width / 2).strength(0.05))
      .force('y', clustered
          ? d3.forceY(d => anchorOf(d).y).strength(anchorStrength)
          : d3.forceY(height / 2).strength(0.05))

  if (!clustered && hullGroup) {
    hullGroup.selectAll('*').remove()
    clusterLabelEl?.selectAll('*').remove()
  }

  // ---------- 画连线 ----------
  ensureArrowDefs(d3.select(el))
  const link = container.append('g')
      .selectAll('line')
      .data(links)
      .join('line')
      // 颜色与透明度交给 applyVisualState 统一给：这里只管「有方向的关系画箭头」。
      // RELATED_TO 是对称的，加箭头等于替读者编一个方向出来，所以只有另外四种带箭头
      .attr('marker-end', l => (arrowed(l) ? 'url(#arrow-head)' : null))
      .attr('stroke', l => l.cross ? '#b9c4d0' : '#6f7f90')
      .attr('stroke-opacity', l => l.cross ? 0.18 : 0.55)
      .attr('stroke-width', 1.2)
      .style('cursor', 'pointer')
      .on('click', (event, d) => {
        event.stopPropagation()
        selectEdge(d)
      })

  // ---------- 画节点 ----------
  const node = container.append('g')
      .selectAll('circle')
      .data(nodes)
      .join('circle')
      // 打 class：画布里还有簇名药丸的 cl-dot 也是 circle，统一视觉出口时不能一起刷
      .attr('class', 'node')
      .attr('r', nodeRadius)
      .attr('fill', nodeFill)
      .attr('stroke', '#fff')
      .attr('stroke-width', 2)
      .style('cursor', 'pointer')
      .call(dragBehavior())
      .on('mouseenter', (event, d) => {
        highlightNeighbors(d)
      })
      .on('mouseleave', () => {
        clearHighlight()
      })
      .on('click', (event, d) => {
        event.stopPropagation()
        selectNode(d)
      })
      .on('dblclick', (event, d) => {
        expandNode(d)
      })

  // ---------- 画标签 ----------
  clusterLabelEl = container.append('g').attr('class', 'cluster-labels').style('pointer-events', 'none')

  const label = container.append('g').attr('class', 'node-labels')
      .selectAll('text')
      .data(nodes)
      .join('text')
      // 加 class：applyLabelFilter 原来用 selectAll('text') 会把簇名药丸的 text 一起
      // 当成节点标签重设 opacity（d 是主题对象，没有 degree → 全部被写成 0）
      .attr('class', 'nl')
      .text(d => d.name)
      .attr('font-size', d => (d.degree || 0) >= 10 ? 13 : 12)
      .attr('fill', '#3a4654')
      .attr('paint-order', 'stroke')
      .attr('stroke', '#fbfcfd')
      .attr('stroke-width', 3)
      .attr('stroke-linejoin', 'round')
      .attr('dx', d => nodeRadius(d) + 4)
      .attr('dy', 4)
      .style('pointer-events', 'none')

  // ---------- 每帧更新位置 ----------
  // 把节点对象上的坐标刷到 DOM。tick 用一次，仿真结束后归一化完还要再用一次
  const syncPositions = () => {
    link
        .attr('x1', d => d.source.x).attr('y1', d => d.source.y)
        // 收在目标节点的圆边上：箭头画在圆心会被后画的节点圆盖掉，等于没画
        .attr('x2', d => linkEndPoint(d).x).attr('y2', d => linkEndPoint(d).y)
    node.attr('cx', d => d.x).attr('cy', d => d.y)
    label.attr('x', d => d.x).attr('y', d => d.y)
  }

  // 两种布局都要在结束后收敛：自由布局同样会铺出画布，不收敛就会被视口切掉。
  // 用 tick 里「alpha 掉到很小」来收口，不再只靠 'end'：实测某些情况下 d3 的
  // end 事件没到（页面里没有一条收敛日志），节点就一直停在画布外
  const finalize = () => {
    if (settled) return
    settled = true
    // 先把点等比压回画布（字号不变），再同步 DOM、画凸包、按最终位置重算标签。
    // 漏掉 syncPositions 的症状：节点还停在画布外、凸包已经在画布里
    // 纵列已经把坐标算好（fx/fy 钉住），再做归一化会被整体缩放平移到画布左下角
    const colNow = columnState.value
    if (colNow) arrangeColumn(colNow.name, [colNow.up], [colNow.down])
    else normalizeLayout()
    syncPositions()
    // 半径跟着压缩比缩，否则「点距小了、圈没小」会挤成一片
    node.attr('r', nodeRadius)
    if (clustered) paintHulls()
    applyLabelFilter()
    fitOnNextEnd = false
  }
  simulation.on('end', finalize)

  simulation.on('tick', () => {
    if (!settled && simulation.alpha() < 0.02) finalize()
    // 不夹位置：夹在小矩形里会把节点挤成一列「珠子」。分区靠「短簇内链 + 锚点」实现，
    // 节点仍可越过格子边界一点，换来的形状是有机的团块
    syncPositions()
  })


  // 新生成的 DOM 默认全亮，重画后要把图例过滤状态与掌握度外圈重新套一遍
  applyNodeColors()
  applyLabelFilter()
  applyEdgeSelection()
}

/** 右下角的缩放按钮：以画布中心为锚点缩放，比滚轮好演示 */
function zoomBy(factor) {
  if (!zoomTarget || !zoomBehavior) return
  zoomTarget.transition().duration(180).call(zoomBehavior.scaleBy, factor)
}

function resetZoom() {
  if (!zoomTarget || !zoomBehavior) return
  graphTransform = null
  zoomTarget.transition().duration(220).call(zoomBehavior.transform, d3.zoomIdentity)
}

/**
 * 收敛布局：仿真结束后把整张图等比缩进画布。
 *
 * 为什么不直接调 zoom：缩放 transform 会把文字一起缩小（k=0.52 时 11px 变 5.7px，
 * 等于看不清），而按坐标等比压缩只缩小「点与点的距离」，字号不变。
 * 只缩不放：内容本来就小于画布时 k=1，不做任何改动。
 */
function normalizeLayout(padding = 36) {
  const el = svgRef.value
  if (!el || !drawnNodes.length) return
  const pts = drawnNodes.filter(n => n.x != null && n.y != null)
  if (pts.length < 2) return
  const minX = Math.min(...pts.map(n => n.x))
  const maxX = Math.max(...pts.map(n => n.x))
  const minY = Math.min(...pts.map(n => n.y))
  const maxY = Math.max(...pts.map(n => n.y))
  const dx = Math.max(maxX - minX, 1)
  const dy = Math.max(maxY - minY, 1)
  const w = el.clientWidth
  const h = el.clientHeight
  const fitK = Math.min((w - padding * 2) / dx, (h - padding * 2) / dy, 1)
  // 宽屏是 2:1 而力导向布局接近方形：完全按「装下」压，整图会缩成屏幕中间一小团，
  // 字和点都变小。所以给一个下限 0.82——装不下就允许溢出，靠拖动/缩放看边缘，
  // 至少保证「一眼看上去图是大的、字是清楚的」。
  const k = Math.max(fitK, Math.min(1, 0.82))
  if (!(k > 0.05)) return
  // 半径下限 0.62：再小就成「一根线」了，宁可略微溢出一点；多次归一化时按累计比缩放
  layoutScale = Math.max(0.62, Math.min(1, layoutScale * k))
  const cx = (minX + maxX) / 2
  const cy = (minY + maxY) / 2
  for (const n of pts) {
    n.x = (n.x - cx) * k + w / 2
    n.y = (n.y - cy) * k + h / 2
    // 被拖过的节点有固定坐标，压缩时必须一起挪，否则「钉住」的点会留在原地
    if (n.fx != null) n.fx = (n.fx - cx) * k + w / 2
    if (n.fy != null) n.fy = (n.fy - cy) * k + h / 2
  }
  // 允许溢出之后，顶部节点可能被顶到工具条底下：缩放完成后再整体下移。
  // 注意必须在缩放循环之后做——之前写在前面，坐标随后被覆盖，等于没做
  const top = Math.min(...pts.map(n => n.y))
  const shift = padding - top
  if (shift > 0) {
    for (const n of pts) {
      n.y += shift
      if (n.fy != null) n.fy += shift
    }
  }
}

/**
 * 适配窗口：按节点包围盒算缩放与位移，把整张图放进可视区。
 * 分区布局把节点铺满整个画布，固定 k=1 时边缘的簇会被工具条和视口切掉，
 * 所以分区模式默认走「适配」，用户想还原 1:1 再点「复位」。
 */
/**
 * 把一批节点装进视口：主题聚光灯用它把一簇放大到满屏，而不是让 133 个点散在四周。
 * minK 是缩放下限——缩放改的是相机，字会跟着变小；压到 0.5 时 12px 的标签只剩 6px，
 * 等于「放大了一簇、丢掉了所有名字」，所以宁可让边缘被裁掉，也要保住可读性。
 */
function fitNodeSet(nodes, padding = 56, minK = 0.2, duration = 260) {
  if (!zoomTarget || !zoomBehavior || !svgRef.value || !nodes.length) return
  const el = svgRef.value
  const w = el.clientWidth
  const h = el.clientHeight
  const xs = nodes.map(n => n.x).filter(v => v != null)
  const ys = nodes.map(n => n.y).filter(v => v != null)
  if (!xs.length || !ys.length) return
  const minX = Math.min(...xs)
  const maxX = Math.max(...xs)
  const minY = Math.min(...ys)
  const maxY = Math.max(...ys)
  const dx = Math.max(maxX - minX, 1)
  const dy = Math.max(maxY - minY, 1)
  // 取景要给「走廊」让出位置：它仍是 absolute 浮层，会把纵列最左边几个节点压住
  const rect = el.getBoundingClientRect()
  const railEl = document.querySelector('.rail')
  // 抽屉是 flex 子项，画布宽度已经扣掉它；只有「走廊」还是浮层，需要让开
  const insL = railEl ? Math.max(0, railEl.getBoundingClientRect().right - rect.left + 12) : 0
  const availW = Math.max(w - insL, 220)
  const k = Math.max(minK, Math.min(1.05, Math.min((availW - padding * 2) / dx, (h - padding * 2) / dy)))
  const transform = d3.zoomIdentity
      .translate(insL + availW / 2 - (k * (minX + maxX)) / 2, h / 2 - (k * (minY + maxY)) / 2)
      .scale(k)
  graphTransform = transform
  zoomTarget.transition().duration(duration).call(zoomBehavior.transform, transform)
}

function fitGraph(padding = 56) {
  if (!drawnNodes.length) return
  fitNodeSet(drawnNodes, padding)
}

/** 节点半径：度数越大画得越大 */
/**
 * 归一化会把坐标等比压缩，但圆半径是按度数算的常数。
 * 两者不一起缩，压缩后就会「点距变小、点没变小」——看起来挤在一起、圈也互相压。
 * layoutScale 跟着压缩比走，保证「点距 / 半径」的比例不变。
 */
let layoutScale = 1
/** 本轮仿真是否已收口：normalize / 凸包 / 标签只做一次 */
let settled = false

function nodeRadius(d) {
  return (6 + Math.min(d.degree || 0, 10) * 1.5) * layoutScale
}

/** 有方向的四种关系才画箭头：RELATED_TO 是对称的，加箭头等于替读者编一个方向出来 */
const TYPED_RELATIONS = new Set(['DEPENDS_ON', 'IS_A', 'USED_IN', 'CREATED_BY'])
function arrowed(l) {
  return TYPED_RELATIONS.has(l.relation)
}

/**
 * 箭头定义。fill 用 context-stroke：连线被选中变橙、跨簇变浅灰时箭头跟着变，
 * 不用为每种颜色各建一个 marker（Chromium 支持，答辩用的是同一个内核）
 */
function ensureArrowDefs(svg) {
  if (!svg.select('defs.arrow-defs').empty()) return
  svg.append('defs').attr('class', 'arrow-defs').append('marker')
      .attr('id', 'arrow-head')
      .attr('viewBox', '0 -5 10 10')
      .attr('refX', 9).attr('refY', 0)
      .attr('markerUnits', 'userSpaceOnUse')
      .attr('markerWidth', 7).attr('markerHeight', 7)
      .attr('orient', 'auto')
      .append('path')
      .attr('d', 'M0,-4L9,0L0,4')
      .attr('fill', 'context-stroke')
}

/** 连线收在目标节点圆边上：箭头若画在圆心会被后画的节点圆盖住，等于没画 */
function linkEndPoint(l) {
  const dx = l.target.x - l.source.x
  const dy = l.target.y - l.source.y
  const dist = Math.hypot(dx, dy) || 1
  const pad = arrowed(l) ? nodeRadius(l.target) + 2 : 0
  return { x: l.target.x - (dx / dist) * pad, y: l.target.y - (dy / dist) * pad }
}

/**
 * 把节点对象上的坐标一次性写进 DOM（不经过 tick）。
 * 纵列排布是「人工指定坐标」，仿真一跑 normalizeLayout 就会把它们重新压回一团，
 * 所以那条路径必须停仿真、自己刷这一遍。
 */
function applyPositionsNow() {
  if (!svgRef.value) return
  const svg = d3.select(svgRef.value)
  svg.selectAll('circle.node')
      .attr('cx', d => d.x)
      .attr('cy', d => d.y)
      .attr('r', nodeRadius)
  svg.selectAll('text.nl')
      .attr('x', d => d.x)
      .attr('y', d => d.y)
  svg.selectAll('g > line')
      .attr('x1', d => d.source.x)
      .attr('y1', d => d.source.y)
      .attr('x2', d => linkEndPoint(d).x)
      .attr('y2', d => linkEndPoint(d).y)
}

/** 拖拽行为 */
function dragBehavior() {
  return d3.drag()
      .on('start', (event, d) => {
        // 只记录「点之前是不是被钉住的」，不动力、不重启仿真。
        // 聚光灯纵列/主题分区会把 fx/fy 钉住，单纯点一下若照旧走 drag 的生命周期，
        // 松手时会把 fx/fy 清成 null —— 被点的那颗节点当场飞出纵列，就是「点击后节点漂移」。
        d.__pinnedFx = d.fx
        d.__pinnedFy = d.fy
        d.__moved = false
      })
      .on('drag', (event, d) => {
        if (!d.__moved) {
          d.__moved = true
          // 真的开始拖了才让仿真跑：单纯点击绝不重启，否则整张图会重新抖一遍
          if (!event.active) simulation.alphaTarget(0.3).restart()
        }
        d.fx = event.x
        d.fy = event.y
      })
      .on('end', (event, d) => {
        if (!event.active) simulation.alphaTarget(0)
        if (d.__moved) {
          d.fx = null      // 拖完松手：恢复自由，null 表示不再固定
          d.fy = null
          paintHulls()
        } else {
          // 单击：原样还回进入拖拽前的钉住状态（没钉过就是 null）
          d.fx = d.__pinnedFx ?? null
          d.fy = d.__pinnedFy ?? null
        }
        d.__moved = false
      })
}
</script>

<template>
  <div class="graph-page">
    <div class="page-bar">
      <h2>知识图谱</h2>
      <input
          v-model="keyword"
          class="search"
          placeholder="搜索知识点"
          @keyup.enter="handleSearch"
      />
      <button class="btn primary" @click="showCreateDialog = true">+ 新建笔记</button>
      <button class="btn" :disabled="loading || nodeCount === 0" @click="loadOverview">显示全图</button>
      <select
          v-model.number="minDegree"
          class="mini-select"
          title="只显示度数不低于它的节点（度数 = 连了几条关系）"
          :disabled="loading || nodeCount === 0"
          @change="redrawByFilter"
      >
        <option :value="0">全部节点</option>
        <option :value="2">度数 ≥ 2</option>
        <option :value="3">度数 ≥ 3</option>
        <option :value="4">度数 ≥ 4</option>
        <option :value="6">度数 ≥ 6</option>
      </select>
      <!-- 主题分区按钮暂时下线：分区视图在 133 点大簇上坐标会被拉到 4500+（bbox 越拉越大），
           修好之前只提供自由布局；toggleClusterLayout / 凸包 / chips 代码都保留 -->
      <button
          v-if="false"
          class="btn"
          :class="{ active: clusterLayout }"
          :disabled="loading || nodeCount === 0"
          :title="clusterLayout ? '切回自由布局（不按主题分区）' : '按主题聚簇分区排布，并用凸包圈出每一簇'"
          @click="toggleClusterLayout"
      >主题分区</button>
      <div class="seg" role="group" aria-label="着色方式">
        <button :class="{ active: colorMode === 'label' }" :disabled="loading || nodeCount === 0" @click="setColorMode('label')">类型</button>
        <button :class="{ active: colorMode === 'topic' }" :disabled="loading || nodeCount === 0" @click="setColorMode('topic')">主题</button>
        <button :class="{ active: colorMode === 'mastery' }" :disabled="loading || nodeCount === 0"
                title="按答题记录给节点上色：绿=掌握、黄=凑合、红=薄弱、灰=未测" @click="setColorMode('mastery')">掌握度</button>
        <button :class="{ active: colorMode === 'gap' }" :disabled="loading || nodeCount === 0"
                title="标出「没连上」的概念：红=完全孤立，黄=只连 1—2 条边，灰=连接充分" @click="setColorMode('gap')">缺口</button>
      </div>
      <button class="btn" :disabled="loading || nodeCount === 0" @click="exportGraphPng">导出 PNG</button>
      <button class="btn" :disabled="loading || nodeCount === 0" @click="exportGraphJson">导出 JSON</button>
      <span class="spacer"></span>
      <span class="hint-text">{{ hintText }}</span>
    </div>

    <p v-if="errorMsg" class="tip error">{{ errorMsg }}</p>
    <p v-if="graphNotice" class="tip info">{{ graphNotice }}</p>

    <!-- 主题筛选条：点一个主题只留这一块，其余压暗；「全部」取消 -->
    <div v-if="clusterLayout && focusChips.length" class="topic-chips">
      <button class="tchip" :class="{ on: focusedTopic == null }" @click="setFocusTopic(null)">全部 {{ nodeCount }}</button>
      <button
        v-for="c in focusChips"
        :key="c.id"
        class="tchip"
        :class="{ on: focusedTopic === c.id }"
        :style="focusedTopic === c.id ? { borderColor: colorOfTopic(c.id) } : null"
        @click="setFocusTopic(c.id)"
      >
        <i :style="{ background: colorOfTopic(c.id) }"></i>{{ c.name }} {{ c.size }}
      </button>
    </div>


    <div class="canvas-wrap">
      <svg ref="svgRef" class="canvas"></svg>
      <div v-if="loading" class="canvas-loading">加载中...</div>

      <!-- 聚光灯状态条：现在在看哪一档、光里有多少个节点、一键退出 -->
      <div
        v-if="spotlightTier > 0"
        class="spot-bar"
        :style="{
          right: selectedNode ? 'max(380px, min(680px, 48%))' : '12px',
          maxWidth: selectedNode
            ? 'calc(100% - 258px - max(380px, min(680px, 48%)))'
            : 'calc(100% - 270px)'
        }"
      >
        <span class="spot-tag">
          {{ spotlightTier === 1 ? '本主题' : spotlightTier === 2 ? '纵列' : '单节点' }}
        </span>
        <b>{{ spotlightName }}</b>
        <span class="spot-meta">光里 {{ spotlightCount }} 个节点</span>
        <span v-if="farCount" class="spot-meta">更远 {{ farCount }} 个在右侧</span>
        <button class="mini-btn" @click="clearSpotlight">退出聚光灯</button>
      </div>

      <!-- 优先级走廊：不知道从哪开始时，先按这张表走，而不是在图里乱点 -->
      <aside
      v-if="(spotlightTier > 0 || (!selectedNode && !selectedEdge)) && priorityQueue.length"
      ref="railRef"
      class="rail"
  >
        <h4>{{ railView === 'group' && currentGroup ? currentGroup.name : '优先级走廊' }}</h4>
        <p class="rail-hint">{{ railView === 'group' && currentGroup
          ? `这一类 ${currentGroup.size} 行 · 从最该补的开始`
          : railView === 'flat'
            ? `不分大类，${priorityQueue.length} 行按掌握度平铺`
            : '按大类分组 · 点进去只看这一类 · 没测的按 0% 计' }}</p>

        <!-- 第一层：大类页。一行一类，点它进类内页 -->
        <div v-if="railView === 'groups'" class="rail-list">
          <button
              v-for="g in railGroups"
              :key="g.id"
              class="rail-group-head"
              :title="`${g.name}：${g.size} 行${g.folded ? `（另有 ${g.folded} 个下位折在里面）` : ''}，平均 ${g.avg}%，最低 ${g.best}%`"
              @click.stop="openGroup(g.id)"
          >
            <span class="rail-group-name">{{ g.name }}</span>
            <span class="rail-group-count">{{ g.size }}</span>
            <span class="rail-meta">{{ g.avg }}%</span>
            <span class="rail-caret">›</span>
          </button>
        </div>

        <!-- 第二层：类内页 / 平铺页。列全部成员，顺序即复习顺序 -->
        <template v-else>
          <button class="rail-back" @click.stop="backToGroups">‹ 返回大类（{{ railGroups.length }} 类）</button>
          <div class="rail-list">
            <!-- 一族占一行：父行右侧「含 N」点开就地铺出下位，点下位才是进入下位本身 -->
            <div
                v-for="(r, i) in (railView === 'flat' ? priorityQueue : currentGroup.rows)"
                :key="r.name"
                class="rail-item"
            >
              <div class="rail-line">
                <button
                    class="rail-row"
                    :class="{ on: spotlightTier === 2 && r.name === spotlightName, fam: !!r.children?.length }"
                    @click="pickPriority(r)"
                >
                  <span class="rail-rank">{{ i + 1 }}</span>
                  <i class="dot" :style="{ background: MASTERY_COLORS[r.level] }"></i>
                  <span class="rail-name">{{ r.name }}</span>
                  <span v-if="railVisited.has(r.name)" class="rail-done" title="已经走过（记在本机，刷新不丢）">✓</span>
                  <span class="rail-meta" :title="railMetaTitle(r)">{{ railPercent(r) }}%</span>
                </button>
                <button
                    v-if="r.children?.length"
                    class="rail-fold"
                    :class="{ open: expandedFamilies.has(r.name) }"
                    :title="`「${r.name}」下面还收着 ${r.children.length} 个概念：${r.children.map(c => c.name).join('、')}`"
                    @click.stop="toggleFamily(r.name)"
                >含 {{ r.children.length }}</button>
              </div>
              <div v-if="r.children?.length && expandedFamilies.has(r.name)" class="rail-kids">
                <button
                    v-for="c in r.children"
                    :key="c.name"
                    class="rail-row kid"
                    :class="{ on: spotlightTier === 2 && c.name === spotlightName }"
                    @click="pickPriority(c)"
                >
                  <span class="rail-rank"></span>
                  <i class="dot" :style="{ background: MASTERY_COLORS[c.level] }"></i>
                  <span class="rail-name">{{ c.name }}</span>
                  <span v-if="railVisited.has(c.name)" class="rail-done" title="已经走过">✓</span>
                  <span class="rail-meta" :title="railMetaTitle(c)">{{ railPercent(c) }}%</span>
                </button>
              </div>
            </div>
          </div>
        </template>

        <p class="rail-foot">
          {{ railView === 'groups' ? '点一类 → 只看这一类的成员' : '点一行 → 换一条聚光灯，详情跟着换' }}
          <button v-if="railVisited.size" class="rail-reset" title="清掉所有勾，走廊从头排" @click.stop="clearRailVisited">清空已看</button>
        </p>
        <p v-if="foldedCount" class="rail-foot fold-note">
          已把 {{ foldedCount }} 个「属于某概念」的下位折进父行（{{ isaChildrenOf.size }} 族），点「含 N」展开
          <button class="rail-reset" title="一名一行，不折叠" @click.stop="toggleRailFold">取消折叠</button>
        </p>
        <p v-else-if="isaChildrenOf.size" class="rail-foot fold-note">
          已关闭折叠 · {{ isaChildrenOf.size }} 族下位各占一行
          <button class="rail-reset" title="把下位折进父行" @click.stop="toggleRailFold">重新折叠</button>
        </p>
        <button
          v-if="railView === 'groups'"
          class="rail-more"
          title="不想分类时，直接看全部候选的平铺列表"
          @click.stop="openFlat"
        >不分大类，看全部 {{ priorityQueue.length }} 行</button>
        <button
          v-else-if="nextGroup"
          class="rail-more"
          :title="`进入「${nextGroup.name}」（${nextGroup.size} 行）`"
          @click.stop="openNextGroup"
        >下一个大类：{{ nextGroup.name }} ›</button>
      </aside>

      <!-- 缩放控制：演示时不用滚轮也能放大到某个节点 -->
      <div class="zoom-ctl">
        <button title="放大" @click="zoomBy(1.35)">＋</button>
        <button title="缩小" @click="zoomBy(1 / 1.35)">－</button>
        <button class="wide" title="复位视图" @click="resetZoom">复位</button>
      </div>

      <aside v-if="selectedNode" class="drawer">
        <button class="drawer-close" aria-label="关闭详情" @click="closeDrawer">×</button>

        <!-- 笔记视图：点「出自笔记」里的标题，正文就地展开，不用离开图谱 -->
        <template v-if="drawerNote">
          <button class="note-back" @click="backToConcept">← 回到「{{ selectedNode.name }}」</button>
          <h3 class="note-title">{{ drawerNote.title }}</h3>
          <p class="note-meta">
            <span class="badge" :class="drawerNote.status">{{ drawerNote.status === 'parsed' ? '已解析' : '未解析' }}</span>
            <span>{{ (drawerNote.content || '').length }} 字</span>
            <span v-if="drawerNote.updatedAt">{{ String(drawerNote.updatedAt).replace('T', ' ').slice(0, 16) }}</span>
            <button class="mini-btn" @click="openNotePage(drawerNote.id)">阅读页打开 →</button>
          </p>
          <div class="markdown" v-html="noteBodyHtml"></div>
        </template>

        <template v-else>
        <h3>{{ selectedNode.name }}</h3>
        <span class="badge">{{ selectedNode.label }}</span>
        <button class="open-concept" title="在独立页面查看这个概念" @click="openConceptPage(selectedNode.name)">
          在独立页面打开 →
        </button>
        <p class="desc">{{ selectedNode.description || '暂无描述' }}</p>

        <!-- 三个出口：图谱只负责「发起动作」，答案和题目都落在各自页面里 -->
        <div class="drawer-quick">
          <button class="btn primary sm" @click="askAbout(selectedNode.name)">问它</button>
          <button class="btn sm" @click="practiceConcept(selectedNode.name)">复习它</button>
          <button class="btn sm" @click="orderReview(selectedNode.name)">按顺序复习</button>
          <button class="btn sm" title="只看它所在的这一簇" @click="spotlightTopic(clusterOf(selectedNode), clusterNameOf(selectedNode))">本主题</button>
          <button class="btn sm" title="只看它和一跳邻居" @click="spotlightAround(selectedNode.name, 3)">单节点</button>
          <button class="btn sm" title="在概念页看它的依赖顺序与出处" @click="openConceptPage(selectedNode.name)">概念页</button>
        </div>

        <p v-if="colorMode === 'gap'" class="gap-line" :class="'g-' + degreeOf(selectedNode.name)">
          <template v-if="degreeOf(selectedNode.name) === 0">
            它在图里没有任何关系 —— 完全孤立。补一篇提到它的笔记，或从邻居连一条边过来。
          </template>
          <template v-else-if="degreeOf(selectedNode.name) !== null && degreeOf(selectedNode.name) <= 2">
            它只连了 {{ degreeOf(selectedNode.name) }} 条边 —— 属于「单线概念」，往来自笔记里补它的上下文最有价值。
          </template>
          <template v-else>连接充分（{{ degreeOf(selectedNode.name) }} 条关系），不是缺口。</template>
        </p>

        <!-- 掌握度：把「这个点考得怎么样」放进节点详情，和图上的颜色互为解释 -->
        <div class="mastery-row" :class="'lv-' + (masteryOf(selectedNode.name)?.level || 'UNTESTED')">
          <span class="mastery-tag">
            {{ masteryOf(selectedNode.name) ? MASTERY_LABELS[masteryOf(selectedNode.name).level] : '未测' }}
          </span>
          <template v-if="masteryOf(selectedNode.name)">
            <span class="mastery-text">
              测过 {{ masteryOf(selectedNode.name).total }} 次 · 对 {{ masteryOf(selectedNode.name).correct }} 次
              · {{ masteryText(masteryOf(selectedNode.name).total, masteryOf(selectedNode.name).rate) }}
            </span>
          </template>
          <template v-else>
            <span class="mastery-text">还没有关于它的答题记录</span>
          </template>
        </div>

        <!-- 更远的结构：画布只排一层，两跳与「这一层多出来的」在这里单独排，可换排序 -->
        <div v-if="columnState && (columnState.farUp.length || columnState.farDown.length)" class="far-block">
          <div class="far-head">
            <h4>更远的结构</h4>
            <div class="far-sort">
              <button
                  v-for="opt in PANEL_SORTS"
                  :key="opt.key"
                  class="mini-btn"
                  :class="{ on: panelSort === opt.key }"
                  @click="panelSort = opt.key"
              >{{ opt.label }}</button>
            </div>
          </div>
          <p class="far-hint">画布只排直接一层（每侧前 5 个），更深的层在这里单独排 · 点任意一个，以它为中心重排</p>
          <div v-if="columnState.farUp.length" class="far-sec">
            <p class="far-title">更远的上游 · {{ columnState.farUp.length }} 个</p>
            <div class="far-chips">
              <button v-for="n in sortPanel(columnState.farUp)" :key="n" class="far-chip" @click="focusFromPanel(n)">{{ n }}</button>
            </div>
          </div>
          <div v-if="columnState.farDown.length" class="far-sec">
            <p class="far-title">更远的下游 · {{ columnState.farDown.length }} 个</p>
            <div class="far-chips">
              <button v-for="n in sortPanel(columnState.farDown)" :key="n" class="far-chip" @click="focusFromPanel(n)">{{ n }}</button>
            </div>
          </div>
        </div>

        <!-- 宽面板：左边看关系、右边直接进原文，不用滚到底部找「出自笔记」 -->
        <div class="drawer-cols">
          <div class="col">
            <h4>关联知识点</h4>
            <ul>
              <li v-for="(nb, i) in selectedNode.neighbors" :key="i" class="neighbor-row">
                <span class="neighbor-text">
                  {{ nb.outgoing ? '→' : '←' }}
                  <b>{{ nb.relation }}</b>
                  {{ nb.otherName }}
                </span>
                <span class="neighbor-ops">
                  <button class="mini-btn" @click="openEdgeEditor(edgeOfNeighbor(nb))">改类型</button>
                  <button class="mini-btn danger" @click="confirmDeleteEdge(edgeOfNeighbor(nb))">删除</button>
                </span>
              </li>
              <li v-if="!selectedNode.neighbors.length" class="empty-row">还没有关联知识点</li>
            </ul>
          </div>
          <div class="col">
            <h4>出自笔记 <span class="col-hint">点标题就地读正文</span></h4>
            <ul>
              <li v-for="sn in selectedNode.sourceNotes" :key="sn.noteId" class="src-row">
                <button class="src-note" @click="openSourceNote(sn)">
                  <span class="src-title">{{ sn.title }}</span>
                  <span class="src-go">{{ drawerNoteLoading ? '载入中…' : '正文 →' }}</span>
                </button>
              </li>
              <li v-if="!selectedNode.sourceNotes.length" class="empty-row">没有溯源笔记</li>
            </ul>
            <div class="drawer-actions">
              <button class="btn" @click="openMergePanel">合并到其他实体…</button>
              <button class="btn danger" @click="confirmDeleteNode">删除此实体</button>
            </div>
          </div>
        </div>

        </template>
      </aside>

      <!-- 点中连线后的操作条：三要素即后端的边标识 -->
      <div v-if="selectedEdge" class="edge-bar">
        <span class="edge-text">
          {{ selectedEdge.source }} -[{{ selectedEdge.relation }}]→ {{ selectedEdge.target }}
        </span>
        <button class="mini-btn" @click="openEdgeEditor(selectedEdge)">改类型</button>
        <button class="mini-btn danger" @click="confirmDeleteEdge(selectedEdge)">删除</button>
        <button class="mini-btn" title="取消选中" @click="clearEdgeSelection">×</button>
      </div>

      <div v-if="showLegend" class="legend">
        <template v-if="colorMode === 'label'">
          <span
              v-for="item in presentLabels"
              :key="item.label"
              class="legend-item"
              :class="{ off: hiddenLabels.has(item.label), static: presentLabels.length < 2 }"
              :title="presentLabels.length > 1 ? '点击隐藏/显示这类实体' : ''"
              @click="presentLabels.length > 1 && toggleLabel(item.label)"
          >
            <i :style="{ background: LABEL_COLORS[item.label] }"></i>{{ item.label }}
            <em class="legend-count">{{ item.count }}</em>
          </span>
          <span v-if="presentLabels.length < 2" class="legend-note">本语料只有一类实体，颜色即实体类型</span>
        </template>
        <template v-else-if="colorMode === 'topic'">
          <!-- 主题模式下实体过滤仍可点；颜色图例改为说明——32 个主题列不下，明细在「主题」页 -->
          <span
              v-for="item in presentLabels"
              :key="'f-' + item.label"
              class="legend-item"
              :class="{ off: hiddenLabels.has(item.label), static: presentLabels.length < 2 }"
              :title="presentLabels.length > 1 ? '点击隐藏/显示这类实体（着色与它无关）' : ''"
              @click="presentLabels.length > 1 && toggleLabel(item.label)"
          >
            {{ item.label }}
          </span>
          <span class="legend-note">颜色 = 主题聚簇，明细见「主题」页 · 灰色 = 未归类</span>
        </template>
        <template v-else-if="colorMode === 'gap'">
          <span class="legend-item static"><i :style="{ background: GAP_COLORS.ISOLATED }"></i>完全孤立</span>
          <span class="legend-item static"><i :style="{ background: GAP_COLORS.LEAF }"></i>单线（1—2 条边）</span>
          <span class="legend-item static"><i :style="{ background: GAP_COLORS.OK }"></i>连接充分</span>
          <span class="legend-note">点红色/黄色节点看它只连了谁 · 「去补一篇笔记」比「再多加一个功能」更能减少缺口</span>
        </template>
        <template v-else>
          <!-- 掌握度模式：颜色说明 + 与统计页对齐的数字，避免「图上一片灰但不知道为什么」-->
          <span v-for="(text, level) in MASTERY_LABELS" :key="level" class="legend-item static">
            <i :style="{ background: MASTERY_COLORS[level] }"></i>{{ text }}
          </span>
          <span class="legend-note">
            已测 {{ masterySummary?.testedCount ?? 0 }} / {{ masterySummary?.conceptCount ?? 0 }} 个概念
            · 正确率 {{ Math.round((masterySummary?.correctRate ?? 0) * 100) }}%（{{ masterySummary?.correctAnswers ?? 0 }}/{{ masterySummary?.totalAnswers ?? 0 }}）
            · 没考过的概念显示为灰色，点节点可「去练这一块」
          </span>
        </template>
      </div>
    </div>

    <ModalShell
        v-if="showCreateDialog"
        title="新建笔记并自动解析"
        :closable="!creating"
        @close="showCreateDialog = false"
    >
      <p>写一段技术笔记，创建后自动解析并抽取实体关系加入图谱。</p>
      <input v-model="newNote.title" placeholder="标题，例如：Transformer 笔记" />
      <textarea
          v-model="newNote.content"
          rows="12"
          placeholder="粘贴正文，例如：Transformer 的核心是自注意力机制..."
      ></textarea>
      <template #actions>
        <button class="btn" :disabled="creating" @click="showCreateDialog = false">取消</button>
        <button class="btn primary" :disabled="creating" @click="createNoteAndQueue">
          {{ creating ? '已提交，等解析…' : '创建' }}
        </button>
      </template>
    </ModalShell>

    <!-- 改关系类型：选项来自后端白名单，前端不另存一份 -->
    <ModalShell v-if="editEdge" title="修改关系类型" @close="editEdge = null">
      <p class="dialog-hint">
        {{ editEdge.source }} → {{ editEdge.target }}
      </p>
      <select v-model="editEdge.newRelation" class="relation-select">
        <option v-for="r in relations" :key="r" :value="r">{{ r }}</option>
      </select>
      <template #actions>
        <button class="btn" @click="editEdge = null">取消</button>
        <button
            class="btn primary"
            :disabled="editEdge.newRelation === editEdge.relation"
            @click="submitEdgeEdit"
        >
          保存
        </button>
      </template>
    </ModalShell>

    <!-- 合并重复实体 -->
    <ModalShell v-if="mergePanel && selectedNode" title="合并实体" @close="mergePanel = null">
      <p class="dialog-hint">
        把「{{ selectedNode.name }}」合并到另一个实体：它的关系会重连过去，重复的边自动去重，
        合并后被合并的实体不再存在。
      </p>
      <div class="merge-search">
        <input
            v-model="mergePanel.keyword"
            placeholder="搜索目标实体名"
            @keyup.enter="searchMergeCandidates"
        />
        <button class="btn" @click="searchMergeCandidates">搜索</button>
      </div>
      <ul class="merge-list">
        <li v-for="c in mergePanel.candidates" :key="c.id">
          <span>{{ c.name }} <em class="badge">{{ c.label }}</em></span>
          <button class="mini-btn" @click="submitMerge(c.name)">合并到这里</button>
        </li>
        <li v-if="mergePanel.keyword && !mergePanel.candidates.length" class="empty-row">
          没有匹配的实体
        </li>
      </ul>
      <template #actions>
        <button class="btn" @click="mergePanel = null">取消</button>
      </template>
    </ModalShell>
  </div>
</template>

<style scoped>
.graph-page {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  position: relative;
}

.search {
  width: 200px;
  padding: 6px 12px;
  font-family: inherit;
  font-size: 13px;
  color: var(--color-text);
  background: var(--color-surface);
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  outline: none;
}
.search:focus { border-color: var(--color-primary); }
.hint-text { font-size: 12px; color: var(--color-text-faint); }

/* 着色模式按钮：主题模式激活时给出选中态 */
.page-bar .btn.active {
  border-color: var(--color-primary);
  color: var(--color-primary-dark);
  background: #eef4fa;
}

/* 主题筛选条：压在画布左上，横向可滚，不抢画布空间 */
.topic-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding: 8px 24px 9px;
  background: var(--color-surface);
  border-bottom: 1px solid var(--color-border);
  flex: none;
}

.tchip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 24px;
  padding: 0 9px;
  border-radius: 12px;
  border: 1px solid rgba(120, 140, 160, 0.35);
  background: rgba(255, 255, 255, 0.9);
  color: #5b6b7c;
  font-size: 12px;
  line-height: 1;
  cursor: pointer;
  transition: all 0.15s;
}

.tchip i {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex: none;
}

.tchip:hover {
  border-color: var(--color-primary);
  color: var(--color-primary);
}

.tchip.on {
  border-color: var(--color-primary);
  color: #22303c;
  font-weight: 600;
  box-shadow: 0 2px 8px rgba(40, 60, 80, 0.12);
}

.zoom-ctl {
  position: absolute;
  right: 16px;
  bottom: 18px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 6px;
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: 10px;
  box-shadow: var(--shadow-md);
}

.zoom-ctl button {
  width: 34px;
  height: 30px;
  font-size: 15px;
  line-height: 1;
  color: var(--color-text-secondary);
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: 7px;
  cursor: pointer;
  transition: background .14s ease, color .14s ease, border-color .14s ease;
}

.zoom-ctl button.wide { font-size: 11.5px; }

.zoom-ctl button:hover {
  color: var(--color-primary-dark);
  background: var(--color-primary-faint, #eef3fa);
  border-color: var(--color-primary);
}

.canvas-wrap {
  position: relative;
  flex: 1;
  min-height: 0;
  display: flex;
}
.canvas {
  flex: 1;
  width: 100%;
  min-width: 0;
  display: block;
  background: var(--color-bg);
}

/*
 * 聚光灯切换时「光里 / 光外」是渐变的，不是啪一下换掉。
 * d3 直接写 style.opacity，所以这里只加过渡、不设值；:deep 是因为这些元素由 d3 建，
 * scoped 属性选不中。只过渡 opacity/fill：位置由 d3 的 attr 过渡管，两者不打架。
 */
.canvas :deep(circle.node) {
  transition: opacity .3s ease, fill .3s ease, stroke .3s ease;
}
.canvas :deep(text.nl) {
  transition: opacity .3s ease;
}
.canvas :deep(g > line) {
  transition: stroke-opacity .3s ease;
}

/* 加载提示浮在画布上，不挤占 svg 高度（否则每次加载画布都会抖一下） */
.canvas-loading {
  position: absolute;
  top: 16px;
  left: 50%;
  transform: translateX(-50%);
  padding: 6px 16px;
  font-size: 12px;
  color: var(--color-text-secondary);
  background: rgba(255, 255, 255, .95);
  border: 1px solid var(--color-border);
  border-radius: 999px;
  box-shadow: var(--shadow-sm);
  z-index: 12;
  pointer-events: none;
}

.legend {
  position: absolute;
  right: 72px;
  bottom: 16px;
  max-width: min(760px, calc(100% - 320px));
  justify-content: flex-end;
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  padding: 8px 14px;
  font-size: 12px;
  color: var(--color-text-secondary);
  background: rgba(255, 255, 255, .92);
  border: 1px solid var(--color-border);
  border-radius: 6px;
  z-index: 10;
}
.legend-item {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 4px;
  border-radius: var(--radius-sm);
  cursor: pointer;
  user-select: none;
}
.legend-item:hover { background: #f0f4f8; }
.legend-item.off { opacity: .4; text-decoration: line-through; }
.legend-count {
  font-style: normal;
  font-size: 11px;
  color: var(--color-text-faint);
  margin-left: 1px;
}
.legend-note {
  display: inline-flex;
  align-items: center;
  color: var(--color-text-faint);
  user-select: none;
}
.legend i {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  display: inline-block;
}

.drawer {
  /* 抽屉是画布的兄弟节点、不是浮层：占掉宽度而不是盖住画面。
     absolute 浮层时聚光灯纵列右端会被面板压住；改成 flex 子项后画布真的变窄，
     ResizeObserver 只平移相机，不会有内容被遮。 */
  position: relative;
  flex: 0 0 min(680px, 48%);
  min-width: 380px;
  height: 100%;
  padding: 20px;
  overflow-y: auto;
  background: var(--color-surface);
  border-left: 1px solid var(--color-border);
  box-shadow: -2px 0 8px rgba(0, 0, 0, .08);
  z-index: 11;
}
.drawer-close {
  position: absolute;
  top: 12px;
  right: 12px;
  width: 26px;
  height: 26px;
  font-size: 18px;
  line-height: 1;
  color: var(--color-text-muted);
  background: none;
  border: none;
  cursor: pointer;
}
.drawer-close:hover { color: var(--color-text); }
.drawer h3 { margin-bottom: 8px; padding-right: 26px; }
.badge {
  display: inline-block;
  padding: 2px 8px;
  font-size: 12px;
  color: #666;
  background: #eef2f5;
  border-radius: 10px;
}
.desc { margin: 12px 0 20px; font-size: 13px; line-height: 1.6; color: var(--color-text-secondary); }
.drawer h4 { margin: 16px 0 8px; font-size: 13px; color: var(--color-text-muted); }
.drawer ul { list-style: none; font-size: 13px; }
.drawer li { padding: 5px 0; border-bottom: 1px solid #f2f2f2; }
.drawer li.neighbor-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.neighbor-text { flex: 1; min-width: 0; word-break: break-all; }
.neighbor-ops { display: flex; gap: 4px; flex-shrink: 0; }
.empty-row { color: var(--color-text-faint); }

.drawer-quick {
  display: flex;
  gap: 6px;
  margin: 10px 0 2px;
}

.drawer-quick .btn {
  flex: 1;
  padding: 6px 8px;
  font-size: 12px;
  border-radius: 7px;
}

/* 缺口模式下抽屉顶部的解释：用左侧色条区分「孤立 / 单线 / 正常」 */
.gap-line {
  margin: 8px 0 0;
  padding: 7px 9px;
  font-size: 12px;
  line-height: 1.6;
  border-radius: 6px;
  background: #f7f8fa;
  border-left: 3px solid var(--color-border);
  color: var(--color-text-muted);
}

.gap-line.g-0 { border-left-color: #d1495b; background: #fdf0f1; color: #8c2f3a; }
.gap-line.g-1, .gap-line.g-2 { border-left-color: #e8b44a; background: #fdf7e8; color: #7a5a12; }

.drawer-actions {
  position: sticky;
  bottom: -20px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 24px;
  padding: 12px 0 4px;
  background: var(--color-surface);
}
.drawer-actions .btn { width: 100%; }

.open-concept {
  display: inline-block;
  margin: 2px 0 6px;
  padding: 0;
  border: none;
  background: none;
  color: var(--color-primary);
  font-size: 13px;
  cursor: pointer;
}
.open-concept:hover { text-decoration: underline; }

/* 点中连线后的操作条：浮在画布底部中间，不挡住图例 */
.edge-bar {
  position: absolute;
  left: 50%;
  bottom: 16px;
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  gap: 8px;
  max-width: 80%;
  padding: 8px 12px;
  font-size: 12px;
  color: var(--color-text-secondary);
  background: rgba(255, 255, 255, .96);
  border: 1px solid var(--color-border);
  border-radius: 6px;
  box-shadow: var(--shadow-sm);
  z-index: 12;
}
.edge-text { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

.mini-btn {
  padding: 2px 8px;
  font-family: inherit;
  font-size: 11px;
  color: var(--color-text-secondary);
  background: #f5f7fa;
  border: 1px solid var(--color-border);
  border-radius: 4px;
  cursor: pointer;
  white-space: nowrap;
}
.mini-btn:hover { background: #eef2f7; }
.mini-btn.danger { color: #c0392b; border-color: #f0c4be; background: #fff6f5; }
.mini-btn.danger:hover { background: #ffeceb; }

.dialog-hint { font-size: 13px; line-height: 1.6; color: var(--color-text-secondary); }
.relation-select {
  width: 100%;
  margin-top: 12px;
  padding: 8px 10px;
  font-family: inherit;
  font-size: 13px;
  color: var(--color-text);
  background: var(--color-surface);
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
}
.merge-search { display: flex; gap: 8px; margin: 12px 0; }
.merge-search input { flex: 1; padding: 6px 10px; font-family: inherit; font-size: 13px; border: 1px solid var(--color-border-strong); border-radius: var(--radius-sm); }
.merge-list { list-style: none; max-height: 220px; overflow-y: auto; }
.merge-list li { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 6px 0; font-size: 13px; border-bottom: 1px solid #f2f2f2; }
.merge-list .badge { margin-left: 4px; font-style: normal; }

@media (max-width: 900px) {
  .search { width: 160px; }
  .hint-text { display: none; }
}
@media (max-width: 560px) {
  .search { flex: 1 1 140px; width: auto; min-width: 0; }
}
/* 着色方式：三个小按钮代替原来的「按主题着色」切换，一次看清有几种看法 */
.seg { display: inline-flex; border: 1px solid var(--color-border); border-radius: 9px; overflow: hidden; background: #fff; }
.seg button {
  border: 0; background: transparent; padding: 0 12px; height: 32px;
  font-size: 13px; color: var(--color-text-sub); cursor: pointer;
}
.seg button + button { border-left: 1px solid var(--color-border); }
.seg button:hover { background: var(--color-surface-2); color: var(--color-primary); }
.seg button.active { background: var(--color-primary); color: #fff; }

/* 图例里不可点的纯色说明项（掌握度/主题模式用） */
.legend-item.static { cursor: default; }
.legend-item.static:hover { background: transparent; }

/* 抽屉里的掌握度行：颜色与图上节点同源，看一眼就知道「这个点的红是不是真的」 */
.mastery-row {
  display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
  margin: 10px 0 4px; padding: 8px 10px; border-radius: 9px;
  background: #f7f9fc; border: 1px solid var(--color-border); font-size: 12px;
}
.mastery-tag { padding: 1px 8px; border-radius: 999px; color: #fff; font-weight: 600; }
.mastery-row.lv-MASTERED .mastery-tag { background: #3f9e6a; }
.mastery-row.lv-SHAKY .mastery-tag { background: #e8b44a; }
.mastery-row.lv-WEAK .mastery-tag { background: #d9534f; }
.mastery-row.lv-PROBING .mastery-tag { background: #9aa4af; }
.mastery-row.lv-UNTESTED .mastery-tag { background: #b9c2cc; }
.mastery-text { color: var(--color-text-sub); }
.mastery-row .mini-btn { margin-left: auto; }/* 最小度数下拉：和 .btn 同高同边框，混在工具栏里不突兀 */
.mini-select {
  height: 32px; padding: 0 26px 0 10px; border-radius: 8px;
  border: 1px solid var(--color-border); background: #fff; color: var(--color-text);
  font-size: 13px; cursor: pointer;
  appearance: none;
  background-image: url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 12 12'><path d='M3 4.5L6 8l3-3.5' fill='none' stroke='%236b7885' stroke-width='1.4' stroke-linecap='round'/></svg>");
  background-repeat: no-repeat;
  background-position: right 8px center;
}
.mini-select:hover { border-color: var(--color-primary); }
.mini-select:disabled { opacity: .5; cursor: not-allowed; }/* ---------- 聚光灯状态条 ---------- */
.spot-bar {
  position: absolute;
  top: 10px;
  /* 走廊常驻左上（left 12 + width 234），状态条原来按画布居中，
     左半截会被走廊压住——「纵列」两个字直接被盖掉。
     现在改成在「走廊右边缘 → 抽屉左边缘」这段空白里居中：
     left 让开走廊，right 由模板按抽屉是否打开绑定，width:max-content + margin auto 居中 */
  left: 258px;
  right: 12px;
  width: max-content;
  margin: 0 auto;
  z-index: 6;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 10px;
  background: rgba(255, 255, 255, 0.96);
  border: 1px solid #e2e6ea;
  border-radius: 18px;
  white-space: nowrap;
  box-shadow: 0 2px 10px rgba(20, 40, 70, 0.08);
  font-size: 12px;
  color: #3a4654;
}
/* 概念名可能很长：状态条不换行，长名字自己省略，别把「退出聚光灯」挤出画面 */
.spot-bar b {
  font-size: 13px;
  color: #1f2d3d;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}
.spot-tag {
  padding: 1px 8px;
  border-radius: 10px;
  background: #eef4ff;
  color: #2b6cb0;
  font-weight: 600;
}
.spot-meta { color: #7a8794; }

/* ---------- 优先级走廊（左侧） ---------- */
.rail {
  position: absolute;
  top: 12px;
  left: 12px;
  /* 要盖过左下角的图例（z-index 10）：展开成 300 行时二者会在底部重叠，
     图例压在「收起」按钮上会让按钮点不动 */
  z-index: 12;
  /* 234px：大类名比原来的概念名长（「细胞的结构与统一性」要 9 个字），208px 会被截成
     「细胞的结构与统…」——截断的类名等于没有类名，宁可把卡片放宽一点 */
  width: 234px;
  max-height: calc(100% - 24px);
  display: flex;
  flex-direction: column;
  padding: 10px 10px 8px;
  background: rgba(255, 255, 255, 0.96);
  border: 1px solid #e2e6ea;
  border-radius: 10px;
  box-shadow: 0 2px 10px rgba(20, 40, 70, 0.08);
}
/* 只有列表滚动：标题、脚注、展开按钮固定在卡片里，300 行铺开时也能随手收起 */
.rail-list {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  margin: 0 -4px;
  padding: 0 4px;
  scrollbar-width: thin;
}
.rail-more {
  flex: 0 0 auto;
  margin-top: 6px;
  padding: 5px 6px;
  font-size: 11px;
  color: #2f6fd0;
  background: #f3f7fd;
  border: 1px solid #dbe6f5;
  border-radius: 6px;
  cursor: pointer;
}
.rail-more:hover { background: #e8f1fd; }
.rail h4 { margin: 0 0 2px; font-size: 13px; color: #1f2d3d; }
.rail-hint { margin: 0 0 8px; font-size: 11px; color: #8a96a3; line-height: 1.5; }

/* 大类行：一行装下类名 + 成员数 + 该类平均掌握度 + 进入箭头。
   这里是「门」，不是「抽屉」——点了会换页，所以右侧是 › 而不是 ▾ */
.rail-group-head {
  display: flex;
  align-items: center;
  gap: 5px;
  width: 100%;
  padding: 7px 4px;
  border: 0;
  border-bottom: 1px solid #eef2f6;
  border-radius: 6px;
  background: transparent;
  cursor: pointer;
  text-align: left;
  font-size: 12px;
  font-weight: 600;
  color: #2c3a49;
}
.rail-group-head:hover { background: #f4f7fb; color: #1b4b8f; }
.rail-caret { width: 8px; color: #9aa4af; font-size: 13px; flex: none; }
.rail-group-head:hover .rail-caret { color: #2f6fd0; }
.rail-group-name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
/* 成员数：让「这一类到底有多少条」不用点进去就知道 */
.rail-group-count {
  min-width: 16px;
  padding: 0 4px;
  border-radius: 8px;
  background: #eef2f7;
  color: #6b7885;
  font-size: 10px;
  font-weight: 500;
  text-align: center;
  font-variant-numeric: tabular-nums;
}
/* 类内页顶部「‹ 返回大类」：退路要一直在，不能靠浏览器后退 */
.rail-back {
  display: block;
  width: 100%;
  margin: 0 0 6px;
  padding: 4px 6px;
  border: 0;
  border-radius: 6px;
  background: #f4f7fb;
  color: #2f5d8a;
  font-size: 11px;
  text-align: left;
  cursor: pointer;
}
.rail-back:hover { background: #e8f1fd; color: #1b4b8f; }
.rail-row {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 1 1 auto;
  min-width: 0;
  padding: 5px 4px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  cursor: pointer;
  text-align: left;
  font-size: 12px;
  color: #3a4654;
}
/* 一行 = 主按钮 + 右侧「含 N」。主按钮自己不再占满宽度，否则折叠按钮会被挤到下一行 */
.rail-item { display: block; }
.rail-line { display: flex; align-items: center; gap: 2px; }
/* 族行（收了下位的那行）：左侧加一道细竖线，暗示「它是个容器」而不是普通概念 */
.rail-row.fam .rail-name { font-weight: 600; color: #1f2d3d; }
.rail-fold {
  flex: none;
  padding: 2px 5px;
  border: 1px solid #dbe6f5;
  border-radius: 999px;
  background: #f3f7fd;
  color: #2f6fd0;
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
}
.rail-fold:hover { background: #e8f1fd; }
.rail-fold.open { background: #2f6fd0; border-color: #2f6fd0; color: #fff; }
/* 展开出来的下位：缩进 + 左侧竖线，读作「这几个属于上面那行」 */
.rail-kids {
  margin: 0 0 2px 14px;
  padding-left: 6px;
  border-left: 2px solid #e3ebf5;
}
.rail-row.kid { font-size: 11.5px; color: #55636f; }
.rail-row:hover { background: #f2f6fb; }
.rail-row.on {
  background: #e8f1ff;
  box-shadow: inset 3px 0 0 #2f6fd0;
  color: #1b4b8f;
  font-weight: 600;
}
.rail-rank { width: 14px; color: #9aa4af; font-variant-numeric: tabular-nums; }
.rail-row .dot { width: 8px; height: 8px; border-radius: 50%; flex: none; border: 1px solid rgba(0, 0, 0, 0.06); }
.rail-name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rail-meta { color: #8a96a3; font-size: 11px; font-variant-numeric: tabular-nums; }
.rail-foot { margin: 8px 0 0; font-size: 11px; color: #9aa4af; line-height: 1.5; }
.rail-reset {
  margin-left: 4px; padding: 0; border: 0; background: none; cursor: pointer;
  font: inherit; color: #5b7fa6; text-decoration: underline; text-underline-offset: 2px;
}
.rail-reset:hover { color: #2f5d8a; }
/* 本会话走过的那一条：不隐藏，只沉到同档末尾并打勾 */
.rail-done { margin-left: 4px; font-size: 11px; color: #2e9e5b; }

/* ---------- 抽屉第三块：更远的结构（两跳不铺画布，在这里单独排） ---------- */
.far-block { margin-top: 14px; padding-top: 10px; border-top: 1px dashed #e6ebf2; }
.far-head { display: flex; align-items: center; gap: 10px; }
.far-head h4 { margin: 0; font-size: 13px; color: #35404d; }
.far-sort { display: flex; gap: 4px; margin-left: auto; }
.far-sort .mini-btn { padding: 2px 8px; font-size: 11px; }
.far-sort .mini-btn.on { background: #2f6fd0; border-color: #2f6fd0; color: #fff; }
.far-hint { margin: 6px 0 10px; font-size: 11px; color: #9aa4af; line-height: 1.5; }
.far-sec + .far-sec { margin-top: 10px; }
.far-title { margin: 0 0 6px; font-size: 12px; color: #5a6673; }
.far-chips { display: flex; flex-wrap: wrap; gap: 6px; }
.far-chip {
  max-width: 100%;
  padding: 3px 9px;
  font-size: 12px;
  color: #2c3540;
  background: #f4f7fb;
  border: 1px solid #e2e9f2;
  border-radius: 999px;
  cursor: pointer;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.far-chip:hover { background: #e8f1ff; border-color: #c9dcf5; color: #1d4f9a; }

/* ---------- 抽屉第二视图：就地读笔记 ---------- */
.note-back {
  margin-bottom: 10px;
  padding: 4px 8px;
  font-size: 12px;
  color: #2f6fd0;
  background: #f2f7ff;
  border: none;
  border-radius: 6px;
  cursor: pointer;
}
.note-back:hover { background: #e4efff; }
.note-title { margin: 2px 0 8px; padding-right: 26px; font-size: 17px; line-height: 1.4; }
.note-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  margin-bottom: 14px;
  font-size: 12px;
  color: var(--color-text-muted);
}
.markdown {
  font-size: 13.5px;
  line-height: 1.8;
  color: var(--color-text);
  word-break: break-word;
}
.markdown :deep(h1),
.markdown :deep(h2),
.markdown :deep(h3),
.markdown :deep(h4) { margin: 14px 0 8px; line-height: 1.4; }
.markdown :deep(h2) { font-size: 17px; }
.markdown :deep(h3) { font-size: 15px; }
.markdown :deep(p) { margin: 8px 0; }
.markdown :deep(ul),
.markdown :deep(ol) { margin: 8px 0; padding-left: 22px; list-style: revert; }
.markdown :deep(li) { margin: 3px 0; border: none; padding: 0; }
.markdown :deep(code) { padding: 1px 5px; font-size: 12.5px; background: #f5f7fa; border-radius: 4px; }
.markdown :deep(pre) { padding: 10px 12px; overflow-x: auto; background: #f5f7fa; border-radius: 8px; }
.markdown :deep(blockquote) { margin: 8px 0; padding: 4px 12px; color: var(--color-text-muted); border-left: 3px solid #dde5ef; }
.markdown :deep(hr) { margin: 14px 0; border: none; border-top: 1px solid var(--color-border); }

/* 出自笔记：整行可点，右侧给「正文 →」提示它会在本面板展开 */
.drawer li.src-row { padding: 0; border-bottom: none; }
.src-note {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  width: 100%;
  padding: 7px 8px;
  font-size: 13px;
  text-align: left;
  color: var(--color-text);
  background: none;
  border: none;
  border-radius: 6px;
  cursor: pointer;
}
.src-note:hover { color: #1b4b8f; background: #f2f7ff; }
.src-title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.src-go { flex: none; font-size: 12px; color: #2f6fd0; }

/* ---------- 宽面板两列：左关系、右原文 ---------- */
.drawer-cols {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 0 18px;
  align-items: start;
}
@media (max-width: 1180px) {
  .drawer-cols { grid-template-columns: 1fr; }
}
.col-hint { margin-left: 6px; font-size: 11px; font-weight: 400; color: #8a97a8; }
</style>
