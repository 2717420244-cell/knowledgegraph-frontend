import request from './request'

/** 笔记列表（分页） */
export const listNotes = (page = 1, size = 10) =>
  request.get('/notes', { params: { page, size } })

/** 笔记详情 */
export const getNote = (id) =>
  request.get(`/notes/${id}`)

/** 新建笔记，返回 NoteVO */
export const createNote = (data) =>
  request.post('/notes', data)

/** 更新笔记（title / content 可只传一个） */
export const updateNote = (id, data) =>
  request.put(`/notes/${id}`, data)

/** 删除笔记（逻辑删除） */
export const deleteNote = (id) =>
  request.delete(`/notes/${id}`)

/** 按标题搜索 */
export const searchNotes = (keyword) =>
  request.get('/notes/search', { params: { keyword } })

/**
 * 解析笔记：调 LLM 抽取实体关系写入 Neo4j。
 * 很慢（10~30 秒），调用方必须给 loading 状态。
 */
export const parseNote = (id) =>
  request.post(`/notes/${id}/parse`)

/**
 * 上传 .md / .txt 文件导入为笔记。
 * 只建笔记，不解析（解析要 10~30 秒，塞进上传请求会让 multipart 请求超时）；
 * 导入成功后调用方再逐个调 parseNote。
 * 后端限制单文件 1MB，多文件请逐个调用。
 */
export const importNoteFile = (file) => {
  const fd = new FormData()
  fd.append('file', file)
  return request.post('/notes/import', fd)
}
/**
 * 单篇笔记贡献的图谱：它抽出的实体（external=false）+ 一跳外连邻居（external=true）。
 * 阅读页右侧的小图用它；没解析过时返回空 nodes。
 */
export const getNoteGraph = (id) =>
  request.get(`/notes/${id}/graph`)
