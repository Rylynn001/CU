<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useElementSize, useIntersectionObserver } from '@vueuse/core'
import { ElMessage } from 'element-plus'
import { useRouter } from 'vue-router'
import { Activity, ArrowUp, AtSign, FolderClosed, Frame, Play, Plus, Search, Sparkle, Upload, X } from '@lucide/vue'
import AssetPicker from '../components/AssetPicker.vue'
import CanvasActionDialog from '../components/CanvasActionDialog.vue'
import ChatSkillPicker from '../components/ChatSkillPicker.vue'
import MediaReferenceInput from '../components/mediaReferenceInput.vue'
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useChatSkills } from '../composables/useChatSkills'
import type { Asset } from '../composables/useAssetLibrary'
import { chatReferences, remapMentions, toChatAsset, type ChatDraft } from '../services/chatDraft'
import CanvasPreview from '../components/CanvasPreview.vue'
import SegmentedControl from '../components/SegmentedControl.vue'
import { IMAGE_ASPECT_RATIOS } from '../constants/aspectRatios'
import { getCurrentUserName } from '../utils/user'
import { createCanvas, listCanvases, searchInspirations, uploadInputImage, type CanvasSummary, type Inspiration } from '../api/apiService'

defineProps<{ recent: CanvasSummary[] }>()

const router = useRouter()
const userName = getCurrentUserName() || '个人空间'
const modes = [{ value: 'generate', label: '生成' }, { value: 'canvas', label: '画布' }]
const mode = ref('generate')
const prompt = ref('')
const input = ref<InstanceType<typeof MediaReferenceInput>>()
const canvasDialog = ref<InstanceType<typeof CanvasActionDialog>>()
const canvasId = ref<string>()
const canvasOpen = ref(false)
const boards = ref<CanvasSummary[]>([])
const boardsLoading = ref(false)
const { skills, selectedSkillId, skillsLoading, skillsError, loadSkills } = useChatSkills()
const skillsOpen = ref(false)
const fileInput = ref<HTMLInputElement>()
const pickerOpen = ref(false)
const uploading = ref(false)
const assets = ref<Asset[]>([])
const references = computed(() => chatReferences(assets.value.map(toChatAsset)))
const hasVideo = computed(() => assets.value.some(asset => asset.asset_type === 'video'))
const category = ref('精选')
const search = ref('')
const tools = [
  { title: '导演台', desc: '从剧本到分镜', path: '/drama' },
  { title: '节点面板', desc: '串联多步创作', path: '/node-panel' },
  { title: '若晴画布', desc: '连接灵感，自由创作', path: '/canvas' },
  { title: '视频生成', desc: '让画面动起来', path: '/video' },
  { title: '我的资产', desc: '查看和复用作品', path: '/assets' },
  { title: '图片生成', desc: '描绘人物与场景', path: '/image' },
  { title: 'Gecko', desc: '查看任务进度', path: '/gecko' },
  { title: '全部画布', desc: '查看和管理画布', path: '/canvas?all=1' },
]
const generators = [
  { path: '/image', label: '文生图', tab: 'txt2img' },
  { path: '/image', label: '图生图', tab: 'img2img' },
  { path: '/video', label: '文生视频', tab: 'txt2video' },
  { path: '/video', label: '图生视频', tab: 'img2video' },
]
const categories = ['精选', '古装短剧', '东方美学', '人物写真', '环境设计'].map(label => ({ label, value: label }))
const mediaOptions = [
  { value: 'all', label: '全部' },
  { value: 'image', label: '图片' },
  { value: 'video', label: '视频' },
] as const
const mediaType = ref<'all' | Inspiration['mediaType']>('all')
const keyword = ref('')
const query = computed(() => {
  const term = keyword.value
  if (!term) return category.value
  return category.value === '精选' ? term : `${category.value} ${term}`
})
const ideas = ref<Inspiration[]>([])
const loading = ref(false)
const loadError = ref('')
const hasMore = ref(true)
const loadTrigger = ref<HTMLElement>()
const previewId = ref('')
const selected = ref<Inspiration>()
const detailOpen = ref(false)
let nextPage = 1
let controller: AbortController

const gallery = ref<HTMLElement>()
const { width: galleryWidth } = useElementSize(gallery)
const galleryGap = computed(() => galleryWidth.value < 600 ? 10 : 18)

function ideaAspect(idea: Inspiration) {
  if (idea.width && idea.height) return idea.width / idea.height
  const [width, height] = idea.ratio?.split(':').map(Number) || []
  return width && height ? width / height : undefined
}

