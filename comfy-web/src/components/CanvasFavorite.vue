<script setup lang="ts">
import { computed, ref } from 'vue'
import { ElPopover } from 'element-plus'
import { Ban, Funnel, Heart } from '@lucide/vue'
import { Button } from './ui/button'
import FavoriteFilters, { favoriteColors } from './FavoriteFilters.vue'
import { getAssetFavoriteTag, type FavoriteTag } from '../composables/useAssetFavorites'
import { saveFavorite, savingFavorites } from '../composables/useAssetLibrary'

const props = defineProps<{ assetId?: number; filter?: FavoriteTag }>()
const emit = defineEmits<{ filter: [tag: FavoriteTag] }>()
const popover = ref<InstanceType<typeof ElPopover>>()
const tag = computed(() => props.filter ?? getAssetFavoriteTag(props.assetId))
const color = computed(() => favoriteColors.find(item => item.tag === tag.value))
const label = computed(() => (props.assetId ? '收藏资产' : '筛选收藏') + (color.value ? `（${color.value.label}色）` : ''))

function choose(value: FavoriteTag) {
  popover.value?.hide()
  if (props.assetId) {
    if (value !== tag.value) void saveFavorite(props.assetId, value)
  } else {
    emit('filter', value === tag.value ? 0 : value)
  }
}
</script>

<template>
  <ElPopover ref="popover" trigger="click" placement="bottom-end" width="auto" :show-arrow="false"
    :persistent="false" popper-class="canvas-favorite-menu">
    <template #reference>
      <Button class="canvas-favorite nodrag nopan" variant="ghost" :size="assetId ? 'icon-xs' : 'icon-sm'"
        :disabled="!!assetId && savingFavorites.has(assetId)" :aria-label="label" :title="label"
        :aria-pressed="!!tag" :style="{ color: color?.color }" @pointerdown.stop @mousedown.stop @dblclick.stop @click.stop>
        <Heart v-if="assetId" :fill="tag ? 'currentColor' : 'none'" />
        <Funnel v-else :fill="tag ? 'currentColor' : 'none'" />
      </Button>
    </template>
    <div class="favorite-options">
      <Button variant="ghost" size="icon-sm" :title="assetId ? '取消收藏' : '清除筛选'"
        :aria-label="assetId ? '取消收藏' : '清除筛选'" :disabled="!tag" @click="choose(0)"><Ban /></Button>
      <FavoriteFilters :tag="tag" @change="choose" />
    </div>
  </ElPopover>
</template>

<style scoped>
.canvas-favorite { color: var(--color-muted); cursor: pointer; }
.canvas-favorite:hover, .canvas-favorite[aria-expanded=true] { background: var(--color-gray-pale); color: var(--color-text); }
.canvas-favorite:disabled { opacity: .5; }
.favorite-options { display: flex; align-items: center; gap: 3px; color: var(--color-muted); }
.favorite-options :deep(button) { border: 0; background: none; border-radius: var(--radius-sm); }
.favorite-options :deep(.fav-filter-btn) { opacity: 1; }
.favorite-options :deep(button:is(:hover, :focus-visible, .active):not(:disabled)) { background: var(--color-gray-pale); }
.favorite-options :deep(button:focus-visible) { outline: 2px solid var(--color-info); }
</style>

<style>
.el-popover.el-popper.canvas-favorite-menu {
  padding: 6px; background: var(--color-gray-light); border: 0; border-radius: var(--radius-md);
}
</style>
