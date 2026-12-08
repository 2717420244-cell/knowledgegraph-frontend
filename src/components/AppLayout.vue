<script setup>
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useAuthStore } from '@/stores/auth'

const router = useRouter()
const authStore = useAuthStore()

const headerRef = ref(null)
let headerObserver = null
const menuOpen = ref(false)
const userRef = ref(null)

// 顶栏在窄屏会折成两行、高度不再是 60px；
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
  document.addEventListener('click', onClickOutside)
})

onBeforeUnmount(() => {
  headerObserver?.disconnect()
  document.removeEventListener('click', onClickOutside)
  document.documentElement.style.removeProperty('--app-header-height')
})

function onClickOutside(e) {
  if (menuOpen.value && userRef.value && !userRef.value.contains(e.target)) {
    menuOpen.value = false
  }
}

/** 每个导航项一个线性图标（24 网格、1.6 描边），避免为了几个图标引整套图标库 */
const navItems = [
  {
    path: '/graph',
    label: '图谱',
    icon: 'M6.6 7.4 10.7 16M17.4 7.4 13.3 16M7 6h10M5 6a2 2 0 1 0 .001 0M19 6a2 2 0 1 0 .001 0M12 18a2 2 0 1 0 .001 0'
  },
  {
    path: '/notes',
    label: '笔记',
    icon: 'M6 4h9l4 4v12H6zM15 4v4h4M9 12h6M9 16h4'
  },
  {
    path: '/topics',
    label: '主题',
    icon: 'M4.5 4.5h6v6h-6zM13.5 4.5h6v6h-6zM4.5 13.5h6v6h-6zM13.5 13.5h6v6h-6z'
  },
  {
    path: '/chat',
    label: '问答',
    icon: 'M5 5h14v10H10l-5 4z'
  },
  {
    path: '/review',
    label: '自测',
    icon: 'M7 4h10a1 1 0 0 1 1 1v15l-6-3-6 3V5a1 1 0 0 1 1-1z'
  },
  {
    path: '/dashboard',
    label: '统计',
    icon: 'M4 20V11M10 20V5M16 20v-6M2.5 20h19'
  },
  {
    path: '/settings',
    label: '设置',
    icon: 'M12 9.5a2.5 2.5 0 1 0 .001 0M12 3v2.2M12 18.8V21M4.2 7.5l1.9 1.1M17.9 15.4l1.9 1.1M4.2 16.5l1.9-1.1M17.9 8.6l1.9-1.1'
  }
]

function handleLogout() {
  menuOpen.value = false
  authStore.logout()
  router.push('/login')
}

function goSettings() {
  menuOpen.value = false
  router.push('/settings')
}

const initial = () => (authStore.username || '?').slice(0, 1).toUpperCase()
</script>

<template>
  <div class="app-shell">
    <header ref="headerRef" class="app-header">
      <router-link class="brand" to="/graph">
        <span class="logo-mark" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"
               stroke-linecap="round" stroke-linejoin="round">
            <circle cx="6" cy="6.5" r="2.1" />
            <circle cx="18" cy="6.5" r="2.1" />
            <circle cx="12" cy="17.5" r="2.1" />
            <path d="M7.7 7.9 10.8 15.6M16.3 7.9 13.2 15.6M8.1 6.5h7.8" />
          </svg>
        </span>
        <span class="brand-text">知网星图</span>
      </router-link>

      <nav class="app-nav" aria-label="主导航">
        <router-link
            v-for="item in navItems"
            :key="item.path"
            :to="item.path"
            class="nav-link"
        >
          <svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor"
               stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
            <path :d="item.icon" />
          </svg>
          <span>{{ item.label }}</span>
        </router-link>
      </nav>

      <div ref="userRef" class="app-user">
        <button class="user-chip" :class="{ open: menuOpen }" @click.stop="menuOpen = !menuOpen">
          <span class="avatar">{{ initial() }}</span>
          <span class="username" :title="authStore.username">{{ authStore.username }}</span>
          <svg class="caret" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="m7 10 5 5 5-5" />
          </svg>
        </button>

        <transition name="menu">
          <div v-if="menuOpen" class="user-menu">
            <div class="user-menu-head">
              <span class="avatar lg">{{ initial() }}</span>
              <div>
                <strong>{{ authStore.username }}</strong>
                <span class="muted">已登录</span>
              </div>
            </div>
            <button class="menu-item" @click="goSettings">账号与设置</button>
            <button class="menu-item danger" @click="handleLogout">退出登录</button>
          </div>
        </transition>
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
  gap: 18px;
  padding: 0 22px;
  background: rgba(255, 255, 255, .9);
  backdrop-filter: saturate(180%) blur(12px);
  -webkit-backdrop-filter: saturate(180%) blur(12px);
  border-bottom: 1px solid var(--color-border);
  z-index: 30;
}

