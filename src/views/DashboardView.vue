<script setup>
import { computed, nextTick, ref, onMounted, onUnmounted, watch } from 'vue'
// 按需引入 echarts：只要饼图 + 柱状图，避免把整个 echarts 打进包里（整包约 1 MB）
import * as echarts from 'echarts/core'
import { PieChart, BarChart, RadarChart } from 'echarts/charts'
import { TitleComponent, TooltipComponent, GridComponent, AxisPointerComponent, RadarComponent, LegendComponent } from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'
import { getStats, getGaps } from '@/api/graph'
import { getReviewMastery, getReviewPlan } from '@/api/review'
import { LABEL_COLORS, FALLBACK_COLOR } from '@/constants/colors'
import { masteryText } from '@/utils/mastery'
import { useRoute, useRouter } from 'vue-router'
import TopicStructurePanel from '@/components/TopicStructurePanel.vue'

echarts.use([PieChart, BarChart, RadarChart, TitleComponent, TooltipComponent, GridComponent, AxisPointerComponent, RadarComponent, LegendComponent, CanvasRenderer])

const loading = ref(false)
const errorMsg = ref('')
const stats = ref(null)

/** 知识缺口（断层诊断）：与 stats 分开加载，图算失败不该让整页白屏 */
const gaps = ref(null)
const gapsLoading = ref(false)
const gapsError = ref('')

/** 掌握度：来自自测记录，同样是独立请求，没有测过时返回全 0 而不是报错 */
const mastery = ref(null)
/** 复习计划：下一步练哪个（规则生成，不调模型） */
const reviewPlan = ref(null)
const masteryLoading = ref(false)
const masteryError = ref('')

const router = useRouter()
const route = useRoute()

/**
 * 一页两签：结构（主题报告）与进度（规模、缺口、掌握度）。
 * 原来「主题」和「统计」是两个导航项，两页都在讲同一批簇，用户要在两页之间跳才能
 * 把「这块多大」和「这块我学到哪」对起来；合成一页后，切换只是换一组内容。
 */
const tab = ref(route.query.tab === 'structure' ? 'structure' : 'progress')
const structureRef = ref(null)

function switchTab(name) {
  if (tab.value === name) return
  tab.value = name
  router.replace({ path: '/dashboard', query: name === 'structure' ? { tab: 'structure' } : {} })
  if (name === 'progress') {
    // 图表容器是 v-if 出来的，切回来之后要重新 init 一次
    nextTick(() => renderCharts())
  }
}

watch(
  () => route.query.tab,
  v => {
    const next = v === 'structure' ? 'structure' : 'progress'
    if (next !== tab.value) switchTab(next)
  }
)

const labelRef = ref(null)
const relationRef = ref(null)
const topNodeRef = ref(null)
const radarRef = ref(null)

// 图表实例
let labelChart = null
let relationChart = null
let topNodeChart = null
let radarChart = null
let resizeTimer = null

onMounted(() => {
  loadStats()
  loadGaps()
  loadMastery()
  window.addEventListener('resize', handleWindowResize)
})

onUnmounted(() => {
  // 销毁 echarts 实例，防止内存泄漏
  disposeCharts()
  window.removeEventListener('resize', handleWindowResize)
  clearTimeout(resizeTimer)
})

function disposeCharts() {
  labelChart?.dispose()
  relationChart?.dispose()
  topNodeChart?.dispose()
  radarChart?.dispose()
  labelChart = null
  relationChart = null
  topNodeChart = null
  radarChart = null
}

/** 窗口变化后等布局稳定再重绘，避免拖动窗口时每像素都 resize 一次 */
function handleWindowResize() {
  clearTimeout(resizeTimer)
  resizeTimer = setTimeout(() => {
    labelChart?.resize()
    relationChart?.resize()
    topNodeChart?.resize()
    radarChart?.resize()
  }, 150)
}

async function loadStats() {
  loading.value = true
  errorMsg.value = ''
  try {
    stats.value = await getStats()
    // 等 v-if 的图表容器真正插入 DOM 后再 init，否则拿到的是 null
    await nextTick()
    renderCharts()
  } catch (e) {
    errorMsg.value = e.message || '加载统计失败'
  } finally {
    loading.value = false
  }
}

