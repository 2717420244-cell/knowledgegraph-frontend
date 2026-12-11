<script setup>
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { getReviewMastery, getReviewPlan, getReviewSession, submitReviewAnswer } from '@/api/review'
import { useUiStore } from '@/stores/ui'
import { masteryText } from '@/utils/mastery'

const router = useRouter()
const route = useRoute()
const ui = useUiStore()

/** 一轮 10 题，约两分钟。再多就成了考试，不像复习 */
const SESSION_SIZE = 10

const TYPE_LABEL = { CLOZE: '填空（选填）', RELATION: '关系类型', DIRECTION: '关系方向', MULTIHOP: '多跳关联' }
const DIFFICULTY_LABEL = { HARD: '难', NORMAL: '中', EASY: '易' }

const loading = ref(false)
const submitting = ref(false)
const questions = ref([])
const meta = ref({ poolSize: 0, verifiedSize: 0, hint: '' })
const index = ref(0)
const feedback = ref(null)
const chosenKey = ref('')
const answers = ref([])
const mastery = ref(null)
const loadError = ref('')
/** 复习计划：测过多少、还差多少、下一步练哪个（来自 /api/review/plan） */
const plan = ref(null)
/** 本次聚焦的概念；为空表示随机出题（可从 /review?focus=xxx 带进来） */
const focusName = ref('')
/** 顺序复习的目标概念（来自 ?target=），由后端按图中的前置关系排队 */
const orderTarget = ref('')
/** 严格单概念复习（来自 ?concept=）：这一轮只考它，题面与答案都落在它身上 */
const strictConcept = ref('')

const current = computed(() => questions.value[index.value] ?? null)
const answered = computed(() => feedback.value !== null)
const finished = computed(() => questions.value.length > 0 && index.value >= questions.value.length)
const isLast = computed(() => index.value === questions.value.length - 1)

const verdict = computed(() => {
  if (!feedback.value) return ''
  if (feedback.value.correct) return '答对了'
  return feedback.value.directionReversed ? '方向反了' : '答错了'
})

const summary = computed(() => {
  const total = answers.value.length
  const correct = answers.value.filter(item => item.result.correct).length
  const byType = Object.keys(TYPE_LABEL).map(type => {
    const items = answers.value.filter(item => item.question.type === type)
    return {
      type,
      label: TYPE_LABEL[type],
      total: items.length,
      correct: items.filter(item => item.result.correct).length
    }
  }).filter(row => row.total > 0)
  return {
    total,
    correct,
    rate: total === 0 ? 0 : correct / total,
    byType,
    wrongs: answers.value
      .filter(item => !item.result.correct)
      .map(item => ({
        key: item.question.key,
        prompt: item.question.prompt,
        explain: item.result.explain
      }))
  }
})

const testedCount = computed(() => {
  const m = mastery.value
  if (!m) return 0
  return (m.masteredCount || 0) + (m.shakyCount || 0) + (m.weakCount || 0) + (m.probingCount || 0)
})

function optionClass(key) {
  if (!answered.value) return ''
  if (key === feedback.value.correctKey) return 'is-correct'
  if (key === chosenKey.value) return 'is-wrong'
  return 'is-dim'
}

function percent(value) {
  return Math.round((value || 0) * 100) + '%'
}

async function loadPlan() {
  try {
    plan.value = await getReviewPlan()
  } catch (e) {
    // 计划拉不到不影响做题，只是少一张「下一步」卡片
    plan.value = null
  }
}

async function start(focus = focusName.value) {
  focusName.value = focus || ''
  loading.value = true
  loadError.value = ''
  feedback.value = null
  chosenKey.value = ''
  answers.value = []
  index.value = 0
  questions.value = []
  try {
    const data = await getReviewSession(SESSION_SIZE, focusName.value || undefined, orderTarget.value || undefined, strictConcept.value || undefined)
    questions.value = data?.questions ?? []
    meta.value = {
      poolSize: data?.poolSize ?? 0,
      verifiedSize: data?.verifiedSize ?? 0,
      hint: data?.hint ?? '',
      focusFallback: data?.focusFallback ?? false
    }
  } catch (e) {
    loadError.value = e.message
    ui.toast(e.message, 'error')
  } finally {
    loading.value = false
  }
}