const ideaColumns = computed(() => {
  const count = Math.min(5, Math.max(2, Math.round(galleryWidth.value / 300)))
  const gap = galleryGap.value
  const width = (galleryWidth.value - gap * (count - 1)) / count
  const columns = Array.from({ length: count }, () => ({ items: [] as Inspiration[], height: 0 }))
  // 按原图比例预估列高，分页时只向最短列追加，已显示的作品保持原位。
  for (const idea of ideas.value) {
    const column = columns.reduce((a, b) => a.height <= b.height ? a : b)
    column.items.push(idea)
    const captionHeight = idea.author ? 68 : 46
    column.height += width / (ideaAspect(idea) || 1) + captionHeight + gap
  }
  return columns
})

const detailRatio = computed(() => {
  const idea = selected.value
  if (!idea?.width || !idea.height) return idea?.ratio
  // 部分作品的比例标签与原图不符，按实际宽高匹配常用比例，允许像素取整。
  const aspect = idea.width / idea.height
  return IMAGE_ASPECT_RATIOS.find(item => Math.abs(item.width / item.height / aspect - 1) < 0.01)?.label
    || idea.ratio
})

function submitSearch(event: KeyboardEvent) {
  if (!event.isComposing) keyword.value = search.value.trim()
}

watch([query, mediaType], (_, __, onCleanup) => {
  controller = new AbortController()
  onCleanup(() => controller.abort())
  ideas.value = []
  nextPage = 1
  hasMore.value = true
  loading.value = false
  void loadIdeas()
}, { immediate: true })

async function loadIdeas() {
  if (loading.value || !hasMore.value) return
  const { signal } = controller
  loading.value = true
  loadError.value = ''
  try {
    const data = await searchInspirations(query.value, mediaType.value, nextPage, signal)
    if (signal.aborted) return
    const seen = new Set(ideas.value.map(item => item.id))
    for (const item of data.results) {
      if (!seen.has(item.id)) ideas.value.push(item)
      seen.add(item.id)
    }
    nextPage = data.page + 1
    hasMore.value = data.results.length > 0 && data.page < data.totalPages
  } catch (error) {
    if (!signal.aborted) loadError.value = error instanceof Error ? error.message : '灵感加载失败'
  } finally {
    if (!signal.aborted) loading.value = false
  }
}

useIntersectionObserver(loadTrigger, ([entry]) => {
  if (entry?.isIntersecting && !loadError.value) void loadIdeas()
}, { rootMargin: '0px 0px 120px' })

function showIdea(idea: Inspiration) {
  previewId.value = ''
  selected.value = idea
  detailOpen.value = true
}

function playVideoPreview(event: MouseEvent) {
  const video = (event.currentTarget as HTMLElement).querySelector('video')
  if (video) void video.play().catch(() => {})
}

function pauseVideoPreview(event: MouseEvent) {
  const video = (event.currentTarget as HTMLElement).querySelector('video')
  if (!video) return
  video.pause()
  if (video.readyState > 0) video.currentTime = 0
}

watch(canvasOpen, async open => {
  if (!open || boardsLoading.value) return
  boardsLoading.value = true
  try {
    boards.value = (await listCanvases()).sort((a, b) => b.updated_at - a.updated_at)
    if (canvasId.value !== 'new' && !boards.value.some(board => String(board.id) === canvasId.value)) canvasId.value = undefined
  } catch { ElMessage.error('画布列表加载失败，请重新打开选择框') }
  finally { boardsLoading.value = false }
})

function addAssets(items: Asset[]) {
  for (const item of items) {
    if (!assets.value.some(asset => asset.id === item.id)) assets.value.push(item)
  }
}

function removeAsset(id: number) {
  const previous = references.value
  assets.value = assets.value.filter(asset => asset.id !== id)
  prompt.value = remapMentions(prompt.value, previous, references.value)
}

async function uploadFiles(event: Event) {
  const target = event.target as HTMLInputElement
  const files = Array.from(target.files ?? [])
  target.value = ''
  if (files.length + assets.value.length > 10) return ElMessage.warning('最多添加 10 个素材')
  uploading.value = true
  try {
    for (const file of files) addAssets([await uploadInputImage(file)])
  } catch (error) { ElMessage.error(error instanceof Error ? error.message : '素材上传失败') }
  finally { uploading.value = false }
}

function onPromptKeydown(event: KeyboardEvent) {
  if (mode.value === 'canvas' && event.key === '/' && !event.isComposing && !event.ctrlKey && !event.metaKey) {
    const textarea = event.target as HTMLTextAreaElement
    if (textarea.selectionStart && !/\s/.test(textarea.value[textarea.selectionStart - 1]!)) return
    event.preventDefault()
    skillsOpen.value = true
  }
}

