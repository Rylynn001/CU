<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ElButton, ElConfigProvider, ElMessage } from 'element-plus'
import { AtSign, CarFront, Coffee, Dog, FolderClosed, Headphones, LoaderCircle, Mountain, Play, Rocket, Sparkles, Square, Swords, TrainFront, X } from '@lucide/vue'
import { PromptInputButton, PromptInputSubmit } from '@/components/ai-elements/prompt-input'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { authFetch } from '../api/apiService'
import { directorStorage } from '../services/directorScene'
import { getLanguageModels, type ChatAsset, type LanguageModel } from '../api/workflow'
import type { Asset } from '../composables/useAssetLibrary'
import { chatReferences, remapMentions, toChatAsset } from '../services/chatDraft'
import { generateUUID } from '../utils/uuid'
import type { CanvasReference } from '../services/canvasGraph'
import AssetPicker from './AssetPicker.vue'
import MediaReferenceInput from './mediaReferenceInput.vue'

const props = defineProps<{ canvasId: number; node: { id: string; label: string }; references: CanvasReference[] }>()
const emit = defineEmits<{ close: []; captures: [files: File[]] }>()
const frame = ref<HTMLIFrameElement>()
const transcript = ref<HTMLElement>()
const promptInput = ref<InstanceType<typeof MediaReferenceInput>>()
const prompt = ref('')
const sceneExamples = [
  {
    icon: Dog, title: '街边遛狗', shot: '侧面跟拍，人和小狗并肩走', seconds: 8,
    prompt: '一个穿橙色外套的人牵小狗沿人行道走，牵引绳连接手和项圈并自然下垂。柔和侧光，干净的定格黏土风格。低机位从侧前方跟拍，人物约占画面高度七成，狗爪和鞋底全程入画，前方留出行走空间。背景疏落布置店铺、条纹遮阳棚、树和长椅，避开人物轮廓。',
  },
  {
    icon: Coffee, title: '咖啡馆重逢', shot: '双人对话，过肩正反打', seconds: 10,
    prompt: '午后的咖啡馆里，两位老友隔着窗边小圆桌相对而坐，一人放下杯子，另一人微笑点头。先用双人中景交代位置，再切两个过肩镜头，保持视线衔接，机位不要越轴。',
  },
  {
    icon: CarFront, title: '霓虹夜驾', shot: '低机位追车，从车尾移到车侧', seconds: 8,
    prompt: '一辆银色跑车驶过夜晚的城市高架，蓝紫色灯带沿护栏延伸，路面微微反光。相机从车尾左后方贴近路面跟拍，逐渐加速到车身左侧，车轮随车速转动。',
  },
  {
    icon: Mountain, title: '雪山日出', shot: '越过山脊，俯瞰整片山谷', seconds: 12,
    prompt: '搭建层层雪峰、松林和一座山间木屋，朝阳照亮远处的山尖。镜头贴着积雪缓慢上升，越过近处山脊后向下俯拍，让木屋、河流和整片山谷依次进入画面。',
  },
  {
    icon: Headphones, title: '耳机广告', shot: '半圈环绕，从耳罩特写拉远', seconds: 6,
    prompt: '在深灰色摄影棚里，一副米白色头戴耳机立在圆形展台上。用柔和侧光区分皮革耳垫和金属支架。镜头从耳罩特写开始，绕展台半圈并拉远，最后停在完整产品的正面。',
  },
  {
    icon: Swords, title: '竹林对决', shot: '横移穿过竹林，切近景交锋', seconds: 8,
    prompt: '清晨薄雾中的竹林空地上，两名剑客一黑一白，相距三米。镜头从前景竹子后横移，露出两人的对峙全景。白衣剑客踏步出剑，黑衣剑客抬剑格挡，切到双剑相交的近景。',
  },
  {
    icon: TrainFront, title: '站台送别', shot: '隔窗跟拍，让送行人渐渐远去', seconds: 10,
    prompt: '黄昏的火车站台有长椅、时钟和暖黄色路灯。一个背红色书包的人站在安全线后挥手。相机固定在缓慢驶离的列车内，透过窗框向后看，站台立柱依次掠过，挥手的人逐渐远去。',
  },
  {
    icon: Rocket, title: '火箭升空', shot: '从发射台仰拍，跟随火箭上升', seconds: 9,
    prompt: '在海边发射场搭建白色火箭、红色发射塔和支撑架。先用低机位广角交代发射台，点火后喷口亮起，烟团向两侧扩散。火箭垂直加速升空，镜头向上摇，始终让火箭保持在画面中央。',
  },
]
const models = ref<LanguageModel[]>([])
const modelId = ref<number>()
const modelError = ref('')
const ready = ref(false)
const busy = ref(false)
const stopping = ref(false)
const progress = ref('')
const review = ref(true)
const hasPreview = ref(false)
const error = ref('')
const messages = ref<{ role: 'user' | 'assistant'; text: string }[]>([])
const pickerOpen = ref(false)
const libraryAssets = ref<ChatAsset[]>([])
const references = computed(() => chatReferences(libraryAssets.value, props.references.filter(item => item.url)))

