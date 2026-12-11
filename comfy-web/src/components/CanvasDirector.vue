<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { ElButton, ElOption, ElSelect, ElMessage } from 'element-plus'
import { ArrowUp, Play, Sparkles, X } from '@lucide/vue'
import { authFetch } from '../api/apiService'
import { getLanguageModels, type LanguageModel } from '../api/workflow'
import type { CanvasReference } from '../services/canvasGraph'
import MediaReferenceInput from './mediaReferenceInput.vue'

const props = defineProps<{ canvasId: number; node: { id: string; label: string }; references: CanvasReference[] }>()
const emit = defineEmits<{ close: []; captures: [files: File[]] }>()
const frame = ref<HTMLIFrameElement>()
const transcript = ref<HTMLElement>()
const prompt = ref('')
const models = ref<LanguageModel[]>([])
const modelId = ref<number>()
const modelError = ref('')
const ready = ref(false)
const busy = ref(false)
const hasPreview = ref(false)
const error = ref('')
const messages = ref<{ role: 'user' | 'assistant'; text: string }[]>([])
const references = computed(() => props.references.filter(item => item.url))
const theme = getComputedStyle(document.documentElement).colorScheme === 'light' ? 'light' : 'dark'
const frameUrl = `/director/index.html?canvas=1&theme=${theme}&instanceId=${encodeURIComponent(`canvas-${props.canvasId}-${props.node.id}`)}`
let requestNumber = 0
let controller: AbortController | undefined
const pending = new Map<string, { resolve: (data: unknown) => void; reject: (error: Error) => void }>()

function command(action: string, options: Record<string, unknown> = {}) {
  const target = frame.value?.contentWindow
  if (!target || !ready.value) return Promise.reject(new Error('导演台仍在加载'))
  return new Promise<unknown>((resolve, reject) => {
    const id = String(++requestNumber)
    const timer = setTimeout(() => {
      pending.delete(id)
      reject(new Error('导演台未响应，请重新打开节点'))
    }, 6000)
    pending.set(id, {
      resolve: data => { clearTimeout(timer); resolve(data) },
      reject: error => { clearTimeout(timer); reject(error) },
    })
    target.postMessage({ type: 'storyai:canvas-director-command', payload: { id, action, ...options } }, window.location.origin)
  })
}

async function handleMessage(event: MessageEvent) {
  if (event.source !== frame.value?.contentWindow || event.origin !== window.location.origin) return
  const { type, payload } = event.data ?? {}
  if (type === 'storyai:director-desk-ready') ready.value = true
  if (type === 'storyai:director-desk-close') emit('close')
  if (type === 'storyai:canvas-director-response') {
    const request = pending.get(payload?.id)
    if (!request) return
    pending.delete(payload.id)
    if (payload.error) request.reject(new Error(payload.error))
    else request.resolve(payload.data)
  }
  if (type === 'storyai:director-desk-captures-sent' && Array.isArray(payload?.captures)) {
    try {
      const files = await Promise.all(payload.captures.map(async (capture: { dataUrl?: string; fileName?: string }) => {
        if (!capture.dataUrl || !/^data:(image|video)\//.test(capture.dataUrl)) throw new Error('截图或视频数据无效')
        const blob = await (await fetch(capture.dataUrl)).blob()
        return new File([blob], capture.fileName || 'capture.png', { type: blob.type })
      }))
      if (frame.value && files.length) emit('captures', files)
    } catch (err) { ElMessage.error(err instanceof Error ? err.message : '读取截图失败') }
  }
}

async function loadModels() {
  modelError.value = ''
  try {
    models.value = await getLanguageModels()
    modelId.value = models.value[0]?.id
    if (!models.value.length) modelError.value = '暂无语言模型，请在模型管理中添加。'
  } catch { modelError.value = '模型列表加载失败。' }
}

async function scrollTranscript() {
  await nextTick()
  if (transcript.value) transcript.value.scrollTop = transcript.value.scrollHeight
}

async function submit() {
  const text = prompt.value.trim()
  if (!text || busy.value || !modelId.value || !ready.value) return
  const assetMentions: Record<number, string> = {}
  error.value = ''
  for (const token of text.match(/@(?:图片|视频)[1-9]\d*/g) ?? []) {
    const asset = references.value.find(item => item.mention === token)
    if (!asset) { error.value = `素材 ${token} 已不可用，请重新引用`; return }
    assetMentions[asset.id] = token
  }
  if (Object.keys(assetMentions).length > 10) { error.value = '每条消息最多引用 10 个素材'; return }
  busy.value = true
  controller = new AbortController()
  const signal = controller.signal
  messages.value.push({ role: 'user', text })
  prompt.value = ''
  void scrollTranscript()
  try {
    const context = await command('read') as { revision: string }
    const response = await authFetch('/api/api-proxy/workflow/director/scene', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal,
      body: JSON.stringify({ canvas_id: props.canvasId, model_id: modelId.value, message: text, context, asset_mentions: assetMentions }),
    })
    const result = await response.json()
    if (!response.ok) throw new Error(typeof result.detail === 'string' ? result.detail : '场景生成失败，请重试')
    if (signal.aborted) return
    if (result.operations.length) await command('apply', { revision: context.revision, operations: result.operations })
    if (result.operations.some((op: { action: string; keyframes?: unknown[] }) => op.action === 'camera' && op.keyframes?.length)) hasPreview.value = true
    messages.value.push({ role: 'assistant', text: result.reply })
  } catch (err) {
    if (signal.aborted) return
    messages.value.pop()
    prompt.value = text
    error.value = err instanceof Error ? err.message : '场景生成失败，请重试'
  } finally {
    busy.value = false
    void scrollTranscript()
  }
}

