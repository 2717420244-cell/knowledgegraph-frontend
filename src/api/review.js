import request from './request'

/**
 * 取一组复习题。
 *
 * 服务端不返回答案——答案由服务端在判分时重算，客户端拿不到也就无法「先看答案再选」。
 *
 * @param {number} size   题目数（1—30）
 * @param {string} [focus]  只考这个概念的可用关系；不足时服务端会放宽，并用 focusFallback 说明
 * @param {string} [target] 按图谱的「前置优先」顺序出题（目标概念排最后，越远的前置越靠前）
 * @param {string} [concept] 严格单概念复习：题面与答案都落在它身上，素材不足就少出，不换概念
 */
export const getReviewSession = (size = 10, focus = '', target = '', concept = '') => {
  const params = { size }
  if (concept) params.concept = concept
  else if (target) params.target = target
  else if (focus) params.focus = focus
  return request.get('/review/session', { params })
}

/**
 * 提交一道题的作答。
 *
 * 只传题目三要素与所选选项，正误由服务端按图里那条边重算；
 * 传一个 correct 上去没有意义，服务端不读它。
 */
export const submitReviewAnswer = (payload) => request.post('/review/answer', payload)

/** 掌握度聚合：已测/未测/掌握/凑合/薄弱，以及待巩固概念清单 */
export const getReviewMastery = () => request.get('/review/mastery')

/**
 * 复习计划：测过多少、还差多少、待巩固队列与下一步建议。
 *
 * 建议句由服务端按规则生成（不调模型），同一份记录重复请求得到同一句话。
 */
export const getReviewPlan = () => request.get('/review/plan')
