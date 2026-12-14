<script setup>
import { ref, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import { getTopics } from '@/api/graph'
import { topicColorOf } from '@/constants/colors'

const router = useRouter()

const loading = ref(false)
const errorMsg = ref('')
const topics = ref(null)

/** 展开中的主题（手风琴：一次只展开一个，32 个主题全展开没法看） */
const openId = ref(null)

/**
 * 报告是后台生成的：第一次打开主题页只会看到「生成中」，隔几秒再来就有了。
 * 轮询次数刻意限死（6 次 × 3 秒），不无限打后端 —— 模型挂了就停下，页面显示「生成中」，
 * 用户点「刷新」还能再来一次。
 */
const POLL_INTERVAL_MS = 3000
const MAX_POLLS = 6
let pollTimer = null
let pollCount = 0

onMounted(async () => {
  await load()
  pollReports()
})

function pendingReports() {
  const list = topics.value?.topics || []
  return list.filter(t => t.report && t.report.status === 'pending').length
}

function pollReports() {
  clearTimeout(pollTimer)
  if (!pendingReports() || pollCount >= MAX_POLLS) return
  pollTimer = setTimeout(async () => {
    pollCount++
    try {
      topics.value = await getTopics()
    } catch (e) {
      // 轮询失败不打扰用户：页面上还留着上一份数据
    }
    pollReports()
  }, POLL_INTERVAL_MS)
}

async function load() {
  loading.value = true
  errorMsg.value = ''
  try {
    topics.value = await getTopics()
    pollCount = 0
    pollReports()
  } catch (e) {
    errorMsg.value = e.message || '加载主题失败'
  } finally {
    loading.value = false
  }
}

function toggleTopic(id) {
  openId.value = openId.value === id ? null : id
}

function percent(v) {
  return Math.round((v || 0) * 100) + '%'
}

function openConcept(name) {
  router.push('/concepts/' + encodeURIComponent(name))
}

function openNote(id) {
  router.push('/notes/' + id)
}

/** 报告里的「可以问它的一句话」直接带去问答页（ChatView 支持 ?q= 预填） */
function askReport(question) {
  router.push({ path: '/chat', query: { q: question } })
}
</script>

<template>
  <div class="topics-page">
    <div class="page-bar">
      <h2>知识主题</h2>
      <span class="sub">聚类只由图谱结构算，报告只据结构事实写（每句都能回到成员名或计数）</span>
      <span class="spacer"></span>
      <button class="btn" :disabled="loading" @click="load">刷新</button>
    </div>

    <p v-if="loading" class="tip">聚簇计算中…</p>
    <p v-if="errorMsg" class="tip error">{{ errorMsg }}</p>

    <template v-if="topics">
      <!-- 概览卡片 -->
      <div class="cards">
        <div class="card">
          <div class="num">{{ topics.clusterCount }}</div>
          <div class="name">主题数</div>
        </div>
        <div class="card">
          <div class="num">{{ topics.nodeCount }}</div>
          <div class="name">概念总数</div>
        </div>
        <div class="card">
          <div class="num">{{ percent(topics.largestClusterShare) }}</div>
          <div class="name">最大主题占比</div>
          <div class="hint">超过 60% 说明几乎没分开</div>
        </div>
        <div class="card">
          <div class="num">{{ topics.bridgeCount }}</div>
          <div class="name">桥概念数</div>
          <div class="hint">跨主题连接的概念</div>
        </div>
      </div>

      <!-- 主题列表 -->
      <section class="list">
        <div
          v-for="t in topics.topics.filter(x => x.id >= 0)"
          :key="t.id"
          class="topic"
          :class="{ open: openId === t.id }"
        >
          <button class="topic-head" @click="toggleTopic(t.id)">
            <i class="topic-dot" :style="{ background: topicColorOf(t.id) }"></i>
            <span class="topic-name">{{ t.name }}</span>
            <span
              v-if="t.report && t.report.suggestedName"
              class="topic-suggest"
              title="这个名字是按整块内容重新概括的，比「簇内度数最高的那个概念」更贴切"
            >建议名：{{ t.report.suggestedName }}</span>
            <span class="topic-size">
              {{ t.size }} 个概念 · {{ t.edgeCount }} 条内部关系<template v-if="t.noteCount"> · {{ t.noteCount }} 篇笔记</template>
            </span>
            <span v-if="t.leafCount" class="topic-leaf">单线 {{ t.leafCount }}</span>
            <span class="arrow">{{ openId === t.id ? '▾' : '▸' }}</span>
          </button>

          <div v-if="openId === t.id" class="topic-body">
            <!-- 社区报告：先给「这块讲了什么 / 断在哪 / 先看谁」，再给成员清单 -->
            <div class="report">
              <template v-if="t.report && t.report.summary">
                <p class="report-sum">{{ t.report.summary }}</p>
                <div v-if="t.report.clear && t.report.clear.length" class="report-row">
                  <span class="body-label">写清了</span>
                  <span class="report-text">{{ t.report.clear.join('；') }}</span>
                </div>
                <div v-if="t.report.gaps && t.report.gaps.length" class="report-row">
                  <span class="body-label">断在哪</span>
                  <span class="report-text gaps">{{ t.report.gaps.join('；') }}</span>
                </div>
                <div v-if="t.report.order && t.report.order.length" class="report-row">
                  <span class="body-label">建议顺序</span>
                  <button
                    v-for="(name, i) in t.report.order"
                    :key="'ord-' + t.id + '-' + name"
                    class="chip plain order"
                    :title="'第 ' + (i + 1) + ' 个看'"
                    @click="openConcept(name)"
                  >{{ i + 1 }}. {{ name }}</button>
                </div>
                <div v-if="t.report.question" class="report-ask">
                  <span class="body-label">可以问它</span>
                  <button class="chip plain" @click="askReport(t.report.question)">{{ t.report.question }}</button>
                </div>
                <p class="report-src">
                  {{ t.report.source === 'rule'
                    ? '由结构统计生成（模型不可用时的降级版，每句都是计数）'
                    : '由结构事实生成，每句都能回到成员名或计数' }}
                  <template v-if="t.report.status === 'pending'"> · 图有变化，正在重算</template>
                </p>
              </template>
              <p v-else class="report-pending">
                这一块的摘要正在后台生成…（几秒后自动刷新）
              </p>
            </div>
            <div class="body-block">
              <span class="body-label">核心概念</span>
              <button
                v-for="c in t.topConcepts"
                :key="'top-' + t.id + '-' + c.name"
                class="chip"
                @click="openConcept(c.name)"
              >
                {{ c.name }}<i>{{ c.degree }}</i>
              </button>
            </div>
            <div v-if="t.notes && t.notes.length" class="body-block">
              <span class="body-label">由这几篇笔记支撑</span>
              <button
                v-for="n in t.notes"
                :key="'note-' + t.id + '-' + n.id"
                class="chip note"
                :title="n.title + ' · 为这个主题贡献了 ' + n.concepts + ' 个概念'"
                @click="openNote(n.id)"
              >
                <span class="note-title">{{ n.title }}</span><i>{{ n.concepts }}</i>
              </button>
              <span v-if="t.noteCount > t.notes.length" class="note-more">
                共 {{ t.noteCount }} 篇，点开概念页看全部
              </span>
            </div>
            <div v-if="t.bridges.length" class="body-block">
              <span class="body-label">连向其他主题</span>
              <span v-for="(b, i) in t.bridges" :key="'br-' + t.id + '-' + i" class="bridge">
                <button class="chip plain" @click="openConcept(b.concept)">{{ b.concept }}</button>
                →
                <button class="chip plain topic-link" @click="toggleTopic(b.targetId)">
                  <i class="topic-dot small" :style="{ background: topicColorOf(b.targetId) }"></i>{{ b.targetName }}
                </button>
                <em>{{ b.edges }} 条</em>
              </span>
            </div>
            <p v-else class="body-empty">这个主题和其他主题没有直接连接</p>
          </div>
        </div>

        <!-- 未归类：孤立概念，进不了任何主题 -->
        <div v-for="t in topics.topics.filter(x => x.id < 0)" :key="'un-' + t.id" class="topic unassigned">
          <div class="topic-head static">
            <i class="topic-dot" :style="{ background: '#d8dee5' }"></i>
            <span class="topic-name">未归类</span>
            <span class="topic-size">{{ t.size }} 个孤立概念，一条关系都没有</span>
          </div>
        </div>
      </section>

      <!-- 全局桥概念：跨主题边最多的概念，是知识库的「交通枢纽」 -->
      <section v-if="topics.bridges.length" class="bridges">
        <h3>跨主题桥概念 <span class="gaps-sub">按跨主题边数排序，前 {{ topics.bridges.length }} 个</span></h3>
        <div class="bridge-grid">
          <div v-for="b in topics.bridges" :key="'g-' + b.concept" class="bridge-card">
            <button class="chip plain strong" @click="openConcept(b.concept)">{{ b.concept }}</button>
            <span class="bridge-target">
              <i class="topic-dot small" :style="{ background: topicColorOf(b.targetId) }"></i>
              {{ b.targetName }} <em>×{{ b.edges }}</em>
            </span>
          </div>
        </div>
      </section>
    </template>
  </div>
</template>

<style scoped>
.topics-page {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  overflow-y: auto;
  background: var(--color-bg);
}

.cards {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
  gap: 14px;
  margin: 0 24px 18px;
}
.card {
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);
  padding: 15px 17px;
  box-shadow: var(--shadow-sm);
  transition: transform .16s ease, box-shadow .16s ease;
}
.card:hover { transform: translateY(-2px); box-shadow: var(--shadow-md); }
.card .num {
  font-size: 27px;
  font-weight: 700;
  line-height: 1.25;
  color: var(--color-primary-dark);
  font-variant-numeric: tabular-nums;
}
.card .name { font-size: 12.5px; color: var(--color-text-muted); margin-top: 2px; }

