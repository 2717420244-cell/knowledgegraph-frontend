<script setup>
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import AppLayout from '@/components/AppLayout.vue'
import ToastHost from '@/components/ToastHost.vue'
import ConfirmDialog from '@/components/ConfirmDialog.vue'

const route = useRoute()
// 登录页、404 页不套顶栏；其余页面统一走 AppLayout
const useLayout = computed(() => !!route.meta.requiresAuth)
</script>

<template>
  <AppLayout v-if="useLayout" />
  <router-view v-else />

  <!-- 全局提示与确认框：挂载一次，所有页面共用 -->
  <ToastHost />
  <ConfirmDialog />
</template>
