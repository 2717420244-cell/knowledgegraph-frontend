<script setup>
import { nextTick, onMounted, onUnmounted, ref } from 'vue'

const props = defineProps({
  title: { type: String, default: '' },
  closable: { type: Boolean, default: true }
})
const emit = defineEmits(['close'])

const boxRef = ref(null)
let bodyOverflow = ''

function close() {
  if (props.closable) emit('close')
}

function onKeydown(e) {
  if (e.key === 'Escape') {
    e.preventDefault()
    close()
  }
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown)
  // 弹窗打开时锁住背景滚动，避免滚轮把后面的列表带着跑
  bodyOverflow = document.body.style.overflow
  document.body.style.overflow = 'hidden'
  nextTick(() => {
    const firstField = boxRef.value?.querySelector('input, textarea')
    firstField?.focus()
  })
})

onUnmounted(() => {
  window.removeEventListener('keydown', onKeydown)
  document.body.style.overflow = bodyOverflow
})
</script>

<template>
  <Teleport to="body">
    <div class="modal-mask" @click.self="close">
      <div ref="boxRef" class="modal" role="dialog" aria-modal="true">
        <h3 v-if="title">{{ title }}</h3>
        <slot />
        <div class="modal-actions">
          <slot name="actions" />
        </div>
      </div>
    </div>
  </Teleport>
</template>
