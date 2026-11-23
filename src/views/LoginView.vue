<script setup>
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { login } from '@/api/auth'
import { useAuthStore } from '@/stores/auth'

const router = useRouter()
const authStore = useAuthStore()

const form = ref({ username: '', password: '' })
const loading = ref(false)
const errorMsg = ref('')

const canSubmit = computed(() => !!form.value.username.trim() && !!form.value.password)

async function handleLogin() {
  if (loading.value || !canSubmit.value) return
  loading.value = true
  errorMsg.value = ''
  try {
    const data = await login(form.value.username, form.value.password)
    authStore.setAuth(data.token, data.username)
    router.push('/graph')
  } catch (e) {
    errorMsg.value = e.message || '登录失败'
  } finally {
    loading.value = false
  }
}
</script>

<template>
  <div class="login-page">
    <form class="login-box" @submit.prevent="handleLogin">
      <h1>知网星图</h1>
      <p class="subtitle">面向 AI 大模型领域的知识图谱与 GraphRAG 问答系统</p>

      <label class="field">
        <span class="field-label">用户名</span>
        <input
            v-model.trim="form.username"
            autocomplete="username"
            placeholder="请输入用户名"
        />
      </label>

      <label class="field">
        <span class="field-label">密码</span>
        <input
            v-model="form.password"
            type="password"
            autocomplete="current-password"
            placeholder="请输入密码"
        />
      </label>

      <button class="submit" type="submit" :disabled="loading || !canSubmit">
        {{ loading ? '登录中...' : '登录' }}
      </button>

      <p v-if="errorMsg" class="error" role="alert">{{ errorMsg }}</p>
    </form>
  </div>
</template>

<style scoped>
.login-page {
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  background: linear-gradient(135deg, #0f2027, #203a43, #2c5364);
}
.login-box {
  width: min(360px, 100%);
  padding: 40px;
  background: #fff;
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-md);
}
h1 {
  margin-bottom: 8px;
  font-size: 24px;
  text-align: center;
  color: var(--color-primary-dark);
}
.subtitle {
  margin-bottom: 24px;
  font-size: 13px;
  line-height: 1.6;
  text-align: center;
  color: var(--color-text-muted);
}
.field {
  display: block;
  margin-bottom: 14px;
  text-align: left;
}
.field-label {
  display: block;
  margin-bottom: 6px;
  font-size: 12px;
  color: var(--color-text-muted);
}
input {
  width: 100%;
  padding: 12px;
  font-family: inherit;
  font-size: 14px;
  color: var(--color-text);
  border: 1px solid var(--color-border-strong);
  border-radius: 6px;
  outline: none;
}
input:focus {
  border-color: var(--color-primary);
  box-shadow: 0 0 0 3px rgba(78, 121, 167, .15);
}
.submit {
  width: 100%;
  padding: 12px;
  margin-top: 6px;
  font-family: inherit;
  font-size: 15px;
  color: #fff;
  background: var(--color-primary-dark);
  border: none;
  border-radius: 6px;
  cursor: pointer;
}
.submit:hover:not(:disabled) { background: var(--color-primary-darker); }
.submit:disabled { opacity: .6; cursor: not-allowed; }
.error {
  margin-top: 12px;
  font-size: 13px;
  color: var(--color-danger);
  text-align: center;
}

@media (max-width: 560px) {
  .login-box { padding: 28px 20px; }
}
</style>
