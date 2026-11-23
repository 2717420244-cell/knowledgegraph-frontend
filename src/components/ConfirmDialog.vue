<script setup>
import { computed, ref, watch } from 'vue'
import ModalShell from './ModalShell.vue'
import { useUiStore } from '@/stores/ui'

const ui = useUiStore()
const typed = ref('')

// 每次打开/关闭都清空输入，避免上一次的危险操作确认文本残留
watch(() => ui.confirmState, () => { typed.value = '' })

const canAccept = computed(() => {
  const state = ui.confirmState
  if (!state) return false
  return !state.requireText || typed.value === state.requireText
})

function accept() {
  if (!canAccept.value) return
  ui.settleConfirm(true)
}

function cancel() {
  ui.settleConfirm(false)
}
</script>

<template>
  <ModalShell
      v-if="ui.confirmState"
      :title="ui.confirmState.title"
      @close="cancel"
  >
    <p class="confirm-message">{{ ui.confirmState.message }}</p>

    <input
        v-if="ui.confirmState.requireText"
        v-model="typed"
        class="confirm-input"
        :placeholder="`输入「${ui.confirmState.requireText}」以确认`"
        @keyup.enter="accept"
    />

    <template #actions>
      <button class="btn" @click="cancel">{{ ui.confirmState.cancelText }}</button>
      <button
          class="btn"
          :class="ui.confirmState.danger ? 'danger' : 'primary'"
          :disabled="!canAccept"
          @click="accept"
      >
        {{ ui.confirmState.confirmText }}
      </button>
    </template>
  </ModalShell>
</template>

<style scoped>
.confirm-message {
  white-space: pre-line;
}
</style>
