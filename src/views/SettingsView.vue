<script setup>
import { ref, computed, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { useUiStore } from '@/stores/ui'
import { getPrompt, savePrompt, resetPrompt } from '@/api/prompt'
import { getMe, updateProfile, changePassword, deactivate } from '@/api/user'

const router = useRouter()
const authStore = useAuthStore()
const ui = useUiStore()

// ==================== 抽取 Prompt ====================
const loading = ref(false)
const saving = ref(false)
const content = ref('')
const defaultContent = ref('')
const customized = ref(false)
const updatedAt = ref(null)
const message = ref('')
const messageType = ref('')   // ok | error

const charCount = computed(() => content.value.length)
// 上次保存/加载时的内容：用来判断有没有改动，没改动就不让点保存
const savedContent = ref('')
const dirty = computed(() => content.value.trim() !== (savedContent.value || '').trim())

// 保存前先做和后端一致的检查，避免白跑一次请求
const tooShort = computed(() => content.value.trim().length > 0 && content.value.trim().length < 20)
const canSave = computed(() => !saving.value && content.value.trim().length >= 20 && dirty.value)

function flash(msg, type = 'ok') {
  message.value = msg
  messageType.value = type
}

async function load() {
  loading.value = true
  try {
    const data = await getPrompt()
    content.value = data.content || ''
    savedContent.value = data.content || ''
    defaultContent.value = data.defaultContent || ''
    customized.value = !!data.customized
    updatedAt.value = data.updatedAt || null
    message.value = ''
  } catch (e) {
    flash('加载失败：' + (e.message || '未知错误'), 'error')
  } finally {
    loading.value = false
  }
}

async function handleSave() {
  saving.value = true
  try {
    const data = await savePrompt(content.value)
    content.value = data.content
    savedContent.value = data.content
    customized.value = !!data.customized
    updatedAt.value = data.updatedAt || null
    flash('已保存。下一次解析笔记时生效（已解析过的笔记需要重新解析才会用新 Prompt）。')
    ui.toast('抽取 Prompt 已保存', 'success')
  } catch (e) {
    flash('保存失败：' + (e.message || '未知错误'), 'error')
  } finally {
    saving.value = false
  }
}

async function handleReset() {
  const ok = await ui.confirm({
    title: '恢复默认 Prompt',
    message: '恢复默认会丢掉你自定义的 Prompt，确定吗？',
    confirmText: '恢复默认',
    danger: true
  })
  if (!ok) return

  saving.value = true
  try {
    const data = await resetPrompt()
    content.value = data.content
    savedContent.value = data.content
    customized.value = !!data.customized
    updatedAt.value = null
    flash('已恢复内置默认 Prompt。')
    ui.toast('已恢复内置默认 Prompt', 'success')
  } catch (e) {
    flash('恢复失败：' + (e.message || '未知错误'), 'error')
  } finally {
    saving.value = false
  }
}

function fillDefault() {
  content.value = defaultContent.value
  flash('已填入默认值，点「保存」后生效。')
}

// ==================== 个人资料 ====================
const profile = ref(null)
const email = ref('')
const avatarUrl = ref('')
const profileSaving = ref(false)

async function loadProfile() {
  try {
    const data = await getMe()
    profile.value = data
    email.value = data.email || ''
    avatarUrl.value = data.avatarUrl || ''
  } catch (e) {
    ui.toast('资料加载失败：' + (e.message || '未知错误'), 'error', 5000)
  }
}

async function handleSaveProfile() {
  profileSaving.value = true
  try {
    const data = await updateProfile(email.value, avatarUrl.value)
    profile.value = data
    email.value = data.email || ''
    avatarUrl.value = data.avatarUrl || ''
    ui.toast('资料已保存', 'success')
  } catch (e) {
    ui.toast('保存失败：' + (e.message || '未知错误'), 'error', 5000)
  } finally {
    profileSaving.value = false
  }
}

// ==================== 修改密码 ====================
const oldPassword = ref('')
const newPassword = ref('')
const confirmPassword = ref('')
const pwdSaving = ref(false)
const pwdMsg = ref('')
const pwdOk = ref(false)

const pwdReady = computed(() =>
  oldPassword.value && newPassword.value.length >= 6 && newPassword.value === confirmPassword.value)

async function handleChangePassword() {
  if (newPassword.value !== confirmPassword.value) {
    pwdOk.value = false
    pwdMsg.value = '两次输入的新密码不一致'
    return
  }
  pwdSaving.value = true
  pwdMsg.value = ''
  try {
    await changePassword(oldPassword.value, newPassword.value)
    oldPassword.value = ''
    newPassword.value = ''
    confirmPassword.value = ''
    pwdOk.value = true
    pwdMsg.value = '密码已修改，下次登录请用新密码'
    ui.toast('密码已修改', 'success')
  } catch (e) {
    pwdOk.value = false
    pwdMsg.value = '修改失败：' + (e.message || '未知错误')
  } finally {
    pwdSaving.value = false
  }
}

// ==================== 注销 ====================
const deactivating = ref(false)

async function handleDeactivate() {
  const ok = await ui.confirm({
    title: '注销账号',
    message: '注销后账号无法登录，笔记、图谱与问答历史会保留在库中。确定注销吗？请输入用户名确认。',
    requireText: authStore.username,
    confirmText: '注销账号',
    danger: true
  })
  if (!ok) return

  deactivating.value = true
  try {
    await deactivate()
    ui.toast('账号已注销', 'success', 4000)
    authStore.logout()
    router.push('/login')
  } catch (e) {
    ui.toast('注销失败：' + (e.message || '未知错误'), 'error', 5000)
  } finally {
    deactivating.value = false
  }
}

onMounted(() => {
  load()
  loadProfile()
})
</script>

<template>
  <div class="settings-page">
    <div class="page-bar">
      <h2>设置</h2>
      <span class="sub">个人资料 / 账号安全 / 抽取 Prompt</span>
    </div>

    <div class="settings-body">
      <!-- 个人资料 -->
      <section class="card">
        <div class="card-head">
          <h3>个人资料</h3>
          <span v-if="profile?.createdAt" class="meta">加入时间：{{ profile.createdAt }}</span>
        </div>

        <div class="form-row">
          <label for="set-username">用户名</label>
          <input id="set-username" :value="profile ? profile.username : ''" disabled />
          <span class="hint-inline">登录标识，不可修改</span>
        </div>
        <div class="form-row">
          <label for="set-email">邮箱</label>
          <input id="set-email" v-model="email" placeholder="可选，用于展示" />
        </div>
        <div class="form-row">
          <label for="set-avatar">头像地址</label>
          <input id="set-avatar" v-model="avatarUrl" placeholder="可选，http(s) 链接" />
        </div>
        <div class="form-actions">
          <button class="btn primary" :disabled="profileSaving" @click="handleSaveProfile">
            {{ profileSaving ? '保存中...' : '保存资料' }}
          </button>
        </div>
      </section>

      <!-- 修改密码 -->
      <section class="card">
        <div class="card-head"><h3>修改密码</h3></div>
        <p v-if="pwdMsg" class="tip" :class="pwdOk ? 'ok' : 'error'">{{ pwdMsg }}</p>

        <div class="form-row">
          <label for="set-old-pwd">原密码</label>
          <input id="set-old-pwd" v-model="oldPassword" type="password" autocomplete="current-password" />
        </div>
        <div class="form-row">
          <label for="set-new-pwd">新密码</label>
          <input
            id="set-new-pwd"
            v-model="newPassword"
            type="password"
            autocomplete="new-password"
            placeholder="6—32 个字符"
          />
        </div>
        <div class="form-row">
          <label for="set-confirm-pwd">确认新密码</label>
          <input id="set-confirm-pwd" v-model="confirmPassword" type="password" autocomplete="new-password" />
        </div>
        <div class="form-actions">
          <button class="btn primary" :disabled="!pwdReady || pwdSaving" @click="handleChangePassword">
            {{ pwdSaving ? '提交中...' : '修改密码' }}
          </button>
          <span class="hint-inline">改完请记住新密码，本系统不支持找回</span>
        </div>
      </section>

      <!-- 抽取 Prompt -->
      <section class="card">
        <div class="card-head">
          <h3>抽取 Prompt</h3>
          <span class="badge" :class="{ custom: customized }">
            {{ customized ? '自定义' : '内置默认' }}
          </span>
          <span v-if="updatedAt" class="meta">最近修改：{{ updatedAt }}</span>
        </div>

        <p class="hint">
          这段文字会作为 system prompt 拼在笔记正文前面发给大模型。
          改它可以调整抽取的实体类型、命名规范、关系种类和数量范围；
          <b>输出必须是 <code>{"nodes": [...], "edges": [...]}</code> 这个 JSON 结构</b>，
          否则解析会失败（失败会自动重试 3 次，再不行降级为规则抽取）。
        </p>

        <p v-if="message" class="tip" :class="messageType">{{ message }}</p>
        <p v-if="loading" class="tip">加载中...</p>

        <textarea
          v-model="content"
          class="editor"
          spellcheck="false"
          aria-label="抽取 Prompt"
          placeholder="这里写抽取用的 system prompt..."
        ></textarea>

        <div class="editor-foot">
          <span class="count" :class="{ warn: tooShort || charCount > 4000 }">
            {{ charCount }} 字符（20—4000）
          </span>
          <span v-if="tooShort" class="count warn">太短了，至少 20 个字符</span>
          <span class="spacer"></span>
          <button class="btn primary" :disabled="!canSave" @click="handleSave">
            {{ saving ? '保存中...' : '保存' }}
          </button>
          <button class="btn" :disabled="saving" @click="fillDefault">填入默认值</button>
          <button class="btn danger" :disabled="saving || !customized" @click="handleReset">恢复默认</button>
        </div>

        <details class="default-box">
          <summary>查看内置默认 Prompt</summary>
          <pre>{{ defaultContent }}</pre>
        </details>
      </section>

      <!-- 危险操作 -->
      <section class="card danger-zone">
        <div class="card-head"><h3>注销账号</h3></div>
        <p class="hint">
          注销是逻辑删除：账号无法再登录，但你的笔记、图谱与问答历史会保留在数据库中，方便误操作后人工恢复。
          注销后当前页面的登录状态会在下一次请求时失效。
        </p>
        <div class="form-actions">
          <button class="btn danger" :disabled="deactivating" @click="handleDeactivate">
            {{ deactivating ? '处理中...' : '注销我的账号' }}
          </button>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.settings-page {
  display: flex;
  flex-direction: column;
  min-height: 100%;
  background: var(--color-bg);
}
.settings-body {
  width: 100%;
  max-width: 1040px;
  margin: 0 auto;
  padding: 22px 24px 64px;
  box-sizing: border-box;
}

.meta { font-size: 12px; color: var(--color-text-muted); }

.tip.ok { background: var(--color-success-bg); color: var(--color-success); }
/* 卡片内的提示条收窄，避免占满整行显得突兀 */
.card .tip { padding: 8px 12px; border-radius: var(--radius-sm); }

.card {
  margin-top: 16px;
  padding: 20px 22px;
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: 16px;
  box-shadow: var(--shadow-sm);
}
.card:first-child { margin-top: 0; }
.danger-zone { border-color: var(--color-danger-border); }
.card-head {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 16px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--color-border);
}
.card-head h3 { margin: 0; font-size: 16px; font-weight: 650; }
.badge { padding: 1px 8px; border-radius: 10px; font-size: 12px; background: #eef2f6; color: #5b6b7c; }
.badge.custom { background: #fff4e5; color: #a8621b; }
.hint { margin: 6px 0 12px; font-size: 12.5px; line-height: 1.7; color: var(--color-text-secondary); }
.hint code { padding: 1px 4px; border-radius: 4px; background: #f4f6f8; }

.form-row { display: flex; align-items: center; gap: 12px; margin-bottom: 10px; }
.form-row label { flex: none; width: 84px; font-size: 13px; color: #475467; }
.form-row input {
  flex: 1;
  min-width: 0;
  height: 36px;
  padding: 0 12px;
  font-size: 13.5px;
  color: var(--color-text);
  background: var(--color-surface-2);
  border: 1px solid var(--color-border-strong);
  border-radius: 8px;
  transition: border-color .15s ease, box-shadow .15s ease, background .15s ease;
}
.form-row input:disabled { background: #f7f8fa; color: #98a2b3; }
.form-row input:focus {
  outline: none;
  background: var(--color-surface);
  border-color: var(--color-primary);
  box-shadow: 0 0 0 3px rgba(50, 104, 168, .14);
}
.hint-inline { font-size: 12px; color: #98a2b3; }
.form-actions { display: flex; align-items: center; gap: 10px; margin-top: 6px; }

.editor {
  width: 100%;
  min-height: 320px;
  max-height: 420px;
  padding: 14px 16px;
  resize: vertical;
  box-sizing: border-box;
  font-family: var(--font-mono);
  font-size: 12.5px;
  line-height: 1.75;
  white-space: pre-wrap;
  color: #26313c;
  background: var(--color-surface-2);
  border: 1px solid var(--color-border-strong);
  border-radius: 10px;
  overflow-y: auto;
}
.editor:focus {
  outline: none;
  border-color: #7fa7d8;
  box-shadow: 0 0 0 3px rgba(127, 167, 216, 0.15);
}

.editor-foot { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin-top: 10px; }
.editor-foot .spacer { flex: 1; }
.count { font-size: 12px; color: #98a2b3; }
.count.warn { color: var(--color-danger); }

.default-box { margin-top: 14px; font-size: 12.5px; color: var(--color-text-secondary); }
.default-box summary { cursor: pointer; }
.default-box pre {
  margin-top: 8px;
  padding: 12px;
  white-space: pre-wrap;
  line-height: 1.7;
  color: #475467;
  background: #f8f9fb;
  border: 1px solid #eef0f3;
  border-radius: var(--radius-md);
}

@media (max-width: 720px) {
  .settings-body { padding: 12px 12px 40px; }
  .form-row { flex-direction: column; align-items: stretch; gap: 6px; }
  .form-row label { width: auto; }
  .form-actions { flex-wrap: wrap; }
  .editor { min-height: 240px; }
  .editor-foot .spacer { display: none; }
}
</style>
