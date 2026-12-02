<script setup>
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useAuthStore } from '@/stores/auth'

const router = useRouter()
const authStore = useAuthStore()

const headerRef = ref(null)
let headerObserver = null

// 顶栏在窄屏会折成两行、高度不再是 56px；
// 把真实高度写到 CSS 变量里，ToastHost 等固定定位的元素才能避开它
onMounted(() => {
  const syncHeaderHeight = () => {
    const height = headerRef.value?.offsetHeight
    if (height) {
      document.documentElement.style.setProperty('--app-header-height', `${height}px`)
    }
  }
  syncHeaderHeight()
  headerObserver = new ResizeObserver(syncHeaderHeight)
  if (headerRef.value) headerObserver.observe(headerRef.value)
})

onBeforeUnmount(() => {
  headerObserver?.disconnect()
  document.documentElement.style.removeProperty('--app-header-height')
})

const navItems = [
  { path: '/graph', label: '图谱' },
  { path: '/notes', label: '笔记' },
  { path: '/topics', label: '主题' },
  { path: '/chat', label: '问答' },
  { path: '/review', label: '自测' },
  { path: '/dashboard', label: '统计' },
  { path: '/settings', label: '设置' }
]

function handleLogout() {
  authStore.logout()
  router.push('/login')
}
</script>

<template>
  <div class="app-shell">
    <header ref="headerRef" class="app-header">
      <router-link class="brand" to="/graph">知网星图</router-link>

      <nav class="app-nav" aria-label="主导航">
        <router-link
            v-for="item in navItems"
            :key="item.path"
            :to="item.path"
            class="nav-link"
        >
          {{ item.label }}
        </router-link>
      </nav>

      <div class="app-user">
        <span class="username" :title="authStore.username">{{ authStore.username }}</span>
        <button class="btn on-dark" @click="handleLogout">退出</button>
      </div>
    </header>

    <main class="app-main">
      <router-view />
    </main>
  </div>
</template>

<style scoped>
.app-shell {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
}

.app-header {
  flex-shrink: 0;
  height: var(--header-height);
  display: flex;
  align-items: center;
  gap: 20px;
  padding: 0 20px;
  background: var(--color-primary-dark);
  color: #fff;
}

.brand {
  font-size: 17px;
  font-weight: 700;
  letter-spacing: 1px;
  color: #fff;
  white-space: nowrap;
}

.app-nav {
  display: flex;
  align-items: center;
  gap: 4px;
}

.nav-link {
  padding: 6px 14px;
  font-size: 14px;
  color: rgba(255, 255, 255, .75);
  border-radius: var(--radius-sm);
  transition: background .15s, color .15s;
}
.nav-link:hover { color: #fff; background: rgba(255, 255, 255, .1); }
.nav-link.router-link-active {
  color: #fff;
  background: rgba(255, 255, 255, .16);
  font-weight: 600;
}

.app-user {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}
.username {
  font-size: 13px;
  color: rgba(255, 255, 255, .85);
  max-width: 160px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.app-main {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  background: var(--color-bg);
}

/* 窄屏：导航换到第二行，横向可滚，不挤压按钮文字 */
@media (max-width: 900px) {
  .app-header {
    height: auto;
    min-height: var(--header-height);
    flex-wrap: wrap;
    gap: 8px;
    padding: 8px 12px;
  }
  .brand { font-size: 16px; }
  .app-nav {
    order: 3;
    width: 100%;
    overflow-x: auto;
    padding-bottom: 2px;
  }
  .nav-link { white-space: nowrap; padding: 5px 12px; }
  .app-user { gap: 8px; }
  .username { max-width: 90px; }
}
</style>