function renderCharts() {
  if (!stats.value) return
  renderLabelPie()
  renderRelationBar()
  renderTopNodesBar()
  // 雷达图容器在 v-if="stats" 里；mastery 可能先于 stats 返回（那时 ref 还是 null），这里补画一次
  renderRadar()
}

/**
 * 实体类型分布：用横向条形而不是饼图。
 * 抽取器目前几乎只产出 Concept，饼图会变成一整圈同色（或一个切片），条形还能读出「只有一类」这件事。
 */
function renderLabelPie() {
  const el = labelRef.value
  if (!el) return
  labelChart?.dispose()
  labelChart = echarts.init(el)

  const rows = (stats.value.labelStats || []).map(item => ({
    name: item.label,
    value: item.count,
    itemStyle: { color: LABEL_COLORS[item.label] || FALLBACK_COLOR, borderRadius: [0, 4, 4, 0] }
  }))
  labelChart.setOption({
    title: { text: '实体类型分布', left: 'center', textStyle: { fontSize: 14 } },
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
    grid: { left: 76, right: 46, top: 46, bottom: 18 },
    xAxis: { type: 'value', axisLine: { show: false }, axisTick: { show: false }, splitLine: { lineStyle: { color: '#eef1f5' } } },
    yAxis: {
      type: 'category',
      data: rows.map(r => r.name),
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: { color: '#45515f' }
    },
    series: [{
      type: 'bar',
      data: rows,
      barMaxWidth: 26,
      label: { show: true, position: 'right', color: '#45515f', fontWeight: 600 }
    }]
  })
}

/** 关系类型柱状图 */
function renderRelationBar() {
  const el = relationRef.value
  if (!el) return
  relationChart?.dispose()
  relationChart = echarts.init(el)

  const relations = (stats.value.relationStats || []).map(i => i.relation)
  const counts = (stats.value.relationStats || []).map(i => i.count)
  relationChart.setOption({
    title: { text: '关系类型分布', left: 'center', textStyle: { fontSize: 14 } },
    tooltip: { trigger: 'axis' },
    grid: { left: 60, right: 30, bottom: 40, top: 50 },
    xAxis: {
      type: 'category',
      data: relations,
      axisLabel: { rotate: 20 }
    },
    yAxis: { type: 'value', minInterval: 1 },
    series: [{
      type: 'bar',
      data: counts,
      itemStyle: { color: '#4e79a7' },
      label: { show: true, position: 'top' }
    }]
  })
}

/** 度数 TOP10 条形图 */
function renderTopNodesBar() {
  const el = topNodeRef.value
  if (!el) return
  topNodeChart?.dispose()
  topNodeChart = echarts.init(el)

  // 倒序放 y 轴，度数最大的排最上面
  const nodes = [...(stats.value.topNodes || [])].reverse()
  const names = nodes.map(n => n.name)
  const degrees = nodes.map(n => n.degree)
  topNodeChart.setOption({
    title: { text: '节点度数 TOP10（最核心的知识点）', left: 'center', textStyle: { fontSize: 14 } },
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      formatter: params => {
        const p = params[0]
        const node = nodes[p.dataIndex]
        return `${p.name}<br/>类型：${node.label}<br/>度数：${p.value}`
      }
    },
    grid: { left: 100, right: 40, bottom: 30, top: 50 },
    xAxis: { type: 'value', minInterval: 1 },
    yAxis: { type: 'category', data: names },
    series: [{
      type: 'bar',
      data: degrees,
      itemStyle: {
        color: params => {
          const node = nodes[params.dataIndex]
          return LABEL_COLORS[node.label] || FALLBACK_COLOR
        }
      },
      label: { show: true, position: 'right' }
    }]
  })
}

/** 重新加载 */
function refresh() {
  if (tab.value === 'structure') {
    structureRef.value?.load()
    return
  }
  loadStats()
  loadGaps()
  loadMastery()
}

/** 知识缺口。四类都是后端按图结构算出来的，前端只负责展示。 */
async function loadGaps() {
  gapsLoading.value = true
  gapsError.value = ''
  try {
    gaps.value = await getGaps()
  } catch (e) {
    gapsError.value = e.message || '加载知识缺口失败'
  } finally {
    gapsLoading.value = false
  }
}

