<script setup>
import { useUiStore } from '@/stores/ui'

const ui = useUiStore()
</script>

<template>
  <Teleport to="body">
    <div class="toast-host" aria-live="polite">
      <TransitionGroup name="toast">
        <div
            v-for="t in ui.toasts"
            :key="t.id"
            class="toast"
            :class="t.type"
            @click="ui.dismissToast(t.id)"
        >
          <span class="toast-dot"></span>
          <span class="toast-text">{{ t.message }}</span>
          <button class="toast-close" aria-label="关闭提示" @click.stop="ui.dismissToast(t.id)">×</button>
        </div>
      </TransitionGroup>
    </div>
  </Teleport>
</template>

<style scoped>
.toast-host {
  position: fixed;
  /* --app-header-height 由 AppLayout 按真实高度写入，窄屏顶栏折行时也不会压住内容 */
  top: calc(var(--app-header-height, var(--header-height)) + 16px);
  right: 20px;
  z-index: 200;
  display: flex;
  flex-direction: column;
  gap: 8px;
  align-items: flex-end;
  pointer-events: none;
}
.toast {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  max-width: 420px;
  padding: 10px 12px;
  background: #fff;
  border: 1px solid var(--color-border);
  border-left: 3px solid var(--color-primary);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-md);
  font-size: 13px;
  line-height: 1.6;
  color: var(--color-text);
  cursor: pointer;
  pointer-events: auto;
}
.toast-dot {
  flex: none;
  width: 6px;
  height: 6px;
  margin-top: 6px;
  border-radius: 50%;
  background: var(--color-primary);
}
.toast-text { word-break: break-word; }
.toast-close {
  flex: none;
  margin-left: 4px;
  padding: 0 2px;
  font-size: 16px;
  line-height: 1;
  color: var(--color-text-faint);
  background: none;
  border: none;
  cursor: pointer;
}
.toast-close:hover { color: var(--color-text); }

.toast.success { border-left-color: #2f9e5f; }
.toast.success .toast-dot { background: #2f9e5f; }
.toast.warning { border-left-color: #d68910; }
.toast.warning .toast-dot { background: #d68910; }
.toast.error { border-left-color: var(--color-danger); }
.toast.error .toast-dot { background: var(--color-danger); }

.toast-enter-active,
.toast-leave-active { transition: opacity .18s, transform .18s; }
.toast-enter-from,
.toast-leave-to { opacity: 0; transform: translateX(12px); }

@media (max-width: 560px) {
  .toast-host {
    left: 12px;
    right: 12px;
    align-items: stretch;
  }
  .toast { max-width: none; }
}
</style>