// 画布新增素材时，保持提示词中的编号指向原来的资产。
watch(references, (after, before) => {
  if (prompt.value) prompt.value = remapMentions(prompt.value, before, after)
})

function addAssets(assets: Asset[]) {
  for (const asset of assets) {
    if (!libraryAssets.value.some(item => item.id === asset.id)) libraryAssets.value.push(toChatAsset(asset))
  }
  const items = assets.map(asset => references.value.find(item => item.id === asset.id)!)
  void promptInput.value?.insert(items)
}

const theme = getComputedStyle(document.documentElement).colorScheme === 'light' ? 'light' : 'dark'
const frameUrl = `/director/index.html?canvas=1&sync=1&theme=${theme}&instanceId=${encodeURIComponent(`canvas-${props.canvasId}-${props.node.id}`)}`
const storage = directorStorage(props.canvasId, props.node.id, command)
const syncError = ref('')
const saving = ref(false)
const closing = ref(false)
let initializing = false
let dirty = false
let saveTimer: ReturnType<typeof setTimeout>
let currentSave: Promise<void> | undefined
let requestNumber = 0
let controller: AbortController | undefined
const pending = new Map<string, { resolve: (data: unknown) => void; reject: (error: Error) => void }>()

function command(action: string, options: Record<string, unknown> = {}) {
  const target = frame.value?.contentWindow
  if (!target) return Promise.reject(new Error('导演台仍在加载'))
  return new Promise<unknown>((resolve, reject) => {
    const id = String(++requestNumber)
    const timer = setTimeout(() => {
      pending.delete(id)
      reject(new Error('导演台未响应，请重新打开节点'))
    }, action === 'scene_capture' || action === 'scene_control' ? 180000 : 20000)
    pending.set(id, {
      resolve: data => { clearTimeout(timer); resolve(data) },
      reject: error => { clearTimeout(timer); reject(error) },
    })
    target.postMessage({ type: 'storyai:canvas-director-command', payload: { id, action, ...options } }, window.location.origin)
  })
}

async function initialize() {
  if (initializing || ready.value) return
  initializing = true
  syncError.value = ''
  try {
    const { turns, dirty: restored, staleDraft } = await storage.load()
    messages.value = turns.flatMap(turn => [
      { role: 'user' as const, text: turn.question },
      { role: 'assistant' as const, text: turn.reply },
    ])
    const scene = await readScene()
    hasPreview.value = scene.cameras.some(c => c.id === scene.active_camera_id && c.keyframes?.length)
    ready.value = true
    if (staleDraft) ElMessage.warning('服务器已有更新，已打开服务器版本，未自动应用旧草稿。')
    if (restored) scheduleSave(0)
    void scrollTranscript()
  } catch (err) {
    syncError.value = err instanceof Error ? err.message : '场景加载失败'
  } finally { initializing = false }
}

function scheduleSave(delay = 700) {
  dirty = true
  clearTimeout(saveTimer)
  saveTimer = setTimeout(() => { void flush() }, delay)
}

async function flush() {
  clearTimeout(saveTimer)
  if (currentSave) return currentSave
  if (!ready.value || !dirty) return
  saving.value = true
  syncError.value = ''
  currentSave = (async () => {
    try {
      while (dirty) {
        dirty = false
        await storage.save()
      }
    } catch (err) {
      dirty = true
      syncError.value = err instanceof Error ? err.message : '场景保存失败'
      try { storage.keepDraft() }
      catch (draftError) { syncError.value += String(draftError) }
    } finally {
      saving.value = false
      currentSave = undefined
    }
  })()
  await currentSave
}

