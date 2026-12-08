<script setup>
/**
 * 笔记详情（阅读视图）。
 *
 * 之前的笔记只有在「编辑」表单里才能看到正文，读起来像在改东西；
 * 这一页补的是「回头看我写了什么」这条链路：
 *   - 正文按 Markdown 渲染（自写渲染器，见 utils/markdown.js）
 *   - 顶部能看到解析状态，并就地触发解析 / 编辑 / 导出 / 删除
 *   - 路由 /notes/:id，可从列表点进来，也能刷新和直接分享链接
 */
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { getNote, parseNote, deleteNote } from '@/api/notes'
import { renderMarkdown } from '@/utils/markdown'
import { noteToMarkdown, statusText } from '@/utils/export-format'
import { downloadText, sanitizeFilename, timestamp } from '@/utils/download'
import { useUiStore } from '@/stores/ui'

const route = useRoute()
const router = useRouter()
const ui = useUiStore()

const note = ref(null)
const loading = ref(true)
const errorMsg = ref('')
const parsing = ref(false)

const noteId = computed(() => Number(route.params.id))
const bodyHtml = computed(() =>
  renderMarkdown(stripLeadingTitle(note.value?.content || '', note.value?.title || ''))
)

/**
 * 笔记正文通常以 `# 同一个标题` 开头，页面上已经有 h1 了，
 * 直接渲染会出现「标题重复两遍」。只在首行标题与笔记标题一致时剥掉。
 */
function stripLeadingTitle(content, title) {
  const m = content.match(/^\s*#{1,2}\s+(.+?)\s*\n+/)
  if (!m) return content
  const heading = m[1].trim()
  const pageTitle = title.trim()
  if (pageTitle && (heading === pageTitle || heading.startsWith(pageTitle))) {
    return content.slice(m[0].length)
  }
  return content
}
const charCount = computed(() => (note.value?.content || '').length)
const fileTypeText = computed(() => {
  const type = note.value?.fileType
  if (type === 'markdown') return 'Markdown'
  if (type === 'text') return '纯文本'
  return type || '未知类型'
})
const isParsing = computed(() => parsing.value || note.value?.status === 'parsing')

onMounted(load)

async function load() {
  loading.value = true
  errorMsg.value = ''
  try {
    note.value = await getNote(noteId.value)
  } catch (e) {
    errorMsg.value = e.message || '笔记不存在或已被删除'
  } finally {
    loading.value = false
  }
}

async function parse() {
  const ok = await ui.confirm({
    title: '解析笔记',
    message: `解析《${note.value.title}》？会调用大模型抽取实体关系，需要 10~30 秒。`,
    confirmText: '开始解析'
  })
  if (!ok) return
  parsing.value = true
  try {
    const result = await parseNote(noteId.value)
    const suffix = result.cached ? '（5 分钟内解析过，本次未重复调用模型）' : ''
    ui.toast(`解析完成！新增 ${result.nodeCount} 个实体，${result.edgeCount} 条关系。${suffix}`, 'success', 5000)
    await load()
  } catch (e) {
    ui.toast('解析失败：' + (e.message || '未知错误'), 'error')
  } finally {
    parsing.value = false
  }
}

function edit() {
  // 编辑仍走列表页的弹窗：那里已有「正文变了会清空图谱」的提示逻辑，不重复实现一份
  router.push({ path: '/notes', query: { edit: String(noteId.value) } })
}

function backToList() {
  router.push('/notes')
}

function exportNote() {
  try {
    const text = noteToMarkdown(note.value)
    downloadText(`${sanitizeFilename(note.value.title)}-${timestamp()}.md`, text)
    ui.toast('已导出 Markdown', 'success')
  } catch (e) {
    ui.toast('导出失败：' + (e.message || '未知错误'), 'error')
  }
}

async function remove() {
  const ok = await ui.confirm({
    title: '删除笔记',
    message: `确定删除《${note.value.title}》吗？图谱中该笔记的 Document 与仅由它引用的实体会一并清理。`,
    confirmText: '删除',
    danger: true
  })
  if (!ok) return
  try {
    await deleteNote(noteId.value)
    ui.toast('笔记已删除', 'success')
    router.push('/notes')
  } catch (e) {
    ui.toast('删除失败：' + (e.message || '未知错误'), 'error')
  }
}

function formatTime(value) {
  if (!value) return '—'
  return new Date(value).toLocaleString()
}
</script>

<template>
  <div class="detail-page">
    <div class="page-bar">
      <button class="btn ghost" @click="backToList">← 返回笔记</button>
      <div class="bar-actions" v-if="note">
        <button class="btn primary" :disabled="isParsing" @click="parse">
          {{ isParsing ? '解析中…' : '解析' }}
        </button>
        <button class="btn" @click="edit">编辑</button>
        <button class="btn" @click="exportNote">导出</button>
        <button class="btn danger" :disabled="isParsing" @click="remove">删除</button>
      </div>
    </div>

    <p v-if="loading" class="tip">加载中…</p>
    <p v-else-if="errorMsg" class="tip error">
      {{ errorMsg }}
      <button class="btn ghost inline" @click="backToList">回到笔记列表</button>
    </p>

    <article v-else-if="note" class="paper">
      <h1 class="paper-title">{{ note.title }}</h1>
      <p class="paper-meta">
        <span class="badge" :class="note.status">{{ statusText(note.status) }}</span>
        <span>{{ fileTypeText }}</span>
        <span>{{ charCount }} 字</span>
        <span>创建于 {{ formatTime(note.createdAt) }}</span>
        <span v-if="note.updatedAt && note.updatedAt !== note.createdAt">更新于 {{ formatTime(note.updatedAt) }}</span>
      </p>
      <p v-if="note.sourceUrl" class="paper-source">
        来源：<a :href="note.sourceUrl" target="_blank" rel="noopener noreferrer">{{ note.sourceUrl }}</a>
      </p>
      <div class="markdown" v-html="bodyHtml"></div>
      <p v-if="note.status === 'draft'" class="paper-hint">
        这篇笔记还没解析，标题和正文还不会进入图谱，问答也引用不到它。
      </p>
    </article>
  </div>
</template>

<style scoped>
.detail-page {
  width: 100%;
  min-height: 100%;
  padding: 0 0 56px;
  background: var(--color-bg);
  overflow-y: auto;
}

.page-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 18px;
}