async function playPreview() {
  error.value = ''
  try { await command('preview') }
  catch (err) { error.value = err instanceof Error ? err.message : '预演播放失败' }
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault()
    void submit()
  }
}

onMounted(() => {
  window.addEventListener('message', handleMessage)
  void loadModels()
})
onBeforeUnmount(() => {
  window.removeEventListener('message', handleMessage)
  controller?.abort()
  for (const request of pending.values()) request.reject(new Error('导演台已关闭'))
  pending.clear()
})
</script>

<template>
  <Teleport to="body">
    <div class="director-workspace" role="dialog" aria-modal="true" :aria-label="node.label">
      <iframe ref="frame" class="director-viewport" :src="frameUrl" title="3D 场景编辑器" allow="fullscreen" />
      <aside class="director-assistant" aria-labelledby="director-assistant-title">
        <header class="assistant-header">
          <Sparkles :size="17" aria-hidden="true" />
          <h2 id="director-assistant-title">AI 场景助手</h2>
          <ElButton v-if="hasPreview" text size="small" :disabled="busy" @click="playPreview"><Play :size="14" aria-hidden="true" /> 播放预演</ElButton>
          <ElButton text aria-label="返回画布" title="返回画布" @click="emit('close')"><X :size="18" /></ElButton>
        </header>
        <div ref="transcript" class="assistant-transcript" role="log" aria-live="polite">
          <div v-if="!messages.length" class="assistant-suggestion">
            <span>试试这个场景</span>
            <button type="button" @click="prompt = '搭一个傍晚的街角餐厅。用内置人偶预演 28 秒一镜到底：男主在轿车旁起身，走过迎面行人和排队顾客，穿过餐厅入口，在靠窗桌边坐定。给男主、三组行人和相机写入时间轴。相机从车旁跟拍，进门后绕到左前方以半身中景结束。'">
              预演男主穿过街口到餐厅入座
            </button>
          </div>
          <p v-for="(message, index) in messages" :key="index" class="assistant-message" :class="message.role">{{ message.text }}</p>
          <p v-if="busy" class="assistant-progress" role="status">正在安排场景…</p>
        </div>
        <form class="assistant-composer" @submit.prevent="submit">
          <p v-if="error" class="assistant-error" role="alert">{{ error }}</p>
          <div v-if="modelError" class="assistant-error" role="status">{{ modelError }} <ElButton text size="small" @click="loadModels">刷新</ElButton></div>
          <MediaReferenceInput v-model="prompt" :items="references" :rows="4" :show-references="false" :disabled="busy"
            placeholder="描述布景或机位，输入 @ 引用画布素材" @keydown="onKeydown" />
          <div class="assistant-toolbar">
            <ElSelect v-model="modelId" aria-label="场景生成模型" size="small" :teleported="false" :disabled="busy || !models.length" placeholder="选择语言模型">
              <ElOption v-for="model in models" :key="model.id" :value="model.id" :label="model.name" />
            </ElSelect>
            <ElButton type="primary" native-type="submit" :loading="busy" :disabled="!ready || !modelId || !prompt.trim()" aria-label="生成场景" title="生成场景">
              <ArrowUp :size="16" aria-hidden="true" />
            </ElButton>
          </div>
        </form>
      </aside>
    </div>
  </Teleport>
</template>

<style scoped>
.director-workspace { position: fixed; inset: 0; z-index: 9999; display: grid; grid-template-columns: minmax(0, 1fr) minmax(290px, 24%); background: var(--color-bg); }
.director-viewport { display: block; width: 100%; height: 100%; min-width: 0; min-height: 0; border: 0; }
.director-assistant { min-width: 0; min-height: 0; display: grid; grid-template-rows: auto minmax(0, 1fr) auto; background: var(--color-surface-base); border-left: 1px solid var(--color-border); color: var(--color-text); }
.assistant-header { display: flex; align-items: center; gap: 9px; min-height: 52px; padding: 0 12px 0 15px; border-bottom: 1px solid var(--color-border); }
.assistant-header h2 { flex: 1; margin: 0; font-size: 14px; font-weight: 650; }
.assistant-transcript { overflow: auto; padding: 18px 14px; display: flex; flex-direction: column; gap: 13px; }
.assistant-suggestion { display: grid; gap: 8px; color: var(--color-muted); font-size: 12px; }
.assistant-suggestion button { padding: 9px; border: 1px solid var(--color-border); border-radius: 6px; color: var(--color-text); text-align: left; cursor: pointer; }
.assistant-suggestion button:hover { background: var(--color-surface-soft); }
.assistant-message { max-width: 92%; white-space: pre-wrap; overflow-wrap: anywhere; font-size: 13px; line-height: 1.55; }
.assistant-message.user { align-self: flex-end; padding: 8px 10px; border-radius: 6px; background: var(--color-surface-soft); }
.assistant-progress { font-size: 12px; color: var(--color-muted); }
.assistant-composer { display: grid; gap: 8px; padding: 12px; border-top: 1px solid var(--color-border); }
.assistant-toolbar { display: flex; align-items: center; gap: 8px; }
.assistant-toolbar .el-select { min-width: 0; flex: 1; }
.assistant-error { color: rgb(var(--color-danger-rgb)); font-size: 12px; overflow-wrap: anywhere; }
@media (max-width: 850px) {
  .director-workspace { grid-template-columns: minmax(0, 1fr); grid-template-rows: minmax(0, 1fr) minmax(230px, 38%); }
  .director-assistant { border-left: 0; border-top: 1px solid var(--color-border); }
  .assistant-header { min-height: 40px; }
  .assistant-composer { padding: 8px 12px; }
  .assistant-composer :deep(textarea) { height: 54px; }
}
</style>
