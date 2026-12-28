<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { refDebounced } from '@vueuse/core'
import { Check, ListChecks, Play, Search, X } from '@lucide/vue'
import { Button } from './ui/button'
import SegmentedControl from './SegmentedControl.vue'
import CanvasFavorite from './CanvasFavorite.vue'
import { favoriteChange, useAssetLibrary, type Asset } from '../composables/useAssetLibrary'
import { getAssetFavoriteTag } from '../composables/useAssetFavorites'
import type { CanvasAsset, CanvasNode } from '../services/canvasGraph'

const ASSET_DRAG_TYPE = 'application/x-comfy-canvas-assets'
const props = defineProps<{
  sources: Map<number, CanvasNode[]>
  assets: Record<number, CanvasAsset>
  busy: boolean
  target: 'canvas' | 'chat'
}>()
const emit = defineEmits<{ locate: [ids: string[]]; attach: [assets: Asset[]]; preview: [asset: Asset]; close: []; 'drag-start': [] }>()
const tabs = [{ value: 'canvas', label: '画布资产' }, { value: 'all', label: '全部资产' }] as const
const scope = ref<'canvas' | 'all'>(props.target === 'chat' ? 'all' : 'canvas')
const all = computed(() => scope.value === 'all')
const query = ref('')
const keyword = refDebounced(query, 250)
const multiple = ref(false)
const selected = ref(new Set<number>())
const grid = ref<HTMLElement>()
const { assets: library, loading, loadingMore, search, favoriteTag, hasMore, loadAssets, loadTrigger } = useAssetLibrary()
favoriteTag.value = 0

watch(scope, () => {
  query.value = ''
  multiple.value = false
})
watch(() => props.target, target => {
  scope.value = target === 'chat' ? 'all' : 'canvas'
})
watch([scope, query, favoriteTag, multiple], () => {
  selected.value.clear()
  if (grid.value) grid.value.scrollTop = 0
})
watch([scope, keyword, favoriteTag], () => {
  if (!all.value) return
  search.value = keyword.value.trim()
  void loadAssets()
}, { immediate: true })
watch(favoriteChange, () => {
  if (all.value && favoriteTag.value) void loadAssets()
})

const items = computed(() => {
  if (all.value) return library.value.map(asset => ({
    ...asset,
    type: asset.asset_type === 'video' ? 'video' : 'image',
    label: asset.location.split(/[/\\]/).pop()!,
    url: '/api/api-proxy/output/' + encodeURIComponent(asset.location.split(/[/\\]/).pop()!),
  }))
  const term = query.value.trim().toLowerCase()
  return Array.from(props.sources).flatMap(([id, nodes]) => {
    const asset = props.assets[id]
    if (!asset || (favoriteTag.value && getAssetFavoriteTag(id) !== favoriteTag.value)) return []
    const source = nodes.find(node => node.data.label.toLowerCase().includes(term))
    const location = decodeURIComponent(asset.url.split('/').pop() || '')
    return source ? [{
      id, location, asset_type: asset.type === 'video' ? 'video' : 'picture',
      type: asset.type, label: source.data.label, url: asset.url,
    }] : []
  })
})
const chosen = computed(() => items.value.filter(item => selected.value.has(item.id)))

function select(item: Asset & { label: string }) {
  if (multiple.value) {
    if (selected.value.has(item.id)) selected.value.delete(item.id)
    else selected.value.add(item.id)
    return
  }
  if (all.value) {
    emit('preview', item)
  } else if (props.target === 'chat') {
    emit('attach', [item])
  } else {
    emit('locate', (props.sources.get(item.id) ?? []).map(node => node.id))
  }
}

function startDrag(event: DragEvent, item: Asset & { label: string }) {
  if (!event.dataTransfer) return
  const dragged = multiple.value && selected.value.has(item.id)
    ? chosen.value : [item]
  event.dataTransfer.effectAllowed = 'copy'
  event.dataTransfer.setData(ASSET_DRAG_TYPE, JSON.stringify(dragged.map(({ id, location, asset_type }) => ({ id, location, asset_type }))))
  emit('drag-start')
}
</script>

