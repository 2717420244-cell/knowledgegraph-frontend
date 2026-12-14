import { createRouter, createWebHistory } from 'vue-router'

// 路由懒加载：首屏只下载登录页，进入各功能页时再按需加载
const routes = [
  {
    path: '/login',
    name: 'login',
    component: () => import('@/views/LoginView.vue'),
    meta: { public: true }
  },
  {
    path: '/graph',
    name: 'graph',
    component: () => import('@/views/GraphView.vue'),
    meta: { requiresAuth: true }
  },
  {
    path: '/notes',
    name: 'notes',
    component: () => import('@/views/NotesView.vue'),
    meta: { requiresAuth: true }
  },
  {
    // 笔记阅读页：列表点标题进来，可刷新、可直接分享链接
    path: '/notes/:id(\\d+)',
    name: 'note-detail',
    component: () => import('@/views/NoteDetailView.vue'),
    meta: { requiresAuth: true }
  },
  {
    // 概念页：一个知识点的「主页」——它是什么、连向谁、出自哪些笔记
    path: '/concepts/:name',
    name: 'concept',
    component: () => import('@/views/ConceptView.vue'),
    meta: { requiresAuth: true }
  },
  {
    // 主题已并入概览页的「结构」页签；保留旧地址，收藏夹与外链不会 404
    path: '/topics',
    redirect: { path: '/dashboard', query: { tab: 'structure' } }
  },
  {
    // 自测：题目从图谱里出，用来测量「哪些概念真的没掌握」
    path: '/review',
    name: 'review',
    component: () => import('@/views/ReviewView.vue'),
    meta: { requiresAuth: true }
  },
  {
    path: '/chat',
    name: 'chat',
    component: () => import('@/views/ChatView.vue'),
    meta: { requiresAuth: true }
  },
  {
    // 概览：一页两签——结构（主题报告）与进度（规模、缺口、掌握度）
    path: '/dashboard',
    name: 'dashboard',
    component: () => import('@/views/DashboardView.vue'),
    meta: { requiresAuth: true }
  },
  {
    path: '/settings',
    name: 'settings',
    component: () => import('@/views/SettingsView.vue'),
    meta: { requiresAuth: true }
  },
  { path: '/', redirect: '/graph' },
  {
    path: '/:pathMatch(.*)*',
    name: 'not-found',
    component: () => import('@/views/NotFoundView.vue'),
    meta: { public: true }
  }
]

const router = createRouter({
  history: createWebHistory(),
  routes
})

// 全局前置守卫：没登录就踢回登录页
router.beforeEach((to) => {
  const token = localStorage.getItem('token')
  if (to.meta.requiresAuth && !token) return '/login'
  if (to.path === '/login' && token) return '/graph'
  return true
})

export default router