/** 从计划卡点「练这个」：聚焦一个概念再开一轮 */
async function focusOn(name) {
  await start(name)
  ui.toast('已聚焦「' + name + '」', 'success')
}

function clearFocus() {
  start('')
}

/** 退出严格单概念复习，回到随机一轮 */
function clearStrict() {
  strictConcept.value = ''
  router.replace('/review')
  start('')
}

async function choose(key) {
  if (answered.value || submitting.value || !current.value) return
  submitting.value = true
  chosenKey.value = key
  const question = current.value
  try {
    // 只回传题目凭据与所选选项：三要素在服务端解密后才知道，答案不在客户端
    const result = await submitReviewAnswer({ token: question.token, chosen: key })
    feedback.value = result
    answers.value.push({ question, result })
  } catch (e) {
    chosenKey.value = ''
    ui.toast(e.message, 'error')
  } finally {
    submitting.value = false
  }
}

async function next() {
  if (isLast.value) {
    index.value = questions.value.length
    try {
      mastery.value = await getReviewMastery()
    } catch (e) {
      // 掌握度拉不到不影响本轮成绩展示
      mastery.value = null
    }
    // 计划要按「刚答完的这一轮」重算，否则下一步建议还停在上一轮
    await loadPlan()
    return
  }
  index.value += 1
  feedback.value = null
  chosenKey.value = ''
}

function openNote(id) {
  router.push('/notes/' + id)
}

function openConcept(name) {
  router.push('/concepts/' + encodeURIComponent(name))
}

function goDashboard() {
  router.push('/dashboard')
}

onMounted(async () => {
  // ?concept=概念名：严格单概念复习（题面来自含它的原句，答案永远是它）
  // 与 ?target / ?focus 互斥——同时给时以 concept 为准
  strictConcept.value = String(route.query.concept || '').trim()
  if (strictConcept.value) {
    await loadPlan()
    await start()
    return
  }
  // ?target=概念名：按图谱的前置顺序出题（后端算顺序，前端只负责把名字传过去）
  orderTarget.value = String(route.query.target || '').trim()
  const queryFocus = orderTarget.value ? '' : String(route.query.focus || '').trim()
  if (queryFocus) focusName.value = queryFocus
  await loadPlan()
  await start()
})
</script>

