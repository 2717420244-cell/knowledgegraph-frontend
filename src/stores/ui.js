import { ref } from 'vue'
import { defineStore } from 'pinia'

let toastSeed = 0
let confirmResolver = null

/**
 * 全局界面状态：轻提示（toast）与确认弹窗（confirm）。
 * 视图里不再直接调 window.alert / confirm，原生弹窗不可样式化、会打断演示。
 */
export const useUiStore = defineStore('ui', () => {
  const toasts = ref([])
  const confirmState = ref(null)

  /**
   * @param {string} message 提示文案
   * @param {'info'|'success'|'warning'|'error'} type
   * @param {number} duration 毫秒，<=0 表示不自动消失
   */
  function toast(message, type = 'info', duration = 3200) {
    const id = ++toastSeed
    toasts.value.push({ id, message: String(message ?? ''), type })
    if (duration > 0) {
      setTimeout(() => dismissToast(id), duration)
    }
    return id
  }

  function dismissToast(id) {
    toasts.value = toasts.value.filter(t => t.id !== id)
  }

  /**
   * 打开确认弹窗，返回 Promise<boolean>。
   * requireText 非空时，用户必须原样输入该字符串才能确认（用于注销等危险操作）。
   */
  function confirm(options = {}) {
    // 同一时刻只处理一个确认框，避免 Promise 之间的 resolver 互相覆盖
    if (confirmState.value) return Promise.resolve(false)
    confirmState.value = {
      title: options.title || '请确认',
      message: options.message || '',
      confirmText: options.confirmText || '确定',
      cancelText: options.cancelText || '取消',
      danger: !!options.danger,
      requireText: options.requireText || ''
    }
    return new Promise(resolve => { confirmResolver = resolve })
  }

  function settleConfirm(result) {
    confirmState.value = null
    const resolve = confirmResolver
    confirmResolver = null
    if (resolve) resolve(result)
  }

  return { toasts, toast, dismissToast, confirmState, confirm, settleConfirm }
})
