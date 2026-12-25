<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { Activity, ArrowUp, AtSign, FolderClosed, Frame, Plus, Search, SlidersHorizontal, Sparkle, WandSparkles } from '@lucide/vue'
import SegmentedControl from '../components/SegmentedControl.vue'
import { getCurrentUserName } from '../utils/user'
import type { CanvasSummary } from '../api/apiService'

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
const ideas = [
  { cover: 'battle', title: '孤城守望', type: '古装短剧', prompt: '烽烟笼罩的古城前，五位披甲将士并肩而立，乌云间透出金光，低机位群像，史诗电影海报' },
  { cover: 'snow', title: '踏雪而来', type: '古装短剧', prompt: '大雪纷飞，身披灰色毛领斗篷的年轻侠客凝望远山，侧脸特写，冷白色调，画面右侧留白' },
  { cover: 'opera', title: '镜中双影', type: '东方美学', prompt: '两位身着红色戏服的女子背靠背，一位笑一位沉思，青黑色水墨背景，精致珠翠，戏曲海报' },
  { cover: 'sunset', title: '日落之前', type: '人物写真', prompt: '日落时的少女侧脸特写，风吹起几缕发丝，暖橙色逆光照亮眼睛，浅景深，胶片质感' },
  { cover: 'stage', title: '林间舞台', type: '环境设计', prompt: '清晨的阳光穿过古树，一名舞者站在林间圆形舞台上，薄雾升起，广角远景' },
  { cover: 'city', title: '城市午后', type: '人物写真', prompt: '戴针织帽的女孩俯身看向镜头，午后城市天际线虚化，低角度广角摄影，自然光' },
  { cover: 'light', title: '微光之门', type: '环境设计', prompt: '空旷的水面上漂浮着一扇巨大的方形光门，一个人站在门前，青蓝色雾气，极简构图' },
  { cover: 'theatre', title: '纸上戏台', type: '东方美学', prompt: '暖金色灯光照亮小剧场中的纸雕舞台，层层帷幕与纸张折痕清晰可见，微缩景观摄影' },
]
const categories = ['精选', ...new Set(ideas.map(idea => idea.type))].map(label => ({ label, value: label }))
const visibleIdeas = computed(() => ideas.filter(idea =>
  (category.value === '精选' || idea.type === category.value)
  && (idea.title + idea.type + idea.prompt).includes(search.value.trim()),
))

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
        <label><Search :size="16" /><input v-model="search" type="search" placeholder="搜索灵感" aria-label="搜索灵感" /></label>
      </div>
      <h2>创作灵感</h2>
      <div v-if="visibleIdeas.length" class="gallery">
        <button v-for="idea in visibleIdeas" :key="idea.cover" :title="'使用提示词 · ' + idea.title" @click="useIdea(idea.prompt)">
          <img :src="'/assets/studio/' + idea.cover + '.webp'" alt="" />
          <span>{{ idea.title }}</span>
        </button>
      </div>
      <p v-else>没有找到相关灵感，试试其他关键词或分类。</p>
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
.tile video, .feature video, .gallery img {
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
  background: var(--color-surface-base);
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
#inspiration { margin-top: 40px; }
.filters { justify-content: space-between; gap: 20px; }
.filters label { width: min(30%, 312px); color: var(--color-muted); flex-shrink: 0; }
.filters input { color: var(--color-text); }
h2 { margin: 20px 0 18px 15px; }
.gallery button { aspect-ratio: 2; border-radius: var(--radius-md); }
.gallery span { position: absolute; bottom: 12px; left: 14px; }
#inspiration p { color: var(--color-muted); text-align: center; padding: 32px 0; }
@media (max-width: 1350px) {
  .shortcuts { margin-right: 0; }
  .studios { grid-template-columns: 26% minmax(0, 1fr); gap: 10px; }
  .tools { grid-template-rows: repeat(2, 80px); grid-auto-columns: minmax(241px, 1fr); }
  .tool { gap: 10px; }
  .tool video { width: 44%; }
  .feature strong { font-size: 18px; }
}
@media (max-width: 900px) {
  .hero { margin-bottom: 28px; }
  .launchers { margin: 26px 0 22px; }
  .composer { width: 100%; min-height: 142px; }
  .studios { display: block; }
  .feature { min-height: 160px; margin-bottom: 8px; }
  .feature video { object-position: center 32%; }
  .filters { flex-direction: column-reverse; gap: 12px; }
  .filters label { width: 100%; }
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
  .gallery button { aspect-ratio: 1.4; }
  h2 { margin: 15px 0; }
}
@media (prefers-reduced-motion: reduce) {
  .tile, .tile::before, .tile strong, .tile-time { transition: none; }
}
</style>