.brand {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  color: var(--color-text);
  white-space: nowrap;
}

.logo-mark {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  color: #fff;
  border-radius: 10px;
  background: linear-gradient(135deg, var(--color-primary-dark), #3f7fb4 70%, var(--color-accent));
  box-shadow: 0 4px 10px -3px rgba(29, 63, 99, .55);
}
.logo-mark svg { width: 22px; height: 22px; }

.brand-text {
  font-size: 16.5px;
  font-weight: 700;
  letter-spacing: 1.5px;
}

.app-nav {
  display: flex;
  align-items: center;
  gap: 2px;
}

.nav-link {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 7px 12px;
  font-size: 13.5px;
  color: var(--color-text-muted);
  border-radius: var(--radius-sm);
  transition: background .16s, color .16s;
}
.nav-link:hover {
  color: var(--color-text);
  background: var(--color-surface-2);
}
.nav-link.router-link-active {
  color: var(--color-primary);
  background: var(--color-primary-soft);
  font-weight: 600;
}
.nav-icon { width: 15px; height: 15px; opacity: .85; }

.app-user {
  position: relative;
  margin-left: auto;
  display: flex;
  align-items: center;
  min-width: 0;
}

.user-chip {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: 38px;
  padding: 0 10px 0 4px;
  font-family: inherit;
  font-size: 13px;
  color: var(--color-text-secondary);
  background: transparent;
  border: 1px solid transparent;
  border-radius: 999px;
  cursor: pointer;
  transition: background .16s, border-color .16s;
}
.user-chip:hover,
.user-chip.open {
  background: var(--color-surface-2);
  border-color: var(--color-border);
}

.avatar {
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  font-size: 13px;
  font-weight: 700;
  color: #fff;
  border-radius: 50%;
  background: linear-gradient(135deg, #3f7fb4, #2f8f83);
  flex: none;
}
.avatar.lg { width: 38px; height: 38px; font-size: 15px; }

.username {
  max-width: 140px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 550;
}

.caret { width: 14px; height: 14px; opacity: .55; transition: transform .18s; }
.user-chip.open .caret { transform: rotate(180deg); }

.user-menu {
  position: absolute;
  top: calc(100% + 8px);
  right: 0;
  min-width: 190px;
  padding: 6px;
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-md);
}

.user-menu-head {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 10px 12px;
  border-bottom: 1px solid var(--color-border);
  margin-bottom: 6px;
}
.user-menu-head strong { display: block; font-size: 13.5px; }
.user-menu-head .muted { font-size: 12px; color: var(--color-text-faint); }

.menu-item {
  display: block;
  width: 100%;
  padding: 9px 10px;
  font-family: inherit;
  font-size: 13px;
  text-align: left;
  color: var(--color-text-secondary);
  background: none;
  border: none;
  border-radius: var(--radius-sm);
  cursor: pointer;
}
.menu-item:hover { background: var(--color-surface-2); color: var(--color-text); }
.menu-item.danger:hover { background: var(--color-danger-bg); color: var(--color-danger); }

.menu-enter-active, .menu-leave-active { transition: opacity .15s, transform .15s; }
.menu-enter-from, .menu-leave-to { opacity: 0; transform: translateY(-4px); }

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
    gap: 6px;
    padding: 8px 12px;
  }
  .brand-text { font-size: 15px; }
  .app-nav {
    order: 3;
    width: 100%;
    overflow-x: auto;
    padding-bottom: 2px;
  }
  .nav-link { white-space: nowrap; padding: 6px 10px; }
  .nav-link span { display: inline; }
  .username { max-width: 90px; }
}
</style>
