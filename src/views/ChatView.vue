<script setup>
import { computed, nextTick, onMounted, reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  askQuestion,
  clearHistory,
  deleteConversation,
  getConversationMessages,
  listConversations,
  renameConversation,
  streamChat,
} from '@/api/chat'
import { getNote } from '@/api/notes'
import ModalShell from '@/components/ModalShell.vue'
import { useUiStore } from '@/stores/ui'
import { downloadText, sanitizeFilename, timestamp } from '@/utils/download'
import { conversationToMarkdown } from '@/utils/export-format'
import { renderMarkdown } from '@/utils/markdown'

const ui = useUiStore()

/** 每条消息：{ role: 'user'|'ai', content, paths, chains, sources, hitEntities, loading } */
const messages = ref([])
const input = ref('')

/** 左侧会话列表 */
const conversations = ref([])
const conversationsLoading = ref(false)
const route = useRoute()
const router = useRouter()

/** 当前会话 id；null 表示「新对话」，第一次提问后才落库 */
const activeId = ref(null)
const loadingMessages = ref(false)

const sending = ref(false)
const renamingId = ref(null)
const renameText = ref('')
const sidebarOpen = ref(false)

const listRef = ref(null)
const textareaRef = ref(null)

/** 新对话标题：没选中会话时显示「新对话」 */
const activeTitle = computed(() => {
  if (activeId.value == null) return '新对话'
  const c = conversations.value.find((x) => x.id === activeId.value)
  return c ? c.title : '新对话'
})

const suggestions = [
  'RAG 和微调有什么区别？',
  '我的笔记里讲了哪些概念？',
  '自注意力是怎么工作的？',
]

/** 行内改名时自动聚焦（动态插入的 input 用 autofocus 不一定生效） */
const vFocus = {
  mounted: (el) => el.focus(),
}

function formatTime(value) {
  if (!value) return ''
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return ''
  const now = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  if (d.toDateString() === now.toDateString()) {
    return `${pad(d.getHours())}:${pad(d.getMinutes())}`
  }
  const yesterday = new Date(now)
  yesterday.setDate(now.getDate() - 1)
  if (d.toDateString() === yesterday.toDateString()) return '昨天'
  return `${d.getMonth() + 1}月${d.getDate()}日`
}

function roundCount(c) {
  const n = Number(c.messageCount) || 0
  return Math.ceil(n / 2)
}

/* ---------------- 导出（#27，纯前端） ---------------- */

/**
 * 导出当前会话为 Markdown。
 *
 * 用内存里的 messages 而不是重新请求：刚问完、还没刷新页的那几轮只有内存里有。
 * 「全部会话」不在本次范围内（见教程 16 的已知限制）。
 */
function exportConversation() {
  if (messages.value.length === 0) {
    ui.toast('当前没有可导出的对话', 'warning')
    return
  }
  const title = activeTitle.value || '新对话'
  const rounds = messages.value.filter((m) => m.role === 'user').length
  downloadText(
      `${sanitizeFilename(title)}-问答记录-${timestamp()}.md`,
      conversationToMarkdown({ title, messages: messages.value }),
  )
  ui.toast(`已导出 ${rounds} 轮问答`, 'success')
}

/** 原文查看器：点来源 chip 打开，把 snippet 在正文里高亮出来 */
const viewer = ref(null)

/**
 * 从片段反推一个能在正文里定位到的关键词。
 *
 * 片段是后端从正文里截的，理论上一定是原文子串；但笔记可能被改过，
 * 所以这里从长到短试几个前缀，全都不中才标 missing，而不是直接空手而归。
 */
function locatableKeyword(content, snippet) {
  const cleaned = (snippet || '').replace(/\s+/g, ' ').replace(/^[…\s]+/, '').trim()
  if (!cleaned) return ''
  const lower = content.toLowerCase()
  for (const len of [30, 20, 12, 8]) {
    const candidate = cleaned.slice(0, len).trim()
    if (candidate && lower.includes(candidate.toLowerCase())) return candidate
  }
  return ''
}

async function openSource(source) {
  try {
    const note = await getNote(source.noteId)
    const content = note.content || ''
    viewer.value = {
      noteId: note.id,
      title: note.title,
      content,
      keyword: locatableKeyword(content, source.snippet),
    }
  } catch (e) {
    ui.toast('打开原文失败：' + e.message, 'error')
  }
}

