<script setup>
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { login, register } from '@/api/auth'
import { useAuthStore } from '@/stores/auth'
import { useUiStore } from '@/stores/ui'

const router = useRouter()
const authStore = useAuthStore()
const ui = useUiStore()

/** tab：login / register */
const mode = ref('login')
const loading = ref(false)
const errorMsg = ref('')
const showPassword = ref(false)

const loginForm = ref({ username: '', password: '' })
const regForm = ref({ username: '', password: '', confirm: '', email: '' })

const canLogin = computed(() => !!loginForm.value.username.trim() && !!loginForm.value.password)

/** 与后端 RegisterRequest 的校验规则保持一致，避免一次白跑的网络请求 */
const regErrors = computed(() => {
  const f = regForm.value
  const errs = {}
  const name = f.username.trim()
  if (!name) errs.username = '请输入用户名'
  else if (name.length < 3 || name.length > 64) errs.username = '用户名需 3—64 个字符'
  else if (!/^[\w\u4e00-\u9fa5.-]+$/.test(name)) errs.username = '只能包含字母、数字、汉字、下划线、点或横线'
  if (!f.password) errs.password = '请输入密码'
  else if (f.password.length < 6 || f.password.length > 128) errs.password = '密码需 6—128 个字符'
  if (!f.confirm) errs.confirm = '请再输入一次密码'
  else if (f.confirm !== f.password) errs.confirm = '两次输入的密码不一致'
  if (f.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email)) errs.email = '邮箱格式不正确'
  return errs
})

const canRegister = computed(() => Object.keys(regErrors.value).length === 0)
const showRegError = ref(false)

function switchMode(next) {
  if (mode.value === next) return
  mode.value = next
  errorMsg.value = ''
  showRegError.value = false
  showPassword.value = false
}

async function handleLogin() {
  if (loading.value || !canLogin.value) return
  loading.value = true
  errorMsg.value = ''
  try {
    const data = await login(loginForm.value.username.trim(), loginForm.value.password)
    authStore.setAuth(data.token, data.username)
    ui.toast(`欢迎回来，${data.username}`, 'success')
    router.push('/graph')
  } catch (e) {
    errorMsg.value = e.message || '登录失败'
  } finally {
    loading.value = false
  }
}

async function handleRegister() {
  showRegError.value = true
  if (loading.value || !canRegister.value) return
  loading.value = true
  errorMsg.value = ''
  try {
    await register(regForm.value.username.trim(), regForm.value.password, regForm.value.email.trim() || null)
    // 注册接口只落库、不发 token，这里顺手登录，少一次「注册成功请重新登录」
    const data = await login(regForm.value.username.trim(), regForm.value.password)
    authStore.setAuth(data.token, data.username)
    ui.toast('注册成功，已自动登录', 'success')
    router.push('/graph')
  } catch (e) {
    errorMsg.value = e.message || '注册失败'
  } finally {
    loading.value = false
  }
}
</script>