async function backupAndClose() {
  if (busy.value || closing.value) return
  closing.value = true
  await flush()
  if (!dirty || storage.downloadBackup()) emit('close')
  closing.value = false
}

async function close() {
  if (busy.value || closing.value) return
  closing.value = true
  await flush()
  if (!dirty) emit('close')
  closing.value = false
}

function beforeUnload(event: BeforeUnloadEvent) {
  if (busy.value || dirty || saving.value) { event.preventDefault(); event.returnValue = '' }
}
defineExpose({
  async saveBeforeLeave() {
    if (busy.value) return false
    await flush()
    return !busy.value && !dirty
  },
})

async function handleMessage(event: MessageEvent) {
  if (event.source !== frame.value?.contentWindow || event.origin !== window.location.origin) return
  const { type, payload } = event.data ?? {}
  if (type === 'storyai:director-desk-ready') void initialize()
  if (type === 'storyai:director-project-changed' && ready.value) scheduleSave()
  if (type === 'storyai:director-desk-close') void close()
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
    if (!models.value.length) modelError.value = '暂无可用语言模型。'
  } catch { modelError.value = '模型列表加载失败。' }
}

async function scrollTranscript() {
  await nextTick()
  if (transcript.value) transcript.value.scrollTop = transcript.value.scrollHeight
}

type SceneState = { revision: string; active_camera_id?: string; cameras: { id: string; keyframes?: unknown[] }[] }
type SceneResult = { reply: string; operations: { action: string }[] }

function readScene() {
  return command('scene_read') as Promise<SceneState>
}

function stopGeneration() {
  stopping.value = true
  controller?.abort()
}