/** 把正文按关键词切成 [前, 命中, 后] 三段，只有命中那段用 <mark> 包 */
const viewerSegments = computed(() => {
  const v = viewer.value
  if (!v) return []
  if (!v.keyword) return [{ text: v.content, hit: false }]
  const idx = v.content.toLowerCase().indexOf(v.keyword.toLowerCase())
  if (idx < 0) return [{ text: v.content, hit: false }]
  return [
    { text: v.content.slice(0, idx), hit: false },
    { text: v.content.slice(idx, idx + v.keyword.length), hit: true },
    { text: v.content.slice(idx + v.keyword.length), hit: false },
  ].filter((part) => part.text)
})

async function loadConversations() {
  conversationsLoading.value = true
  try {
    const rows = await listConversations()
    conversations.value = rows || []
    // 当前会话被删掉了（比如另一个标签页删的），回到新对话
    if (activeId.value != null && !conversations.value.some((c) => c.id === activeId.value)) {
      activeId.value = null
      messages.value = []
    }
  } catch (e) {
    ui.toast('会话列表加载失败：' + (e.message || '未知错误'), 'error')
  } finally {
    conversationsLoading.value = false
  }
}

function scrollToBottom() {
  nextTick(() => {
    if (listRef.value) {
      listRef.value.scrollTop = listRef.value.scrollHeight
    }
  })
}

function focusInput() {
  nextTick(() => textareaRef.value?.focus())
}

function newChat() {
  if (sending.value) {
    ui.toast('正在生成回答，稍候再新建对话', 'warning')
    return
  }
  activeId.value = null
  messages.value = []
  sidebarOpen.value = false
  focusInput()
}

async function openConversation(c) {
  if (sending.value) {
    ui.toast('正在生成回答，稍候再切换对话', 'warning')
    return
  }
  if (c.id === activeId.value) {
    sidebarOpen.value = false
    return
  }
  activeId.value = c.id
  messages.value = []
  sidebarOpen.value = false
  loadingMessages.value = true
  try {
    const rows = await getConversationMessages(c.id)
    // 字段刻意和实时回答对齐，模板里一套渲染逻辑通吃「刚问的」和「历史里的」
    messages.value = (rows || []).flatMap((r) => [
      { role: 'user', content: r.question },
      {
        role: 'ai',
        content: r.answer,
        paths: r.paths || [],
        chains: r.chains || [],
        sources: r.sources || [],
        hitEntities: r.hitEntities || [],
        hasEvidence: r.hasEvidence !== false,
        evidenceLevel: r.evidenceLevel || (r.hasEvidence !== false ? 'STRONG' : 'NONE'),
        latencyMs: r.latencyMs,
        showPaths: false,
      },
    ])
    scrollToBottom()
  } catch (e) {
    ui.toast('对话加载失败：' + (e.message || '未知错误'), 'error')
  } finally {
    loadingMessages.value = false
  }
}

