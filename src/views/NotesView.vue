<script setup>
import { computed, ref, onMounted, onUnmounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  listNotes, getNote, createNote, updateNote, deleteNote, searchNotes, importNoteFile
} from '@/api/notes'
import { importSampleNotes, SAMPLE_NOTES } from '@/api/samples'
import ModalShell from '@/components/ModalShell.vue'
import { downloadText, sanitizeFilename, timestamp } from '@/utils/download'
import { noteToMarkdown, notesToMarkdown, statusText } from '@/utils/export-format'
import { plainExcerpt } from '@/utils/markdown'
import { queueHint } from '@/utils/queue-hint'
import { useUiStore } from '@/stores/ui'

const ui = useUiStore()
const route = useRoute()
const router = useRouter()

const notes = ref([])
const loading = ref(false)
const errorMsg = ref('')

// 示例笔记导入状态（空状态引导）
const importing = ref(false)
const importProgress = ref(null)   // { index, total, title, phase }

// 文件导入（.md / .txt）：上传只建笔记，解析由前端紧接着逐个触发
const MAX_IMPORT_BYTES = 1024 * 1024
const ALLOWED_EXT = ['md', 'markdown', 'txt']
const fileInput = ref(null)
const dragging = ref(false)          // 正在拖文件到页面上
const uploading = ref(false)         // 导入中
const uploadProgress = ref(null)     // { index, total, name, phase: 'creating'|'parsing' }

// 编辑弹窗
const showDialog = ref(false)
const editingId = ref(null)
// 打开编辑弹窗那一刻的解析状态：用来判断「保存后图谱被正文变更打掉」要不要提示
const editingStatus = ref('')
const saving = ref(false)
const form = ref({ title: '', content: '', sourceUrl: '' })

// 搜索
const keyword = ref('')

// 导出全部笔记：13 篇就是 13 次请求，要有 loading 态，否则用户会连点
const exporting = ref(false)

const dialogTitle = computed(() => (editingId.value ? '编辑笔记' : '新建笔记'))
const searching = computed(() => !!keyword.value.trim())

// 轮询：解析是同步长请求，但刷新页面/换浏览器后本地状态就丢了，
// 所以以服务端 status === 'parsing' 为准，定时刷新直到没有解析中的笔记
let pollTimer = null

onMounted(async () => {
  await loadNotes()
  await openFromQuery()
})
onUnmounted(() => stopPolling())

/**
 * 详情页点「编辑」会跳到 /notes?edit=<id>，这里把弹窗打开。
 * 打开后立刻清掉 query，避免刷新或返回时又弹一次。
 */
async function openFromQuery() {
  const id = Number(route.query.edit)
  if (!id) return
  const target = notes.value.find(n => n.id === id) || { id }
  router.replace({ path: '/notes' })
  await openEdit(target)
}

/** 文件类型的中文显示：别在界面上甩 markdown/text 这种英文原值 */
function fileTypeText(type) {
  if (type === 'markdown') return 'Markdown'
  if (type === 'text') return '纯文本'
  return type || '未知类型'
}

