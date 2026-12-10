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

/** 严格单概念复习：只考这一个概念（题面来自含它的原句，答案永远是它） */
function reviewConcept(name) {
  router.push({ path: '/review', query: { concept: name } })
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
      <button class="btn" @click="reviewConcept(detail?.name || conceptName)">复习这个概念</button>
      <span class="spacer"></span>
      <span class="crumb">概念 / {{ detail?.name || conceptName }}</span>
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
      <header class="concept-hero">
        <div class="hero-title">
          <span class="label-dot" :style="{ background: colorOf(detail.label) }"></span>
          <h1>{{ detail.name }}</h1>
          <span class="label-badge">{{ detail.label }}</span>
          <span class="spacer"></span>
          <span class="hero-meta">{{ neighborCount }} 条关系 · {{ detail.sourceNotes.length }} 篇笔记</span>
        </div>
        <p class="concept-desc">{{ detail.description || '（图谱里没有给这个概念写描述）' }}</p>

        <p v-if="isLeaf" class="leaf-hint">
          这个概念只连了 {{ neighborCount }} 条关系 —— 在稀疏图里属于正常，但如果你觉得它本该更靠中心，
          多半是笔记里没有把它说清楚。
        </p>
      </header>

      <div class="concept-grid">
        <section class="panel">
          <h2 class="panel-title">
            它连向谁 <span class="count">{{ outgoing.length }}</span>
            <span class="panel-sub">出边：它依赖 / 属于 / 使用别人</span>
          </h2>
          <ul class="link-list">
            <li v-for="(nb, i) in outgoing" :key="'o' + i" class="rel-row">
              <span class="rel-pill" :class="'rel-' + nb.relation">{{ nb.relation }}</span>
              <button class="rel-chip" @click="openConcept(nb.otherName)">{{ nb.otherName }}</button>
              <span class="rel-arrow">→</span>
            </li>
            <li v-if="!outgoing.length" class="empty-row">没有出边</li>
          </ul>
        </section>

        <section class="panel">
          <h2 class="panel-title">
            谁连向它 <span class="count">{{ incoming.length }}</span>
            <span class="panel-sub">入边：别人依赖 / 属于 / 使用它</span>
          </h2>
          <ul class="link-list">
            <li v-for="(nb, i) in incoming" :key="'i' + i" class="rel-row">
              <span class="rel-pill" :class="'rel-' + nb.relation">{{ nb.relation }}</span>
              <button class="rel-chip" @click="openConcept(nb.otherName)">{{ nb.otherName }}</button>
              <span class="rel-arrow">←</span>
            </li>
            <li v-if="!incoming.length" class="empty-row">没有入边</li>
          </ul>
        </section>

        <section class="panel panel-wide">
          <h2 class="panel-title">
            学它之前，先学这些 <span class="count">{{ path?.prerequisiteCount ?? 0 }}</span>
            <span class="panel-sub">沿 DEPENDS_ON 依赖边倒推，不调用大模型</span>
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

        <section class="panel panel-wide">
          <h2 class="panel-title">
            出自哪几篇笔记 <span class="count">{{ detail.sourceNotes.length }}</span>
            <span class="panel-sub">这条关系是从这些话里抽出来的</span>
          </h2>
          <ul class="note-list">
            <li v-for="sn in detail.sourceNotes" :key="sn.noteId">
              <button class="note-link" @click="openNote(sn.noteId)">
                <span class="note-title-text">《{{ sn.title }}》</span>
                <span class="note-go">查看 →</span>
              </button>
            </li>
            <li v-if="!detail.sourceNotes.length" class="empty-row">没有溯源笔记</li>
          </ul>
        </section>
      </div>
    </template>
  </div>
</template>

<style scoped>
.concept-page {
  width: 100%;
  min-height: 100%;
  padding: 0 0 56px;
  background: var(--color-bg);
  overflow-y: auto;
}

.page-bar .crumb {
  font-size: 12.5px;
  color: var(--color-text-faint);
}

/* ---------- 头部 ---------- */
.concept-hero {
  width: min(1000px, calc(100% - 48px));
  margin: 20px auto 16px;
  padding: 22px 26px;
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-top: 3px solid var(--color-primary);
  border-radius: 16px;
  box-shadow: var(--shadow-sm);
}

.hero-title {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.hero-title h1 {
  margin: 0;
  font-size: 27px;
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
  padding: 2px 10px;
  border-radius: 999px;
  font-size: 12px;
  color: var(--color-primary-dark);
  background: var(--color-primary-soft);
  border: 1px solid #dbe6f3;
}

.hero-meta {
  font-size: 12.5px;
  color: var(--color-text-faint);
  font-variant-numeric: tabular-nums;
}

.concept-desc {
  margin: 12px 0 0;
  font-size: 14px;
  line-height: 1.8;
  color: var(--color-text-secondary);
}

.leaf-hint {
  margin: 12px 0 0;
  padding: 9px 12px;
  font-size: 12.5px;
  line-height: 1.7;
  color: #8a6d1a;
  background: #fdf6e3;
  border: 1px solid #f0e2b6;
  border-radius: 8px;
}

/* ---------- 两列面板 ---------- */
.concept-grid {
  width: min(1000px, calc(100% - 48px));
  margin: 0 auto;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
}

.panel {
  min-width: 0;
  padding: 18px 20px;
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: 16px;
  box-shadow: var(--shadow-sm);
}

.panel-wide { grid-column: 1 / -1; }

.panel-title {
  display: flex;
  align-items: baseline;
  gap: 8px;
  flex-wrap: wrap;
  margin: 0 0 12px;
  font-size: 15px;
  font-weight: 650;
}

.count {
  padding: 0 7px;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--color-primary-dark);
  background: var(--color-primary-soft);
  border-radius: 999px;
}

.panel-sub {
  font-size: 11.5px;
  font-weight: 400;
  color: var(--color-text-faint);
}

.path-progress {
  margin-left: auto;
  font-size: 11.5px;
  font-weight: 400;
  color: var(--color-text-muted);
}

/* ---------- 关系行 ---------- */
.link-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.rel-row {
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 4px 6px;
  border-radius: 8px;
  transition: background .13s ease;
}

.rel-row:hover { background: var(--color-surface-2); }

.rel-pill {
  flex: none;
  min-width: 92px;
  padding: 2px 8px;
  font-size: 10px;
  font-weight: 600;
  letter-spacing: .02em;
  text-align: center;
  color: var(--color-text-muted);
  background: #eef1f5;
  border-radius: 5px;
}

.rel-pill.rel-DEPENDS_ON { color: #1f5e8f; background: #e6f0fb; }
.rel-pill.rel-IS_A { color: #6a4b9a; background: #efeafb; }
.rel-pill.rel-USED_IN { color: #1f6b5f; background: #e4f4f0; }
.rel-pill.rel-CREATED_BY { color: #8a5a00; background: #fdf3d7; }
.rel-pill.rel-RELATED_TO { color: #5b6673; background: #eef1f5; }

.rel-chip {
  min-width: 0;
  padding: 3px 10px;
  overflow: hidden;
  font-family: inherit;
  font-size: 13.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--color-text);
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: 999px;
  cursor: pointer;
  transition: border-color .14s ease, background .14s ease, color .14s ease;
}

.rel-chip:hover {
  color: var(--color-primary-dark);
  background: var(--color-primary-faint, #eef3fa);
  border-color: var(--color-primary);
}

.rel-arrow {
  margin-left: auto;
  font-size: 12px;
  color: var(--color-text-faint);
}

.empty-row {
  margin: 4px 0;
  font-size: 12.5px;
  color: var(--color-text-faint);
}

/* ---------- 学习路径 ---------- */
.level-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.level-row {
  display: flex;
  align-items: flex-start;
  gap: 10px;
}

.level-badge {
  flex: none;
  width: 62px;
  padding: 3px 0;
  font-size: 11.5px;
  font-weight: 600;
  text-align: center;
  color: #5b6673;
  background: #eef1f5;
  border-radius: 6px;
}

.level-badge.lv-0 { color: #1f5e8f; background: #e6f0fb; }
.level-badge.lv-1 { color: #20695c; background: #e4f4f0; }
.level-badge.lv-target { color: #fff; background: var(--color-primary); }

.level-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  min-width: 0;
}

/* 掌握度着色：没测过是中性，测过之后按档位变暖 */
.rel-chip.st-weak { border-color: #e9c3b8; background: #fdf1ed; }
.rel-chip.st-shaky { border-color: #efdca8; background: #fdf8e9; }
.rel-chip.st-mastered { border-color: #b6ddc5; background: #effaf3; }
.rel-chip.st-probing { border-color: #d3dde8; background: #f4f7fb; }
.rel-chip.target-chip { font-weight: 600; }

.st-dot {
  margin-left: 5px;
  font-size: 10px;
  font-style: normal;
  color: var(--color-text-muted);
}

.cycle-hint {
  margin: 12px 0 0;
  padding: 9px 12px;
  font-size: 12px;
  line-height: 1.7;
  color: #8a6d1a;
  background: #fdf6e3;
  border: 1px solid #f0e2b6;
  border-radius: 8px;
}

/* ---------- 来源笔记 ---------- */
.note-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
  gap: 8px;
}

.note-link {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 9px 12px;
  font-family: inherit;
  text-align: left;
  color: var(--color-text);
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: 10px;
  cursor: pointer;
  transition: border-color .14s ease, background .14s ease;
}

.note-link:hover {
  border-color: var(--color-primary);
  background: var(--color-primary-faint, #eef3fa);
}

.note-title-text {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  font-size: 13.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.note-go {
  flex: none;
  font-size: 11.5px;
  color: var(--color-primary);
}

/* ---------- 空态 ---------- */
.empty-card {
  width: min(720px, calc(100% - 48px));
  margin: 40px auto;
  padding: 32px 28px;
  text-align: center;
  background: var(--color-surface);
  border: 1px dashed var(--color-border-strong);
  border-radius: 16px;
}

.empty-title { margin: 0 0 8px; font-size: 17px; font-weight: 650; }

.empty-desc {
  margin: 0 0 10px;
  font-size: 13px;
  line-height: 1.7;
  color: var(--color-text-muted);
}

.empty-hint { margin: 0; font-size: 12.5px; line-height: 1.8; color: var(--color-text-faint); }
.empty-hint a { color: var(--color-primary); }

@media (max-width: 900px) {
  .concept-grid { grid-template-columns: 1fr; }
  .hero-title { align-items: flex-start; }
  .hero-meta { width: 100%; }
}
</style>
