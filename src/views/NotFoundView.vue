<script setup>
import { useAuthStore } from '@/stores/auth'

const authStore = useAuthStore()
</script>

<template>
  <div class="not-found">
    <div class="box">
      <p class="code">404</p>
      <h1>页面走丢了</h1>
      <p class="desc">地址可能写错了，或者这个页面已经被移除。</p>
      <router-link class="btn primary" :to="authStore.token ? '/graph' : '/login'">
        {{ authStore.token ? '回到知识图谱' : '回到登录页' }}
      </router-link>
    </div>
  </div>
</template>

<style scoped>
.not-found {
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: var(--color-bg);
}
.box {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  text-align: center;
}
.code {
  font-size: 64px;
  font-weight: 800;
  line-height: 1;
  color: var(--color-primary);
  opacity: .25;
}
h1 { font-size: 22px; color: var(--color-primary-dark); }
.desc { font-size: 13px; color: var(--color-text-muted); margin-bottom: 8px; }
</style>
