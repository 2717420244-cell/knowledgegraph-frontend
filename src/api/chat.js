import request from './request'

/**
 * 知识图谱问答。
 * 后端会调 LLM + 查 Neo4j，一般 3~10 秒返回。
 * 不传 conversationId 表示开一个新会话，响应里会带回新建的 conversationId。
 */
export const askQuestion = (question, conversationId) =>
  request.post('/chat', { question, conversationId }, { timeout: 120000 })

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
