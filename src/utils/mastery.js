/**
 * 掌握度的展示口径：样本不足 3 题不给百分比。
 *
 * <p>1 题答对就是 100%，读起来像「已经掌握」，但那更接近抛硬币——它撑不起
 * 一个百分号。3 题是能让「对/错」有区分度最少的量：2 对 1 错 = 67%，
 * 1 对 2 错 = 33%。
 *
 * <p>后端仍然返回 rate（累计对/答），判档规则也没变；这里只决定「要不要把
 * 这个数字摆到用户面前」。
 */
export const MIN_SAMPLES = 3

/**
 * @param {number} total 作答次数
 * @param {number} rate  0~1 的累计正确率
 * @returns {string} 百分比，或「待测 x/3」这类样本不足提示
 */
export function masteryText(total, rate) {
  const n = Number(total) || 0
  if (!n) return '未测'
  if (n < MIN_SAMPLES) return `待测 ${n}/${MIN_SAMPLES}`
  return Math.round((Number(rate) || 0) * 100) + '%'
}
