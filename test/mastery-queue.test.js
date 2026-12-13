// 前端纯函数单测（node --test，零依赖）：掌握度展示口径与队列提示
import test from 'node:test'
import assert from 'node:assert/strict'
import { masteryText, MIN_SAMPLES } from '../src/utils/mastery.js'
import { queueHint, SECONDS_PER_NOTE } from '../src/utils/queue-hint.js'

test('掌握度：0 次作答显示「未测」，不显示 0%', () => {
  assert.equal(masteryText(0, 0), '未测')
})

test('掌握度：样本不足 3 题不给百分比', () => {
  assert.equal(masteryText(1, 1), `待测 1/${MIN_SAMPLES}`)
  assert.equal(masteryText(2, 0.5), `待测 2/${MIN_SAMPLES}`)
})

test('掌握度：满 3 题才四舍五入成百分比', () => {
  assert.equal(masteryText(3, 2 / 3), '67%')
  assert.equal(masteryText(3, 1 / 3), '33%')
  assert.equal(masteryText(10, 1), '100%')
})

test('队列提示：没有任务时不出现', () => {
  assert.equal(queueHint(0, 0).active, false)
})

test('队列提示：只有排队时只报排队篇数', () => {
  const h = queueHint(0, 3)
  assert.equal(h.active, true)
  assert.ok(h.text.includes('队列中 3 篇'))
  assert.ok(!h.text.includes('正在解析'))
  assert.ok(h.text.includes(`${3 * SECONDS_PER_NOTE} 秒`))
})

test('队列提示：解析中与排队同时出现时两段都写', () => {
  const h = queueHint(1, 2)
  assert.ok(h.text.includes('正在解析 1 篇'))
  assert.ok(h.text.includes('队列中 2 篇'))
  assert.ok(h.text.includes('约 36 秒'))
})

test('队列提示：超过一分钟折算成分钟', () => {
  const h = queueHint(0, 6)
  assert.ok(h.text.includes('约 1 分钟'), `实际文案：${h.text}`)
})

test('队列提示：非法输入按 0 处理，不出现 NaN', () => {
  assert.equal(queueHint(undefined, null).active, false)
  const h = queueHint('2', 'x')
  assert.ok(!/NaN/.test(h.text), `不应出现 NaN：${h.text}`)
})
