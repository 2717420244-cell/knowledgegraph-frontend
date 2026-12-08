<script setup>
/**
 * 概念页 /concepts/:name —— 一个知识点的「主页」。
 *
 * 为什么值得单独一页：图谱是「关系」的视图，但用户脑子里记的是「一个概念」。
 * 原来的节点详情只在图谱抽屉里、点开就关，链路是断的 ——
 * 进不了收藏、发不了链接、读完想顺手看笔记还得绕回去。
 *
 * 这一页把同一个节点摊开成四块：它是什么 / 它连向谁 / 谁连向它 / 它出自哪几篇笔记。
 * 数据全部来自既有的 GET /api/graph/node（GraphNodeDetailVO），没有新增接口。
 */
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { getNodeDetail, getLearningPath } from '@/api/graph'
import { colorOf } from '@/constants/colors'

const route = useRoute()
const router = useRouter()

const detail = ref(null)
const loading = ref(true)
const errorMsg = ref('')

/** 学习路径（沿 DEPENDS_ON 反向的前置知识，按依赖分层） */
const path = ref(null)
const pathLoading = ref(false)
const pathError = ref('')
/** 按 level 分组渲染：[[level0 概念…], [level1 概念…]…] */
const pathLevels = computed(() => {
  const levels = []
  for (const step of path.value?.steps || []) {
    ;(levels[step.level] = levels[step.level] || []).push(step)
  }
  return levels
})

const conceptName = computed(() => String(route.params.name || ''))
const outgoing = computed(() => (detail.value?.neighbors || []).filter(n => n.outgoing))
const incoming = computed(() => (detail.value?.neighbors || []).filter(n => !n.outgoing))
const neighborCount = computed(() => (detail.value?.neighbors || []).length)
const isLeaf = computed(() => neighborCount.value <= 1)

/** 掌握度标签：与服务端 MasteryQuery.levelOf 的档位一一对应 */
const MASTERY_LABEL = {
  MASTERED: '已掌握',
  SHAKY: '凑合',
  WEAK: '薄弱',
  PROBING: '测过 1 次',
  UNTESTED: '未测'
}

function masteryLabel(m) {
  return m && m.level ? MASTERY_LABEL[m.level] || '' : ''
}

/** chip 的悬浮说明：前置是谁 + 这一点的自测战绩 */
function masteryTitle(step) {
  const base = step.dependsOn && step.dependsOn.length ? '先学：' + step.dependsOn.join('、') : '没有前置'
  const m = step.mastery
  if (!m || m.level === 'UNTESTED') return base + '（尚未测过）'
  return base + `（自测 ${m.correct}/${m.total}，${masteryLabel(m)}）`
}

/** 路径覆盖：目标有几个前置已测、已掌握，让「先学什么」能看进度 */
const pathProgress = computed(() => {
  const p = path.value
  if (!p) return null
  return { tested: p.testedSteps ?? 0, mastered: p.masteredSteps ?? 0, total: p.steps.length }
})

/** 同名概念在别处也用得上，抽成函数而不是在模板里拼字符串 */
function conceptPath(name) {
  return `/concepts/${encodeURIComponent(name)}`
}

function openConcept(name) {
  if (!name || name === conceptName.value) return
  router.push(conceptPath(name))
}

function openNote(noteId) {
  router.push(`/notes/${noteId}`)
}

async function load() {
  if (!conceptName.value) return
  loading.value = true
  errorMsg.value = ''
  try {
    detail.value = await getNodeDetail(conceptName.value)
  } catch (e) {
    detail.value = null
    errorMsg.value = e.message || '这个概念不存在，或已被删除'
  } finally {
    loading.value = false
  }
  loadPath()
}

/**
 * 学习路径独立加载：路径接口比节点详情慢（要扫全图拓扑），
 * 失败也不影响本页其余内容——降级成一行提示而不是整页报错。
 */
async function loadPath() {
  path.value = null
  pathError.value = ''
  if (!conceptName.value) return
  pathLoading.value = true
  try {
    path.value = await getLearningPath(conceptName.value)
  } catch (e) {
    pathError.value = e.message || '学习路径加载失败'
  } finally {
    pathLoading.value = false
  }
}

onMounted(load)
watch(conceptName, load)
</script>

