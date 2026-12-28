<script setup lang="ts">
import { onBeforeUnmount, ref, shallowRef } from 'vue'
import { useIntersectionObserver } from '@vueuse/core'
import { getBezierPath, Position } from '@vue-flow/core'
import { Box, FileText, Frame, Heart, Image, Layers, Video } from '@lucide/vue'
import { getCanvas, getCanvasAssets, type CanvasDocument } from '@/api/apiService'
import { DIRECTOR_NODE, GROUP_NODE, type CanvasAsset, type CanvasEdge, type CanvasNode } from '@/services/canvasGraph'

const props = defineProps<{ canvasId: number }>()
const host = ref<HTMLElement>()
const preview = shallowRef<ReturnType<typeof layout>>()
const assets = ref(new Map<number, CanvasAsset>())
const status = ref('加载中…')
const frameWidth = 1792
const frameHeight = 1008

function layout(document: CanvasDocument) {
  const nodes = document.nodes as unknown as CanvasNode[]
  const groups = new Map(nodes.filter(node => node.type === GROUP_NODE).map(node => [node.id, node.position]))
  const boxes = nodes.map(({ id, type, data, position, parentNode, width, height }) => {
    const parent = parentNode ? groups.get(parentNode) : undefined
    const video = type.includes('video')
    const kind = video ? 'video' : type === 'remote-textNode' ? 'text'
      : type === DIRECTOR_NODE ? 'director' : type === 'remote-depthNode' ? 'depth' : 'image'
    const output = data.outputs?.image ?? data.outputs?.video ?? data.outputs?.depth
    const ids = output && typeof output.value !== 'string' ? output.value.assetIds : []
    const x = position.x + (parent?.x ?? 0)
    const y = position.y + (parent?.y ?? 0)
    const w = data.width ?? width ?? (video ? 576 : 324)
    const h = data.height ?? height ?? 324
    return {
      id, kind, label: data.label, group: type === GROUP_NODE,
      x, y, width: w, height: h, centerX: x + w / 2, centerY: y + h / 2,
      assetId: data.activeImageId && ids.includes(data.activeImageId) ? data.activeImageId : ids[0],
    } as const
  })
  // 固定取景范围，只移动取景中心，不随节点数量或间距缩放。
  const content = boxes.filter(box => !box.group)
  const focus = content.find(box => box.assetId) ?? content[0]
  if (!focus) return
  const nearby = content.filter(box => Math.abs(box.centerX - focus.centerX) < frameWidth / 2
    && Math.abs(box.centerY - focus.centerY) < frameHeight / 2)
  const xs = nearby.map(box => box.centerX)
  const ys = nearby.map(box => box.centerY)
  const x = (Math.min(...xs) + Math.max(...xs) - frameWidth) / 2
  const y = (Math.min(...ys) + Math.max(...ys) - frameHeight) / 2
  const visible = boxes.filter(box => box.x < x + frameWidth && box.x + box.width > x
    && box.y - 76 < y + frameHeight && box.y + box.height > y)
  const byId = new Map(boxes.map(box => [box.id, box]))
  const connections = (document.edges as unknown as CanvasEdge[]).map(edge => {
    const from = byId.get(edge.source)
    const to = byId.get(edge.target)
    if (!from || !to) return ''
    return getBezierPath({
      sourceX: from.x + from.width, sourceY: from.centerY, sourcePosition: Position.Right,
      targetX: to.x, targetY: to.centerY, targetPosition: Position.Left, curvature: .5,
    })[0]
  }).join(' ')
  const viewBox = [x, y, frameWidth, frameHeight].join(' ')
  return { viewBox, connections, groups: visible.filter(box => box.group), nodes: visible.filter(box => !box.group) }
}

const controller = new AbortController()
onBeforeUnmount(() => controller.abort())
const { stop } = useIntersectionObserver(host, async ([entry]) => {
  if (!entry?.isIntersecting) return
  stop()
  const { signal } = controller
  try {
    const { document } = await getCanvas(props.canvasId, signal)
    preview.value = layout(document)
    if (!preview.value) {
      status.value = '空白画布'
      return
    }
  } catch {
    status.value = '预览暂不可用'
    return
  }
  const ids = new Set(preview.value.nodes.flatMap(node => node.assetId ? [node.assetId] : []))
  if (!ids.size) return
  const items = await getCanvasAssets([...ids], signal).catch(() => [])
  for (const asset of items) assets.value.set(asset.id, asset)
}, { rootMargin: '120px' })

const icons = { image: Image, video: Video, text: FileText, director: Box, depth: Layers }
</script>

<template>
  <span ref="host" class="preview" aria-hidden="true">
    <svg v-if="preview" class="graph" :viewBox="preview.viewBox">
      <rect v-for="group in preview.groups" :key="group.id" :x="group.x" :y="group.y"
        :width="group.width" :height="group.height" rx="20" fill="var(--color-gray-medium)" />
      <path :d="preview.connections" fill="none"
        stroke="var(--color-faint)" stroke-width="3" />
      <g v-for="node in preview.nodes" :key="node.id" :transform="`translate(${node.x} ${node.y})`">
        <foreignObject y="-76" :width="node.width" height="56">
          <span class="node-title">
            <component :is="icons[node.kind]" :size="36" />
            <span>{{ node.label }}</span>
            <Heart v-if="node.assetId && assets.has(node.assetId)" :size="30" />
          </span>
        </foreignObject>
        <foreignObject :width="node.width" :height="node.height">
          <span class="node-body">
            <template v-if="node.assetId && assets.has(node.assetId)">
              <video v-if="assets.get(node.assetId)?.type === 'video'" :src="assets.get(node.assetId)?.url"
                muted playsinline preload="metadata" @error="assets.delete(node.assetId)" />
              <img v-else :src="assets.get(node.assetId)?.url" alt="" @error="assets.delete(node.assetId)" />
            </template>
            <component v-else :is="icons[node.kind]" :size="52" :stroke-width="1.5" />
          </span>
        </foreignObject>
      </g>
    </svg>
    <span v-else class="status"><Frame :size="20" />{{ status }}</span>
  </span>
</template>

<style scoped>
.preview { position: relative; }
.graph { position: absolute; inset: 0; width: 100%; height: 100%; overflow: hidden; pointer-events: none; color: var(--color-faint); background: var(--color-gray-deep); }
button:enabled:is(:hover, :focus-visible) .graph { background: var(--color-gray-medium); }
.node-title { display: flex; align-items: center; gap: 14px; height: 100%; font-size: 34px; }
.node-title span { flex: 1; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.node-body { display: grid; place-items: center; width: 100%; height: 100%; overflow: hidden; border-radius: 14px; background: var(--color-black); }
.node-body img, .node-body video { width: 100%; height: 100%; object-fit: contain; }
.status { display: grid; justify-items: center; gap: 8px; font-size: 12px; }
</style>
