/**
 * 笔记列表顶部「解析进度」提示的纯逻辑（2026-12-13）。
 *
 * <p>为什么抽出来：解析是异步的，用户一次导入十几篇时唯一能看的就是这行字。
 * 文案要同时表达「正在解析几篇」「还有几篇在排队」「大概还要多久」，
 * 拼字符串的分支比看上去多（0 篇、只有排队、只有解析中、两者都有），
 * 放在组件里只能靠手点页面验证，抽成纯函数就能直接断言。
 */

/** 单篇解析的估算耗时：实测 10–15 秒，取中位数，只用于给用户一个量级。 */
export const SECONDS_PER_NOTE = 12

/**
 * @param {number} parsing 正在解析的篇数（status === 'parsing'）
 * @param {number} queued  已排队未开始的篇数（queued === true 且不是 parsing）
 * @returns {{active: boolean, text: string, detail: string}}
 */
export function queueHint(parsing, queued) {
  const running = Math.max(0, Number(parsing) || 0)
  const waiting = Math.max(0, Number(queued) || 0)
  if (running + waiting <= 0) {
    return { active: false, text: '', detail: '' }
  }

  const parts = []
  if (running > 0) parts.push(`正在解析 ${running} 篇`)
  if (waiting > 0) parts.push(`队列中 ${waiting} 篇`)

  const seconds = (running + waiting) * SECONDS_PER_NOTE
  const eta = seconds >= 60
    ? `约 ${Math.round(seconds / 60)} 分钟`
    : `约 ${seconds} 秒`

  return {
    active: true,
    text: `${parts.join(' · ')}，${eta}`,
    detail: '后台同一时刻只解析一篇，撞到每分钟 5 次的限流会自动退避重排；按 ' +
      `${SECONDS_PER_NOTE} 秒/篇估算，实际取决于模型响应速度。`
  }
}
