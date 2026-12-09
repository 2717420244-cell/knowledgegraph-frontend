import request from './request'

/**
 * 知识图谱问答。
 * 后端会调 LLM + 查 Neo4j，一般 3~10 秒返回。
 * 不传 conversationId 表示开一个新会话，响应里会带回新建的 conversationId。
 */
export const askQuestion = (question, conversationId) =>
  request.post('/chat', { question, conversationId }, { timeout: 120000 })

/**
 * 流式问答（SSE）。
 *
 * <p>为什么不用 EventSource：它只支持 GET、也不能带请求头，
 * 而问答是 POST + `Authorization: Bearer`。所以用 fetch 读原始字节流，自己按 SSE 格式切事件。</p>
 *
 * <p>事件约定：`meta`（依据，可能先到）→ `delta`（文本片段，可多次）→ `done` 或 `error`。
 * 网络分包会把一个事件切在两块里，所以只有读到空行（\n\n）才算一个完整事件。</p>
 */
export async function streamChat({ question, conversationId }, { onMeta, onDelta, onDone, onError, signal } = {}) {
  const token = localStorage.getItem('token')
  let res
  try {
    res = await fetch('/api/chat/stream', {
      method: 'POST',
      signal,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ question, conversationId }),
    })
  } catch (e) {
    if (e.name === 'AbortError') return
    throw new Error('无法连接后端服务，请确认后端已启动')
  }

  // 进入流之前抛的错误（限流 / 会话不存在 / 未登录）还是普通 JSON，不是 SSE
  const contentType = res.headers.get('content-type') || ''
  if (!res.ok || !res.body || !contentType.includes('text/event-stream')) {
    let msg = `请求失败（HTTP ${res.status}）`
    try {
      const body = await res.json()
      if (body && body.msg) msg = body.msg
    } catch {
      // 没有 body 或不是 JSON：保留上面的兜底文案
    }
    if (res.status === 401 || res.status === 403) {
      localStorage.removeItem('token')
      if (window.location.pathname !== '/login') window.location.href = '/login'
    }
    throw new Error(msg)
  }

  const reader = res.body.getReader()
  const decoder = new TextDecoder('utf-8')
  let buffer = ''
  let finished = false

  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })

      let sep
      while ((sep = buffer.indexOf('\n\n')) >= 0) {
        const raw = buffer.slice(0, sep)
        buffer = buffer.slice(sep + 2)
        const evt = parseSseEvent(raw)
        if (!evt) continue
        if (evt.event === 'meta') {
          onMeta?.(JSON.parse(evt.data))
        } else if (evt.event === 'delta') {
          onDelta?.(JSON.parse(evt.data).t || '')
        } else if (evt.event === 'done') {
          finished = true
          onDone?.(JSON.parse(evt.data))
        } else if (evt.event === 'error') {
          finished = true
          onError?.(new Error(JSON.parse(evt.data).msg || '生成失败'))
        }
        // 收到 done/error 就主动收尾：后端 complete() 之后连接可能还挂着
        // （实测 45s 内没有被关闭），等着 read() 返回 done 会一直卡在「生成中」
        if (finished) break
      }
      if (finished) break
    }
  } finally {
    try {
      await reader.cancel()
    } catch {
      // 已经读完，取消会报错，忽略
    }
  }

  // 连接被中途掐断（刷新、网络断）：没有 done 也没有 error，必须让调用方知道
  if (!finished) {
    onError?.(new Error('连接中断，已生成的内容可能不完整'))
  }
}

/** 解析一个 SSE 事件块：`event: xxx\ndata: {...}` */
function parseSseEvent(raw) {
  let event = 'message'
  const dataLines = []
  for (const line of raw.split('\n')) {
    if (line.startsWith('event:')) {
      event = line.slice(6).trim()
    } else if (line.startsWith('data:')) {
      // 规范允许冒号后带一个空格，去掉它；这里的数据都是单行 JSON
      dataLines.push(line.slice(5).replace(/^ /, ''))
    }
  }
  if (dataLines.length === 0) return null
  return { event, data: dataLines.join('\n') }
}

/** 我的会话列表（按最近活跃倒序，含消息数） */
export const listConversations = () =>
  request.get('/chat/conversations')

/** 某个会话里的全部问答，按时间正序 */
export const getConversationMessages = (id) =>
  request.get(`/chat/conversations/${id}`)

/** 重命名会话 */
export const renameConversation = (id, title) =>
  request.patch(`/chat/conversations/${id}`, { title })

/** 删除会话及其下所有消息 */
export const deleteConversation = (id) =>
  request.delete(`/chat/conversations/${id}`)

/** 清空自己的全部会话与问答历史 */
export const clearHistory = () =>
  request.delete('/chat/history')
