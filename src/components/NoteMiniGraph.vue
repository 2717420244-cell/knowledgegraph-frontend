<script setup>
/**
 * 笔记阅读页右侧的小图谱：这篇笔记抽出的实体（实心）+ 它们的一跳外连邻居（空心）。
 *
 * 刻意做得很轻：不复用 GraphView（那里有分区、筛选、纠错、缩放，4300 行），
 * 这里只要「看得见自己这块挂在哪」——固定高度、只有 click，没有拖拽和缩放。
 */
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import * as d3 from 'd3'

const props = defineProps({
  nodes: { type: Array, default: () => [] },
  edges: { type: Array, default: () => [] },
  height: { type: Number, default: 240 }
})

const emit = defineEmits(['open'])

const wrapEl = ref(null)
const svgEl = ref(null)
let simulation = null
let resizeObserver = null

const PRIMARY = '#4e79a7'
const EXTERNAL = '#b6c2cf'

function render() {
  if (!svgEl.value || !wrapEl.value) return

  const width = wrapEl.value.clientWidth || 300
  const height = props.height
  const svg = d3.select(svgEl.value)
  svg.selectAll('*').remove()
  svg.attr('viewBox', `0 0 ${width} ${height}`)

  if (!props.nodes.length) return

  // 用副本，别让 d3 往上层数据里塞 x/y/vx/vy
  const nodes = props.nodes.map(n => ({ ...n }))
  const byId = new Map(nodes.map(n => [n.id, n]))
  const links = props.edges
    .filter(e => byId.has(e.source) && byId.has(e.target))
    .map(e => ({ source: e.source, target: e.target, relation: e.relation }))

  const g = svg.append('g')

  const link = g.append('g')
    .attr('stroke', '#cfd8e3')
    .attr('stroke-width', 0.8)
    .selectAll('line')
    .data(links)
    .join('line')

  const radius = d => 3 + Math.min(d.degree || 0, 6)

  // 小图只给「本篇里度数最高的 3 个」标名字：286px 宽塞 10 个名字必然是互相盖
  const labelIds = new Set(
    nodes.filter(n => !n.external)
      .sort((a, b) => (b.degree || 0) - (a.degree || 0))
      .slice(0, 3)
      .map(n => n.id)
  )
  const shortName = name => (name && name.length > 8 ? name.slice(0, 8) + '…' : name)

  const node = g.append('g')
    .selectAll('g')
    .data(nodes)
    .join('g')
    .style('cursor', 'pointer')
    .on('click', (event, d) => emit('open', d.name))
    .call(d3.drag()
      .on('start', (event, d) => { if (!event.active) simulation.alphaTarget(0.2).restart(); d.fx = d.x; d.fy = d.y })
      .on('drag', (event, d) => { d.fx = event.x; d.fy = event.y })
      .on('end', (event, d) => { if (!event.active) simulation.alphaTarget(0); d.fx = null; d.fy = null }))

  node.append('circle')
    .attr('r', radius)
    .attr('fill', d => (d.external ? '#fff' : PRIMARY))
    .attr('stroke', d => (d.external ? EXTERNAL : '#fff'))
    .attr('stroke-width', d => (d.external ? 1.4 : 1.6))

  // 只给「本篇内部、且度数 >= 3」的节点标名字：小图里字多了会盖成一片
  const labelSel = node.filter(d => labelIds.has(d.id))
    .append('text')
    .text(d => shortName(d.name))
    .attr('dy', '0.32em')
    .attr('font-size', 10)
    .attr('fill', '#46586b')

  node.append('title').text(d => `${d.name}（${d.external ? '相邻概念' : '本篇概念'}，${d.degree || 0} 条关系）`)

  simulation = d3.forceSimulation(nodes)
    .force('link', d3.forceLink(links).id(d => d.id).distance(d => (byId.get(d.target.id || d.target)?.external ? 46 : 30)).strength(0.7))
    .force('charge', d3.forceManyBody().strength(-70))
    .force('center', d3.forceCenter(width / 2, height / 2))
    .force('collide', d3.forceCollide(d => radius(d) + 5))
    .on('tick', () => {
      // 约束在画布内：力导向的边界不由 forceCenter 保证，不夹住的话节点会飘到框外被裁掉
      for (const d of nodes) {
        const r = radius(d) + 2
        d.x = Math.max(r, Math.min(width - r, d.x))
        d.y = Math.max(r, Math.min(height - r, d.y))
      }
      link
        .attr('x1', d => d.source.x)
        .attr('y1', d => d.source.y)
        .attr('x2', d => d.target.x)
        .attr('y2', d => d.target.y)
      node.attr('transform', d => `translate(${d.x},${d.y})`)
      // 靠近右边缘的名字改画在左边（text-anchor: end），否则会被 viewBox 裁掉半截
      labelSel
        .attr('x', d => (d.x > width * 0.6 ? -(radius(d) + 3) : radius(d) + 3))
        .attr('text-anchor', d => (d.x > width * 0.6 ? 'end' : 'start'))
    })
}

watch(() => [props.nodes, props.edges], render)

onMounted(() => {
  render()
  resizeObserver = new ResizeObserver(() => render())
  if (wrapEl.value) resizeObserver.observe(wrapEl.value)
})

onBeforeUnmount(() => {
  simulation?.stop()
  resizeObserver?.disconnect()
})
</script>

<template>
  <div ref="wrapEl" class="mini-graph">
    <svg ref="svgEl" :style="{ height: height + 'px' }"></svg>
    <p v-if="!nodes.length" class="mini-empty">还没有抽出概念</p>
  </div>
</template>

<style scoped>
.mini-graph {
  position: relative;
  width: 100%;
}

.mini-graph svg {
  display: block;
  width: 100%;
  border-radius: var(--radius-md);
  background: #f8fafc;
  border: 1px solid var(--color-border);
}

.mini-empty {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
  color: var(--color-text-3);
  pointer-events: none;
}
</style>