/** 卡片上的日期：取到分钟即可，满屏秒级时间戳只是噪声 */
function formatDate(value) {
  if (!value) return ''
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return ''
  const pad = n => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** 导入/编辑之后的保底轮询窗口：这段时间内即便暂时没有 parsing/queued，也继续轮询 */
let pollWindowUntil = 0

function keepPollingFor(ms) {
  pollWindowUntil = Date.now() + ms
  ensurePolling()
}

/**
 * 有笔记在解析、或在队列里排队，就每 4 秒刷新一次列表，全部解析完自动停。
 *
 * 「排队中」用的是后端回的 queued 字段：状态字段只有 draft/parsing/parsed，
 * 光看 draft 分不清「等着解析」还是「压根没打算解析」。导入后队列可能几十秒才轮到最后一篇，
 * 所以再加一个保底窗口（keepPollingFor），避免队列还没开始跑就停止轮询。
 */
function ensurePolling() {
  const hasWork = notes.value.some(n => n.status === 'parsing' || n.queued)
  const inWindow = Date.now() < pollWindowUntil
  if ((hasWork || inWindow) && !pollTimer) {
    pollTimer = setInterval(() => {
      if (!loading.value) loadNotes()
      if (Date.now() >= pollWindowUntil && !notes.value.some(n => n.status === 'parsing' || n.queued)) {
        stopPolling()
      }
    }, 4000)
  } else if (!hasWork && !inWindow) {
    stopPolling()
  }
}

function stopPolling() {
  if (pollTimer) {
    clearInterval(pollTimer)
    pollTimer = null
  }
}

/** 解析中 = 服务端状态是 parsing（解析入口已交给后台队列，前端不再有「点一下解析」） */
function isParsing(note) {
  return note.status === 'parsing'
}

/**
 * 卡片徽章：状态只有 draft/parsing/parsed 三个，但「未解析」要拆成三种情况才不误导——
 * 排队中（等轮次）、上次失败（有 parseError）、压根没解析过。
 */
function badgeClassOf(note) {
  if (note.status === 'parsing') return 'parsing'
  if (note.queued) return 'parsing'
  if (note.status === 'draft' && note.parseError) return 'failed'
  return note.status
}

function badgeTextOf(note) {
  if (note.status === 'parsing') return '解析中'
  if (note.queued) return '排队中'
  if (note.status === 'draft' && note.parseError) return '未解析 · 上次失败'
  return statusText(note.status)
}

/**
 * 队列可见性：解析是后台异步的，前端能拿到的只有两个标记——「这篇在解析」「这篇在排队」。
 * 用它们拼一句「还剩几篇、大约多久」，让导入 12 篇的人知道不是卡死了。
 *
 * 12 秒/篇是实测中位数（10~30 秒），只用来给量级，文案必须写「约」。
 */
const queueInfo = computed(() => queueHint(
  notes.value.filter(n => n.status === 'parsing').length,
  notes.value.filter(n => n.queued).length
))

async function loadNotes() {
  loading.value = true
  errorMsg.value = ''
  try {
    notes.value = await listNotes(1, 50)
    ensurePolling()
  } catch (e) {
    errorMsg.value = e.message || '加载笔记失败'
  } finally {
    loading.value = false
  }
}

/* ---------------- 导出（纯前端，不走后端接口） ---------------- */

/** 单篇导出：拉一次详情，确保导出的是库里最新正文 */
async function exportNote(note) {
  try {
    const detail = await getNote(note.id)
    downloadText(`${sanitizeFilename(detail.title)}.md`, noteToMarkdown(detail))
    ui.toast('已导出：' + detail.title, 'success')
  } catch (e) {
    ui.toast('导出失败：' + (e.message || '未知错误'), 'error')
  }
}

/** 全部导出：逐页拉到空为止，再逐篇补正文，最后合成一个文件 */
async function exportAllNotes() {
  if (exporting.value) return
  exporting.value = true
  try {
    const rows = []
    for (let page = 1; page <= 200; page++) {
      const batch = await listNotes(page, 50)
      if (!batch || batch.length === 0) break
      rows.push(...batch)
      if (batch.length < 50) break
    }
    if (rows.length === 0) {
      ui.toast('没有可导出的笔记', 'warning')
      return
    }
    const details = []
    for (const row of rows) {
      details.push(await getNote(row.id))
    }
    downloadText(`我的笔记-${timestamp()}.md`, notesToMarkdown(details))
    ui.toast(`已导出 ${details.length} 篇笔记`, 'success')
  } catch (e) {
    ui.toast('导出失败：' + (e.message || '未知错误'), 'error')
  } finally {
    exporting.value = false
  }
}

function openCreate() {
  editingId.value = null
  editingStatus.value = ''
  form.value = { title: '', content: '', sourceUrl: '' }
  showDialog.value = true
}

async function openEdit(note) {
  try {
    // 编辑前拉一次详情：编辑框里必须是库里最新的正文
    const detail = await getNote(note.id)
    editingId.value = note.id
    editingStatus.value = note.status
    form.value = {
      title: detail.title,
      content: detail.content,
      sourceUrl: detail.sourceUrl || ''
    }
    showDialog.value = true
  } catch (e) {
    ui.toast('打开笔记失败：' + (e.message || '未知错误'), 'error')
  }
}

function closeDialog() {
  if (saving.value) return
  showDialog.value = false
}

async function submitForm() {
  if (saving.value) return
  if (!form.value.title.trim() || !form.value.content.trim()) {
    ui.toast('标题和正文都要填', 'warning')
    return
  }
  saving.value = true
  try {
    const wasParsed = editingStatus.value === 'parsed'
    const saved = editingId.value
      ? await updateNote(editingId.value, form.value)
      : await createNote(form.value)
    showDialog.value = false
    await loadNotes()
    if (saved && saved.status === 'draft' && wasParsed) {
      // 服务端在正文变更时清掉了该笔记的图谱并退回 draft，6 秒防抖后自动重解析。
      // 这里要说清楚「正在重新解析」，否则用户只会看到「已解析」变成「未解析」。
      ui.toast('正文已修改，原图谱已失效，正在自动重新解析…', 'warning', 5000)
      keepPollingFor(2 * 60 * 1000)
    } else if (saved && saved.status === 'draft') {
      // 新建/改草稿也会自动入队，给个提示免得用户以为要手动点「解析」
      keepPollingFor(2 * 60 * 1000)
      ui.toast('已保存，后台开始解析', 'success')
    } else {
      ui.toast('笔记已保存', 'success')
    }
  } catch (e) {
    ui.toast('保存失败：' + (e.message || '未知错误'), 'error')
  } finally {
    saving.value = false
  }
}

async function remove(note) {
  const ok = await ui.confirm({
    title: '删除笔记',
    message: `确定删除《${note.title}》吗？图谱中该笔记的 Document 与仅由它引用的实体会一并清理。`,
    confirmText: '删除',
    danger: true
  })
  if (!ok) return
  try {
    await deleteNote(note.id)
    await loadNotes()
    ui.toast('笔记已删除', 'success')
  } catch (e) {
    ui.toast('删除失败：' + (e.message || '未知错误'), 'error')
  }
}

async function handleSearch() {
  if (!keyword.value.trim()) {
    await loadNotes()
    return
  }
  loading.value = true
  errorMsg.value = ''
  try {
    notes.value = await searchNotes(keyword.value.trim())
  } catch (e) {
    errorMsg.value = e.message || '搜索失败'
  } finally {
    loading.value = false
  }
}

/**
 * 一键导入示例笔记（空状态引导）。
 * 每篇要等 LLM 解析 10~30 秒，全程显示进度，导入完刷新列表。
 */
async function handleImportSamples() {
  const ok = await ui.confirm({
    title: '载入示例笔记',
    message: `将载入 ${SAMPLE_NOTES.length} 篇 AI 示例笔记并自动调用大模型解析，共需 1~3 分钟。现在开始吗？`,
    confirmText: '开始导入'
  })
  if (!ok) return
  importing.value = true
  importProgress.value = null
  try {
    const { created, failed } = await importSampleNotes({
      onProgress: p => { importProgress.value = p }
    })
    await loadNotes()
    let msg = `已载入 ${created} 篇示例笔记，后台正在排队解析`
    if (failed > 0) msg += `，失败 ${failed} 篇`
    ui.toast(msg, failed > 0 ? 'warning' : 'success', 6000)
    if (created > 0) keepPollingFor(5 * 60 * 1000)
  } catch (e) {
    ui.toast('导入失败：' + (e.message || '未知错误'), 'error')
  } finally {
    importing.value = false
    importProgress.value = null
  }
}

/* ---------------- 文件导入 ---------------- */

function extOf(name) {
  const i = name.lastIndexOf('.')
  return i < 0 ? '' : name.slice(i + 1).toLowerCase()
}

/** 返回空串表示通过，否则返回拒绝原因 */
function validateFile(file) {
  if (!ALLOWED_EXT.includes(extOf(file.name))) return `《${file.name}》不是 .md / .markdown / .txt`
  if (file.size === 0) return `《${file.name}》是空文件`
  if (file.size > MAX_IMPORT_BYTES) return `《${file.name}》超过 1MB`
  return ''
}

function triggerFilePick() {
  if (uploading.value) return
  fileInput.value?.click()
}

function pickFiles(e) {
  const files = Array.from(e.target.files || [])
  e.target.value = ''            // 清空才能再次选中同一个文件
  if (files.length) importFiles(files)
}

function onDragOver(e) {
  if (uploading.value) return
  e.dataTransfer.dropEffect = 'copy'
  dragging.value = true
}

function onDragLeave(e) {
  // 在子元素之间移动也会触发 dragleave，只有真正离开页面时才隐藏遮罩
  if (!e.currentTarget.contains(e.relatedTarget)) dragging.value = false
}

function onDrop(e) {
  dragging.value = false
  if (uploading.value) return
  const files = Array.from(e.dataTransfer?.files || [])
  if (files.length) importFiles(files)
}

/**
 * 导入一批文件：前端先筛（扩展名/大小），再逐个「上传建笔记 → 解析」。
 * 串行是故意的：解析要调大模型，并发会把限流（5 次/分钟）瞬间打满。
 */
async function importFiles(files) {
  const accepted = []
  for (const f of files) {
    const err = validateFile(f)
    if (err) {
      ui.toast(err, 'warning', 5000)
      continue
    }
    accepted.push(f)
  }
  if (!accepted.length) return

  const ok = await ui.confirm({
    title: '导入文件',
    message: `将导入 ${accepted.length} 个文件为笔记。上传完成后解析会在后台自动排队执行（每篇约 10~30 秒），你可以先去做别的。现在开始吗？`,
    confirmText: '开始导入'
  })
  if (!ok) return

  uploading.value = true
  let created = 0
  let skipped = 0
  let failed = 0

  try {
    for (let i = 0; i < accepted.length; i++) {
      const file = accepted[i]
      uploadProgress.value = { index: i, total: accepted.length, name: file.name, phase: 'creating' }

      try {
        const note = await importNoteFile(file)
        // 服务端按正文 MD5 判重：命中时返回的是已存在的那篇，不能算「新增」
        if (note?.duplicate) skipped++
        else created++
      } catch (e) {
        failed++
        ui.toast(`《${file.name}》导入失败：${e.message || '未知错误'}`, 'error', 5000)
      }
      await loadNotes()
    }

    await loadNotes()
    // 解析由服务端队列接手：这里只等状态变化，不再逐篇调 /parse
    if (created > 0) {
      keepPollingFor(3 * 60 * 1000)
      ui.toast(`已上传 ${created} 篇，后台正在排队解析（列表里状态会自己变）`, 'success', 6000)
    }
    if (skipped > 0) {
      ui.toast(`${skipped} 篇内容与已有笔记完全相同，已跳过（想保留副本请用「新建笔记」手写或改名后再导）`, 'info', 7000)
    }
    if (failed > 0) {
      ui.toast(`有 ${failed} 篇上传失败`, 'warning', 5000)
    }
  } catch (e) {
    ui.toast('导入失败：' + (e.message || '未知错误'), 'error')
  } finally {
    uploading.value = false
    uploadProgress.value = null
  }
}
</script>

<template>
  <div
      class="notes-page"
      @dragover.prevent="onDragOver"
      @dragleave="onDragLeave"
      @drop.prevent="onDrop"
  >
    <div class="page-bar">
      <h2>我的笔记</h2>
      <button class="btn primary" @click="openCreate">+ 新建笔记</button>
      <button class="btn" :disabled="uploading" @click="triggerFilePick">导入文件</button>
      <input
          ref="fileInput"
          class="file-input"
          type="file"
          multiple
          accept=".md,.markdown,.txt"
          @change="pickFiles"
      />
      <input
          v-model="keyword"
          class="search"
          placeholder="搜索笔记标题"
          @keyup.enter="handleSearch"
      />
      <button class="btn" :disabled="exporting || notes.length === 0" @click="exportAllNotes">
        {{ exporting ? '导出中...' : '导出全部' }}
      </button>
      <span class="spacer"></span>
      <span v-if="queueInfo.active" class="queue-hint" :title="queueInfo.detail">
        <i class="queue-dot"></i>{{ queueInfo.text }}
      </span>
      <span v-else class="hint-text">导入或新建后自动解析，解析完进入图谱</span>
    </div>

    <p v-if="loading" class="tip">加载中...</p>
    <p v-if="errorMsg" class="tip error">{{ errorMsg }}</p>

    <div class="list">
      <article v-for="note in notes" :key="note.id" class="note-card">
        <header class="note-meta-row">
          <span
              class="badge"
              :class="badgeClassOf(note)"
              :title="note.parseError ? `上次解析失败：${note.parseError}` : ''"
          >
            <i class="dot" />{{ badgeTextOf(note) }}
          </span>
          <span class="meta-item">{{ fileTypeText(note.fileType) }}</span>
          <span class="meta-item">{{ formatDate(note.createdAt) }}</span>
        </header>

        <h3 class="note-title">
          <RouterLink class="note-title-link" :to="`/notes/${note.id}`">{{ note.title }}</RouterLink>
        </h3>

        <p class="excerpt">{{ plainExcerpt(note.content, 150) }}</p>

        <footer class="actions">
          <button class="btn ghost sm" @click="openEdit(note)">编辑</button>
          <button class="btn ghost sm" @click="exportNote(note)">导出</button>
          <span class="spacer" />
          <button class="btn danger sm" :disabled="isParsing(note)" @click="remove(note)">删除</button>
        </footer>
      </article>

      <div v-if="!loading && notes.length === 0 && !importing" class="empty">
        <template v-if="searching">
          <p class="empty-title">没有匹配的笔记</p>
          <p class="empty-desc">换个关键词试试，或者清空搜索框查看全部笔记。</p>
        </template>
        <template v-else>
          <p class="empty-title">还没有笔记</p>
          <p class="empty-desc">从零体验要写笔记、等自动解析，不如先载入示例笔记 ——
            5 篇 AI 主题笔记自动解析成图谱，直接看完整效果。</p>
          <button class="btn primary big" @click="handleImportSamples">
            载入示例笔记（{{ SAMPLE_NOTES.length }} 篇，约 1~3 分钟）
          </button>
          <p class="empty-tip">或点上方「新建笔记」，自己写一篇</p>
        </template>
      </div>

      <!-- 文件导入进度 -->
      <div v-if="uploading" class="empty importing">
        <p class="empty-title">正在上传文件...</p>
        <p v-if="uploadProgress" class="empty-desc">
          第 {{ uploadProgress.index + 1 }} / {{ uploadProgress.total }} 个：《{{ uploadProgress.name }}》
        </p>
        <div class="progress-bar">
          <div
              class="progress-inner"
              :style="{ width: uploadProgress ? ((uploadProgress.index + 1) / uploadProgress.total * 100) + '%' : '0%' }"
          ></div>
        </div>
        <p class="empty-tip">上传完成后解析会自动在后台排队，可以关掉页面稍后回来看</p>
      </div>

      <!-- 导入进度 -->
      <div v-if="importing" class="empty importing">
        <p class="empty-title">正在导入示例笔记...</p>
        <p v-if="importProgress" class="empty-desc">
          第 {{ importProgress.index + 1 }} / {{ importProgress.total }} 篇：《{{ importProgress.title }}》
          {{ importProgress.phase === 'creating' ? '（创建中）' : '（大模型解析中，约 10~30 秒）' }}
        </p>
        <div class="progress-bar">
          <div
              class="progress-inner"
              :style="{ width: importProgress ? ((importProgress.index + 1) / importProgress.total * 100) + '%' : '0%' }"
          ></div>
        </div>
        <p class="empty-tip">导入期间请勿关闭或刷新页面</p>
      </div>
    </div>

    <!-- 新建 / 编辑弹窗 -->
    <ModalShell
        v-if="showDialog"
        :title="dialogTitle"
        :closable="!saving"
        @close="closeDialog"
    >
      <input v-model="form.title" placeholder="标题" />
      <textarea v-model="form.content" rows="12" placeholder="正文（Markdown）"></textarea>
      <input v-model="form.sourceUrl" placeholder="原文链接（选填）" />

      <template #actions>
        <button class="btn" :disabled="saving" @click="closeDialog">取消</button>
        <button class="btn primary" :disabled="saving" @click="submitForm">
          {{ saving ? '保存中...' : '保存' }}
        </button>
      </template>
    </ModalShell>

    <!-- 拖拽遮罩：拖到页面上任意位置都能导入 -->
    <div v-if="dragging && !uploading" class="drop-mask">
      <div class="drop-box">
        <p class="drop-title">松开即可导入</p>
        <p class="drop-desc">支持 .md / .markdown / .txt，单个不超过 1MB；导入后会自动逐个解析</p>
      </div>
    </div>
  </div>
</template>

<style scoped>
.notes-page {
  position: relative;
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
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

/* 队列进度：解析/排队时替换掉默认提示，让「还要等多久」可见 */
.queue-hint {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--color-primary);
  background: rgba(47, 111, 168, .08);
  border-radius: 999px;
  padding: 3px 10px;
}
.queue-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--color-primary);
  animation: queue-pulse 1.2s ease-in-out infinite;
}
@keyframes queue-pulse {
  0%, 100% { opacity: .35; transform: scale(.85); }
  50% { opacity: 1; transform: scale(1); }
}

