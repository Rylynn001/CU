<script setup lang="ts">
import { ref } from 'vue'

defineProps<{ src: string; isVideo?: boolean; compact?: boolean; label?: string }>()
const emit = defineEmits<{ open: []; measure: [event: Event] }>()
const video = ref<HTMLVideoElement>()
const playing = ref(false)

function playPreview() {
  if (!video.value || !window.matchMedia('(hover: hover)').matches) return
  void video.value.play().catch(() => {})
}

function stopPreview() {
  if (!video.value) return
  video.value.pause()
  if (video.value.readyState > 0) video.value.currentTime = 0
}
</script>

<template>
  <div class="asset-thumbnail" @mouseenter="playPreview" @mouseleave="stopPreview">
    <button type="button" class="preview" :aria-label="label || (isVideo ? '播放视频' : '预览图片')" @click="emit('open')">
      <template v-if="isVideo">
        <video ref="video" :src="src" muted loop playsinline preload="metadata" draggable="false"
          @loadedmetadata="emit('measure', $event)" @playing="playing = true" @pause="playing = false" />
        <span v-show="!playing" class="play-icon" :class="{ compact }" aria-hidden="true">▶</span>
      </template>
      <img v-else :src="src" alt="" loading="lazy" :draggable="!compact" @load="emit('measure', $event)" />
    </button>
    <slot />
  </div>
</template>

<style scoped>
.preview {
  position: relative;
  display: block;
  width: 100%;
  height: 100%;
  padding: 0;
  border: 0;
  background: transparent;
  cursor: pointer;
}
.preview:focus-visible { outline-offset: -2px; }
img, video {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
video { background: var(--color-black); }
.play-icon {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  font-size: 32px;
  color: rgba(var(--color-white-rgb), 0.8);
  background: rgba(var(--color-black-rgb), 0.25);
}
.play-icon.compact { font-size: 16px; }
@media (hover: hover) and (prefers-reduced-motion: no-preference) {
  img, video { transition: transform .24s; }
  .asset-thumbnail:hover .preview :is(img, video),
  .preview:focus-visible :is(img, video) { transform: scale(1.04); }
}
</style>