/** 掌握度。没测过任何题时后端返回全 0，不算错误 */
async function loadMastery() {
  masteryLoading.value = true
  masteryError.value = ''
  try {
    mastery.value = await getReviewMastery()
    try {
      reviewPlan.value = await getReviewPlan()
    } catch (e) {
      // 计划失败不影响掌握度卡片主体
      reviewPlan.value = null
    }
    // 雷达图容器在 v-if 里，等它真正插入 DOM 再 init
    await nextTick()
    renderRadar()
  } catch (e) {
    masteryError.value = e.message || '加载掌握度失败'
  } finally {
    masteryLoading.value = false
  }
}

/** 学习画像雷达图：按主题看「每块知识考得怎么样」，维度取最大的 8 个主题（32 个全画没法看）。
 *  数值 = 该主题题目正确率（%）；没测过的主题画出来是 0，tooltip 里如实标注。 */
const RADAR_TOPICS = 8
const radarTopics = computed(() =>
  (mastery.value?.topicStats || []).slice().sort((a, b) => b.size - a.size).slice(0, RADAR_TOPICS)
)

function renderRadar() {
  const el = radarRef.value
  if (!el || !mastery.value || !mastery.value.testedCount) return
  radarChart?.dispose()
  radarChart = echarts.init(el)

  const topics = radarTopics.value
  radarChart.setOption({
    title: { text: '学习画像（按主题的掌握度）', left: 'center', textStyle: { fontSize: 14 } },
    tooltip: {
      trigger: 'item',
      formatter: () => topics.map(t =>
        `${t.topicName}：${percent(t.rate)}（测 ${t.tested}/${t.size} 个概念，没测的按 0 计）`
      ).join('<br/>')
    },
    radar: {
      indicator: topics.map(t => ({ name: t.topicName, max: 100 })),
      radius: '62%',
      center: ['50%', '56%'],
      axisName: { fontSize: 11, color: '#5c6672' },
      splitArea: { areaStyle: { color: ['#fbfcfe', '#f2f5f9'] } }
    },
    series: [{
      type: 'radar',
      data: [{
        value: topics.map(t => Math.round((t.rate || 0) * 100)),
        name: '掌握度',
        areaStyle: { color: 'rgba(78,121,167,0.28)' },
        lineStyle: { color: '#4e79a7' },
        itemStyle: { color: '#4e79a7' },
        symbolSize: 4
      }]
    }]
  })
}

/** 堆叠条里某一段的宽度（相对全部概念数） */
function segWidth(count) {
  const total = mastery.value?.conceptCount || 0
  if (!total) return '0%'
  return ((count || 0) / total) * 100 + '%'
}

/** 有作答记录的主题，后端已按「最该补的在前」排好，这里只筛未测的 */
const testedTopics = computed(() =>
  (mastery.value?.topicStats || []).filter(t => t.tested > 0).slice(0, 8)
)

/** 主题条内某一段的宽度：相对该主题已测概念数，而不是主题总概念数 */
function topicSeg(topic, count) {
  const tested = topic.tested || 0
  if (!tested) return '0%'
  return ((count || 0) / tested) * 100 + '%'
}

/**
 * 待巩固列表：只挑「真的答错过」的概念。
 * 后端 weakConcepts 的语义是「所有非 MASTERED」，包含只答对过一次的探针记录，
 * 全部照搬会出现「待巩固 · 100%」这种自相矛盾的标签。
 */
const weakChips = computed(() =>
  (mastery.value?.weakConcepts || [])
    .filter(c => (c.rate || 0) < 0.5 && (c.total || 0) >= 1)
    .slice(0, 8)
)

function percent(value) {
  return Math.round((value || 0) * 100) + '%'
}

function goReview() {
  router.push('/review')
}

/** 聚焦某个概念直接开练：把「下一步练哪个」变成一次点击 */
function reviewFocus(name) {
  router.push({ path: '/review', query: { focus: name } })
}

function openConcept(name) {
  router.push('/concepts/' + encodeURIComponent(name))
}
</script>