<template>
  <div class="login-page">
    <div class="login-card">
      <!-- 左：品牌与三句主张；窄屏隐藏，登录框优先 -->
      <aside class="brand-panel">
        <svg class="constellation" viewBox="0 0 420 520" aria-hidden="true">
          <g fill="none" stroke="rgba(255,255,255,.22)" stroke-width="1">
            <path d="M64 92 150 56 236 88 318 44M150 56 168 148 268 172 236 88M168 148 96 214 178 288 268 172M178 288 276 330 340 262 268 172M276 330 330 408 244 452 178 288M96 214 44 300 178 288" />
          </g>
          <g fill="rgba(255,255,255,.75)">
            <circle cx="64" cy="92" r="3" /><circle cx="150" cy="56" r="4" /><circle cx="236" cy="88" r="3" />
            <circle cx="318" cy="44" r="2.5" /><circle cx="168" cy="148" r="4.5" /><circle cx="268" cy="172" r="3.5" />
            <circle cx="96" cy="214" r="3" /><circle cx="178" cy="288" r="4.5" /><circle cx="276" cy="330" r="3.5" />
            <circle cx="340" cy="262" r="2.5" /><circle cx="330" cy="408" r="3" /><circle cx="244" cy="452" r="2.5" />
            <circle cx="44" cy="300" r="2.5" />
          </g>
        </svg>

        <div class="brand-head">
          <span class="logo-mark">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"
                 stroke-linecap="round" stroke-linejoin="round">
              <circle cx="6" cy="6.5" r="2.1" /><circle cx="18" cy="6.5" r="2.1" />
              <circle cx="12" cy="17.5" r="2.1" />
              <path d="M7.7 7.9 10.8 15.6M16.3 7.9 13.2 15.6M8.1 6.5h7.8" />
            </svg>
          </span>
          <span class="brand-name">知网星图</span>
        </div>

        <h1>把笔记变成<br />一张会回答问题的图</h1>

        <ul class="claims">
          <li>
            <span class="dot" />
            <div>
              <strong>关系从笔记里长出来</strong>
              <p>自动抽取概念与依赖，问题能沿着关系找到跨笔记的答案</p>
            </div>
          </li>
          <li>
            <span class="dot" />
            <div>
              <strong>每条答案都能点回原文</strong>
              <p>依据是图谱链路 + 命中片段，点开就看到那句话，而不是一个相似度分数</p>
            </div>
          </li>
          <li>
            <span class="dot" />
            <div>
              <strong>没依据就说没有</strong>
              <p>图谱与原文都撑不住的问题直接说明，不拿通用知识编一个像样的回答</p>
            </div>
          </li>
        </ul>

        <p class="brand-foot">图谱 · 问答 · 自测 · 统计 —— 一个人的知识结构，看得见也考得出</p>
      </aside>

      <!-- 右：登录 / 注册 -->
      <section class="form-panel">
        <div class="tabs" role="tablist">
          <button
              class="tab"
              :class="{ active: mode === 'login' }"
              role="tab"
              :aria-selected="mode === 'login'"
              @click="switchMode('login')"
          >登录</button>
          <button
              class="tab"
              :class="{ active: mode === 'register' }"
              role="tab"
              :aria-selected="mode === 'register'"
              @click="switchMode('register')"
          >注册账号</button>
        </div>

        <transition name="fade" mode="out-in">
          <form v-if="mode === 'login'" key="login" class="form" @submit.prevent="handleLogin">
            <h2>欢迎回来</h2>
            <p class="form-sub">登录后继续查看你的知识图谱</p>

            <label class="field">
              <span class="field-label">用户名</span>
              <input
                  v-model.trim="loginForm.username"
                  autocomplete="username"
                  placeholder="请输入用户名"
              />
            </label>

            <label class="field">
              <span class="field-label">密码</span>
              <span class="input-wrap">
                <input
                    v-model="loginForm.password"
                    :type="showPassword ? 'text' : 'password'"
                    autocomplete="current-password"
                    placeholder="请输入密码"
                />
                <button type="button" class="eye" :aria-label="showPassword ? '隐藏密码' : '显示密码'"
                        @click="showPassword = !showPassword">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7">
                    <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" />
                    <circle cx="12" cy="12" r="2.6" />
                    <path v-if="!showPassword" d="M4 20 20 4" />
                  </svg>
                </button>
              </span>
            </label>

            <button class="submit" type="submit" :disabled="loading || !canLogin">
              {{ loading ? '登录中…' : '登录' }}
            </button>

            <p class="hint">演示账号：<code>demo</code> / <code>demo123</code></p>
            <p class="switch-tip">还没有账号？<button type="button" class="link" @click="switchMode('register')">注册一个</button></p>
          </form>

          <form v-else key="register" class="form" @submit.prevent="handleRegister">
            <h2>创建账号</h2>
            <p class="form-sub">注册后自动登录，你的笔记与图谱只属于这个账号</p>

            <label class="field">
              <span class="field-label">用户名 <em>*</em></span>
              <input
                  v-model.trim="regForm.username"
                  autocomplete="username"
                  placeholder="3—64 个字符，可用汉字"
                  :class="{ invalid: showRegError && regErrors.username }"
              />
              <span v-if="showRegError && regErrors.username" class="field-error">{{ regErrors.username }}</span>
            </label>

            <label class="field">
              <span class="field-label">密码 <em>*</em></span>
              <span class="input-wrap">
                <input
                    v-model="regForm.password"
                    :type="showPassword ? 'text' : 'password'"
                    autocomplete="new-password"
                    placeholder="至少 6 个字符"
                    :class="{ invalid: showRegError && regErrors.password }"
                />
                <button type="button" class="eye" :aria-label="showPassword ? '隐藏密码' : '显示密码'"
                        @click="showPassword = !showPassword">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7">
                    <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" />
                    <circle cx="12" cy="12" r="2.6" />
                    <path v-if="!showPassword" d="M4 20 20 4" />
                  </svg>
                </button>
              </span>
              <span v-if="showRegError && regErrors.password" class="field-error">{{ regErrors.password }}</span>
            </label>

            <label class="field">
              <span class="field-label">确认密码 <em>*</em></span>
              <input
                  v-model="regForm.confirm"
                  :type="showPassword ? 'text' : 'password'"
                  autocomplete="new-password"
                  placeholder="再输入一次"
                  :class="{ invalid: showRegError && regErrors.confirm }"
              />
              <span v-if="showRegError && regErrors.confirm" class="field-error">{{ regErrors.confirm }}</span>
            </label>

            <label class="field">
              <span class="field-label">邮箱 <span class="optional">选填，用于找回密码</span></span>
              <input
                  v-model.trim="regForm.email"
                  type="email"
                  autocomplete="email"
                  placeholder="you@example.com"
                  :class="{ invalid: showRegError && regErrors.email }"
              />
              <span v-if="showRegError && regErrors.email" class="field-error">{{ regErrors.email }}</span>
            </label>

            <button class="submit" type="submit" :disabled="loading">
              {{ loading ? '创建中…' : '创建账号' }}
            </button>

            <p class="switch-tip">已经有账号了？<button type="button" class="link" @click="switchMode('login')">直接登录</button></p>
          </form>
        </transition>

        <p v-if="errorMsg" class="error" role="alert">{{ errorMsg }}</p>
      </section>
    </div>
  </div>
