// 前端纯函数单测（node --test，零依赖）：导出格式与文件名
import test from 'node:test'
import assert from 'node:assert/strict'
import { noteToMarkdown, notesToMarkdown, statusText } from '../src/utils/export-format.js'
import { sanitizeFilename, timestamp } from '../src/utils/download.js'

test('单篇笔记导出：标题 + 正文 + 状态行', () => {
  const md = noteToMarkdown({ id: 1, title: '分块策略', content: '正文内容', status: 'parsed', createdAt: '2026-12-13T10:00:00' })
  assert.match(md, /^# 分块策略/m, '首行应是 H1 标题')
  assert.ok(md.includes('正文内容'))
  assert.ok(md.includes('已解析'), '应带状态说明')
})

test('单篇笔记导出：正文为空时不抛错且有占位', () => {
  const md = noteToMarkdown({ id: 2, title: '空笔记', content: '', status: 'draft' })
  assert.ok(md.includes('空笔记'))
  assert.ok(!md.includes('undefined'), '不能把 undefined 写进文件')
})

test('多篇导出：每篇之间用分隔线隔开', () => {
  const md = notesToMarkdown([
    { id: 1, title: 'A', content: 'aa', status: 'parsed' },
    { id: 2, title: 'B', content: 'bb', status: 'parsed' }
  ], new Date('2026-12-13T10:00:00'))
  assert.ok(md.includes('# A') && md.includes('# B'))
  assert.ok(md.includes('---'), '篇与篇之间应有分隔线')
})

test('文件名清洗：非法字符换成空格，不留路径分隔符', () => {
  const name = sanitizeFilename('a/b\\c:d*e?f"g<h>i|j')
  assert.ok(!/[\\/:*?"<>|]/.test(name), `不应残留非法字符：${name}`)
  assert.ok(name.startsWith('a') && name.endsWith('j'), '首尾有效字符应保留')
  assert.ok(!/\s{2,}/.test(name), '连续空格应被压成一个')
})

test('文件名清洗：空标题有兜底名', () => {
  const name = sanitizeFilename('   ')
  assert.ok(name && name.length > 0, '空标题不能得到空文件名')
})

test('状态文案覆盖四态，未知状态原样返回', () => {
  assert.equal(statusText('draft'), '未解析')
  assert.equal(statusText('parsing'), '解析中')
  assert.equal(statusText('parsed'), '已解析')
  assert.equal(statusText('archived'), '已归档')
  assert.equal(statusText('weird'), 'weird')
})

test('时间戳文件名形如 20261213-1015（到分钟）', () => {
  assert.equal(timestamp(new Date('2026-12-13T10:15:00')), '20261213-1015')
})
