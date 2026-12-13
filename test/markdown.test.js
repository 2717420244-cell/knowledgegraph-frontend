// 前端纯函数单测（node --test，零依赖）：Markdown 渲染器
import test from 'node:test'
import assert from 'node:assert/strict'
import { renderMarkdown, plainExcerpt } from '../src/utils/markdown.js'

test('标题与段落：H1 渲成 h1，连续文本包进 p', () => {
  const html = renderMarkdown('# 分块策略\n\n正文第一段')
  assert.match(html, /<h1[^>]*>分块策略<\/h1>/)
  assert.match(html, /<p[^>]*>正文第一段<\/p>/)
})

test('行内代码与加粗互不破坏', () => {
  const html = renderMarkdown('用 `**不是加粗**` 包起来')
  assert.match(html, /<code>\*\*不是加粗\*\*<\/code>/)
})

test('围栏代码块内的 Markdown 不被二次解析', () => {
  const html = renderMarkdown('```\n# 不是标题\n- 不是列表\n```')
  assert.match(html, /<pre>/)
  assert.ok(!/<h1/.test(html), '代码块里的 # 不应渲染成标题')
  assert.ok(!/<li>/.test(html), '代码块里的 - 不应渲染成列表')
})

test('危险字符被转义：<script> 不会变成标签', () => {
  const html = renderMarkdown('正文 <script>alert(1)</script> 结束')
  assert.ok(!/<script/.test(html), '不得出现可执行的 script 标签')
  assert.match(html, /&lt;script&gt;/)
})

test('javascript: 链接不生成 href', () => {
  const html = renderMarkdown('[点我](javascript:alert(1))')
  assert.ok(!/href="javascript:/i.test(html), 'javascript: 伪协议必须被拦掉')
})

test('https 链接正常渲染并可点击', () => {
  const html = renderMarkdown('[文档](https://example.com/a)')
  assert.match(html, /<a [^>]*href="https:\/\/example\.com\/a"/)
})

test('plainExcerpt 取纯文本并截断', () => {
  const text = plainExcerpt('# 标题\n\n**加粗** 正文 `code`', 12)
  assert.ok(!text.includes('#'), '不应保留 Markdown 标记')
  assert.ok(!text.includes('**'), '不应保留加粗标记')
  assert.ok(text.length <= 14, `应截断，实际长度 ${text.length}`)
})