<template>
  <div class="dashboard-page">
    <div class="page-bar">
      <h2>概览</h2>
      <span class="sub">
        {{ tab === 'structure'
          ? '聚类只由图结构算，报告只据结构事实写（每句都能回到成员名或计数）'
          : '规模、缺口与掌握度' }}
      </span>
      <span class="spacer"></span>
      <button class="btn" :disabled="loading" @click="refresh">刷新</button>
    </div>

    <!-- 结构 / 进度：同一批簇，一个讲「长成什么样」，一个讲「学到哪了」 -->
    <div class="tabs">
      <button class="tab" :class="{ on: tab === 'progress' }" @click="switchTab('progress')">
        进度 · 规模与掌握度
      </button>
      <button class="tab" :class="{ on: tab === 'structure' }" @click="switchTab('structure')">
        结构 · 主题报告
      </button>
    </div>

    <TopicStructurePanel v-if="tab === 'structure'" ref="structureRef" />

    <template v-else>
    <p v-if="loading" class="tip">加载中...</p>
    <p v-if="errorMsg" class="tip error">{{ errorMsg }}</p>

    <template v-if="stats">
      <!-- 规模数字卡片 -->
      <div class="cards">
        <div class="card stat">
          <span class="stat-icon">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round">
              <circle cx="12" cy="12" r="2.4" />
              <circle cx="5" cy="6" r="1.8" />
              <circle cx="19" cy="6" r="1.8" />
              <circle cx="5" cy="18" r="1.8" />
              <circle cx="19" cy="18" r="1.8" />
              <path d="M6.6 7.2 10.2 10.6M17.4 7.2 13.8 10.6M6.6 16.8 10.2 13.4M17.4 16.8 13.8 13.4" />
            </svg>
          </span>
          <div class="stat-body">
            <div class="name">知识点总数</div>
            <div class="num">{{ stats.nodeCount }}</div>
            <div class="hint">图谱里被抽取出来的概念</div>
          </div>
        </div>

        <div class="card stat">
          <span class="stat-icon">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round">
              <path d="M5 12h14M13 6l6 6-6 6" />
            </svg>
          </span>
          <div class="stat-body">
            <div class="name">关系总数</div>
            <div class="num">{{ stats.relationCount }}</div>
            <div class="hint">依赖、属于、被使用……带类型</div>
          </div>
        </div>

        <div class="card stat" :class="{ healthy: stats.isolatedNodeCount === 0 }">
          <span class="stat-icon">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round">
              <path d="M12 3v6M12 15v6M3 12h6M15 12h6" />
              <circle cx="12" cy="12" r="2.2" />
            </svg>
          </span>
          <div class="stat-body">
            <div class="name">孤立节点数</div>
            <div class="num">{{ stats.isolatedNodeCount }}</div>
            <div class="hint">
              {{ stats.isolatedNodeCount === 0 ? '没有完全孤立的概念，连接良好' : '孤立节点 = 知识断层，建议补笔记把它们连起来' }}
            </div>
          </div>
        </div>

        <div class="card stat">
          <span class="stat-icon">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round">
              <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />
            </svg>
          </span>
          <div class="stat-body">
            <div class="name">最高节点度数</div>
            <div class="num">{{ stats.topNodes?.[0]?.degree ?? 0 }}</div>
            <div class="hint">{{ stats.topNodes?.[0]?.name ? '中心概念：' + stats.topNodes[0].name : '还没有概念' }}</div>
          </div>
        </div>
      </div>

      <!-- 图表区 -->
      <div class="charts">
        <div class="chart-box">
          <div ref="labelRef" class="chart"></div>
        </div>
        <div class="chart-box">
          <div ref="relationRef" class="chart"></div>
        </div>
        <div class="chart-box wide">
          <div ref="topNodeRef" class="chart"></div>
        </div>
      </div>

      <!-- 知识缺口：四类全部由图结构算出，不调用大模型 -->
      <section class="gaps">
        <div class="gaps-head">
          <h3>知识缺口</h3>
          <span v-if="gaps" class="gaps-sub">
            {{ gaps.nodeCount }} 个概念 / {{ gaps.edgeCount }} 条关系 · 由图结构直接计算
          </span>
          <span v-if="gapsLoading" class="gaps-sub">计算中…</span>
        </div>

        <p v-if="gapsError" class="tip error">{{ gapsError }}</p>

        <div v-if="gaps" class="gap-grid">
          <div class="gap-box">
            <div class="gap-title">完全孤立 <b>{{ gaps.isolatedTotal }}</b></div>
            <p class="gap-desc">
              一条关系都没有，等于「提到过但完全没进网络」
              <span v-if="gaps.leafCount" class="gap-note">另有 {{ gaps.leafCount }} 个概念只连一条线（稀疏图里属正常）</span>
            </p>
            <ul v-if="gaps.isolated.length">
              <li v-for="n in gaps.isolated.slice(0, 5)" :key="'iso-' + n.name">
                {{ n.name }}<span class="gap-meta">{{ n.degree }} 条边</span>
              </li>
            </ul>
            <p v-else class="gap-ok">没有完全孤立的概念</p>
          </div>

          <div class="gap-box">
            <div class="gap-title">被提到却没连 <b>{{ gaps.underlinkedTotal }}</b></div>
            <p class="gap-desc">多篇笔记都提到它，关系却很少——通常是抽取时漏了关系</p>
            <ul v-if="gaps.underlinked.length">
              <li v-for="n in gaps.underlinked.slice(0, 5)" :key="'under-' + n.name">
                {{ n.name }}<span class="gap-meta">{{ n.docCount }} 篇 · {{ n.degree }} 条边</span>
              </li>
            </ul>
            <p v-else class="gap-ok">没有「被反复提到却没连」的概念</p>
          </div>

          <div class="gap-box">
            <div class="gap-title">断链关键节点 <b>{{ gaps.cutPointTotal }}</b></div>
            <p class="gap-desc">
              去掉它，这块知识会裂成几片——单点风险
              <span v-if="gaps.cutPointHubTotal" class="gap-note">其中 {{ gaps.cutPointHubTotal }} 个是枢纽（度 ≥ 5）</span>
            </p>
            <ul v-if="gaps.cutPoints.length">
              <li v-for="n in gaps.cutPoints.slice(0, 5)" :key="'cut-' + n.name">
                {{ n.name }}<span class="gap-meta">度数 {{ n.degree }} · 断成 {{ n.parts }} 块</span>
              </li>
            </ul>
            <p v-else class="gap-ok">没有单点断链风险</p>
          </div>

          <div class="gap-box">
            <div class="gap-title">知识碎片 <b>{{ gaps.smallComponentTotal }}</b></div>
            <p class="gap-desc">只有 2—4 个概念抱团，还没接进主图</p>
            <ul v-if="gaps.smallComponents.length">
              <li v-for="(c, i) in gaps.smallComponents.slice(0, 5)" :key="'cmp-' + i">
                {{ c.size }} 个：{{ c.names.join('、') }}
              </li>
            </ul>
            <p v-else class="gap-ok">没有孤立的小块</p>
          </div>
        </div>
      </section>

      <!-- 掌握度：图算得出「有没有连上」，只有测过才知道「会不会」 -->
      <section class="mastery">
        <div class="gaps-head">
          <h3>掌握度地图</h3>
          <span v-if="mastery" class="gaps-sub">
            已测 {{ mastery.testedCount }} / {{ mastery.conceptCount }} 个概念 · 累计 {{ mastery.totalAnswers }} 题
          </span>
          <span v-if="masteryLoading" class="gaps-sub">加载中…</span>
          <span class="gaps-spacer"></span>
          <button class="btn" @click="goReview">去自测</button>
        </div>

        <p v-if="masteryError" class="tip error">{{ masteryError }}</p>

        <template v-if="mastery">
          <div class="m-bar">
            <span class="m-seg mastered" :style="{ width: segWidth(mastery.masteredCount) }"></span>
            <span class="m-seg shaky" :style="{ width: segWidth(mastery.shakyCount) }"></span>
            <span class="m-seg weak" :style="{ width: segWidth(mastery.weakCount) }"></span>
            <span class="m-seg probing" :style="{ width: segWidth(mastery.probingCount) }"></span>
            <span class="m-seg untested" :style="{ width: segWidth(mastery.untestedCount) }"></span>
          </div>

          <div class="m-legend">
            <span class="m-key"><i class="dot mastered"></i>掌握 <b>{{ mastery.masteredCount }}</b></span>
            <span class="m-key"><i class="dot shaky"></i>凑合 <b>{{ mastery.shakyCount }}</b></span>
            <span class="m-key"><i class="dot weak"></i>薄弱 <b>{{ mastery.weakCount }}</b></span>
            <span class="m-key"><i class="dot probing"></i>测过一次 <b>{{ mastery.probingCount }}</b></span>
            <span class="m-key"><i class="dot untested"></i>还没测 <b>{{ mastery.untestedCount }}</b></span>
            <span class="m-rate">累计正确率 <b>{{ percent(mastery.correctRate) }}</b></span>
          </div>

          <div v-if="weakChips.length" class="m-weak">
            <span class="m-weak-label">待巩固</span>
            <button
              v-for="item in weakChips"
              :key="'weak-' + item.name"
              class="m-chip"
              @click="openConcept(item.name)"
            >
              {{ item.name }}<i>{{ masteryText(item.total, item.rate) }}</i>
            </button>
          </div>
          <p v-else class="gap-ok">
            {{ mastery.testedCount ? '目前答过的题都对了——再测一轮，或换个主题试试' : '还没有测出薄弱概念——去自测一轮，这里就有数据了' }}
          </p>

          <!-- 下一步：把「哪块弱」变成「练哪个」，点击直接带着 focus 进自测 -->
          <div v-if="reviewPlan" class="m-plan">
            <span class="m-plan-label">下一步</span>
            <span class="m-plan-text">{{ reviewPlan.suggestion }}</span>
            <button
              v-if="reviewPlan.queue && reviewPlan.queue.length"
              class="btn"
              @click="reviewFocus(reviewPlan.queue[0].name)"
            >
              聚焦「{{ reviewPlan.queue[0].name }}」练 10 道
            </button>
          </div>

          <!-- 学习画像雷达图：主题条回答「哪块弱」，雷达回答「整体形状」——一眼看出偏科 -->
          <div v-if="mastery.testedCount" class="chart-box radar-box">
            <div ref="radarRef" class="chart radar"></div>
            <p class="radar-note">维度 = 最大的 {{ radarTopics.length }} 个主题 · 数值 = 该主题的掌握度（组内每个概念的掌握程度取平均，没测过的概念按 0 计） · 悬停看每个主题的作答量</p>
          </div>

          <!-- 按主题分组：平铺清单只说「哪几个点不会」，聚到主题才能回答「这块是不是整体没吃透」 -->
          <div v-if="testedTopics.length" class="m-topics">
            <div class="m-topics-head">
              <span>按主题看</span>
              <span class="gaps-sub">已测 {{ testedTopics.length }} 个主题 · 来自图谱聚簇</span>
            </div>
            <div v-for="t in testedTopics" :key="'topic-' + t.topicId" class="m-topic-row">
              <span class="m-topic-name">{{ t.topicName }}</span>
              <span class="m-topic-bar">
                <i class="mastered" :style="{ width: topicSeg(t, t.mastered) }"></i>
                <i class="shaky" :style="{ width: topicSeg(t, t.shaky) }"></i>
                <i class="weak" :style="{ width: topicSeg(t, t.weak) }"></i>
                <i class="probing" :style="{ width: topicSeg(t, t.probing) }"></i>
              </span>
              <span class="m-topic-meta">测 {{ t.tested }}/{{ t.size }} · 掌握 {{ percent(t.rate) }}</span>
            </div>
          </div>
        </template>
      </section>
    </template>

    <p v-else-if="!loading && !errorMsg" class="tip">暂无数据</p>
    </template>
  </div>