/* 隐藏原生 file input，点「导入文件」按钮时用 JS 触发 */
.file-input { display: none; }

.drop-mask {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(255, 255, 255, .82);
  border: 2px dashed var(--color-primary);
  border-radius: var(--radius-md);
  pointer-events: none;
  z-index: 20;
}
.drop-box { text-align: center; }
.drop-title { font-size: 18px; font-weight: 600; color: var(--color-primary); }
.drop-desc { margin-top: 6px; font-size: 13px; color: var(--color-text-muted); }

.list {
  flex: 1;
  overflow-y: auto;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(330px, 1fr));
  align-content: start;
  gap: 16px;
  padding: 22px 24px;
  background: var(--color-bg);
}
.note-card {
  display: flex;
  flex-direction: column;
  padding: 16px 18px 14px;
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-sm);
  transition: transform .16s ease, box-shadow .16s ease, border-color .16s ease;
}
.note-card:hover {
  transform: translateY(-2px);
  border-color: #d5dce6;
  box-shadow: var(--shadow-md);
}
.note-meta-row {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 8px;
  font-size: 12px;
  color: var(--color-text-faint);
}
.meta-item { display: inline-flex; align-items: center; }
.meta-item + .meta-item::before {
  content: '';
  width: 1px;
  height: 10px;
  margin-right: 10px;
  background: var(--color-border-strong);
}
.note-title {
  margin: 0 0 8px;
  font-size: 15.5px;
  font-weight: 650;
  line-height: 1.45;
}