async function submit() {
  const text = prompt.value.trim()
  if (!text || busy.value || closing.value || !modelId.value || !ready.value) return
  const assetMentions: Record<number, string> = {}
  error.value = ''
  for (const token of text.match(/@(?:图片|视频)[1-9]\d*/g) ?? []) {
    const asset = references.value.find(item => item.mention === token)
    if (!asset) { error.value = `素材 ${token} 已不可用，请重新引用`; return }
    assetMentions[asset.id] = token
  }
  if (Object.keys(assetMentions).length > 10) { error.value = '每条消息最多引用 10 个素材'; return }
  busy.value = true
  progress.value = '正在搭建场景…'
  controller = new AbortController()
  const signal = controller.signal
  const requestId = generateUUID()
  let stage = '读取场景'
  messages.value.push({ role: 'user', text })
  prompt.value = ''
  void scrollTranscript()

  function reportFailure(err: unknown) {
    if (!stage) return
    const message = (err instanceof Error ? err.message : String(err)).replaceAll(text, '[已隐藏]').slice(0, 500)
    console.error('导演台失败', { requestId, stage, message })
    void authFetch('/api/api-proxy/workflow/director/scene/error', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ request_id: requestId, canvas_id: props.canvasId, stage, error: message }),
    }).catch(() => {}) // 日志上报失败不影响原有错误提示
  }

  async function generate(context: SceneState, previews?: string[]): Promise<SceneResult> {
    signal.throwIfAborted()
    stage = '请求模型'
    const response = await authFetch('/api/api-proxy/workflow/director/scene', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal,
      body: JSON.stringify({ request_id: requestId, canvas_id: props.canvasId, model_id: modelId.value, message: text, context, asset_mentions: assetMentions, previews }),
    })
    const result = await response.json()
    signal.throwIfAborted()
    if (!response.ok) {
      const issue = response.status === 422 && Array.isArray(result.detail) && result.detail[0]
      if (issue) reportFailure(`422 ${issue.loc?.join('.')} ${issue.type}`)
      else console.error('导演台请求失败', { requestId, status: response.status })
      stage = '' // 后端已记录，避免重复上报
      throw new Error(typeof result.detail === 'string' ? result.detail : '场景生成失败，请重试')
    }
    return result
  }

  let generatedCameraId: string | undefined
  async function apply(revision: string, result: SceneResult) {
    signal.throwIfAborted()
    const receipt = await command('scene_control', { revision, operations: result.operations }) as {
      revision: string; animated: boolean; generatedCameraId?: string
    }
    if (receipt.generatedCameraId || result.operations.some(op => op.action === 'camera')) {
      generatedCameraId = receipt.generatedCameraId
    }
    hasPreview.value = receipt.animated
    return receipt.revision
  }

  try {
    const context = await readScene()
    let result = await generate(context)
    stage = '应用场景'
    let revision = context.revision
    const hasScript = () => result.operations.some(op => op.action === 'scene_write' || op.action === 'scene_edit')
    if (result.operations.length) {
      try {
        revision = await apply(revision, result)
      } catch (err) {
        if (!hasScript() || signal.aborted || (await readScene()).revision !== revision) throw err
        progress.value = '正在修正脚本错误…'
        const failed = { ...context, failed_operations: result.operations, runtime_error: String(err) }
        result = await generate(failed)
        stage = '应用修正'
        if (!result.operations.length) throw err
        revision = await apply(revision, result)
      }
    }
    let reply = result.reply
    if (review.value && hasScript()) {
      try {
        for (let round = 1; !signal.aborted; round++) {
          progress.value = `正在复查关键画面（第 ${round} 轮）…`
          stage = '相机截图'
          const capture = await command('scene_capture', { revision }) as { images: string[]; frames: number[]; shaderError?: string }
          signal.throwIfAborted()
          stage = '复查场景'
          const current = await readScene()
          if (current.revision !== revision) throw new Error('场景已改变')
          const context = { ...current, review_frames: capture.frames, review_round: round, shader_error: capture.shaderError }
          const correction = await generate(context, capture.images)
          stage = '应用复查结果'
          if ((await readScene()).revision !== revision) {
            reply += '\n复查期间场景已改变，已保留最新编辑，未应用旧画面的复查结果。'
            break
          }
          if (correction.operations.some(op => op.action === 'place' || op.action === 'scene_write')) throw new Error('复查返回了重复搭建指令')
          if (capture.shaderError && !correction.operations.length) throw new Error('着色器编译失败，模型未提供修正')
          if (correction.operations.length) revision = await apply(revision, correction)
          reply += '\n' + correction.reply
          if (!correction.operations.length) break
        }
      } catch (err) {
        if (signal.aborted) throw err
        reportFailure(err)
        reply += '\n已保留生成结果。复查未完成，' + (err instanceof Error ? err.message : '请检查模型是否支持图片。')
      }
    }
    if (generatedCameraId && !signal.aborted) {
      progress.value = '正在精简相机轨迹…'
      try {
        await command('scene_simplify_camera', { revision, cameraId: generatedCameraId })
      } catch {
        reply += '\n相机轨迹未能精简，已保留原始运镜。'
      }
    }
    signal.throwIfAborted()
    messages.value.push({ role: 'assistant', text: reply })
    storage.addTurn({ request_id: requestId, question: text, reply })
    scheduleSave(0)
  } catch (err) {
    messages.value.pop()
    prompt.value = text
    if (signal.aborted) return
    reportFailure(err)
    error.value = err instanceof Error ? err.message : '场景生成失败，请重试'
  } finally {
    controller = undefined
    stopping.value = false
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
  window.addEventListener('beforeunload', beforeUnload)
  void loadModels()
})
onBeforeUnmount(() => {
  clearTimeout(saveTimer)
  window.removeEventListener('beforeunload', beforeUnload)
  window.removeEventListener('message', handleMessage)
  controller?.abort()
  for (const request of pending.values()) request.reject(new Error('导演台已关闭'))
  pending.clear()
})
</script>