async function send() {
  const question = input.value.trim()
  if (!question || sending.value || loadingMessages.value) return

  // 先把用户问题上屏
  messages.value.push({ role: 'user', content: question })
  input.value = ''
  sending.value = true
  scrollToBottom()

  // 占位一条"思考中"的 AI 消息
  // 必须用 reactive：messages 是 ref([])，push 进去的普通对象在模板里读到的是代理副本，
  // 直接改 aiMsg.xxx 不会触发重渲染 —— 表现就是「答案憋到最后一次性出现、按钮一直显示生成中」。
  const aiMsg = reactive({ role: 'ai', content: '', loading: true, streaming: true, showPaths: false })
  messages.value.push(aiMsg)
  scrollToBottom()

  const startedAt = Date.now()
  let gotToken = false

  /** 把后端的完整响应铺到这条消息上（流式降级时也复用同一套字段） */
  const applyResponse = (res) => {
    if (activeId.value == null && res.conversationId) {
      activeId.value = res.conversationId
    }
    aiMsg.content = res.answer
    aiMsg.paths = res.paths || []
    aiMsg.chains = res.chains || []
    aiMsg.sources = res.sources || []
    aiMsg.hitEntities = res.hitEntities || []
    aiMsg.usedHistory = res.usedHistory === true
    aiMsg.latencyMs = Date.now() - startedAt
    aiMsg.hasEvidence = res.hasEvidence !== false
    aiMsg.evidenceLevel = res.evidenceLevel || (aiMsg.hasEvidence ? 'STRONG' : 'NONE')
  }

  try {
    await streamChat(
      { question, conversationId: activeId.value || undefined },
      {
        // 依据先到：链路/来源/命中实体在第一个字出现之前就渲染出来，
        // 用户看到的是"已经查到东西了，正在组织答案"，而不是空白转圈
        onMeta(meta) {
          aiMsg.paths = meta.paths || []
          aiMsg.chains = meta.chains || []
          aiMsg.sources = meta.sources || []
          aiMsg.hitEntities = meta.hitEntities || []
          aiMsg.hasEvidence = meta.hasEvidence !== false
          aiMsg.evidenceLevel = meta.evidenceLevel || (aiMsg.hasEvidence ? 'STRONG' : 'NONE')
          aiMsg.usedHistory = meta.usedHistory === true
          aiMsg.loading = false
          scrollToBottom()
        },
        onDelta(token) {
          gotToken = true
          aiMsg.content += token
          scrollToBottom()
        },
        onDone(done) {
          // 新会话：后端刚建好，记下 id 并刷新列表，标题已经取问题前 20 字
          if (activeId.value == null && done.conversationId) {
            activeId.value = done.conversationId
          }
          // 耗时用后端的（从收到问题算起），比前端计时更接近真实处理时间
          aiMsg.latencyMs = done.elapsedMs || Date.now() - startedAt
          loadConversations()
        },
        onError(e) {
          aiMsg.hasEvidence = false
          aiMsg.evidenceLevel = 'NONE'
          aiMsg.content = aiMsg.content
            ? aiMsg.content + '\n\n（回答中断：' + (e.message || '未知错误') + '）'
            : '问答失败：' + (e.message || '未知错误')
        },
      },
    )
  } catch (e) {
    // 流式整条链路走不通（代理不支持、接口 404、老浏览器）时自动降级成原来的同步问答：
    // 宁可没有打字效果，也不能让用户问不了问题
    if (!gotToken) {
      try {
        const res = await askQuestion(question, activeId.value || undefined)
        applyResponse(res)
        aiMsg.degraded = true
        await loadConversations()
      } catch (e2) {
        aiMsg.content = '问答失败：' + (e2.message || '未知错误')
        aiMsg.hasEvidence = false
        aiMsg.evidenceLevel = 'NONE'
      }
    } else {
      aiMsg.content += '\n\n（连接中断，以上为已生成的部分）'
      aiMsg.hasEvidence = false
      aiMsg.evidenceLevel = 'NONE'
    }
  } finally {
    aiMsg.loading = false
    aiMsg.streaming = false
    sending.value = false
    scrollToBottom()
  }
}

function useSuggestion(text) {
  input.value = text
  focusInput()
}

function startRename(c) {
  renamingId.value = c.id
  renameText.value = c.title
}

function cancelRename() {
  renamingId.value = null
  renameText.value = ''
}

async function commitRename(c) {
  if (renamingId.value !== c.id) return
  const title = renameText.value.trim()
  cancelRename()
  if (!title || title === c.title) return
  try {
    await renameConversation(c.id, title)
    c.title = title
    ui.toast('已重命名', 'success')
  } catch (e) {
    ui.toast('重命名失败：' + (e.message || '未知错误'), 'error')
  }
}

async function removeConversation(c) {
  if (sending.value) {
    ui.toast('正在生成回答，稍候再删除对话', 'warning')
    return
  }
  const ok = await ui.confirm({
    title: '删除对话',
    message: `删除「${c.title}」及其全部问答？删除后不可恢复。`,
    confirmText: '删除',
    danger: true,
  })
  if (!ok) return
  try {
    await deleteConversation(c.id)
    conversations.value = conversations.value.filter((x) => x.id !== c.id)
    if (activeId.value === c.id) {
      const next = conversations.value[0]
      if (next) {
        await openConversation(next)
      } else {
        activeId.value = null
        messages.value = []
      }
    }
    ui.toast('已删除对话', 'success')
  } catch (e) {
    ui.toast('删除失败：' + (e.message || '未知错误'), 'error')
  }
}

async function clearAll() {
  if (sending.value) {
    ui.toast('正在生成回答，稍候再清空', 'warning')
    return
  }
  const ok = await ui.confirm({
    title: '清空全部历史',
    message: '会删除所有会话和问答记录，删除后不可恢复。确定继续吗？',
    confirmText: '清空全部',
    danger: true,
  })
  if (!ok) return
  try {
    await clearHistory()
    conversations.value = []
    activeId.value = null
    messages.value = []
    ui.toast('历史对话已清空', 'success')
  } catch (e) {
    ui.toast('清空失败：' + (e.message || '未知错误'), 'error')
  }
}

onMounted(async () => {
  await loadConversations()
  // 从图谱「问它」进来：?q= 带着问题。开一条新对话直接问，
  // 不复用上一次的上下文（否则「问它」会悄悄带上别人问过的历史）
  const incoming = typeof route.query.q === 'string' ? route.query.q.trim() : ''
  if (incoming) {
    newChat()
    input.value = incoming
    await send()
    // 清掉 query：刷新页面不该再问一遍
    router.replace({ path: '/chat' })
    return
  }
  const first = conversations.value[0]
  if (first) {
    await openConversation(first)
  }
  focusInput()
})
</script>