<template>
  <div class="concept-page">
    <div class="page-bar">
      <button class="btn ghost" @click="router.push('/graph')">← 回到图谱</button>
      <button class="btn ghost" @click="router.push('/notes')">笔记列表</button>
    </div>

    <p v-if="loading" class="tip">加载中…</p>

    <div v-else-if="errorMsg" class="empty-card">
      <p class="empty-title">没找到「{{ conceptName }}」</p>
      <p class="empty-desc">{{ errorMsg }}</p>
      <p class="empty-hint">
        可能是名字写法不同（例如大小写、全半角），也可能是它还没被任何笔记抽取出来。
        可以到<a href="#" @click.prevent="router.push('/graph')">图谱页</a>搜索一下。
      </p>
    </div>

    <template v-else-if="detail">
      <header class="concept-head">
        <span class="label-dot" :style="{ background: colorOf(detail.label) }"></span>
        <h1>{{ detail.name }}</h1>
        <span class="label-badge">{{ detail.label }}</span>
      </header>

      <p class="concept-desc">{{ detail.description || '（图谱里没有给这个概念写描述）' }}</p>

      <p v-if="isLeaf" class="leaf-hint">
        这个概念只连了 {{ neighborCount }} 条关系 —— 在稀疏图里属于正常，但如果你觉得它本该更靠中心，
        多半是笔记里没有把它说清楚。
      </p>

      <section class="panel">
        <h2>它连向谁 <span class="count">{{ outgoing.length }}</span></h2>
        <ul class="link-list">
          <li v-for="(nb, i) in outgoing" :key="'o' + i">
            <button class="rel-chip" @click="openConcept(nb.otherName)">{{ nb.otherName }}</button>
            <span class="rel-line">—{{ nb.relation }}→</span>
          </li>
          <li v-if="!outgoing.length" class="empty-row">没有出边</li>
        </ul>
      </section>

      <section class="panel">
        <h2>谁连向它 <span class="count">{{ incoming.length }}</span></h2>
        <ul class="link-list">
          <li v-for="(nb, i) in incoming" :key="'i' + i">
            <button class="rel-chip" @click="openConcept(nb.otherName)">{{ nb.otherName }}</button>
            <span class="rel-line">←{{ nb.relation }}—</span>
          </li>
          <li v-if="!incoming.length" class="empty-row">没有入边</li>
        </ul>
      </section>

      <section class="panel">
        <h2>
          学它之前，先学这些 <span class="count">{{ path?.prerequisiteCount ?? 0 }}</span>
          <span class="path-sub">沿 DEPENDS_ON 依赖边倒推，不调用大模型</span>
          <span v-if="pathProgress" class="path-progress">
            已掌握 {{ pathProgress.mastered }} · 已测 {{ pathProgress.tested }} · 共 {{ pathProgress.total }}
          </span>
        </h2>

        <p v-if="pathLoading" class="tip">正在倒推依赖链…</p>
        <p v-else-if="pathError" class="tip">{{ pathError }}</p>

        <template v-else-if="path">
          <p v-if="!path.steps.length" class="empty-row">
            图谱里没有指向它的依赖边 —— 它可以直接学，不需要前置知识。
          </p>
          <ol v-else class="level-list">
            <li v-for="(steps, lv) in pathLevels" :key="lv" class="level-row">
              <span class="level-badge" :class="'lv-' + Math.min(lv, 4)">第 {{ lv + 1 }} 步</span>
              <span class="level-chips">
                <button
                  v-for="s in steps"
                  :key="s.name"
                  class="rel-chip"
                  :class="'st-' + ((s.mastery && s.mastery.level) || 'UNTESTED').toLowerCase()"
                  :title="masteryTitle(s)"
                  @click="openConcept(s.name)"
                >
                  {{ s.name }}
                  <i v-if="s.mastery && s.mastery.level !== 'UNTESTED'" class="st-dot">
                    {{ masteryLabel(s.mastery) }}
                  </i>
                </button>
              </span>
            </li>
            <li class="level-row level-row-target">
              <span class="level-badge lv-target">目标</span>
              <span class="level-chips">
                <span
                  class="rel-chip target-chip"
                  :class="'st-' + ((path.targetMastery && path.targetMastery.level) || 'UNTESTED').toLowerCase()"
                  :title="masteryTitle({ mastery: path.targetMastery, dependsOn: [] })"
                >
                  {{ conceptName }}
                  <i v-if="path.targetMastery && path.targetMastery.level !== 'UNTESTED'" class="st-dot">
                    {{ masteryLabel(path.targetMastery) }}
                  </i>
                </span>
              </span>
            </li>
          </ol>

          <p v-if="path.cycles.length" class="cycle-hint">
            注意：{{ path.cycles.map(c => c.members.join(' ↔ ')).join('；') }}
            互相依赖成环（多半是抽取时方向标反了），它们排在同一层，先后无所谓。
          </p>
        </template>
      </section>

      <section class="panel">
        <h2>出自哪几篇笔记 <span class="count">{{ detail.sourceNotes.length }}</span></h2>
        <ul class="note-list">
          <li v-for="sn in detail.sourceNotes" :key="sn.noteId">
            <button class="note-link" @click="openNote(sn.noteId)">《{{ sn.title }}》</button>
          </li>
          <li v-if="!detail.sourceNotes.length" class="empty-row">没有溯源笔记</li>
        </ul>
      </section>
    </template>
  </div>
</template>

<style scoped>
.concept-page {
  max-width: 760px;
  margin: 0 auto;
  padding: 20px 28px 48px;
}

.page-bar {
  display: flex;
  gap: 8px;
  margin-bottom: 18px;
}