.bar-actions {
  display: flex;
  gap: 8px;
}

.paper {
  width: min(920px, calc(100% - 48px));
  margin: 0 auto;
  padding: 30px 38px 38px;
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: 14px;
  box-shadow: var(--shadow-sm);
}

.paper-title {
  margin: 0 0 12px;
  font-size: 26px;
  font-weight: 650;
  line-height: 1.4;
  color: var(--color-text);
}

.paper-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  align-items: center;
  margin: 0 0 6px;
  font-size: 12px;
  color: var(--color-text-faint);
}

.paper-source {
  margin: 6px 0 0;
  font-size: 12px;
  color: var(--color-text-faint);
  word-break: break-all;
}

.paper-source a { color: var(--color-primary-dark); }

.paper-hint {
  margin: 24px 0 0;
  padding: 10px 12px;
  border-radius: 8px;
  background: #fff8e6;
  border: 1px solid #f3e0b0;
  font-size: 12px;
  color: #8a5a00;
}

.inline { margin-left: 8px; }

.tip {
  width: min(920px, calc(100% - 48px));
  margin: 16px auto;
  box-sizing: border-box;
}

/* ---- Markdown 渲染样式（渲染器只产出这些标签） ---- */
.markdown {
  margin-top: 18px;
  font-size: 15px;
  line-height: 1.85;
  color: #2f3542;
  word-break: break-word;
}

.markdown :deep(h1),
.markdown :deep(h2),
.markdown :deep(h3),
.markdown :deep(h4) {
  margin: 26px 0 10px;
  line-height: 1.4;
  color: #1f2430;
}

.markdown :deep(h1) { font-size: 22px; }
.markdown :deep(h2) { font-size: 19px; }
.markdown :deep(h3) { font-size: 16px; }
.markdown :deep(h4) { font-size: 15px; }

.markdown :deep(p) { margin: 10px 0; }

.markdown :deep(ul),
.markdown :deep(ol) { margin: 10px 0; padding-left: 22px; }
.markdown :deep(li) { margin: 4px 0; }

.markdown :deep(blockquote) {
  margin: 14px 0;
  padding: 8px 14px;
  border-left: 3px solid var(--color-primary);
  background: #f7f9fc;
  color: #56606e;
}

.markdown :deep(code) {
  padding: 1px 5px;
  border-radius: 4px;
  background: #f2f4f8;
  font-size: 13px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}

.markdown :deep(pre) {
  margin: 14px 0;
  padding: 12px 14px;
  border-radius: 8px;
  background: #f6f8fb;
  border: 1px solid #e7ebf2;
  overflow-x: auto;
}

.markdown :deep(pre code) {
  padding: 0;
  background: transparent;
  font-size: 13px;
  line-height: 1.7;
}

.markdown :deep(a) { color: var(--color-primary-dark); }
.markdown :deep(hr) { margin: 22px 0; border: none; border-top: 1px solid var(--color-border); }
.markdown :deep(strong) { color: #1f2430; }

@media (max-width: 720px) {
  .detail-page { padding: 12px; }
  .paper { padding: 18px; }
  .page-bar { flex-wrap: wrap; }
}
</style>