<template>
  <div class="review-page">
    <div class="page-bar">
      <h2>{{ strictConcept ? '复习「' + strictConcept + '」' : '自测' }}</h2>
      <span class="sub">{{ strictConcept
        ? '这一轮只考它：题面来自你笔记里含它的原句，答案永远是它自己'
        : '题目从你的图谱里出，答案就是笔记里记下的那条关系' }}</span>
      <span class="spacer"></span>
      <span v-if="strictConcept" class="focus-chip">
        单概念复习
        <button class="focus-clear" @click="clearStrict">退出</button>
      </span>
      <span v-if="focusName" class="focus-chip">
        聚焦「{{ focusName }}」
        <button class="focus-clear" @click="clearFocus">取消</button>
      </span>
      <button class="btn" :disabled="loading" @click="start">换一组</button>
    </div>

    <p v-if="meta.hint" class="tip info">{{ meta.hint }}</p>

    <div v-if="loading" class="panel center">正在从图谱里出题…</div>

    <div v-else-if="loadError" class="panel center">
      <p class="tip error">{{ loadError }}</p>
      <button class="btn" @click="start">重试</button>
    </div>

    <div v-else-if="questions.length === 0" class="panel center">
      <p>这一次没能出题。</p>
      <p class="muted">{{ meta.hint || '图谱里的关系还不够，先多解析几篇笔记再回来。' }}</p>
      <button class="btn" @click="start">再试一次</button>
    </div>

    <template v-else-if="finished">
      <section class="panel summary">
        <p class="summary-head">本轮 {{ summary.total }} 题，答对 {{ summary.correct }} 题</p>
        <p class="summary-rate">{{ percent(summary.rate) }}</p>

        <div class="by-type">
          <div v-for="row in summary.byType" :key="row.type" class="type-row">
            <span>{{ row.label }}</span>
            <span class="type-num">{{ row.correct }} / {{ row.total }}</span>
          </div>
        </div>

        <div v-if="summary.wrongs.length" class="block">
          <h4>这几道没答对</h4>
          <div v-for="item in summary.wrongs" :key="item.key" class="wrong-item">
            <p class="wrong-q">{{ item.prompt }}</p>
            <p class="wrong-a">{{ item.explain }}</p>
          </div>
        </div>

        <div v-if="mastery" class="block">
          <h4>整体掌握度</h4>
          <p class="muted">
            已测 {{ mastery.testedCount }} / {{ mastery.conceptCount }} 个概念
            · 掌握 {{ mastery.masteredCount }}
            · 待巩固 {{ mastery.shakyCount + mastery.weakCount + mastery.probingCount }}
            · 累计正确率 {{ percent(mastery.correctRate) }}
          </p>
          <div v-if="mastery.weakConcepts && mastery.weakConcepts.length" class="chips">
            <button
              v-for="item in mastery.weakConcepts"
              :key="item.name"
              class="concept-chip"
              @click="openConcept(item.name)"
            >
              {{ item.name }}
              <span class="chip-rate">{{ masteryText(item.total, item.rate) }}</span>
            </button>
          </div>
          <p v-else class="muted">还没有待巩固的概念 —— 测过的都答对了。</p>
        </div>

        <div class="actions">
          <button class="btn primary" @click="start">再测一轮</button>
          <button class="btn" @click="goDashboard">看掌握度地图</button>
        </div>
      </section>

      <!-- 下一步：把「测出来的薄弱」直接变成「下一轮练什么」，闭环在这里合上 -->
      <section v-if="plan" class="panel next-step">
        <h4>下一步</h4>
        <p class="suggestion">{{ plan.suggestion }}</p>
        <p class="muted">
          已测 {{ plan.testedCount }} / {{ plan.conceptCount }} 个概念
          · 待巩固 {{ plan.weakCount }} 个
          · 累计 {{ plan.totalAnswers }} 题、正确率 {{ percent(plan.correctRate) }}
        </p>
        <div v-if="plan.queue && plan.queue.length" class="chips">
          <button
            v-for="item in plan.queue.slice(0, 3)"
            :key="'plan-' + item.name"
            class="concept-chip"
            @click="focusOn(item.name)"
          >
            练「{{ item.name }}」
            <span class="chip-rate">{{ masteryText(item.total, item.rate) }}</span>
          </button>
        </div>
      </section>
    </template>

    <template v-else-if="current">
      <div class="quiz-head">
        <div class="meta-line">
          <span class="progress">第 {{ index + 1 }} / {{ questions.length }} 题</span>
          <span class="badge">{{ TYPE_LABEL[current.type] || current.type }}</span>
          <span class="badge" :class="'diff-' + String(current.difficulty).toLowerCase()">
            {{ DIFFICULTY_LABEL[current.difficulty] || current.difficulty }}
          </span>
          <span class="spacer"></span>
          <span class="key-hint">按 1—4 键选择</span>
        </div>
        <div class="bar">
          <div class="bar-inner" :style="{ width: ((index + 1) / questions.length) * 100 + '%' }"></div>
        </div>
      </div>

      <section class="panel">
        <h3 class="prompt" :class="{ cloze: current.type === 'CLOZE' }">{{ current.prompt }}</h3>

        <div class="options">
          <button
            v-for="(opt, i) in current.options"
            :key="opt.key"
            class="option"
            :class="optionClass(opt.key)"
            :disabled="answered || submitting"
            @click="choose(opt.key)"
          >
            <span class="opt-no">{{ i + 1 }}</span>
            <span class="opt-text">{{ opt.text }}</span>
          </button>
        </div>

        <p v-if="!answered" class="quiz-foot">
          选完立刻判分；一轮 10 道，答完会给出掌握度地图和下一轮该练什么。
        </p>

        <div v-if="answered" class="feedback" :class="feedback.correct ? 'ok' : 'bad'">
          <p class="verdict">{{ verdict }}</p>
          <p class="explain">{{ feedback.explain }}</p>
          <div v-if="feedback.noteIds && feedback.noteIds.length" class="notes">
            <span class="notes-label">出处：</span>
            <button v-for="id in feedback.noteIds" :key="id" class="note-chip" @click="openNote(id)">
              笔记 #{{ id }}
            </button>
          </div>
          <div class="actions">
            <button class="btn primary" @click="next">{{ isLast ? '看结果' : '下一题' }}</button>
          </div>
        </div>
      </section>
    </template>
  </div>