</template>

<style scoped>
.dashboard-page {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  overflow-y: auto;
  background: var(--color-bg);
}

/* 页签：两个视图共用一套簇数据，切换只换内容、不换页面 */
.tabs {
  display: flex;
  gap: 6px;
  padding: 14px 24px 0;
}
.tab {
  padding: 7px 14px;
  font-size: 13px;
  color: var(--color-text-muted);
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: 999px;
  cursor: pointer;
  transition: color .15s ease, border-color .15s ease, background .15s ease;
}
.tab:hover { color: var(--color-text); border-color: var(--color-border-strong); }
.tab.on {
  color: #fff;
  font-weight: 600;
  background: var(--color-primary);
  border-color: var(--color-primary);
}

.cards {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(230px, 1fr));
  gap: 16px;
  padding: 20px 24px 0;
}
.card {
  padding: 16px 18px;
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-sm);
  transition: transform .16s ease, box-shadow .16s ease;
}
.card:hover { transform: translateY(-2px); box-shadow: var(--shadow-md); }
.card.stat { display: flex; align-items: flex-start; gap: 13px; }
.stat-icon {
  display: grid;
  place-items: center;
  flex-shrink: 0;
  width: 40px;
  height: 40px;
  color: var(--color-primary);
  background: var(--color-primary-soft);
  border-radius: 11px;
}
.stat-icon svg { width: 21px; height: 21px; }
.stat-body { min-width: 0; }
.card .name { font-size: 12.5px; color: var(--color-text-muted); }
.card .num {
  margin-top: 2px;
  font-size: 30px;
  font-weight: 700;
  line-height: 1.2;
  color: var(--color-primary-dark);
  font-variant-numeric: tabular-nums;
}
.card .hint {
  margin-top: 3px;
  font-size: 11.5px;
  line-height: 1.5;
  color: var(--color-text-faint);
}
.card.healthy .stat-icon { color: #2f8f62; background: #e8f5ee; }
.card.healthy .num { color: #2f8f62; }
.card.healthy .hint { color: #4c8a68; }
/* 有孤立节点时切到警示色——数字是 0 的时候不该一脸告警 */
.card:not(.healthy).stat:nth-child(3) .stat-icon { color: #c47a2c; background: #fdf3e6; }
.card:not(.healthy).stat:nth-child(3) .num { color: #c47a2c; }
.card:not(.healthy).stat:nth-child(3) .hint { color: #a8845a; }

.charts {
  display: flex;
  flex-wrap: wrap;
  gap: 16px;
  padding: 16px 24px 20px;
}
.chart-box {
  width: calc(50% - 8px);
  padding: 12px;
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-sm);
}
.chart-box.wide { width: 100%; }
.chart { width: 100%; height: 320px; }

/* 学习画像雷达图：整行宽，与「按主题看」堆叠条互为图文 */
.radar-box {
  margin: 0 20px;
  width: auto;
}
.chart.radar { height: 340px; }
.radar-note {
  margin: 4px 0 8px;
  font-size: 11px;
  color: var(--color-text-faint);
  text-align: center;
}

/* ---------- 知识缺口 ---------- */
.gaps {
  margin: 0 20px 20px;
  padding: 16px 20px;
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
}
.gaps-head {
  display: flex;
  align-items: baseline;
  gap: 10px;
  margin-bottom: 12px;
}
.gaps-head h3 { margin: 0; font-size: 15px; }
.gaps-sub { font-size: 12px; color: var(--color-text-faint); }

.gap-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 14px;
}
.gap-box {
  padding: 12px 14px;
  background: #fbfcfd;
  border: 1px solid #edf0f3;
  border-radius: var(--radius-sm);
}
.gap-title { font-size: 13px; color: #333; }
.gap-title b { margin-left: 4px; font-size: 18px; color: var(--color-primary-dark); }
.gap-desc { margin: 6px 0 8px; font-size: 11px; line-height: 1.6; color: var(--color-text-faint); }
.gap-note { display: block; margin-top: 3px; color: #9aa4af; }
.gap-box ul { margin: 0; padding: 0; list-style: none; }
.gap-box li {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  padding: 3px 0;
  font-size: 12px;
  color: #444;
  border-top: 1px dashed #eef1f4;
}
.gap-box li:first-child { border-top: none; }
.gap-meta { color: #9aa4af; white-space: nowrap; }
.gap-ok { margin: 0; font-size: 12px; color: #3f9e6a; }

/* ---------- 掌握度地图 ---------- */
.mastery {
  margin: 0 20px 20px;
  padding: 16px 20px;
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
}
.gaps-spacer { margin-left: auto; }

.m-bar {
  display: flex;
  height: 10px;
  border-radius: 999px;
  overflow: hidden;
  background: #eef1f4;
}
.m-seg { height: 100%; transition: width 0.3s ease; }
.m-seg.mastered { background: #3f9e6a; }
.m-seg.shaky { background: #e8b44a; }
.m-seg.weak { background: #e07a5f; }
.m-seg.probing { background: #9aa4af; }
.m-seg.untested { background: #e6eaee; }

.m-legend {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 14px;
  margin: 12px 0 0;
  font-size: 12px;
  color: var(--color-text-secondary);
}
.m-key { display: inline-flex; align-items: center; gap: 5px; }
.m-key b { color: var(--color-text); font-variant-numeric: tabular-nums; }
.dot { width: 8px; height: 8px; border-radius: 50%; display: inline-block; }
.dot.mastered { background: #3f9e6a; }
.dot.shaky { background: #e8b44a; }
.dot.weak { background: #e07a5f; }
.dot.probing { background: #9aa4af; }
.dot.untested { background: #e6eaee; border: 1px solid #d8dee5; }
.m-rate { margin-left: auto; font-size: 12px; color: var(--color-text-faint); }
.m-rate b { color: var(--color-primary-dark); font-variant-numeric: tabular-nums; }

.m-weak {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-top: 14px;
  padding-top: 12px;
  border-top: 1px dashed #eef1f4;
}
.m-weak-label { font-size: 12px; color: var(--color-text-faint); }
.m-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border: 1px solid var(--color-border-strong);
  border-radius: 999px;
  padding: 2px 10px;
  background: var(--color-surface);
  font-size: 12px;
  color: var(--color-text);
  cursor: pointer;
}
.m-chip:hover { border-color: var(--color-primary); color: var(--color-primary-dark); }
.m-chip i { font-style: normal; color: #b5522f; font-variant-numeric: tabular-nums; }

/* 下一步计划：一句规则生成的话 + 一个直达按钮，不调模型 */
.m-plan {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  margin-top: 14px;
  padding: 10px 12px;
  background: #f6f9fd;
  border: 1px solid var(--color-border);
  border-radius: 8px;
}

.m-plan-label {
  font-size: 12px;
  color: var(--color-primary);
  border: 1px solid var(--color-border);
  border-radius: 4px;
  padding: 1px 6px;
  flex: none;
}

.m-plan-text {
  font-size: 13px;
  line-height: 1.6;
  color: var(--color-text-muted);
  flex: 1 1 320px;
}

/* ---------- 掌握度按主题分组 ---------- */
.m-topics {
  margin-top: 14px;
  padding-top: 12px;
  border-top: 1px dashed #eef1f4;
}
.m-topics-head {
  display: flex;
  align-items: baseline;
  gap: 10px;
  margin-bottom: 8px;
  font-size: 12px;
  color: var(--color-text-faint);
}
.m-topic-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 3px 0;
}
.m-topic-name {
  flex: 0 0 120px;
  font-size: 13px;
  color: var(--color-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.m-topic-bar {
  flex: 1 1 auto;
  display: flex;
  height: 8px;
  min-width: 80px;
  border-radius: 999px;
  overflow: hidden;
  background: #eef1f4;
}
.m-topic-bar i { height: 100%; transition: width 0.3s ease; }
.m-topic-bar .mastered { background: #3f9e6a; }
.m-topic-bar .shaky { background: #e8b44a; }
.m-topic-bar .weak { background: #e07a5f; }
.m-topic-bar .probing { background: #9aa4af; }
.m-topic-meta {
  flex: 0 0 auto;
  font-size: 12px;
  color: var(--color-text-faint);
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

@media (max-width: 900px) {
  .cards { flex-wrap: wrap; }
  .card { flex: 1 1 calc(50% - 8px); min-width: 150px; }
  .chart-box { width: 100%; }
  .gap-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .mastery { margin: 0 20px 20px; }
}
@media (max-width: 560px) {
  .cards { padding: 12px 12px 0; gap: 10px; }
  .card { flex-basis: 100%; }
  .charts { padding: 12px; }
  .chart { height: 260px; }
  .gaps { margin: 0 12px 12px; padding: 12px; }
  .gap-grid { grid-template-columns: 1fr; }
  .mastery { margin: 0 12px 12px; padding: 12px; }
  .m-legend { gap: 10px; }
  .m-rate { margin-left: 0; }
}
</style>
