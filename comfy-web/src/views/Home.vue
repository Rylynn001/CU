<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { refDebounced, useIntersectionObserver } from '@vueuse/core'
import { useRouter } from 'vue-router'
import { Activity, ArrowUp, AtSign, FolderClosed, Frame, Play, Plus, Search, SlidersHorizontal, Sparkle, WandSparkles } from '@lucide/vue'
import SegmentedControl from '../components/SegmentedControl.vue'
import { getCurrentUserName } from '../utils/user'
import { searchInspirations, type CanvasSummary, type Inspiration } from '../api/apiService'

defineProps<{ recent: CanvasSummary[] }>()

const router = useRouter()
const userName = getCurrentUserName() || '个人空间'
const modes = [{ value: 'generate', label: '生成' }, { value: 'canvas', label: '画布' }]
const mode = ref('canvas')
const prompt = ref('')
const input = ref<HTMLTextAreaElement>()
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
const keyword = refDebounced(search, 350)
const query = computed(() => {
  const term = keyword.value.trim()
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

function openEditor(path: string, tab?: string) {
  router.push({ path, state: { studioPrompt: prompt.value.trim(), studioTab: tab || '' } })
}

function useIdea(text: string) {
  detailOpen.value = false
  prompt.value = text
  input.value?.focus({ preventScroll: true })
  input.value?.scrollIntoView({ block: 'center' })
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
        <RouterLink class="tile new" to="/canvas?create=1"><Plus :size="32" />新建画布</RouterLink>
        <RouterLink v-for="board in recent.slice(0, 3)" :key="board.id" class="tile recent" :to="{ path: '/canvas', query: { id: board.id } }">
          <Frame :size="19" /><strong :title="board.name">{{ board.name }}</strong><span class="tile-time">{{ formatCanvasTime(board.updated_at) }}</span>
        </RouterLink>
        <RouterLink v-if="!recent.length" class="tile recent" to="/canvas">
          <Frame :size="21" /><strong>我的画布</strong>
        </RouterLink>
      </div>
      <div v-else class="launchers">
        <button
          v-for="item in generators" :key="item.tab" class="tile"
          @mouseenter="playVideoPreview" @mouseleave="pauseVideoPreview"
          @click="openEditor(item.path, item.tab)"
        >
          <video :src="'/assets/videos/' + item.label + '.mp4'" muted playsinline preload="metadata" aria-hidden="true" />
          <strong>{{ item.label }}</strong>
        </button>
      </div>
      <form class="composer" @submit.prevent="prompt.trim() && openEditor(mode === 'canvas' ? '/canvas' : '/image', mode === 'canvas' ? '' : 'txt2img')">
        <textarea ref="input" v-model="prompt" aria-label="创作想法" :placeholder="mode === 'canvas' ? '输入想法或剧本，支持 / 使用技能，@ 添加主体，和 AI 一起创作' : '描述想要的画面，前往图片生成，或点击上方卡片选择创作方式'" />
        <div class="composer-footer">
          <div class="composer-tools" aria-label="创作工具">
            <button type="button" title="聚焦输入框" aria-label="聚焦输入框" @click="input?.focus()"><Plus :size="18" /></button>
            <span><SlidersHorizontal :size="15" />创作设置</span>
            <span><WandSparkles :size="15" />技能</span>
            <span><AtSign :size="15" />@</span>
          </div>
          <div class="composer-actions">
            <button type="button" class="mode-button" @click="mode = mode === 'canvas' ? 'generate' : 'canvas'">{{ mode === 'canvas' ? '自动模式' : '生成模式' }}<span aria-hidden="true">⌄</span></button>
            <button class="composer-submit" :disabled="!prompt.trim()" :title="mode === 'canvas' ? '带入画布' : '带入图片生成'"><ArrowUp :size="18" /></button>
          </div>
        </div>
      </form>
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
          @mouseenter="playVideoPreview" @mouseleave="pauseVideoPreview"
        >
          <video :src="'/assets/videos/' + tool.title + '.mp4'" muted playsinline preload="metadata" aria-hidden="true" />
          <div><strong>{{ tool.title }}</strong><span>{{ tool.desc }}</span></div>
        </RouterLink>
      </div>
    </section>

    <section id="inspiration" aria-label="创作灵感">
      <div class="filters">
        <SegmentedControl v-model="category" variant="tabs" label="灵感分类" :options="categories" />
        <SegmentedControl v-model="mediaType" class="media-types" variant="tabs" label="媒体类型" :options="mediaOptions" />
        <label><Search :size="16" /><input v-model="search" type="search" placeholder="搜索灵感" aria-label="搜索灵感" /></label>
      </div>
      <h2>创作灵感</h2>
      <div v-if="ideas.length" class="gallery">
        <button
          v-for="idea in ideas" :key="idea.id" type="button" aria-haspopup="dialog"
          @mouseenter="previewId = idea.id" @mouseleave="previewId = ''" @click="showIdea(idea)"
        >
          <img :src="idea.thumbnailUrl || idea.imageUrl" loading="lazy" alt="" />
          <template v-if="idea.mediaType === 'video'">
            <video
              v-if="previewId === idea.id" :src="idea.videoUrl" :poster="idea.thumbnailUrl || idea.imageUrl"
              muted autoplay loop playsinline aria-hidden="true"
            />
            <Play v-else class="play-icon" :size="24" fill="currentColor" aria-label="视频" />
          </template>
          <span>{{ idea.title || idea.prompt }}</span>
        </button>
      </div>
      <p v-if="loading" role="status">正在加载灵感…</p>
      <p v-else-if="loadError" role="alert">{{ loadError }} <el-button text @click="loadIdeas">重试</el-button></p>
      <p v-else-if="!ideas.length">没有找到相关灵感，试试其他关键词或分类。</p>
      <div v-else-if="hasMore" ref="loadTrigger" class="load-trigger" />
      <p v-else>已展示全部灵感</p>

      <el-dialog
        v-model="detailOpen" title="灵感详情" width="min(1000px, 94vw)" align-center append-to-body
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
            <small v-if="selected.author || selected.ratio">{{ [selected.author, selected.ratio].filter(Boolean).join(' · ') }}</small>
            <strong>提示词</strong>
            <p>{{ selected.prompt }}</p>
            <el-button :disabled="!selected.prompt" @click="useIdea(selected.prompt)">使用提示词</el-button>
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
.launchers, .gallery {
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
.tile video, .feature video, .gallery img, .gallery video {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  z-index: -2;
  transition: transform .24s;
}
.tile::before, .feature::before, .gallery button::before {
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
.tile:hover video, .feature:hover video, .gallery button:hover img { transform: scale(1.04); }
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
.composer textarea {
  width: 100%;
  min-height: 78px;
  flex: 1;
  resize: none;
  color: var(--color-text);
  line-height: 1.55;
}
.composer textarea::placeholder { color: var(--color-faint); }
.composer-footer, .composer-tools, .composer-actions, .composer-tools span, .composer-tools button, .mode-button {
  display: flex;
  align-items: center;
}
.composer-footer { justify-content: space-between; gap: 16px; }
.composer-tools { gap: 18px; color: var(--color-muted); }
.composer-tools span { gap: 5px; font-size: 12px; white-space: nowrap; }
.composer-tools button {
  justify-content: center;
  width: 28px;
  height: 28px;
  border-radius: 50%;
  color: var(--color-text-soft);
}
.composer-tools button:hover, .mode-button:hover { background: var(--color-selected); }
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
#inspiration { margin-top: 40px; min-height: calc(100vh - 64px); }
.filters { justify-content: space-between; gap: 20px; }
.filters .media-types { width: auto; flex: none; }
.filters label { width: min(24%, 312px); color: var(--color-muted); flex-shrink: 0; }
.filters input { color: var(--color-text); }
h2 { margin: 20px 0 18px 15px; }
.gallery button { aspect-ratio: 4 / 3; border-radius: var(--radius-md); background: var(--color-gray-medium); }
.gallery span { position: absolute; bottom: 12px; left: 14px; right: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.play-icon { position: absolute; top: 10px; right: 10px; padding: 5px; border-radius: 50%; background: rgba(var(--color-black-rgb), .55); }
.load-trigger { height: 1px; }
#inspiration > p { color: var(--color-muted); text-align: center; padding: 32px 0; }
.idea-detail { display: grid; grid-template-columns: 3fr 2fr; gap: 24px; }
.idea-detail > :is(img, video) { width: 100%; height: 62vh; min-width: 0; object-fit: contain; background: var(--color-black); border-radius: var(--radius-md); }
.idea-copy { min-width: 0; max-height: 62vh; display: flex; flex-direction: column; gap: 12px; overflow-wrap: anywhere; }
.idea-copy small { color: var(--color-muted); }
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
  .gallery { grid-template-columns: repeat(2, minmax(0, 1fr)); }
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
  .tile strong, .gallery span { left: 8px; bottom: 5px; font-size: 12px; }
  .composer { padding: 14px 12px 10px; font-size: 13px; border-radius: 14px; }
  .composer-tools { gap: 10px; }
  .composer-tools span { font-size: 11px; }
  .feature { min-height: 140px; }
  #inspiration { margin-top: 24px; }
  .filters label { width: 100%; }
  .idea-detail { grid-template-columns: minmax(0, 1fr); gap: 16px; }
  .idea-detail > :is(img, video) { height: 35dvh; }
  .idea-copy { max-height: 35dvh; }
  .gallery button { aspect-ratio: 1.4; }
  h2 { margin: 15px 0; }
}
@media (prefers-reduced-motion: reduce) {
  .tile, .tile::before, .tile strong, .tile-time { transition: none; }
}
</style>