<template>
  <div class="chat-page">
    <!-- 左侧会话列表 -->
    <aside class="conv-sidebar" :class="{ open: sidebarOpen }" aria-label="历史对话">
      <div class="sidebar-head">
        <button class="btn primary new-chat" @click="newChat">＋ 新对话</button>
      </div>

      <div class="conv-list">
        <p v-if="conversationsLoading && conversations.length === 0" class="conv-empty">
          正在加载会话...
        </p>
        <p v-else-if="conversations.length === 0" class="conv-empty">
          还没有历史对话<br />问第一个问题就会自动保存
        </p>

        <div
            v-for="c in conversations"
            :key="c.id"
            class="conv-item"
            :class="{ active: c.id === activeId }"
        >
          <template v-if="renamingId === c.id">
            <input
                v-focus
                v-model="renameText"
                class="rename-input"
                maxlength="128"
                aria-label="会话标题"
                @keydown.enter.prevent="commitRename(c)"
                @keydown.esc.prevent="cancelRename()"
                @blur="commitRename(c)"
            />
          </template>
          <template v-else>
            <button class="conv-main" :title="c.title" @click="openConversation(c)">
              <span class="conv-title">{{ c.title }}</span>
              <span class="conv-meta">
                {{ formatTime(c.updatedAt) }} · {{ roundCount(c) }} 轮
              </span>
            </button>
            <div class="conv-acts">
              <button class="conv-act" title="重命名" aria-label="重命名会话" @click.stop="startRename(c)">
                改名
              </button>
              <button class="conv-act danger" title="删除" aria-label="删除会话" @click.stop="removeConversation(c)">
                删除
              </button>
            </div>
          </template>
        </div>
      </div>

      <div class="sidebar-foot">
        <button
            class="link-btn"
            :disabled="conversations.length === 0 || sending"
            @click="clearAll"
        >
          清空全部历史
        </button>
      </div>
    </aside>

    <div v-if="sidebarOpen" class="sidebar-mask" @click="sidebarOpen = false"></div>

    <!-- 右侧对话区 -->
    <div class="chat-main">
      <div class="page-bar">
        <h2 :title="activeTitle">{{ activeTitle }}</h2>
        <span class="sub">基于你的知识图谱回答</span>
        <span class="spacer"></span>
        <button class="btn menu-btn" @click="sidebarOpen = !sidebarOpen">
          {{ sidebarOpen ? '收起历史' : '历史对话' }}
        </button>
        <button class="btn" :disabled="messages.length === 0" @click="exportConversation">
          导出记录
        </button>
      </div>

      <div ref="listRef" class="msg-list" role="log" aria-live="polite">
        <div v-if="messages.length === 0 && !loadingMessages" class="empty-state">
          <p class="empty-title">开始一段新对话</p>
          <p class="empty-hint">
            问题会先在知识图谱里找依据再回答；图谱里找不到依据时会直接告诉你，不会瞎编。
          </p>
          <div class="suggestions">
            <button
                v-for="q in suggestions"
                :key="q"
                class="suggestion"
                @click="useSuggestion(q)"
            >
              {{ q }}
            </button>
          </div>
        </div>
        <p v-if="loadingMessages" class="empty">正在加载对话...</p>

        <div v-for="(m, i) in messages" :key="i" class="msg" :class="m.role">
          <!-- 助手回答按 Markdown 渲染（渲染器先转义再还原行内标记，安全）；
               用户提问保持纯文本，避免把用户输入里的星号当成强调符 -->
          <div v-if="m.role === 'ai'" class="bubble bubble-md">
            <div class="md" v-html="renderMarkdown(m.content || '')"></div>
            <span v-if="m.streaming" class="cursor">▍</span>
          </div>
          <div v-else class="bubble">{{ m.content }}</div>

          <div v-if="m.loading" class="typing">
            <span></span><span></span><span></span> 正在检索图谱并生成答案...
          </div>

          <!-- 查询日志里的耗时，历史记录里也有 -->
          <div v-if="m.role === 'ai' && !m.loading" class="meta-line">
            <span v-if="m.usedHistory" class="history-tag">结合上文</span>
            <span v-if="m.latencyMs" class="latency">
              耗时 {{ (m.latencyMs / 1000).toFixed(1) }}s
            </span>
          </div>

          <!-- 只有 AI 消息且拿到数据才展示依据 -->
          <div
            v-if="m.role === 'ai' && !m.loading && m.hasEvidence"
            class="evidence"
            :class="{ 'evidence-weak': m.evidenceLevel === 'WEAK' }"
          >
            <!-- F-12：弱依据如实标出来——材料检索到了，但图谱链路与语义相似度没有互相印证，
                 很可能只是问题里的普通词撞上了图谱概念名 -->
            <div v-if="m.evidenceLevel === 'WEAK'" class="weak-banner">
              ⚠ 弱依据：检索到的材料可能只是与问题个别词语重合，未确认与问题主题相关
            </div>
            <div class="ev-row">
              <span class="ev-label">命中实体</span>
              <span v-if="m.hitEntities.length === 0" class="muted">无</span>
              <span v-for="e in m.hitEntities" :key="e" class="chip">{{ e }}</span>
            </div>

            <div class="ev-row">
              <span class="ev-label">引用来源</span>
              <span v-if="m.sources.length === 0" class="muted">未找到相关笔记</span>
              <button
                v-for="s in m.sources"
                :key="s.noteId"
                type="button"
                class="chip source"
                title="查看原文并定位片段"
                @click="openSource(s)"
              >
                《{{ s.noteTitle }}》
                <span v-if="s.from === 'vector' || s.from === 'both'" class="from-tag">{{
                    s.from === 'both' ? '图谱+语义' : '语义'
                  }}</span>
              </button>
            </div>

            <!-- 命中的原文片段：图谱来源是「命中实体定位到句子」，语义来源是向量召回的片段本身 -->
            <div v-if="m.sources.some(s => s.snippet)" class="ev-snippets">
              <div v-for="s in m.sources.filter(s => s.snippet)" :key="'snip-' + s.noteId" class="snippet">
                <div class="snippet-head">
                  <span class="snippet-title">《{{ s.noteTitle }}》</span>
                  <span v-if="s.score > 0" class="snippet-score">匹配度 {{ s.score.toFixed(2) }}</span>
                  <span v-for="e in s.matchedEntities" :key="e" class="chip mini">{{ e }}</span>
                </div>
                <blockquote class="snippet-text">{{ s.snippet }}</blockquote>
              </div>
            </div>

            <div
                class="ev-toggle"
                role="button"
                tabindex="0"
                @click="m.showPaths = !m.showPaths"
                @keydown.enter.space.prevent="m.showPaths = !m.showPaths"
            >
              {{ m.showPaths ? '收起' : '展开' }}图谱依据（{{
                m.chains && m.chains.length
                  ? m.chains.length + ' 条链路 / ' + m.paths.length + ' 条关系'
                  : m.paths.length + ' 条关系'
              }}）
            </div>

            <ul v-if="m.showPaths" class="paths">
              <template v-if="m.chains && m.chains.length">
                <li v-for="(c, j) in m.chains" :key="'chain-' + j" class="chain">
                  <template v-for="(n, k) in c.nodes" :key="'n-' + k">
                    <b>{{ n }}</b>
                    <span v-if="k < c.edges.length" class="rel">{{
                      c.edges[k].forward === false
                        ? '← ' + c.edges[k].relation + ' -'
                        : '- ' + c.edges[k].relation + ' →'
                    }}</span>
                  </template>
                </li>
              </template>
              <template v-else>
                <li v-for="(p, j) in m.paths" :key="j">
                  <b>{{ p.source }}</b>
                  <span class="rel">{{ p.relation }}</span>
                  <b>{{ p.target }}</b>
                </li>
              </template>
            </ul>
          </div>
        </div>
      </div>

      <div class="composer">
        <textarea
            ref="textareaRef"
            v-model="input"
            rows="2"
            placeholder="输入问题，回车发送（Shift + 回车换行）"
            @keydown.enter.exact.prevent="send"
        ></textarea>
        <button class="send" :disabled="sending || loadingMessages" @click="send">
          {{ sending ? '生成中...' : '发送' }}
        </button>
      </div>
    </div>
  </div>

  <ModalShell v-if="viewer" :title="viewer.title" @close="viewer = null">
    <p class="viewer-meta">
      笔记 #{{ viewer.noteId }}
      <span v-if="!viewer.keyword" class="viewer-miss">· 未能在正文中定位该片段（笔记可能已被修改）</span>
    </p>
    <div class="viewer-body">
      <template v-for="(seg, i) in viewerSegments" :key="i">
        <mark v-if="seg.hit">{{ seg.text }}</mark>
        <span v-else>{{ seg.text }}</span>
      </template>
    </div>
    <template #actions>
      <button class="btn" type="button" @click="viewer = null">关闭</button>
    </template>
  </ModalShell>
