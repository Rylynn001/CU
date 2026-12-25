<script lang="ts">
export const favoriteColors = [
  { tag: 1, color: '#f43f5e', label: '红' },
  { tag: 2, color: '#eab308', label: '黄' },
  { tag: 3, color: '#22c55e', label: '绿' },
  { tag: 4, color: '#3b82f6', label: '蓝' },
] as const
</script>

<script setup lang="ts">
import { Heart } from '@lucide/vue'

defineProps<{ tag: number }>()
defineEmits<{ change: [tag: 1 | 2 | 3 | 4] }>()
</script>

<template>
  <button
    v-for="c in favoriteColors" :key="c.tag" type="button" class="fav-filter-btn"
    :class="{ active: tag === c.tag }" :style="{ color: c.color }"
    :aria-pressed="tag === c.tag" :aria-label="`${c.label}色收藏`" :title="`${c.label}色收藏`"
    @click="$emit('change', c.tag)"
  >
    <Heart :size="14" aria-hidden="true" />
  </button>
</template>

<style scoped>
.fav-filter-btn {
  width: 30px; height: 30px;
  border-radius: 50%;
  border: 1px solid rgba(var(--color-white-rgb), 0.1);
  background: rgba(var(--color-white-rgb), 0.03);
  cursor: pointer;
  display: flex; align-items: center; justify-content: center;
  opacity: 0.55;
  transition: opacity .16s, transform .16s, background .16s, border-color .16s;
}
.fav-filter-btn svg { fill: none; }
.fav-filter-btn:hover { opacity: 0.85; transform: scale(1.08); }
.fav-filter-btn.active {
  opacity: 1;
  background: color-mix(in srgb, currentColor 18%, transparent);
  border-color: currentColor;
}
.fav-filter-btn.active svg { fill: currentColor; }
</style>