function openCanvas(id: number, tab: Window | null) {
  const target = { path: '/canvas', query: { id } }
  const draft: ChatDraft = { prompt: prompt.value.trim(), skillId: selectedSkillId.value, assets: assets.value.map(toChatAsset) }
  const destination = tab || window
  if (tab) tab.opener = null
  destination.sessionStorage.setItem(`canvasDraft:${id}`, JSON.stringify(draft))
  if (tab) tab.location.replace(router.resolve(target).href)
  else void router.push(target)
}

async function createFromPrompt(name: string) {
  const tab = window.open('', '_blank')
  try {
    const board = await createCanvas(name)
    boards.value.unshift(board)
    canvasId.value = String(board.id)
    openCanvas(board.id, tab)
  } catch (error) {
    tab?.close()
    throw error
  }
}

function submitPrompt() {
  if (!prompt.value.trim() || uploading.value) return
  if (mode.value === 'generate') return openEditor(hasVideo.value ? '/video' : '/image')
  if (!canvasId.value) { canvasOpen.value = true; return }
  if (canvasId.value === 'new') return canvasDialog.value?.openCreateCanvasDialog()
  openCanvas(Number(canvasId.value), window.open('', '_blank'))
}

function openEditor(path: string, tab = 'txt2img') {
  if (uploading.value) return
  let text = prompt.value.trim()
  if (assets.value.length) {
    if (path === '/image' && hasVideo.value) return ElMessage.warning('图片生成不支持视频素材，请移除视频或选择图生视频')
    tab = path === '/video' ? 'img2video' : 'img2img'
    const media = references.value.map((item, i) => ({ ...item, mention: `@${item.type === 'video' ? '视频' : '图'}${i + 1}` }))
    text = remapMentions(text, references.value, media)
  }
  router.push({ path, state: { studioPrompt: text, studioTab: tab, studioAssets: assets.value.map(asset => ({ ...asset })) } })
}

async function copyPrompt(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    ElMessage.success('提示词已复制')
  } catch {
    ElMessage.error('复制失败，请选中提示词手动复制')
  }
}