/* 笔记 chip：标题可能很长，单行截断；右边的数字是「它为这个主题贡献了几个概念」 */
.chip.note {
  max-width: 320px;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  line-height: 26px;
}
.chip.note .note-title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.chip.note i { flex: none; }
.note-more { font-size: 12px; color: var(--color-text-muted); align-self: center; }
.card .hint { font-size: 11.5px; color: var(--color-text-faint); margin-top: 4px; line-height: 1.5; }

.list { margin: 0 24px 18px; }
.topic {
  position: relative;
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: 12px;
  margin-bottom: 9px;
  overflow: hidden;
  transition: border-color .15s ease, box-shadow .16s ease, transform .16s ease;
}
.topic:hover { border-color: #d5dce6; box-shadow: var(--shadow-sm); }
.topic.open { border-color: var(--color-primary); box-shadow: var(--shadow-md); }
.topic-head {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 13px 16px;
  background: none;
  border: none;
  cursor: pointer;
  text-align: left;
  font: inherit;
}
.topic-head.static { cursor: default; }
.topic-head:hover:not(.static) { background: #f6f8fa; }
.topic-dot {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  flex: 0 0 auto;
}
.topic-dot.small { width: 8px; height: 8px; }
.topic-name { font-size: 15px; font-weight: 650; color: var(--color-text); }
.topic-size { font-size: 12px; color: var(--color-text-secondary); }
.topic-leaf {
  font-size: 11px;
  color: #b5522f;
  background: #fdf0e9;
  border-radius: 999px;
  padding: 1px 8px;
}
.arrow { margin-left: auto; color: var(--color-text-faint); font-size: 12px; }

.topic-body {
  padding: 4px 14px 14px;
  border-top: 1px dashed #eef1f4;
}
.body-block {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-top: 10px;
}
.body-label { font-size: 12px; color: var(--color-text-faint); flex: 0 0 auto; }
.body-empty { margin: 10px 0 0; font-size: 12px; color: var(--color-text-faint); }

.chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  border: 1px solid var(--color-border-strong);
  border-radius: 999px;
  padding: 2px 10px;
  background: var(--color-surface);
  font-size: 12px;
  color: var(--color-text);
  cursor: pointer;
}
.chip:hover { border-color: var(--color-primary); color: var(--color-primary-dark); }
.chip i { font-style: normal; color: var(--color-text-faint); font-variant-numeric: tabular-nums; }
.chip.plain i { display: none; }
.chip.strong { font-weight: 600; }
.chip.topic-link { gap: 4px; }

.bridge {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  color: var(--color-text-secondary);
}
.bridge em { font-style: normal; color: var(--color-text-faint); }

.bridges { margin: 0 20px 20px; }
.bridges h3 {
  font-size: 14px;
  margin: 0 0 10px;
  display: flex;
  align-items: baseline;
  gap: 8px;
}
.gaps-sub { font-size: 12px; font-weight: 400; color: var(--color-text-faint); }
.bridge-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: 8px;
}
.bridge-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  padding: 8px 12px;
}
.bridge-target {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  color: var(--color-text-secondary);
  white-space: nowrap;
}
.bridge-target em { font-style: normal; color: var(--color-text-faint); }