</template>

<style scoped>
.review-page {
  width: 100%;
  height: 100%;
  overflow-y: auto;
  padding: 0 0 56px;
  background: var(--color-bg);
}

.panel {
  width: min(880px, calc(100% - 48px));
  margin: 0 auto 16px;
  padding: 24px 26px;
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-sm);
}

.panel.center {
  text-align: center;
  padding: 48px 24px;
}

.muted {
  color: var(--color-text-faint);
  font-size: 13px;
  line-height: 1.7;
}

.focus-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--color-primary);
  background: var(--color-primary-faint, #eef3fa);
  border: 1px solid var(--color-border);
  border-radius: 999px;
  padding: 3px 10px;
}

.focus-clear {
  border: none;
  background: none;
  color: var(--color-text-faint);
  cursor: pointer;
  font-size: 12px;
  padding: 0;
}

.focus-clear:hover {
  color: var(--color-danger, #c0392b);
}

.next-step .suggestion {
  font-size: 14px;
  line-height: 1.8;
  margin: 8px 0;
}

.quiz-head {
  width: min(880px, calc(100% - 48px));
  margin: 20px auto 12px;
}

.meta-line {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 10px;
}

.progress {
  font-size: 14px;
  font-weight: 600;
  color: var(--color-text);
  font-variant-numeric: tabular-nums;
}

.key-hint {
  font-size: 12px;
  color: var(--color-text-faint);
}

.badge {
  font-size: 12px;
  padding: 1px 8px;
  border-radius: 999px;
  background: rgba(78, 121, 167, 0.1);
  color: var(--color-primary-dark);
}

.badge.diff-hard {
  background: rgba(224, 122, 95, 0.14);
  color: #b5522f;
}

.badge.diff-normal {
  background: rgba(237, 187, 100, 0.2);
  color: #99701d;
}

.badge.diff-easy {
  background: rgba(122, 178, 133, 0.18);
  color: #3f7a4d;
}

.bar {
  height: 5px;
  border-radius: 999px;
  background: var(--color-border);
  overflow: hidden;
}

.bar-inner {
  height: 100%;
  background: var(--color-primary);
  transition: width 0.25s ease;
}

.prompt.cloze {
  font-size: 19px;
  line-height: 1.95;
  font-weight: 600;
  letter-spacing: 0.2px;
}

.prompt {
  margin: 0 0 18px;
  font-size: 18px;
  line-height: 1.65;
  font-weight: 600;
  color: var(--color-text);
}

.options {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.option {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  text-align: left;
  padding: 13px 15px;
  border: 1px solid var(--color-border-strong);
  border-radius: 12px;
  background: var(--color-surface);
  font-size: 14.5px;
  color: var(--color-text);
  cursor: pointer;
  transition: border-color .15s ease, background .15s ease, transform .05s ease, box-shadow .15s ease;
}

.option:hover:not(:disabled) {
  border-color: var(--color-primary);
  background: var(--color-primary-faint, #eef3fa);
  box-shadow: 0 6px 16px -10px rgba(50, 104, 168, .55);
}

.option:active:not(:disabled) {
  transform: translateY(1px);
}

.option:focus-visible {
  outline: none;
  border-color: var(--color-primary);
  box-shadow: 0 0 0 3px rgba(50, 104, 168, .16);
}

.option:disabled {
  cursor: default;
}

.opt-no {
  flex: 0 0 26px;
  height: 26px;
  line-height: 24px;
  text-align: center;
  border: 1px solid var(--color-border-strong);
  border-radius: 50%;
  background: var(--color-surface);
  color: var(--color-text-muted);
  font-size: 12.5px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.option.is-correct {
  border-color: #7ab285;
  background: rgba(122, 178, 133, 0.12);
}

.option.is-correct .opt-no {
  background: #7ab285;
  color: #fff;
}

.option.is-wrong {
  border-color: #e07a5f;
  background: rgba(224, 122, 95, 0.12);
}

.option.is-wrong .opt-no {
  background: #e07a5f;
  color: #fff;
}

.option.is-dim {
  opacity: 0.55;
}

.quiz-foot {
  margin: 16px 0 0;
  font-size: 12px;
  color: var(--color-text-faint);
}

.feedback {
  margin-top: 18px;
  padding-top: 16px;
  border-top: 1px dashed var(--color-border-strong);
}

.verdict {
  margin: 0 0 6px;
  font-weight: 600;
}

.feedback.ok .verdict {
  color: #3f7a4d;
}

.feedback.bad .verdict {
  color: #b5522f;
}

.explain {
  margin: 0 0 10px;
  font-size: 14px;
  line-height: 1.75;
  color: var(--color-text-secondary);
}

.notes {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  font-size: 12px;
}

.notes-label {
  color: var(--color-text-faint);
}

.note-chip {
  border: 1px solid var(--color-border-strong);
  border-radius: 999px;
  padding: 2px 10px;
  background: var(--color-surface);
  font-size: 12px;
  color: var(--color-primary-dark);
  cursor: pointer;
}

.note-chip:hover {
  border-color: var(--color-primary);
}

.actions {
  display: flex;
  gap: 10px;
  margin-top: 16px;
}

.summary-head {
  margin: 0 0 4px;
  font-size: 14px;
  color: var(--color-text-secondary);
}

.summary-rate {
  margin: 0 0 16px;
  font-size: 40px;
  font-weight: 700;
  color: var(--color-primary-dark);
  line-height: 1.1;
}

.by-type {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 12px 14px;
  border-radius: var(--radius-md);
  background: var(--color-bg);
  font-size: 13px;
  color: var(--color-text-secondary);
}

.type-row {
  display: flex;
  justify-content: space-between;
}

.type-num {
  font-variant-numeric: tabular-nums;
  color: var(--color-text);
}

.block {
  margin-top: 20px;
}

.block h4 {
  margin: 0 0 8px;
  font-size: 14px;
  color: var(--color-text);
}

.wrong-item {
  padding: 10px 12px;
  border-left: 3px solid #e07a5f;
  background: rgba(224, 122, 95, 0.06);
  border-radius: 0 var(--radius-sm) var(--radius-sm) 0;
  margin-bottom: 8px;
}

.wrong-q {
  margin: 0 0 4px;
  font-size: 13px;
  color: var(--color-text);
}

.wrong-a {
  margin: 0;
  font-size: 13px;
  line-height: 1.7;
  color: var(--color-text-faint);
}

.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 10px;
}

.concept-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border: 1px solid var(--color-border-strong);
  border-radius: 999px;
  padding: 3px 10px;
  background: var(--color-surface);
  font-size: 12px;
  color: var(--color-text);
  cursor: pointer;
}

.concept-chip:hover {
  border-color: var(--color-primary);
  color: var(--color-primary-dark);
}

.chip-rate {
  color: #b5522f;
  font-variant-numeric: tabular-nums;
}
</style>
