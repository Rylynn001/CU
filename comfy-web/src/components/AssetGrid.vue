<script setup lang="ts">
import FavoriteHeart from './FavoriteHeart.vue'
import ProjectManager from './ProjectManager.vue'
import { computed, reactive, ref } from 'vue'
import { useElementSize } from '@vueuse/core'
import { Trash2 } from '@lucide/vue'

interface Asset {
  id: number
  location: string
  asset_type?: string
  tag?: number
}

const props = defineProps<{
  assets: Asset[]
  loading: boolean
  inProject?: boolean
}>()

const emit = defineEmits<{
  preview: [asset: Asset]
  openVideo: [asset: Asset]
  download: [asset: Asset]
  delete: [asset: Asset]
  remove: [asset: Asset]
  setFavorite: [asset: Asset, tag: 0 | 1 | 2 | 3 | 4]
  contextMenu: [event: MouseEvent, asset: Asset]
}>()

const showProjectManager = ref(false)
const currentAssetId = ref<number | undefined>(undefined)

const gallery = ref<HTMLElement>()
const { width: galleryWidth } = useElementSize(gallery)
const ratios = reactive(new Map<number, number>())

function rememberRatio(id: number, event: Event) {
  const media = event.target
  if (media instanceof HTMLImageElement && media.naturalHeight) {
    ratios.set(id, media.naturalWidth / media.naturalHeight)
  } else if (media instanceof HTMLVideoElement && media.videoHeight) {
    ratios.set(id, media.videoWidth / media.videoHeight)
  }
}

const layout = computed(() => {
  const gap = galleryWidth.value < 600 ? 10 : 18
  const count = Math.min(5, Math.max(2, Math.round(galleryWidth.value / 300)))
  const width = Math.max(0, (galleryWidth.value - gap * (count - 1)) / count)
  const heights = Array<number>(count).fill(0)
  // 按最短列排布，只更新位置，避免换列时重新加载图片和视频。
  const items = props.assets.map(asset => {
    const top = Math.min(...heights)
    const column = heights.indexOf(top)
    const height = width / (ratios.get(asset.id) || 1)
    const fileName = asset.location.split(/[/\\]/).pop()
    heights[column] = top + height + gap
    return {
      asset,
      mediaUrl: `/api/api-proxy/output/${fileName}`,
      style: {
        top: top + 'px',
        left: column * (width + gap) + 'px',
        width: width + 'px',
        height: height + 'px',
      },
    }
  })
  return { items, height: Math.max(...heights) - gap }
})

function openAddToProjectDialog(asset: Asset) {
  currentAssetId.value = asset.id
  showProjectManager.value = true
}

function handleProjectManagerClose() {
  showProjectManager.value = false
  currentAssetId.value = undefined
}

function isVideo(asset: Asset): boolean {
  const ext = asset.location.split('.').pop()?.toLowerCase()
  return ['mp4', 'mov', 'avi', 'webm'].includes(ext || '')
}
</script>

<template>
  <div v-if="loading" class="loading">
    <div class="breath-ring">
      <div class="ring r1" /><div class="ring r2" /><div class="ring r3" />
      <div class="center-dot" />
    </div>
    <p class="loading-text">加载中...</p>
  </div>

  <div v-else-if="assets.length === 0" class="empty">
    <div class="empty-orb" />
    <p class="empty-text">{{ inProject ? '该分类下暂无资产' : '暂无资产' }}</p>
  </div>

  <div v-else ref="gallery" class="gallery" :style="{ height: layout.height + 'px' }">
    <div
      v-for="{ asset, mediaUrl, style } in layout.items"
      :key="asset.id"
      :style="style"
      class="gallery-item"
      @contextmenu.prevent="emit('contextMenu', $event, asset)"
    >
      <div
        v-if="isVideo(asset)"
        class="gallery-media video-thumb"
        @click="emit('openVideo', asset)"
      >
        <video :src="mediaUrl" class="gallery-media" preload="metadata"
          @loadedmetadata="rememberRatio(asset.id, $event)" />
        <div class="video-play-icon">▶</div>
      </div>
      <img
        v-else
        :src="mediaUrl"
        class="gallery-media"
        alt=""
        @load="rememberRatio(asset.id, $event)"
        @click="emit('preview', asset)" loading="lazy" />
      <button class="download-btn" @click.stop="emit('download', asset)" title="下载">
        <span>⬇</span>
      </button>
      <div v-if="inProject" class="action-buttons">
        <button class="action-btn delete-btn" title="移除" aria-label="从分类移除" @click.stop="emit('remove', asset)">✕</button>
      </div>
      <div v-else class="action-buttons">
        <button class="action-btn delete-btn" title="删除资产" aria-label="删除资产" @click.stop="emit('delete', asset)">
          <Trash2 :size="14" aria-hidden="true" />
        </button>
        <button class="action-btn folder-btn" @click.stop="openAddToProjectDialog(asset)" title="添加到项目">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>
          </svg>
        </button>
        <span class="fav-slot">
          <FavoriteHeart :tag="asset.tag || 0" @change="(t) => emit('setFavorite', asset, t)" />
        </span>
      </div>
    </div>
  </div>

  <!-- 项目管理器 -->
  <ProjectManager
    v-if="!inProject"
    :visible="showProjectManager"
    :asset-id="currentAssetId"
    mode="add"
    @close="handleProjectManagerClose"
  />