<template>
  <Teleport to="body">
    <div class="director-workspace" role="dialog" aria-modal="true" :aria-label="node.label" :inert="busy">
      <iframe ref="frame" class="director-viewport" :inert="!ready || closing" :src="frameUrl" title="3D 场景编辑器" allow="fullscreen" />
      <aside class="director-assistant" aria-labelledby="director-assistant-title">
        <header class="assistant-header">
          <Sparkles :size="17" aria-hidden="true" />
          <h2 id="director-assistant-title">AI 场景助手</h2>
          <span v-if="!syncError && (!ready || saving)" class="assistant-progress" role="status">{{ ready ? '保存中…' : '加载中…' }}</span>
          <ElButton v-if="hasPreview" text size="small" :disabled="busy" @click="playPreview"><Play :size="14" aria-hidden="true" /> 播放预演</ElButton>
          <button type="button" class="assistant-close" :disabled="closing" aria-label="返回画布" title="返回画布" @click="close"><X :size="15" /></button>
        </header>
        <div ref="transcript" class="assistant-transcript" role="log" aria-live="polite">
          <div v-if="!messages.length" class="assistant-suggestion">
            <h3>试试这些场景</h3>
            <div class="scene-examples">
              <button v-for="scene in sceneExamples" :key="scene.title" type="button"
                @click="prompt = `预演一个 ${scene.seconds} 秒的场景。${scene.prompt}`">
                <component :is="scene.icon" :size="17" aria-hidden="true" />
                <span>{{ scene.title }}<small>{{ scene.shot }}</small></span>
                <small>{{ scene.seconds }} 秒</small>
              </button>
            </div>
          </div>
          <p v-for="(message, index) in messages" :key="index" class="assistant-message" :class="message.role">{{ message.text }}</p>
        </div>
        <form class="assistant-composer" @submit.prevent="submit">
          <p v-if="syncError" class="assistant-error" role="alert">{{ ready ? '未保存。' : '加载失败。' }}{{ syncError }}
            <ElButton text size="small" @click="ready ? flush() : initialize()">重试</ElButton>
            <ElButton v-if="ready" text size="small" :disabled="closing" @click="backupAndClose">下载工程草稿并退出</ElButton>
          </p>
          <label class="assistant-progress"><input v-model="review" type="checkbox" :disabled="busy" /> 将关键画面发给所选模型复查</label>
          <p v-if="error" class="assistant-error" role="alert">{{ error }}</p>
          <div v-if="modelError" class="assistant-error" role="status">{{ modelError }} <ElButton text size="small" @click="loadModels">刷新</ElButton></div>
          <MediaReferenceInput ref="promptInput" v-model="prompt" :items="references" :show-references="false" :disabled="busy"
            placeholder="描述布景或机位，输入 @ 引用素材" @keydown="onKeydown" />
          <div class="ai-elements assistant-toolbar">
            <PromptInputButton aria-label="引入参考资产" title="从资产库选择" :disabled="busy" @click="pickerOpen = true">
              <FolderClosed :size="16" aria-hidden="true" />
            </PromptInputButton>
            <PromptInputButton aria-label="引用素材" title="引用素材" :disabled="busy" @mousedown.prevent
              @click="references.length ? promptInput?.openPicker() : pickerOpen = true">
              <AtSign :size="16" aria-hidden="true" />
            </PromptInputButton>
            <Select v-model="modelId" :disabled="busy || !models.length">
              <SelectTrigger class="mr-auto min-w-0 max-w-40 border-0 bg-transparent shadow-none" aria-label="场景生成模型">
                <SelectValue class="truncate" placeholder="选择语言模型" />
              </SelectTrigger>
              <SelectContent class="ai-elements z-[10000]">
                <SelectItem v-for="model in models" :key="model.id" :value="model.id">{{ model.name }}</SelectItem>
              </SelectContent>
            </Select>
            <PromptInputSubmit :status="busy ? 'submitted' : 'ready'" :disabled="busy || !ready || !modelId || !prompt.trim()" aria-label="生成场景" title="生成场景" />
          </div>
        </form>
      </aside>
    </div>
  </Teleport>
  <ElConfigProvider :z-index="10000">
    <AssetPicker v-model:visible="pickerOpen" :max-select="10" allow-video @select="addAssets" />
  </ElConfigProvider>
  <Dialog :open="busy">
    <DialogContent class="ai-elements director-generation justify-items-center text-center" :show-close-button="false"
      @escape-key-down.prevent @interact-outside.prevent>
      <LoaderCircle class="animate-spin" :size="28" aria-hidden="true" />
      <DialogTitle>AI 正在生成场景</DialogTitle>
      <DialogDescription role="status">{{ stopping ? '正在停止生成…' : progress }}</DialogDescription>
      <Button type="button" :disabled="stopping" @click="stopGeneration">
        <Square :size="14" fill="currentColor" aria-hidden="true" />停止生成
      </Button>
    </DialogContent>
  </Dialog>
</template>

