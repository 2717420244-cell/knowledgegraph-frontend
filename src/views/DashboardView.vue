<script setup>
import { nextTick, ref, onMounted, onUnmounted } from 'vue'
// 按需引入 echarts：只要饼图 + 柱状图，避免把整个 echarts 打进包里（整包约 1 MB）
import * as echarts from 'echarts/core'
import { PieChart, BarChart } from 'echarts/charts'
import { TitleComponent, TooltipComponent, GridComponent, AxisPointerComponent } from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'
import { getStats } from '@/api/graph'
import { LABEL_COLORS, FALLBACK_COLOR } from '@/constants/colors'

echarts.use([PieChart, BarChart, TitleComponent, TooltipComponent, GridComponent, AxisPointerComponent, CanvasRenderer])

const loading = ref(false)
const errorMsg = ref('')
const stats = ref(null)

const labelRef = ref(null)
const relationRef = ref(null)
const topNodeRef = ref(null)

// 图表实例
let labelChart = null
let relationChart = null
let topNodeChart = null
let resizeTimer = null

onMounted(() => {
  loadStats()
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
  labelChart = null
  relationChart = null
  topNodeChart = null
}

/** 窗口变化后等布局稳定再重绘，避免拖动窗口时每像素都 resize 一次 */
function handleWindowResize() {
  clearTimeout(resizeTimer)
  resizeTimer = setTimeout(() => {
    labelChart?.resize()
    relationChart?.resize()
    topNodeChart?.resize()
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
}

/** 实体类型饼图 */
function renderLabelPie() {
  const el = labelRef.value
  if (!el) return
  labelChart?.dispose()
  labelChart = echarts.init(el)

  const data = (stats.value.labelStats || []).map(item => ({
    name: item.label,
    value: item.count,
    itemStyle: { color: LABEL_COLORS[item.label] || FALLBACK_COLOR }
  }))
  labelChart.setOption({
    title: { text: '实体类型分布', left: 'center', textStyle: { fontSize: 14 } },
    tooltip: { trigger: 'item', formatter: '{b}: {c} ({d}%)' },
    series: [{
      type: 'pie',
      radius: ['40%', '65%'],
      center: ['50%', '55%'],
      data,
      label: { formatter: '{b}\n{c}' },
      emphasis: {
        itemStyle: { shadowBlur: 10, shadowOffsetX: 0, shadowColor: 'rgba(0,0,0,0.3)' }
      }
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
  loadStats()
}
</script>

<template>
  <div class="dashboard-page">
    <div class="page-bar">
      <h2>统计面板</h2>
      <span class="sub">图谱规模与分布</span>
      <span class="spacer"></span>
      <button class="btn" :disabled="loading" @click="refresh">刷新</button>
    </div>

    <p v-if="loading" class="tip">加载中...</p>
    <p v-if="errorMsg" class="tip error">{{ errorMsg }}</p>

    <template v-if="stats">
      <!-- 规模数字卡片 -->
      <div class="cards">
        <div class="card">
          <div class="num">{{ stats.nodeCount }}</div>
          <div class="name">知识点总数</div>
        </div>
        <div class="card">
          <div class="num">{{ stats.relationCount }}</div>
          <div class="name">关系总数</div>
        </div>
        <div class="card isolated">
          <div class="num">{{ stats.isolatedNodeCount }}</div>
          <div class="name">孤立节点数</div>
          <div class="hint">孤立节点 = 知识断层，建议补笔记把它们连起来</div>
        </div>
        <div class="card">
          <div class="num">{{ stats.topNodes?.[0]?.degree ?? 0 }}</div>
          <div class="name">最高节点度数</div>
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
    </template>

    <p v-else-if="!loading && !errorMsg" class="tip">暂无数据</p>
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

.cards {
  display: flex;
  gap: 16px;
  padding: 20px 20px 0;
}
.card {
  flex: 1;
  padding: 16px 20px;
  text-align: center;
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
}
.card .num { font-size: 32px; font-weight: 700; color: var(--color-primary-dark); }
.card .name { margin-top: 4px; font-size: 13px; color: var(--color-text-muted); }
.card.isolated { background: #fdf6ec; border-color: #f0b27a; }
.card.isolated .num { color: #ca7728; }
.card .hint { margin-top: 6px; font-size: 11px; color: #b58850; }

.charts {
  display: flex;
  flex-wrap: wrap;
  gap: 16px;
  padding: 16px 20px 20px;
}
.chart-box {
  width: calc(50% - 8px);
  padding: 12px;
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
}
.chart-box.wide { width: 100%; }
.chart { width: 100%; height: 320px; }

@media (max-width: 900px) {
  .cards { flex-wrap: wrap; }
  .card { flex: 1 1 calc(50% - 8px); min-width: 150px; }
  .chart-box { width: 100%; }
}
@media (max-width: 560px) {
  .cards { padding: 12px 12px 0; gap: 10px; }
  .card { flex-basis: 100%; }
  .charts { padding: 12px; }
  .chart { height: 260px; }
}
</style>