function formatCanvasTime(updatedAt: number) {
  const minutes = Math.floor((Date.now() - updatedAt) / 60000)
  if (minutes < 1) return '刚刚更新'
  if (minutes < 60) return `${minutes}分钟前更新`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}小时前更新`
  return `${Math.floor(hours / 24)}天前更新`
}
</script>

<template>
  <main class="home studio-backdrop">
    <header class="shortcuts">
      <RouterLink to="/gecko"><Activity :size="15" />Gecko</RouterLink>
      <RouterLink to="/assets"><FolderClosed :size="15" />我的资产</RouterLink>
      <RouterLink to="/assets" class="user"><span>{{ userName }}</span><b>{{ userName.charAt(0) }}</b></RouterLink>
    </header>

    <section class="hero" aria-labelledby="home-title">
      <h1 id="home-title">{{ mode === 'canvas' ? '用画布，即刻创作' : '用文字，描绘灵感' }}</h1>
      <SegmentedControl v-model="mode" variant="prominent" :options="modes" label="创作模式" />
      <div v-if="mode === 'canvas'" class="launchers">
        <RouterLink class="tile new" to="/canvas?create=1" target="_blank" rel="noopener"><Plus :size="32" />新建画布</RouterLink>
        <RouterLink v-for="board in recent.slice(0, 3)" :key="board.id" class="tile recent" :to="{ path: '/canvas', query: { id: board.id } }" target="_blank" rel="noopener">
          <CanvasPreview :key="board.updated_at" class="recent-preview" :canvas-id="board.id" />
          <strong :title="board.name">{{ board.name }}</strong><span class="tile-time">{{ formatCanvasTime(board.updated_at) }}</span>
        </RouterLink>
        <RouterLink v-if="!recent.length" class="tile recent" to="/canvas" target="_blank" rel="noopener">
          <Frame :size="21" /><strong>我的画布</strong>
        </RouterLink>
      </div>
      <div v-else class="launchers">
        <button
          v-for="item in generators" :key="item.tab" class="tile"
          @mouseenter="playVideoPreview" @mouseleave="pauseVideoPreview"
          @click="openEditor(item.path, item.tab)"
        >
          <video :src="'/assets/videos/' + item.label + '.mp4'" muted loop playsinline preload="metadata" aria-hidden="true" />
          <strong>{{ item.label }}</strong>
        </button>
      </div>
      <form class="composer" @submit.prevent="submitPrompt">
        <div v-if="references.length || uploading" class="attachments" aria-label="已添加素材">
          <div v-for="item in references" :key="item.id" class="attachment">
            <video v-if="item.type === 'video'" :src="item.url" muted playsinline preload="metadata" />
            <img v-else :src="item.url" :alt="item.mention" />
            <small>{{ item.mention }}</small>
            <button type="button" :aria-label="'移除' + item.mention" @click="removeAsset(item.id)"><X :size="13" /></button>
          </div>
          <span v-if="uploading" role="status">正在上传…</span>
        </div>
        <MediaReferenceInput ref="input" v-model="prompt" :items="references" :show-references="false" aria-label="创作想法"
          :placeholder="mode === 'canvas' ? '输入想法或剧本，使用 / 选择技能，输入 @ 引用素材' : '描述想要的画面，或点击上方卡片选择创作方式'"
          @keydown="onPromptKeydown" />
        <div class="composer-footer">
          <div class="composer-tools" aria-label="创作工具">
            <input ref="fileInput" type="file" hidden multiple accept="image/*,video/*" @change="uploadFiles" />
            <DropdownMenu>
              <DropdownMenuTrigger as-child>
                <button type="button" class="tool-icon" title="添加素材" aria-label="添加素材" :disabled="uploading || assets.length >= 10"><Plus :size="18" /></button>
              </DropdownMenuTrigger>
              <DropdownMenuContent class="ai-elements composer-menu" align="start">
                <DropdownMenuItem @select="fileInput?.click()"><Upload :size="15" />从本地上传</DropdownMenuItem>
                <DropdownMenuItem @select="pickerOpen = true"><FolderClosed :size="15" />从资产库选择</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <template v-if="mode === 'canvas'">
              <Select v-model="canvasId" v-model:open="canvasOpen">
                <SelectTrigger class="ai-elements board-select" aria-label="选择画布" size="sm">
                  <Frame :size="15" /><SelectValue placeholder="选择画布" />
                </SelectTrigger>
                <SelectContent class="ai-elements composer-menu" align="start">
                  <SelectItem value="new">新建画布</SelectItem>
                  <SelectItem v-for="board in boards" :key="board.id" :value="String(board.id)" :title="board.name">{{ board.name }}</SelectItem>
                  <p v-if="boardsLoading" role="status">正在加载画布…</p>
                </SelectContent>
              </Select>
              <ChatSkillPicker v-model="selectedSkillId" v-model:open="skillsOpen" show-label show-icon :skills="skills"
                :loading="skillsLoading" :error="skillsError" @refresh="loadSkills" />
            </template>
            <button type="button" class="tool-icon" title="引用素材" aria-label="引用素材" :disabled="uploading && !assets.length" @mousedown.prevent
              @click="assets.length ? input?.openPicker() : pickerOpen = true"><AtSign :size="16" /></button>
          </div>
          <div class="composer-actions">
            <button type="button" class="mode-button" @click="mode = mode === 'canvas' ? 'generate' : 'canvas'">{{ mode === 'canvas' ? '自动模式' : '生成模式' }}<span aria-hidden="true">⌄</span></button>
            <button class="composer-submit" :disabled="!prompt.trim() || uploading" :title="mode === 'canvas' ? '带入画布' : hasVideo ? '带入视频生成' : '带入图片生成'"><ArrowUp :size="18" /></button>
          </div>
        </div>
      </form>
      <CanvasActionDialog ref="canvasDialog" :create-canvas="createFromPrompt" />
      <AssetPicker v-model:visible="pickerOpen" :max-select="10 - assets.length" allow-video @select="addAssets" />
    </section>

    <section class="studios" aria-label="创作工具">
      <RouterLink class="feature" to="/image">
        <video src="/assets/videos/焦点视频.mp4" autoplay muted loop playsinline aria-hidden="true" />
        <strong>若晴影像工作室</strong>
        <span>从一张图片开始创作</span>
      </RouterLink>
      <div class="tools">
        <RouterLink
          v-for="tool in tools" :key="tool.path" :to="tool.path" class="tool"
          :target="tool.path === '/canvas' ? '_blank' : undefined"
          @mouseenter="playVideoPreview" @mouseleave="pauseVideoPreview"
        >
          <video :src="'/assets/videos/' + tool.title + '.mp4'" muted loop playsinline preload="metadata" aria-hidden="true" />
          <div><strong>{{ tool.title }}</strong><span>{{ tool.desc }}</span></div>
        </RouterLink>
      </div>
    </section>

    <section id="inspiration" aria-label="创作灵感">
      <div class="filters">
        <SegmentedControl v-model="category" variant="tabs" label="灵感分类" :options="categories" />
        <SegmentedControl v-model="mediaType" class="media-types" variant="tabs" label="媒体类型" :options="mediaOptions" />
        <label><Search :size="16" /><input v-model="search" type="search" placeholder="搜索灵感" aria-label="搜索灵感" @keydown.enter="submitSearch" /></label>
      </div>
      <h2>创作灵感</h2>
      <div v-if="ideas.length" ref="gallery" class="gallery" :style="{ gap: galleryGap + 'px' }">
        <div v-for="(column, index) in ideaColumns" :key="index" class="idea-column">
          <button
            v-for="idea in column.items" :key="idea.id" type="button" aria-haspopup="dialog"
            @mouseenter="previewId = idea.id" @mouseleave="previewId = ''" @click="showIdea(idea)"
          >
            <span class="idea-clip">
              <span class="idea-media">
                <img :src="idea.thumbnailUrl || idea.imageUrl" :style="{ aspectRatio: ideaAspect(idea) }" loading="lazy" alt="" />
                <template v-if="idea.mediaType === 'video'">
                  <video
                    v-if="previewId === idea.id" :src="idea.videoUrl" :poster="idea.thumbnailUrl || idea.imageUrl"
                    muted autoplay loop playsinline aria-hidden="true"
                  />
                  <Play v-else class="play-icon" :size="24" fill="currentColor" aria-label="视频" />
                </template>
              </span>
            </span>
            <span class="idea-caption">
              <strong>{{ idea.title || idea.prompt }}</strong>
              <small v-if="idea.author">
                <b aria-hidden="true">{{ Array.from(idea.author.trim())[0] }}</b>
                <span>{{ idea.author }}</span>
              </small>
            </span>
          </button>
        </div>
      </div>
      <p v-if="loading" role="status">正在加载灵感…</p>
      <p v-else-if="loadError" role="alert">{{ loadError }} <el-button text @click="loadIdeas">重试</el-button></p>
      <p v-else-if="!ideas.length">没有找到相关灵感，试试其他关键词或分类。</p>
      <div v-else-if="hasMore" ref="loadTrigger" class="load-trigger" />
      <p v-else>已展示全部灵感</p>

      <el-dialog
        v-model="detailOpen" class="idea-dialog" title="灵感详情" width="min(1000px, 94vw)" align-center append-to-body
        destroy-on-close @closed="selected = undefined"
      >
        <div v-if="selected" class="idea-detail">
          <video
            v-if="selected.mediaType === 'video'" :src="selected.videoUrl"
            :poster="selected.imageUrl || selected.thumbnailUrl" controls autoplay muted playsinline
          />
          <img v-else :src="selected.imageUrl || selected.thumbnailUrl" :alt="selected.title || '灵感图片'" />
          <div class="idea-copy">
            <strong v-if="selected.title">{{ selected.title }}</strong>
            <small v-if="selected.author">{{ selected.author }}</small>
            <div class="idea-meta">
              <span>{{ selected.mediaType === 'video' ? '视频' : '图片' }}</span>
              <span v-if="selected.width && selected.height">分辨率 {{ selected.width }} × {{ selected.height }}</span>
              <span v-if="detailRatio">比例 {{ detailRatio }}</span>
            </div>
            <strong>提示词</strong>
            <p>{{ selected.prompt }}</p>
            <el-button :disabled="!selected.prompt" @click="copyPrompt(selected.prompt)">复制提示词</el-button>
          </div>
        </div>
      </el-dialog>
    </section>
  </main>
</template>

<style scoped>
.home {
  min-height: 100vh;
  padding: 20px clamp(20px, 2.1vw, 40px) 48px;
  font-size: 14px;
  background: var(--color-bg) radial-gradient(ellipse 50% 100% at top, var(--color-home-glow), transparent) center top / min(1200px, 100%) 165px no-repeat;
}
.home::before {
  content: '';
  position: absolute;
  inset: 0 0 auto;
  width: min(920px, 100%);
  margin-inline: auto;
  height: 230px;
  z-index: -1;
  pointer-events: none;
  background: radial-gradient(circle, var(--color-surface-soft) 1px, transparent 2px) center top / 21px 21px;
  mask-image: radial-gradient(ellipse 50% 160px at 50% 70px, black 35%, transparent);
}
a, button { text-decoration: none; color: inherit; cursor: pointer; }
button, input { border: 0; background: none; }
input { flex: 1; min-width: 0; }
input::placeholder { color: var(--color-faint); }
strong, h2 { font-weight: 600; }
.shortcuts, .shortcuts a, .composer, .composer button, .filters, .filters label, .tool {
  display: flex;
  align-items: center;
}
.shortcuts { justify-content: flex-end; gap: 8px; margin-right: -20px; }
.shortcuts a, .filters label {
  height: 36px;
  border: 1px solid var(--color-border);
  background: var(--color-bg);
  border-radius: var(--radius-sm);
  padding: 0 12px;
  gap: 7px;
  font-size: 13px;
}
.shortcuts a:hover, .tool:hover { background-color: var(--color-selected); }
.shortcuts .user { padding-right: 5px; gap: 12px; }
.user span { white-space: nowrap; text-overflow: ellipsis; overflow: hidden; max-width: 110px; }
.user b {
  display: grid;
  place-items: center;
  background: var(--color-highlight);
  color: var(--color-bg);
  border-radius: 50%;
  width: 24px;
  height: 24px;
}
.hero { display: flex; flex-direction: column; align-items: center; margin: 24px auto 48px; }
h1 { margin-bottom: 20px; font-size: 30px; line-height: 42px; font-weight: 700; }
.launchers {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
}
.launchers { width: min(1200px, 100%); margin: 36px 0 32px; }
.tile, .feature, .gallery button {
  position: relative;
  overflow: hidden;
  border-radius: var(--radius-lg);
  background: var(--color-surface-base);
  text-align: left;
  isolation: isolate;
}
.tile {
  aspect-ratio: 16 / 9;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
}
button.tile { box-shadow: inset 0 0 0 1px var(--color-surface-soft); }
.tile.new, .tile.recent { border: 0; background-color: var(--color-gray-light); }
.tile { transition: background-color .28s cubic-bezier(.2,.7,.2,1); }
.tile.new:hover, .tile.recent:hover { background-color: var(--color-gray-pale); }
.tile.new {
  background-image: radial-gradient(circle, var(--color-border) 1px, transparent 1px);
  background-position: center;
  background-size: 22px 22px;
  gap: 6px;
  font-size: 12px;
}
.new svg { padding: 8px; background: var(--color-white); color: var(--color-bg); border-radius: 9px; }
.recent > svg { color: var(--color-muted); }
.recent-preview { display: grid; place-items: center; width: 100%; height: 100%; z-index: -2; color: var(--color-muted); }
.recent-preview :deep(.status) { display: flex; align-items: center; margin-bottom: 36px; }
@media (hover: hover) and (prefers-reduced-motion: no-preference) {
  .recent-preview :deep(.graph), .idea-media { transition: transform .24s; }
  .recent:is(:hover, :focus-visible) .recent-preview :deep(.graph),
  .gallery button:is(:hover, :focus-visible) .idea-media { transform: scale(1.04); }
}
.tile video, .feature video {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  z-index: -2;
  transition: transform .24s;
}
.tile::before, .feature::before {
  content: '';
  position: absolute;
  inset: 0;
  z-index: -1;
  pointer-events: none;
  background: linear-gradient(180deg, transparent 47%, rgba(var(--color-black-rgb), .2) 70%, rgba(var(--color-black-rgb), .68) 100%);
  opacity: .82;
  transition: opacity .3s cubic-bezier(.2,.7,.2,1);
}
.tile:hover::before, .tile:focus-visible::before { opacity: 1; }
.tile:hover video, .feature:hover video { transform: scale(1.04); }
button.tile:hover { box-shadow: none; }
.tile strong {
  position: absolute;
  bottom: 9px;
  left: 12px;
  right: 12px;
  white-space: nowrap;
  text-overflow: ellipsis;
  overflow: hidden;
  font-size: 13px;
  transition: transform .3s cubic-bezier(.2,.7,.2,1);
}
.tile-time { position: absolute; left: 12px; bottom: 8px; color: var(--color-text-soft); font-size: 11px; opacity: 0; transform: translateY(5px); transition: opacity .28s cubic-bezier(.2,.7,.2,1), transform .28s cubic-bezier(.2,.7,.2,1); }
.recent:hover strong, .recent:focus-visible strong { transform: translateY(-16px); }
.recent:hover .tile-time, .recent:focus-visible .tile-time { opacity: 1; transform: translateY(0); }
.composer {
  width: min(1200px, calc(100% - 32px));
  min-height: 158px;
  gap: 8px;
  padding: 18px 20px 12px;
  background: var(--color-raised);
  border: 1px solid var(--color-border);
  border-radius: 20px;
  display: flex;
  flex-direction: column;
  align-items: stretch;
}
.composer:focus-within, .filters label:focus-within { border-color: var(--color-border-strong); }
.composer :deep(.mention-textarea) { background: transparent; }
.composer :deep(.el-textarea__inner) {
  padding: 0;
  min-height: 78px !important;
  resize: none;
  background: transparent !important;
  border: 0 !important;
  font-size: 14px;
  line-height: 1.55;
}
.composer :deep(.reference-picker) {
  background: var(--color-gray-light);
  --color-accent: var(--color-gray-pale);
  max-width: min(320px, calc(100vw - 24px));
  overflow-wrap: anywhere;
}
.composer :deep(.reference-picker button:is(.active, :hover)) { background: var(--color-gray-pale); }
.attachments { display: flex; align-items: center; gap: 8px; overflow-x: auto; font-size: 12px; color: var(--color-muted); }
.attachment { position: relative; flex: none; }
.attachment img, .attachment video { display: block; width: 64px; height: 64px; object-fit: cover; border-radius: var(--radius-sm); }
.attachment small, .attachment button { position: absolute; background: var(--color-gray-deep); color: var(--color-text); }
.attachment small { bottom: 2px; left: 2px; padding: 1px 4px; border-radius: 4px; }
.attachment button { top: 2px; right: 2px; border-radius: 50%; padding: 3px; }
.composer-footer, .composer-tools, .composer-actions, .mode-button { display: flex; align-items: center; }
.composer-footer { justify-content: space-between; gap: 12px; }
.composer-tools { min-width: 0; gap: 10px; color: var(--color-muted); }
.composer-tools .board-select { min-width: 0; max-width: 200px; padding: 0 6px; gap: 5px; color: inherit; font-size: 12px; box-shadow: none; }
.board-select :deep([data-slot="select-value"]) { display: block; overflow: hidden; text-overflow: ellipsis; }
.composer-tools :deep(.skill-trigger) { gap: 5px; font-size: 12px; padding: 0 6px; }
.composer-tools :deep(.skill-trigger:hover), .composer-tools :deep(.skill-trigger[aria-expanded="true"]) { background: var(--color-gray-light); color: var(--color-text); }
.tool-icon { justify-content: center; flex: none; width: 28px; height: 28px; border-radius: 50%; }
.tool-icon:disabled { opacity: .5; cursor: not-allowed; }
.tool-icon:hover:not(:disabled), .board-select:hover, .mode-button:hover, .attachment button:hover { background: var(--color-gray-light); color: var(--color-text); }
.composer-actions { gap: 10px; }
.mode-button {
  gap: 5px;
  color: var(--color-text-soft);
  font-size: 12px;
  white-space: nowrap;
}
.composer-submit {
  justify-content: center;
  width: 32px;
  height: 32px;
  border-radius: 50%;
  background: var(--color-white);
  color: var(--color-bg);
}
.composer-submit:disabled { background: var(--color-track); color: var(--color-faint); cursor: default; }
.studios { display: grid; grid-template-columns: min(23%, 360px) minmax(0, 1fr); gap: 18px; }
.feature {
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  padding: 16px 18px;
}
.feature::before { background: linear-gradient(transparent 30%, rgba(var(--color-black-rgb), .85)); }
.feature strong { font-size: 21px; }
.feature span { font-size: 13px; color: var(--color-text-soft); }
.tools {
  display: grid;
  grid-auto-flow: column;
  grid-template-rows: repeat(2, 96px);
  grid-auto-columns: minmax(280px, 1fr);
  gap: 8px;
  overflow-x: auto;
  scrollbar-width: thin;
  scroll-snap-type: x proximity;
}
.tool {
  background: var(--color-gray-deep);
  border-radius: var(--radius-lg);
  padding: 5px;
  gap: 14px;
  scroll-snap-align: start;
}
.tool:first-child { background: linear-gradient(105deg, rgba(var(--color-info-rgb), .18), #182431); }
.tool:nth-child(3) { background: linear-gradient(105deg, #1d4248, #182a2c); }
.tool video { width: 48%; height: 100%; object-fit: cover; border-radius: 12px; }
.tool span { display: block; font-size: 12px; margin-top: 6px; color: var(--color-muted); transition: color .2s; }
.tool:hover span { color: var(--color-text); }
/* 让菜单对 body 的滚动锁定作用于视口，避免重复预留滚动条宽度。 */
:global(html:has(#inspiration)) { overflow-x: visible; }
/* 避免 body 的横向裁剪让筛选栏脱离视口滚动。 */
:global(body:has(#inspiration)) { overflow-x: clip; }
#inspiration { margin-top: 40px; min-height: calc(100vh - 64px); }
.filters {
  position: sticky;
  top: 0;
  z-index: 1;
  background: var(--color-bg);
  padding-block: 18px;
  margin-block: -8px;
  justify-content: space-between;
  gap: 20px;
}
.filters .media-types { width: auto; flex: none; }
.filters label { width: min(24%, 312px); color: var(--color-muted); flex-shrink: 0; }
.filters input { color: var(--color-text); }
h2 { margin: 20px 0 18px 15px; }
.gallery { display: flex; align-items: flex-start; }
.idea-column { display: flex; flex-direction: column; flex: 1; min-width: 0; gap: inherit; }
.gallery button { width: 100%; border-radius: var(--radius-md); background: var(--color-gray-deep); }
.gallery button:is(:hover, :focus-visible) { background: var(--color-gray-medium); }
.idea-clip { display: block; overflow: hidden; }
.idea-media { display: block; position: relative; }
.idea-media img, .idea-media video { display: block; width: 100%; object-fit: contain; }
.idea-media video { position: absolute; inset: 0; height: 100%; background: var(--color-black); }
.idea-caption { display: grid; gap: 6px; padding: 12px 16px 14px; }
.idea-caption strong, .idea-caption small span { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.idea-caption strong { font-size: 14px; line-height: 20px; }
.idea-caption small { display: flex; align-items: center; gap: 5px; min-width: 0; color: var(--color-muted); font-size: 12px; line-height: 16px; }
.idea-caption b {
  display: grid;
  place-items: center;
  flex: none;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: var(--color-gray-pale);
  color: var(--color-text-soft);
  font-size: 10px;
}
.play-icon { position: absolute; top: 10px; right: 10px; padding: 5px; border-radius: 50%; background: rgba(var(--color-black-rgb), .55); }
.load-trigger { height: 1px; }
#inspiration > p { color: var(--color-muted); text-align: center; padding: 32px 0; }
:global(.el-dialog.idea-dialog) { background: var(--color-black) !important; }
.idea-detail { display: grid; grid-template-columns: 3fr 2fr; gap: 24px; }
.idea-detail > :is(img, video) { width: 100%; height: 62vh; min-width: 0; object-fit: contain; background: var(--color-black); border-radius: var(--radius-md); }
.idea-copy { min-width: 0; max-height: 62vh; display: flex; flex-direction: column; gap: 12px; overflow-wrap: anywhere; }
.idea-copy small, .idea-meta { color: var(--color-muted); font-size: 13px; }
.idea-meta { display: flex; flex-wrap: wrap; gap: 4px 16px; user-select: text; }
.idea-copy p { overflow-y: auto; white-space: pre-wrap; line-height: 1.7; user-select: text; }
.idea-copy .el-button {
  margin-top: auto;
  flex-shrink: 0;
  height: 38px;
  border-radius: var(--radius-sm);
  background: var(--color-white);
  color: var(--color-black);
}
.idea-copy .el-button:hover:not(:disabled) { background: var(--color-text-soft); }
.idea-copy .el-button:disabled { background: var(--color-track); color: var(--color-faint); }
@media (max-width: 1350px) {
  .shortcuts { margin-right: 0; }
  .studios { grid-template-columns: 26% minmax(0, 1fr); gap: 10px; }
  .tools { grid-template-rows: repeat(2, 80px); grid-auto-columns: minmax(241px, 1fr); }
  .tool { gap: 10px; }
  .tool video { width: 44%; }
  .feature strong { font-size: 18px; }
}
@media (max-width: 1180px) {
  .filters { flex-wrap: wrap; gap: 12px; }
  .filters label { width: min(48%, 312px); }
}
@media (max-width: 900px) {
  .hero { margin-bottom: 28px; }
  .launchers { margin: 26px 0 22px; }
  .composer { width: 100%; min-height: 142px; }
  .studios { display: block; }
  .feature { min-height: 160px; margin-bottom: 8px; }
  .feature video { object-position: center 32%; }
}
@media (max-width: 760px) {
  .home { padding: 12px; }
  .shortcuts a { padding-inline: 8px; height: 32px; font-size: 12px; }
  .shortcuts a:first-child, .shortcuts .user span { display: none; }
  .shortcuts .user { padding: 3px; }
  h1 { font-size: 23px; margin-bottom: 12px; }
  .launchers { grid-template-columns: repeat(2, minmax(0, 1fr)); margin: 20px 0 14px; }
  .tile { border-radius: 11px; }
  .tile-time { left: 8px; bottom: 6px; font-size: 10px; }
  .recent:hover strong, .recent:focus-visible strong { transform: translateY(-15px); }
  .tile strong { left: 8px; bottom: 5px; font-size: 12px; }
  .composer { padding: 14px 12px 10px; font-size: 13px; border-radius: 14px; }
  .composer-tools { gap: 2px; }
  .composer-footer { gap: 4px; }
  .composer-tools .board-select { max-width: 96px; }
  .composer-tools :deep(.skill-trigger) { padding-inline: 3px; }
  .composer-tools .board-select :deep(svg:first-child) { display: none; }
  .composer .mode-button { display: none; }
  .feature { min-height: 140px; }
  #inspiration { margin-top: 24px; }
  .filters label { width: 100%; }
  .idea-detail { grid-template-columns: minmax(0, 1fr); gap: 16px; }
  .idea-detail > :is(img, video) { height: 35dvh; }
  .idea-copy { max-height: 35dvh; }
  .idea-caption { padding-inline: 10px; }
  .idea-caption strong { font-size: 13px; }
  h2 { margin: 15px 0; }
}
@media (prefers-reduced-motion: reduce) {
  .tile, .tile::before, .tile strong, .tile-time { transition: none; }
}
</style>