</template>

<style scoped>
.chat-page {
  position: relative;
  display: flex;
  width: 100%;
  height: 100%;
  min-height: 0;
}

/* ---------- 左侧会话列表 ---------- */
.conv-sidebar {
  display: flex;
  flex-direction: column;
  flex-shrink: 0;
  width: 272px;
  background: var(--color-surface-2);
  border-right: 1px solid var(--color-border);
}

.sidebar-head { padding: 14px 14px 10px; }
.new-chat {
  width: 100%;
  height: 36px;
  justify-content: center;
  font-weight: 550;
  border-radius: 9px;
}

.conv-list {
  flex: 1;
  overflow-y: auto;
  padding: 4px 10px 10px;
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.conv-empty {
  margin: 32px 8px;
  color: var(--color-text-faint);
  font-size: 12px;
  line-height: 1.9;
  text-align: center;
}

.conv-item {
  position: relative;
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 1px;
  border-radius: 10px;
  transition: background .14s ease;
}
.conv-item:hover { background: rgba(50, 104, 168, .06); }
.conv-item.active {
  background: var(--color-surface);
  box-shadow: var(--shadow-sm);
}
/* 选中项左侧一道短竖条：列表很长时也能一眼找到当前会话 */
.conv-item.active::before {
  content: '';
  position: absolute;
  left: 0;
  top: 11px;
  bottom: 11px;
  width: 3px;
  background: var(--color-primary);
  border-radius: 0 3px 3px 0;
}

.conv-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 9px 11px 9px 13px;
  font-family: inherit;
  text-align: left;
  background: none;
  border: none;
  border-radius: 10px;
  cursor: pointer;
}
.conv-title {
  overflow: hidden;
  color: var(--color-text);
  font-size: 13px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.conv-item.active .conv-title { color: var(--color-primary-dark); font-weight: 600; }
.conv-meta { color: var(--color-text-faint); font-size: 11px; }

.conv-acts { display: none; flex-shrink: 0; gap: 2px; }
.conv-item:hover .conv-acts,
.conv-item:focus-within .conv-acts { display: flex; }
.conv-act {
  padding: 3px 4px;
  font-family: inherit;
  font-size: 11px;
  color: var(--color-text-muted);
  background: none;
  border: none;
  border-radius: 4px;
  cursor: pointer;
}
.conv-act:hover { color: var(--color-primary); background: rgba(78, 121, 167, .1); }
.conv-act.danger:hover { color: var(--color-danger); background: var(--color-danger-bg); }

.rename-input {
  width: 100%;
  padding: 7px 9px;
  font-family: inherit;
  font-size: 13px;
  border: 1px solid var(--color-primary);
  border-radius: var(--radius-sm);
  outline: none;
}

.sidebar-foot { padding: 10px 14px 12px; border-top: 1px solid var(--color-border); }
.link-btn {
  padding: 0;
  font-family: inherit;
  font-size: 12px;
  color: var(--color-text-faint);
  background: none;
  border: none;
  cursor: pointer;
}
.link-btn:hover:not(:disabled) { color: var(--color-danger); }
.link-btn:disabled { opacity: .5; cursor: not-allowed; }

/* ---------- 右侧对话区 ---------- */
.chat-main {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}
.chat-main .page-bar h2 {
  max-width: 32ch;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.menu-btn { display: none; }

.msg-list {
  flex: 1;
  overflow-y: auto;
  padding: 24px;
  background: var(--color-bg);
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.empty { text-align: center; color: var(--color-text-faint); margin-top: 80px; }

.empty-state {
  max-width: 560px;
  margin: auto;
  padding: 24px 16px;
  text-align: center;
}
.empty-title { margin: 0 0 8px; color: var(--color-text); font-size: 17px; font-weight: 600; }
.empty-hint { margin: 0 0 20px; color: var(--color-text-muted); font-size: 13px; line-height: 1.8; }
.suggestions { display: flex; flex-wrap: wrap; gap: 8px; justify-content: center; }
.suggestion {
  padding: 7px 12px;
  font-family: inherit;
  font-size: 13px;
  color: var(--color-primary);
  background: var(--color-surface);
  border: 1px solid #d7e2ee;
  border-radius: 999px;
  cursor: pointer;
}
.suggestion:hover { background: #eef3f8; border-color: var(--color-primary); }

.msg { display: flex; flex-direction: column; max-width: 78%; }
.msg.user { align-self: flex-end; align-items: flex-end; }
.msg.ai { align-self: flex-start; align-items: flex-start; position: relative; padding-left: 42px; }
/* 助手侧的小头像：让「谁在说话」不用靠左右对齐去猜 */
.msg.ai::before {
  content: '星';
  position: absolute;
  left: 0;
  top: 0;
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  color: #fff;
  font-size: 12px;
  font-weight: 600;
  background: linear-gradient(135deg, #3268a8, #2b6a74);
  border-radius: 50%;
  box-shadow: 0 4px 10px -4px rgba(50, 104, 168, .7);
}

.bubble {
  padding: 12px 16px;
  font-size: 14px;
  line-height: 1.7;
  border-radius: 14px;
  white-space: pre-wrap;      /* 用户提问保留 \n 换行 */
  word-break: break-word;
}
.msg.user .bubble {
  color: #fff;
  background: var(--color-primary);
  border-bottom-right-radius: 4px;
  box-shadow: 0 8px 20px -10px rgba(50, 104, 168, .8);
}
.msg.ai .bubble {
  background: #fff;
  border: 1px solid var(--color-border);
  border-bottom-left-radius: 4px;
  box-shadow: var(--shadow-sm);
}
.bubble-md { padding: 15px 18px; white-space: normal; }

/* Markdown 正文排版：v-html 注入的内容不在 scoped 作用域里，必须用 :deep */
.md :deep(p) { margin: 0 0 9px; }
.md :deep(p:last-child) { margin-bottom: 0; }
.md :deep(h1),
.md :deep(h2),
.md :deep(h3),
.md :deep(h4) {
  margin: 14px 0 7px;
  font-size: 15px;
  line-height: 1.5;
  font-weight: 650;
  color: var(--color-text);
}
.md :deep(h1:first-child),
.md :deep(h2:first-child),
.md :deep(h3:first-child) { margin-top: 0; }
.md :deep(ul),
.md :deep(ol) { margin: 4px 0 10px; padding-left: 20px; }
.md :deep(li) { margin: 3px 0; }
.md :deep(li > p) { margin: 0; }
.md :deep(strong) { font-weight: 650; color: var(--color-text); }
.md :deep(code) {
  padding: 1px 5px;
  font-family: var(--font-mono);
  font-size: 12.5px;
  color: #1f3b63;
  background: #f1f5fa;
  border-radius: 4px;
}
.md :deep(pre) {
  margin: 8px 0 12px;
  padding: 12px 14px;
  overflow-x: auto;
  background: #f6f8fb;
  border: 1px solid var(--color-border);
  border-radius: 8px;
}
.md :deep(pre code) { padding: 0; background: none; font-size: 12.5px; }
.md :deep(blockquote) {
  margin: 8px 0;
  padding: 6px 12px;
  color: var(--color-text-muted);
  background: #fafbfd;
  border-left: 3px solid #d7e2ee;
  border-radius: 0 6px 6px 0;
}
.md :deep(a) { color: var(--color-primary); text-decoration: underline; }
.md :deep(hr) { margin: 12px 0; border: 0; border-top: 1px solid var(--color-border); }

.typing { font-size: 12px; color: var(--color-text-muted); margin-top: 6px; }
/* 流式输出时的光标：有它才看得出"还在写"，否则文字一段段冒出来像卡顿 */
.cursor {
  display: inline-block;
  margin-left: 1px;
  color: var(--color-primary);
  animation: blink 1s steps(1) infinite;
}
@keyframes blink { 50% { opacity: 0; } }
.latency { font-size: 11px; color: var(--color-text-faint); margin-top: 4px; }
.meta-line { display: flex; align-items: center; gap: 8px; }
.meta-line .latency { margin-top: 4px; }
.history-tag {
  font-size: 10px; color: #8a5a00; background: #fff7e6; border: 1px solid #ffe0a3;
  border-radius: 10px; padding: 1px 8px; margin-top: 4px;
}
.typing span {
  display: inline-block;
  width: 5px;
  height: 5px;
  margin-right: 2px;
  background: #bbb;
  border-radius: 50%;
  animation: blink 1.2s infinite;
}
.typing span:nth-child(2) { animation-delay: .2s; }
.typing span:nth-child(3) { animation-delay: .4s; }
@keyframes blink { 0%, 60%, 100% { opacity: .3; } 30% { opacity: 1; } }

.evidence {
  width: 100%;
  margin-top: 10px;
  padding: 12px 16px;
  font-size: 12px;
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: 12px;
  box-shadow: var(--shadow-sm);
}
/* F-12：弱依据降级样式——依据如实展示，但配色从「可信白」换成「存疑黄」 */
.evidence.evidence-weak {
  background: #fffdf5;
  border-color: #f0e2b6;
}
.weak-banner {
  margin-bottom: 8px;
  padding: 5px 8px;
  font-size: 12px;
  color: #8a6d1a;
  background: #fdf3d7;
  border: 1px solid #eedfae;
  border-radius: 6px;
}
.ev-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-bottom: 6px; }
.ev-label { color: var(--color-text-faint); margin-right: 4px; }
.muted { color: #bbb; }
.chip {
  padding: 2px 8px;
  color: #555;
  background: #eef2f5;
  border-radius: 10px;
}
.chip.source {
  color: #96680f;
  background: #fff3d6;
  border: 1px solid #f0dcae;
  font: inherit;
  cursor: pointer;
}
.chip.source:hover { background: #ffe9b8; border-color: #e6c987; }
.chip.source:active { transform: translateY(1px); }
.from-tag {
  margin-left: 4px;
  padding: 0 4px;
  font-size: 10px;
  border-radius: 3px;
  background: #e8f0ff;
  color: #3b5bdb;
}
.chip.mini { padding: 0 6px; font-size: 11px; }

.ev-snippets { margin: 6px 0 8px; display: flex; flex-direction: column; gap: 8px; }
.snippet {
  padding: 8px 10px;
  background: #fffdf7;
  border-left: 3px solid #f0c36d;
  border-radius: var(--radius-sm);
}
.snippet-head { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-bottom: 4px; }
.snippet-title { color: #96680f; font-weight: 600; }
.snippet-score { color: var(--color-primary); font-size: 11px; }
.snippet-text {
  margin: 0;
  color: #555;
  line-height: 1.7;
  white-space: pre-wrap;
  word-break: break-word;
}

.ev-toggle { margin-top: 4px; color: var(--color-primary); cursor: pointer; user-select: none; }
.ev-toggle:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 2px; border-radius: 2px; }
.paths { list-style: none; margin: 8px 0 0; padding: 0; max-height: 220px; overflow-y: auto; }
.paths li { padding: 4px 0; border-bottom: 1px solid #f5f5f5; color: #666; }
.paths .rel {
  display: inline-block;
  margin: 0 6px;
  padding: 1px 6px;
  font-size: 11px;
  color: #3b6ea5;
  background: #e8f0fe;
  border-radius: 3px;
}
.paths .chain { line-height: 1.9; }
.paths .chain b { color: #333; }

.composer {
  flex-shrink: 0;
  display: flex;
  gap: 10px;
  padding: 14px 20px;
  background: #fff;
  border-top: 1px solid var(--color-border);
}
.composer textarea {
  flex: 1;
  padding: 10px;
  font-family: inherit;
  font-size: 14px;
  border: 1px solid var(--color-border-strong);
  border-radius: 6px;
  outline: none;
  resize: none;
}
.composer textarea:focus {
  border-color: var(--color-primary);
  box-shadow: 0 0 0 3px rgba(78, 121, 167, .12);
}
.send {
  padding: 0 24px;
  font-family: inherit;
  font-size: 14px;
  color: #fff;
  background: var(--color-primary);
  border: none;
  border-radius: 6px;
  cursor: pointer;
}
.send:hover:not(:disabled) { background: var(--color-primary-hover); }
.send:disabled { opacity: .6; cursor: not-allowed; }

@media (max-width: 720px) {
  .msg-list { padding: 16px 12px; }
  .msg { max-width: 92%; }
  .composer { padding: 10px 12px; }
  .send { padding: 0 16px; }
}

/* 窄屏把会话列表收成抽屉，避免和消息抢宽度 */
@media (max-width: 900px) {
  .conv-sidebar {
    position: absolute;
    top: 0;
    bottom: 0;
    left: 0;
    z-index: 20;
    width: min(280px, 86%);
    transform: translateX(-100%);
    transition: transform .18s ease;
    box-shadow: var(--shadow-lg);
  }
  .conv-sidebar.open { transform: translateX(0); }
  .sidebar-mask {
    position: absolute;
    inset: 0;
    z-index: 15;
    background: rgba(15, 23, 32, .35);
  }
  .menu-btn { display: inline-flex; }
  .chat-main .page-bar h2 { max-width: 14ch; }
}

/* ---------- 原文查看器（F-15：依据可点） ---------- */
.viewer-meta { margin: 0 0 8px; color: var(--color-text-faint); font-size: 12px; }
.viewer-miss { color: #b26a00; }
.viewer-body {
  max-height: 56vh;
  overflow: auto;
  padding: 10px 12px;
  background: #fafbfc;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  font-size: 13px;
  line-height: 1.8;
  color: #333;
  white-space: pre-wrap;
  word-break: break-word;
}
.viewer-body mark {
  background: #fff0a8;
  color: #7a4d00;
  padding: 0 2px;
  border-radius: 2px;
}
</style>