/* 标题是进入阅读页的入口：给它一个链接外观，但不要默认蓝色下划线 */
.note-title-link {
  color: inherit;
  text-decoration: none;
}
.note-title-link:hover {
  color: var(--color-primary-dark);
  text-decoration: underline;
}

/* 三行正文摘要：让列表本身就能看出笔记写了什么，不必逐篇点开 */
.excerpt {
  margin: 0 0 14px;
  font-size: 12.5px;
  line-height: 1.7;
  color: var(--color-text-muted);
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.meta {
  display: flex;
  align-items: center;
  gap: 12px;
  font-size: 12px;
  color: var(--color-text-faint);
  flex-wrap: wrap;
}
.badge {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 9px 3px 7px;
  font-size: 11px;
  font-weight: 550;
  color: #5b6673;
  background: #eef1f5;
  border-radius: 999px;
}
.badge .dot {
  width: 6px;
  height: 6px;
  background: currentColor;
  border-radius: 50%;
  opacity: .8;
}
.badge.parsed { color: #3c7a2e; background: #e3f2e1; }
.badge.draft { color: #96680f; background: #fff3d6; }
.badge.parsing { color: #2f6fa8; background: #e6f0fb; }
.badge.failed { color: #a63b32; background: #fdeceb; }

.actions {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: auto;
  padding-top: 12px;
  border-top: 1px solid var(--color-border);
}
.btn.sm {
  height: 30px;
  padding: 0 11px;
  font-size: 12.5px;
}

.empty {
  grid-column: 1 / -1;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 60px 0;
  text-align: center;
  color: var(--color-text-muted);
}
.empty-title { font-size: 18px; font-weight: 600; color: var(--color-text-secondary); }
.empty-desc {
  max-width: 420px;
  font-size: 13px;
  line-height: 1.6;
  color: var(--color-text-muted);
}
.empty-tip { margin-top: 6px; font-size: 12px; color: var(--color-text-faint); }
.empty button.big { padding: 10px 26px; font-size: 14px; }
.empty.importing { padding: 80px 0; }

.progress-bar {
  width: min(320px, 100%);
  height: 8px;
  margin-top: 6px;
  overflow: hidden;
  background: #eee;
  border-radius: 4px;
}
.progress-inner {
  height: 100%;
  background: var(--color-primary);
  border-radius: 4px;
  transition: width .3s;
}

@media (max-width: 900px) {
  .search { flex: 1 1 140px; width: auto; min-width: 0; }
  .hint-text { display: none; }
}
@media (max-width: 720px) {
  .list { grid-template-columns: 1fr; padding: 12px 14px; gap: 12px; }
  .actions .btn { flex: 1; }
}
</style>