/* 社区报告：左边一条竖线把它和下面的成员清单分开，表示「这是解读、那不是清单」 */
.report {
  margin-top: 12px;
  padding: 10px 12px 8px;
  border-left: 3px solid var(--color-primary);
  background: #f7f9fc;
  border-radius: 0 10px 10px 0;
}
.report-sum {
  margin: 0 0 6px;
  font-size: 13px;
  line-height: 1.75;
  color: var(--color-text);
}
.report-row {
  display: flex;
  align-items: baseline;
  gap: 8px;
  margin-top: 4px;
  font-size: 12px;
}
.report-text { color: var(--color-text-secondary); line-height: 1.7; }
.report-text.gaps { color: #b5522f; }
.report-ask { display: flex; align-items: center; gap: 8px; margin-top: 8px; }
.report-src {
  margin: 8px 0 0;
  font-size: 11px;
  color: var(--color-text-faint);
}
.report-pending {
  margin: 0;
  font-size: 12px;
  color: var(--color-text-faint);
}
.chip.order { font-variant-numeric: tabular-nums; }
.topic-suggest {
  font-size: 11px;
  color: #2c6e9b;
  background: #eaf3fa;
  border-radius: 999px;
  padding: 1px 8px;
  white-space: nowrap;
}

@media (max-width: 900px) {
  .cards { flex-wrap: wrap; }
  .card { flex: 1 1 calc(50% - 8px); min-width: 150px; }
}
</style>