<style scoped>
:global([data-slot="dialog-overlay"]:has(+ .director-generation)) { z-index: 10001; background: rgba(var(--color-black-rgb), 0.58); backdrop-filter: grayscale(1); }
:global(.ai-elements.director-generation) { z-index: 10002; max-width: min(320px, calc(100vw - 32px)); --ai-background: var(--color-gray-medium); }
.director-workspace { position: fixed; inset: 0; z-index: 9999; display: grid; grid-template-columns: minmax(0, 1fr) minmax(290px, 24%); background: var(--color-bg); }
.director-viewport { display: block; width: 100%; height: 100%; min-width: 0; min-height: 0; border: 0; }
.director-assistant { min-width: 0; min-height: 0; display: grid; grid-template-rows: auto minmax(0, 1fr) auto; background: var(--color-gray-deep); color: var(--color-text); }
.assistant-header { display: flex; align-items: center; gap: 8px; min-height: 57px; padding: 0 16px; border-bottom: 1px solid var(--color-border); }
.assistant-header h2 { flex: 1; font-size: 13px; font-weight: 500; }
.assistant-close { display: grid; place-items: center; width: 28px; height: 28px; border-radius: var(--radius-sm); color: var(--color-muted); cursor: pointer; }
.assistant-close:hover { background: var(--color-gray-light); color: var(--color-text); }
.assistant-transcript { overflow: auto; padding: 20px 18px; display: flex; flex-direction: column; gap: 20px; }
.assistant-suggestion { margin: auto 0; }
.assistant-suggestion h3 { margin-bottom: 18px; text-align: center; font-size: 20px; font-weight: 500; }
.scene-examples { display: grid; gap: 1px; border-radius: var(--radius-lg); overflow: hidden; background: var(--color-gray-light); }
.scene-examples button { display: grid; grid-template-columns: auto 1fr auto; align-items: center; gap: 10px; padding: clamp(6px, 5vh - 31px, 12px) 14px; background: var(--color-gray-medium); color: var(--color-text); text-align: left; font-size: 13px; cursor: pointer; }
.scene-examples button:hover, .scene-examples button:focus-visible { background: var(--color-gray-pale); outline-offset: -2px; }
.scene-examples small { font-size: 11px; color: var(--color-muted); }
.scene-examples span small { display: block; margin-top: 3px; }
.assistant-message { white-space: pre-wrap; overflow-wrap: anywhere; font-size: 13px; line-height: 1.6; }
.assistant-message.user { align-self: flex-end; max-width: 88%; padding: 10px 13px; border-radius: var(--radius-md) var(--radius-md) 4px var(--radius-md); background: var(--color-gray-pale); }
.assistant-progress { font-size: 12px; color: var(--color-muted); }
.assistant-composer { display: grid; gap: 8px; padding: 10px 12px 12px; accent-color: var(--color-white); }
.assistant-composer :deep(.mention-textarea) { background: var(--color-gray-deep); }
.assistant-composer :deep(.reference-picker) { background: var(--color-gray-light); overflow-wrap: anywhere; }
.assistant-composer :deep(.reference-picker button:is(.active, :hover)) { background: var(--color-gray-pale); }
.assistant-composer :deep(.el-textarea__inner) { background: transparent !important; padding: 12px 14px; font-size: 13px; }
.assistant-composer :deep(.el-textarea__inner:focus) { border-color: var(--color-border-strong) !important; }
.assistant-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 0 12px; color: var(--color-muted); }
.assistant-error { color: var(--color-danger); font-size: 12px; overflow-wrap: anywhere; }
@media (max-width: 850px) {
  .director-workspace { grid-template-columns: minmax(0, 1fr); grid-template-rows: minmax(0, 1fr) minmax(230px, 38%); }
  .assistant-transcript { padding: 8px 14px; gap: 10px; }
  .assistant-suggestion h3 { display: none; }
  .scene-examples { grid-template-columns: repeat(2, 1fr); border-radius: var(--radius-md); }
  .scene-examples button { padding: 5px 10px; gap: 6px; }
  .scene-examples span small { display: none; }
  .assistant-header { min-height: 40px; }
  .assistant-composer { padding: 8px 12px; }
  .assistant-composer :deep(textarea) { height: 54px; padding-block: 6px; }
}
</style>
