import request from './request'

/**
 * 取一组复习题。
 *
 * 服务端不返回答案——答案由服务端在判分时重算，客户端拿不到也就无法「先看答案再选」。
 */
export const getReviewSession = (size = 10) =>
  request.get('/review/session', { params: { size } })

/**
 * 提交一道题的作答。
 *
 * 只传题目三要素与所选选项，正误由服务端按图里那条边重算；
 * 传一个 correct 上去没有意义，服务端不读它。
 */
export const submitReviewAnswer = (payload) => request.post('/review/answer', payload)

/** 掌握度聚合：已测/未测/掌握/凑合/薄弱，以及待巩固概念清单 */
export const getReviewMastery = () => request.get('/review/mastery')