<template>
  <aside class="canvas-assets" aria-label="资产管理" @keydown.stop @keydown.esc="emit('close')">
    <Button class="close-assets" variant="ghost" size="icon-xs" aria-label="关闭资产栏" title="关闭资产栏" @click="emit('close')"><X :size="15" /></Button>
    <SegmentedControl v-model="scope" variant="tabs" :options="tabs" label="资产范围" />
    <div class="asset-tools">
      <label class="asset-search">
        <Search :size="15" />
        <input v-model="query" type="search" :placeholder="all ? '搜索文件名…' : '搜索节点…'" :aria-label="all ? '搜索文件名' : '搜索节点'" />
      </label>
      <Button variant="ghost" size="icon-sm" :aria-pressed="multiple" aria-label="多选" title="多选"
        @click="multiple = !multiple"><ListChecks /></Button>
      <CanvasFavorite :filter="favoriteTag" @filter="favoriteTag = $event" />
    </div>
    <div ref="grid" class="asset-scroll">
      <p v-if="all ? loading : busy" role="status">加载中…</p>
      <p v-else-if="!items.length" role="status">{{ query || favoriteTag ? '没有匹配的资产' : all ? '暂无资产' : '当前画布暂无资产' }}</p>
      <div v-else class="asset-grid">
        <div v-for="item in items" :key="item.id" class="asset-tile">
          <button type="button" class="asset-item" :class="{ draggable: all || multiple }" :draggable="all || multiple"
            :title="multiple ? '选择 · 拖动所选资产到画布或 AI 助手 · ' + item.label : all ? '查看 · 拖动到画布或 AI 助手 · ' + item.label : target === 'chat' ? '添加到 AI 助手 · ' + item.label : '定位节点 · ' + item.label"
            :aria-pressed="multiple ? selected.has(item.id) : undefined" :disabled="busy" @click="select(item)"
            @dragstart.stop="startDrag($event, item)">
            <span class="thumbnail">
              <template v-if="item.type === 'video'">
                <video :src="item.url" muted playsinline preload="metadata" />
                <Play class="play" :size="14" fill="currentColor" />
              </template>
              <img v-else :src="item.url" loading="lazy" alt="" />
              <span v-if="multiple" class="check"><Check v-if="selected.has(item.id)" :size="14" /></span>
            </span>
            <span class="caption">{{ item.label }}</span>
          </button>
          <div class="item-favorite" @click.stop><CanvasFavorite :asset-id="item.id" /></div>
        </div>
      </div>
      <div v-if="all && hasMore && !loading" :key="library.length" ref="loadTrigger" class="load-more" role="status">
        {{ loadingMore ? '加载中…' : '' }}
      </div>
    </div>
    <footer v-if="multiple">
      <span>已选 {{ chosen.length }} 项</span>
      <Button variant="ghost" size="sm" @click="multiple = false">取消多选</Button>
      <span>拖动所选资产到画布或 AI 助手</span>
    </footer>
  </aside>
</template>

<style scoped>
.canvas-assets {
  position: absolute; inset: 0 auto 0 0; z-index: 15; width: var(--assets-width, 320px); padding: 56px 14px 14px;
  display: flex; flex-direction: column; gap: 10px; background: var(--color-bg); border: 0; box-shadow: var(--shadow-soft);
}
.close-assets { position: absolute; top: 10px; right: 12px; }
.asset-tools, .asset-search, footer { display: flex; align-items: center; gap: 6px; }
.asset-search { flex: 1; min-width: 0; padding: 0 10px; height: 34px; border-radius: var(--radius-sm); background: var(--color-gray-medium); color: var(--color-muted); }
.asset-search:focus-within { outline: 2px solid var(--color-info); }
.asset-search input { min-width: 0; flex: 1; background: none; border: 0; color: var(--color-text); font-size: 12px; }
.asset-tools button, footer button { cursor: pointer; }
.asset-tools button:hover, footer button:hover:enabled { background: var(--color-gray-pale); color: var(--color-text); }
.asset-tools button[aria-pressed=true] { background: var(--color-gray-light); }
.asset-scroll { flex: 1; overflow-y: auto; overscroll-behavior: contain; scrollbar-width: thin; padding: 4px; margin: 0 -4px; }
.asset-scroll p { padding: 36px 0; text-align: center; color: var(--color-muted); font-size: 13px; }
.asset-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(66px, 1fr)); gap: 14px 8px; }
.asset-tile { position: relative; min-width: 0; }
.asset-item { width: 100%; display: block; cursor: pointer; color: var(--color-text-soft); border-radius: var(--radius-sm); }
.asset-item.draggable { cursor: grab; }
.asset-item.draggable:active { cursor: grabbing; }
.asset-item:disabled { opacity: .5; cursor: default; }
.thumbnail { position: relative; display: block; aspect-ratio: 1; border-radius: var(--radius-sm); overflow: hidden; background: var(--color-gray-deep); }
.thumbnail img, .thumbnail video { width: 100%; height: 100%; object-fit: cover; }
.play { position: absolute; left: 6px; bottom: 6px; }
.caption { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; padding-top: 6px; font-size: 12px; }
.asset-item:hover .thumbnail { outline: 2px solid var(--color-muted); }
.asset-item[aria-pressed=true] .thumbnail { outline: 2px solid var(--color-white); }
.check { position: absolute; top: 5px; left: 5px; display: grid; place-items: center; width: 17px; height: 17px; border-radius: 50%; background: var(--color-gray-light); }
[aria-pressed=true] .check { background: var(--color-white); color: var(--color-black); }
.item-favorite { position: absolute; right: 3px; top: 3px; border-radius: var(--radius-sm); }
@media (hover: hover) {
  .asset-tile:not(:hover, :focus-within) .item-favorite[aria-pressed=false]:not([aria-expanded=true]) { opacity: 0; }
}
.load-more { padding-top: 12px; text-align: center; color: var(--color-muted); font-size: 12px; }
footer { justify-content: space-between; flex-wrap: wrap; color: var(--color-muted); font-size: 11px; }
</style>