</template>

<style scoped>
.loading {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 24px;
  padding: 80px 0;
}
.loading-text {
  font-size: 13px;
  color: rgba(var(--color-white-rgb), 0.35);
  letter-spacing: 2px;
}
.breath-ring {
  position: relative;
  width: 100px; height: 100px;
  display: flex; align-items: center; justify-content: center;
}
.ring {
  position: absolute;
  border-radius: 50%;
  border: 1.5px solid rgba(var(--color-white-rgb), 0.42);
  animation: breathe 3s ease-in-out infinite;
}
.r1 { width: 100%; height: 100%; animation-delay: 0s; }
.r2 { width: 72%; height: 72%; animation-delay: 0.5s; border-color: rgba(var(--color-white-rgb), 0.2); }
.r3 { width: 44%; height: 44%; animation-delay: 1s; border-color: rgba(var(--color-white-rgb), 0.28); }
.center-dot {
  width: 10px; height: 10px;
  border-radius: 50%;
  background: rgba(var(--color-white-rgb), 0.72);
  animation: pulse-dot 2s ease-in-out infinite;
}
.empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 14px;
  padding: 80px 0;
}
.empty-orb {
  width: 60px; height: 60px;
  border-radius: 50%;
  background: radial-gradient(circle, rgba(var(--color-white-rgb), 0.12) 0%, transparent 70%);
  border: 1px solid rgba(var(--color-white-rgb), 0.13);
  animation: breathe 4s ease-in-out infinite;
}
.empty-text {
  font-size: 12px;
  color: rgba(var(--color-white-rgb), 0.2);
  letter-spacing: 2px;
}
.gallery {
  position: relative;
}
.gallery-item {
  position: absolute;
  border-radius: var(--radius-md);
  overflow: hidden;
  background: var(--color-gray-deep);
  transition: transform 0.2s;
}
.gallery-item:hover {
  transform: translateY(-4px);
}
.gallery-media {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
  cursor: pointer;
}
.video-thumb {
  position: relative;
  background: var(--color-black);
}
.video-play-icon {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 32px;
  color: rgba(var(--color-white-rgb), 0.8);
  background: rgba(var(--color-black-rgb), 0.25);
  transition: background 0.2s;
}
.video-thumb:hover .video-play-icon {
  background: rgba(var(--color-black-rgb), 0.4);
}
.download-btn {
  position: absolute;
  bottom: 10px;
  left: 10px;
  width: 30px; height: 30px;
  border-radius: 50%;
  background: rgba(var(--color-black-rgb), 0.5);
  border: none;
  color: var(--color-white);
  font-size: 13px;
  cursor: pointer;
  display: flex; align-items: center; justify-content: center;
  opacity: 0;
  transition: all 0.2s;
  backdrop-filter: blur(4px);
}
.gallery-item:hover .download-btn { opacity: 1; }
.download-btn:hover { background: rgba(var(--color-white-rgb), 0.18); transform: scale(1.1); }

.action-buttons {
  position: absolute;
  top: 10px;
  right: 10px;
  display: flex;
  gap: 6px;
  align-items: center;
  opacity: 0;
  transition: opacity 0.2s;
  z-index: 2;
}

.gallery-item:hover .action-buttons, .action-buttons:focus-within { opacity: 1; }
.action-btn.delete-btn:hover { color: var(--color-danger); border-color: currentColor; }

.action-btn {
  width: 28px;
  height: 28px;
  border-radius: 50%;
  background: rgba(var(--color-black-rgb), 0.6);
  border: 1px solid rgba(var(--color-white-rgb), 0.2);
  color: rgba(var(--color-white-rgb), 0.85);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: all 0.2s;
  backdrop-filter: blur(4px);
}

.action-btn:hover {
  background: rgba(var(--color-white-rgb), 0.18);
  border-color: rgba(var(--color-white-rgb), 0.28);
  transform: scale(1.1);
}

.fav-slot {
  position: relative;
  top: 0;
  left: 0;
  opacity: 1;
  transition: opacity 0.2s;
  pointer-events: auto;
}

.action-buttons:has(.favorited) { opacity: 1; }

@keyframes breathe {
  0%, 100% { opacity: 1; transform: scale(1); }
  50% { opacity: 0.7; transform: scale(0.95); }
}
@keyframes pulse-dot {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.5; }
}
</style>