</template>

<style scoped>
.login-page {
  min-height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 32px 20px;
  background:
    radial-gradient(1100px 600px at 8% -10%, #e8eef7 0%, transparent 55%),
    radial-gradient(900px 600px at 100% 110%, #e4f1ee 0%, transparent 50%),
    var(--color-bg);
}

.login-card {
  display: grid;
  grid-template-columns: minmax(0, 1.05fr) minmax(0, .95fr);
  width: min(980px, 100%);
  min-height: 600px;
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: 24px;
  box-shadow: 0 40px 100px -40px rgba(20, 44, 71, .45);
  overflow: hidden;
}

/* ---------- 左：品牌面板 ---------- */
.brand-panel {
  position: relative;
  display: flex;
  flex-direction: column;
  padding: 44px 44px 36px;
  color: #fff;
  background: linear-gradient(150deg, #10243b 0%, #1d3f63 52%, #2b6a74 100%);
  overflow: hidden;
}
.constellation {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  opacity: .55;
  pointer-events: none;
}

.brand-head {
  display: flex;
  align-items: center;
  gap: 10px;
  position: relative;
}
.logo-mark {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  border-radius: 10px;
  background: rgba(255, 255, 255, .14);
  border: 1px solid rgba(255, 255, 255, .22);
}
.logo-mark svg { width: 22px; height: 22px; }
.brand-name {
  font-size: 16.5px;
  font-weight: 700;
  letter-spacing: 2px;
}

.brand-panel h1 {
  position: relative;
  margin: 40px 0 30px;
  font-size: 30px;
  line-height: 1.4;
  font-weight: 650;
  letter-spacing: .5px;
}

.claims {
  position: relative;
  list-style: none;
  display: grid;
  gap: 18px;
}
.claims li { display: flex; gap: 12px; }
.claims .dot {
  flex: none;
  width: 8px;
  height: 8px;
  margin-top: 7px;
  border-radius: 50%;
  background: #6fd3c1;
  box-shadow: 0 0 0 4px rgba(111, 211, 193, .16);
}
.claims strong { font-size: 14px; font-weight: 600; letter-spacing: .3px; }
.claims p {
  margin-top: 3px;
  font-size: 12.5px;
  line-height: 1.7;
  color: rgba(255, 255, 255, .72);
}

.brand-foot {
  position: relative;
  margin-top: auto;
  padding-top: 28px;
  font-size: 12px;
  letter-spacing: .4px;
  color: rgba(255, 255, 255, .55);
}

/* ---------- 右：表单 ---------- */
.form-panel {
  display: flex;
  flex-direction: column;
  padding: 36px 40px;
}

.tabs {
  display: inline-flex;
  gap: 4px;
  padding: 4px;
  margin-bottom: 26px;
  background: var(--color-surface-2);
  border: 1px solid var(--color-border);
  border-radius: 999px;
  width: fit-content;
}
.tab {
  padding: 7px 18px;
  font-family: inherit;
  font-size: 13.5px;
  color: var(--color-text-muted);
  background: transparent;
  border: none;
  border-radius: 999px;
  cursor: pointer;
  transition: background .16s, color .16s, box-shadow .16s;
}
.tab:hover { color: var(--color-text); }
.tab.active {
  color: var(--color-primary-dark);
  background: var(--color-surface);
  box-shadow: var(--shadow-sm);
  font-weight: 600;
}

.form h2 {
  font-size: 22px;
  font-weight: 650;
  letter-spacing: .3px;
}
.form-sub {
  margin: 6px 0 22px;
  font-size: 13px;
  color: var(--color-text-muted);
}

.field {
  display: block;
  margin-bottom: 14px;
}
.field-label {
  display: flex;
  align-items: baseline;
  gap: 6px;
  margin-bottom: 6px;
  font-size: 12.5px;
  color: var(--color-text-secondary);
}
.field-label em { font-style: normal; color: var(--color-danger); }
.field-label .optional {
  font-size: 11.5px;
  color: var(--color-text-faint);
}

input {
  width: 100%;
  height: 42px;
  padding: 0 12px;
  font-family: inherit;
  font-size: 14px;
  color: var(--color-text);
  background: var(--color-surface-2);
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  outline: none;
  transition: border-color .16s, box-shadow .16s, background .16s;
}
input::placeholder { color: var(--color-text-faint); }
input:focus {
  background: var(--color-surface);
  border-color: var(--color-primary);
  box-shadow: 0 0 0 3px rgba(50, 104, 168, .15);
}
input.invalid { border-color: var(--color-danger); }
input.invalid:focus { box-shadow: 0 0 0 3px rgba(214, 69, 69, .14); }

.input-wrap { position: relative; display: block; }
.input-wrap input { padding-right: 42px; }
.eye {
  position: absolute;
  top: 50%;
  right: 6px;
  transform: translateY(-50%);
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  color: var(--color-text-faint);
  background: none;
  border: none;
  border-radius: 6px;
  cursor: pointer;
}
.eye:hover { color: var(--color-text-secondary); background: var(--color-surface-2); }
.eye svg { width: 17px; height: 17px; }

.field-error {
  display: block;
  margin-top: 5px;
  font-size: 12px;
  color: var(--color-danger);
}

.submit {
  width: 100%;
  height: 44px;
  margin-top: 8px;
  font-family: inherit;
  font-size: 15px;
  font-weight: 600;
  letter-spacing: .5px;
  color: #fff;
  background: linear-gradient(135deg, var(--color-primary-dark), var(--color-primary));
  border: none;
  border-radius: var(--radius-sm);
  cursor: pointer;
  box-shadow: 0 10px 22px -12px rgba(29, 63, 99, .8);
  transition: filter .16s, transform .06s;
}
.submit:hover:not(:disabled) { filter: brightness(1.07); }
.submit:active:not(:disabled) { transform: translateY(1px); }
.submit:disabled { cursor: not-allowed; filter: saturate(.55); opacity: .85; box-shadow: none; }

.hint {
  margin-top: 14px;
  font-size: 12.5px;
  color: var(--color-text-faint);
  text-align: center;
}
.hint code {
  padding: 1px 6px;
  font-family: var(--font-mono);
  font-size: 12px;
  color: var(--color-text-secondary);
  background: var(--color-surface-2);
  border: 1px solid var(--color-border);
  border-radius: 4px;
}

.switch-tip {
  margin-top: 12px;
  font-size: 12.5px;
  color: var(--color-text-muted);
  text-align: center;
}
.link {
  font-family: inherit;
  font-size: inherit;
  color: var(--color-primary);
  background: none;
  border: none;
  cursor: pointer;
  padding: 0;
}
.link:hover { text-decoration: underline; }

.error {
  margin-top: 14px;
  padding: 9px 12px;
  font-size: 13px;
  color: var(--color-danger);
  background: var(--color-danger-bg);
  border: 1px solid var(--color-danger-border);
  border-radius: var(--radius-sm);
  text-align: center;
}

.fade-enter-active, .fade-leave-active { transition: opacity .18s, transform .18s; }
.fade-enter-from { opacity: 0; transform: translateY(6px); }
.fade-leave-to { opacity: 0; transform: translateY(-6px); }

/* ---------- 响应式 ---------- */
@media (max-width: 880px) {
  .login-card { grid-template-columns: 1fr; min-height: 0; }
  .brand-panel { display: none; }
  .form-panel { padding: 30px 24px; }
}

@media (max-width: 480px) {
  .login-page { padding: 16px 12px; }
  .form-panel { padding: 24px 18px; }
  .form h2 { font-size: 20px; }
}
</style>
