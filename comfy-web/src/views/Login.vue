<script setup lang="ts">
import { ref } from 'vue'
import { useRouter } from 'vue-router'
import { ElInput, ElMessage } from 'element-plus'
import { User, Lock } from '@element-plus/icons-vue'
import { Sparkle } from '@lucide/vue'
import RibbonBackground from '../components/RibbonBackground.vue'

const router = useRouter()

const username = ref('')
const password = ref('')
const loading = ref(false)

async function handleLogin() {
  if (!username.value.trim()) {
    ElMessage.error('请输入用户名')
    return
  }
  if (!password.value.trim()) {
    ElMessage.error('请输入密码')
    return
  }

  loading.value = true
  try {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: username.value.trim(),
        password: password.value.trim(),
      }),
    })

    if (!res.ok) {
      const text = await res.text()
      throw new Error(text || '登录失败')
    }

    const data = await res.json()

    // 保存 token 和用户信息
    localStorage.setItem('token', data.token)
    localStorage.setItem('user', JSON.stringify(data.user))

    ElMessage.success('登录成功')
    router.push('/')
  } catch (e: any) {
    ElMessage.error(e.message || '登录失败')
  } finally {
    loading.value = false
  }
}

function handleKeydown(e: KeyboardEvent) {
  if (e.key === 'Enter') {
    handleLogin()
  }
}
</script>

<template>
  <div class="login-page studio-backdrop">
    <RibbonBackground />
    <div class="login-card">
      <div class="brand"><Sparkle :size="23" fill="currentColor" />若晴AI</div>
      <h1>登录若晴创作空间</h1>
      <div class="form">
        <div class="field">
          <label class="label">用户名</label>
          <ElInput
            v-model="username"
            placeholder="请输入用户名"
            size="large"
            :prefix-icon="User"
            @keydown="handleKeydown"
          />
        </div>

        <div class="field">
          <label class="label">密码</label>
          <ElInput
            v-model="password"
            type="password"
            placeholder="请输入密码"
            size="large"
            :prefix-icon="Lock"
            show-password
            @keydown="handleKeydown"
          />
        </div>

        <el-button
          class="login-btn"
          :loading="loading"
          @click="handleLogin"
        >
          {{ loading ? '登录中...' : '登录' }}
        </el-button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.login-page {
  display: grid;
  place-items: center;
  min-height: 100dvh;
  padding: 18px;
}
.login-card {
  width: min(100%, 400px);
  padding: 36px 30px;
  background: rgba(var(--color-surface-rgb), 0.8);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);
}
.brand { display: flex; align-items: center; justify-content: center; gap: 8px; color: var(--color-white); font-size: 21px; font-weight: 700; }
.brand svg { color: var(--color-info); }
h1 { margin: 20px 0 30px; text-align: center; font-size: 22px; font-weight: 600; }
.form, .field { display: grid; gap: 18px; }
.field { gap: 8px; }
.label { color: var(--color-muted); font-size: 13px; }
.field :deep(.el-input__wrapper.is-focus) { border-color: var(--color-border-strong) !important; }
.login-btn {
  height: 42px;
  margin-top: 12px;
  border: 0;
  border-radius: 22px;
  background: var(--color-highlight);
  color: var(--color-bg);
  font-weight: 600;
}
.login-btn:hover { background: var(--color-white); }
</style>