.concept-head {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.concept-head h1 {
  margin: 0;
  font-size: 26px;
  line-height: 1.3;
  word-break: break-word;
}

.label-dot {
  width: 12px;
  height: 12px;
  border-radius: 50%;
  flex: none;
}

.label-badge {
  padding: 2px 8px;
  border-radius: 10px;
  background: #eef2f8;
  color: #4e5b6e;
  font-size: 12px;
}

.concept-desc {
  margin: 12px 0 18px;
  font-size: 15px;
  line-height: 1.8;
  color: #3a4150;
}

.leaf-hint {
  margin: 0 0 18px;
  padding: 10px 12px;
  border-radius: 8px;
  background: #fff8e6;
  border: 1px solid #f3e0b0;
  font-size: 12px;
  line-height: 1.7;
  color: #8a5a00;
}

.panel {
  margin-bottom: 22px;
  padding: 16px 18px;
  background: #fff;
  border: 1px solid var(--color-border);
  border-radius: 10px;
}

.panel h2 {
  margin: 0 0 12px;
  font-size: 14px;
  color: var(--color-text);
}

.panel h2 .count {
  margin-left: 6px;
  font-weight: 400;
  color: var(--color-text-faint);
}

.link-list,
.note-list {
  list-style: none;
  margin: 0;
  padding: 0;
}

.link-list li {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 0;
}

.rel-chip {
  border: 1px solid #dfe6f0;
  background: #f7f9fc;
  border-radius: 12px;
  padding: 2px 10px;
  font-size: 13px;
  color: #2f4a6d;
  cursor: pointer;
}

.rel-chip:hover {
  border-color: var(--color-primary);
  color: var(--color-primary-dark);
}

.rel-line {
  font-size: 12px;
  color: var(--color-text-faint);
}

.note-list li {
  padding: 5px 0;
}

.note-link {
  border: none;
  background: none;
  padding: 0;
  font-size: 14px;
  color: var(--color-primary-dark);
  cursor: pointer;
}

.note-link:hover {
  text-decoration: underline;
}

/* ===== 学习路径 ===== */
.path-sub {
  margin-left: 8px;
  font-weight: 400;
  font-size: 12px;
  color: var(--color-text-faint);
}

.path-progress {
  margin-left: 8px;
  font-weight: 400;
  font-size: 12px;
  color: var(--color-primary);
  background: #eef3fa;
  border-radius: 999px;
  padding: 1px 8px;
}

/* 掌握度着色：只在「测过」的概念上有底色，未测保持中性 */
.rel-chip.st-mastered { background: #e9f6ef; border-color: #b7dfc6; color: #2f6a4a; }
.rel-chip.st-shaky   { background: #fdf6e4; border-color: #ecd79a; color: #7a5c1e; }
.rel-chip.st-weak    { background: #fdeeea; border-color: #f0c2b4; color: #8a3b28; }
.rel-chip.st-probing { background: #eef3fa; border-color: #c9d9ec; color: #2f4a6d; }

.st-dot {
  margin-left: 5px;
  font-style: normal;
  font-size: 11px;
  opacity: 0.75;
}

.level-list {
  list-style: none;
  margin: 0;
  padding: 0;
}

.level-row {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 7px 0;
  border-bottom: 1px dashed #edf1f7;
}

.level-row:last-child {
  border-bottom: none;
}

.level-badge {
  flex: none;
  width: 56px;
  margin-top: 2px;
  padding: 2px 0;
  border-radius: 10px;
  text-align: center;
  font-size: 12px;
  background: #eef2f8;
  color: #4e5b6e;
}

/* 层级越深颜色越暖：提示「越往后越依赖前面」 */
.level-badge.lv-0 { background: #e6f2ea; color: #2f7a4d; }
.level-badge.lv-1 { background: #e8eff8; color: #3a6298; }
.level-badge.lv-2 { background: #fdf3e2; color: #9a6b12; }
.level-badge.lv-3 { background: #fbe9e2; color: #a04f2c; }
.level-badge.lv-4 { background: #f0e9f7; color: #6d4a8f; }
.level-badge.lv-target { background: var(--color-primary); color: #fff; }

.level-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.target-chip {
  cursor: default;
  border-color: var(--color-primary);
  color: var(--color-primary-dark);
  background: #eef4fa;
}

.cycle-hint {
  margin: 12px 0 0;
  padding: 10px 12px;
  border-radius: 8px;
  background: #fff8e6;
  border: 1px solid #f3e0b0;
  font-size: 12px;
  line-height: 1.7;
  color: #8a5a00;
}

.empty-row {
  padding: 6px 0;
  font-size: 15px;
  color: var(--color-text-faint);
}

.empty-card {
  padding: 28px;
  background: #fff;
  border: 1px solid var(--color-border);
  border-radius: 10px;
}

.empty-title {
  margin: 0 0 8px;
  font-size: 18px;
}

.empty-desc {
  margin: 0 0 10px;
  color: #8a5a00;
  font-size: 13px;
}

.empty-hint {
  margin: 0;
  font-size: 13px;
  color: var(--color-text-faint);
  line-height: 1.8;
}

.empty-hint a {
  color: var(--color-primary-dark);
}

@media (max-width: 720px) {
  .concept-page { padding: 12px; }
}
</style>
