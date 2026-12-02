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

onMounted(load)

async function load() {
  loading.value = true
  errorMsg.value = ''
  try {
    topics.value = await getTopics()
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
</script>

<template>
  <div class="topics-page">
    <div class="page-bar">
      <h2>知识主题</h2>
      <span class="sub">由图谱结构自动聚出，不调用大模型</span>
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
            <span class="topic-size">{{ t.size }} 个概念 · {{ t.edgeCount }} 条内部关系</span>
            <span v-if="t.leafCount" class="topic-leaf">单线 {{ t.leafCount }}</span>
            <span class="arrow">{{ openId === t.id ? '▾' : '▸' }}</span>
          </button>

          <div v-if="openId === t.id" class="topic-body">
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
  display: flex;
  gap: 12px;
  margin: 0 20px 16px;
}
.card {
  flex: 1;
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  padding: 14px 16px;
}
.card .num {
  font-size: 24px;
  font-weight: 700;
  color: var(--color-text);
  font-variant-numeric: tabular-nums;
}
.card .name { font-size: 12px; color: var(--color-text-secondary); margin-top: 2px; }
.card .hint { font-size: 11px; color: var(--color-text-faint); margin-top: 4px; }

.list { margin: 0 20px 16px; }
.topic {
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  margin-bottom: 8px;
  overflow: hidden;
}
.topic.open { border-color: var(--color-primary); }
.topic-head {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 14px;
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
.topic-name { font-size: 14px; font-weight: 600; color: var(--color-text); }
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

@media (max-width: 900px) {
  .cards { flex-wrap: wrap; }
  .card { flex: 1 1 calc(50% - 8px); min-width: 150px; }
}
</style>
