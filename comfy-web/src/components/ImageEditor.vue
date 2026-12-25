<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount, watch } from 'vue'
import { Canvas, Image as FabricImage, PencilBrush, Rect, IText } from 'fabric'
import { Check, MousePointer2, Pencil, Square, Trash2, Type, Undo2 } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import SegmentedControl from './SegmentedControl.vue'

const props = defineProps<{
  imageSrc: string
  visible: boolean
  confirmLabel?: string
  saving?: boolean
  generateLabel?: string
  inline?: boolean
}>()

const emit = defineEmits<{
  (e: 'confirm', file: File): void
  (e: 'cancel'): void
  (e: 'generate', file: File): void
}>()

const canvasEl = ref<HTMLCanvasElement | null>(null)
const imageState = ref<'loading' | 'ready' | 'failed'>('loading')
const hasAnnotations = ref(false)
let canvas: Canvas | null = null

const tools = [
  { value: 'select', label: '选择' },
  { value: 'brush', label: '画笔' },
  { value: 'rect', label: '矩形' },
] as const
const toolIcons = { select: MousePointer2, brush: Pencil, rect: Square }
type Tool = typeof tools[number]['value']
const activeTool = ref<Tool>('brush')
const brushSize = ref(6)
const brushColor = ref('#ff3b3b')
const fillColor = ref('transparent')

function setTool(tool: Tool) {
  activeTool.value = tool
  if (!canvas) return
  if (tool === 'brush') {
    canvas.isDrawingMode = true
    const brush = new PencilBrush(canvas)
    brush.color = brushColor.value
    brush.width = brushSize.value
    canvas.freeDrawingBrush = brush
  } else {
    canvas.isDrawingMode = false
  }
}

watch(brushColor, (c) => {
  if (canvas?.freeDrawingBrush) canvas.freeDrawingBrush.color = c
})
watch(brushSize, (s) => {
  if (canvas?.freeDrawingBrush) (canvas.freeDrawingBrush as PencilBrush).width = s
})

// 矩形绘制状态
let isDrawingRect = false
let rectStartX = 0
let rectStartY = 0
let activeRect: Rect | null = null

function onMouseDown(opt: any) {
  if (activeTool.value !== 'rect') return
  // 点击已有对象时交给 Fabric 处理拖动/缩放，不要重新创建矩形
  if (opt.target) return
  const pointer = canvas!.getScenePoint(opt.e)
  isDrawingRect = true
  rectStartX = pointer.x
  rectStartY = pointer.y
  activeRect = new Rect({
    left: rectStartX,
    top: rectStartY,
    width: 0,
    height: 0,
    fill: fillColor.value === 'transparent' ? 'transparent' : fillColor.value,
    stroke: brushColor.value,
    strokeWidth: brushSize.value,
    selectable: true,
  })
  canvas!.add(activeRect)
}

function onMouseMove(opt: any) {
  if (!isDrawingRect || !activeRect) return
  const pointer = canvas!.getScenePoint(opt.e)
  const w = pointer.x - rectStartX
  const h = pointer.y - rectStartY
  activeRect.set({
    left: w < 0 ? pointer.x : rectStartX,
    top: h < 0 ? pointer.y : rectStartY,
    width: Math.abs(w),
    height: Math.abs(h),
  })
  canvas!.renderAll()
}

function onMouseUp() {
  if (!isDrawingRect) return
  isDrawingRect = false
  activeRect = null
}

function addText() {
  if (!canvas) return
  const text = new IText('双击编辑', {
    left: 80,
    top: 80,
    fontSize: 24,
    fill: brushColor.value,
    fontFamily: 'Arial',
  })
  canvas.add(text)
  canvas.setActiveObject(text)
  setTool('select')
}

function undo() {
  if (!canvas) return
  const objs = canvas.getObjects()
  if (objs.length > 1) {
    canvas.remove(objs[objs.length - 1])
    canvas.renderAll()
  }
}

function clearAll() {
  if (!canvas) return
  const objs = canvas.getObjects()
  // 保留第一个（背景图）
  for (let i = objs.length - 1; i >= 1; i--) {
    canvas.remove(objs[i])
  }
  canvas.renderAll()
}

async function initCanvas() {
  if (!canvasEl.value) return
  if (canvas) {
    canvas.dispose()
    canvas = null
  }

  const img = new window.Image()
  imageState.value = 'loading'
  hasAnnotations.value = false
  img.crossOrigin = 'anonymous'
  img.onerror = () => { imageState.value = 'failed' }
  img.onload = () => {
    if (!canvasEl.value) return
    const maxW = Math.min(window.innerWidth * 0.85, 900)
    const maxH = window.innerHeight * 0.65
    const scale = Math.min(maxW / img.width, maxH / img.height, 1)
    const w = Math.round(img.width * scale)
    const h = Math.round(img.height * scale)

    canvasEl.value!.width = w
    canvasEl.value!.height = h

    canvas = new Canvas(canvasEl.value!, { width: w, height: h })

    const fabricImg = new FabricImage(img, {
      scaleX: scale,
      scaleY: scale,
      selectable: false,
      evented: false,
    })
    canvas.add(fabricImg)
    canvas.renderAll()

    canvas.on('object:added', () => { hasAnnotations.value = true })
    canvas.on('object:removed', () => { hasAnnotations.value = canvas!.size() > 1 })
    canvas.on('mouse:down', onMouseDown)
    canvas.on('mouse:move', onMouseMove)
    canvas.on('mouse:up', onMouseUp)

    setTool('brush')
    imageState.value = 'ready'
  }
  img.src = props.imageSrc
}

watch(() => props.visible, (v) => {
  if (v) setTimeout(initCanvas, 50)
})

onMounted(() => {
  if (props.visible) initCanvas()
})

onBeforeUnmount(() => {
  canvas?.dispose()
})

function confirm() {
  if (!canvas) return
  const dataUrl = canvas.toDataURL({ format: 'png', multiplier: 1 })
  fetch(dataUrl)
    .then(r => r.blob())
    .then(blob => {
      const file = new File([blob], 'edited.png', { type: 'image/png' })
      emit('confirm', file)
    })
}

function confirmAndGenerate() {
  if (!canvas) return
  const dataUrl = canvas.toDataURL({ format: 'png', multiplier: 1 })
  fetch(dataUrl)
    .then(r => r.blob())
    .then(blob => {
      const file = new File([blob], 'edited.png', { type: 'image/png' })
      emit('generate', file)
    })
}

async function getFile(): Promise<File | null> {
  if (!canvas) return null
  const dataUrl = canvas.toDataURL({ format: 'png', multiplier: 1 })
  const res = await fetch(dataUrl)
  const blob = await res.blob()
  return new File([blob], 'edited.png', { type: 'image/png' })
}

defineExpose({ getFile })
</script>

<template>
  <div
    v-if="visible"
    :class="inline ? 'editor-inline' : 'editor-overlay'"
    :role="inline ? 'group' : 'dialog'"
    :aria-modal="inline ? undefined : true"
    aria-label="编辑图片"
    @click.self="!inline && !saving && emit('cancel')"
  >
    <div class="editor-box" :inert="saving">
      <header v-if="!inline" class="editor-header">
        <h2>编辑图片</h2>
        <Button variant="ghost" class="editor-btn" @click="emit('cancel')">取消</Button>
        <Button class="editor-btn confirm" :disabled="saving || imageState !== 'ready'" @click="confirm">
          <Check v-if="!saving" aria-hidden="true" />
          {{ saving ? '保存中…' : confirmLabel ?? '使用此图' }}
        </Button>
        <Button v-if="generateLabel" class="editor-btn" :disabled="saving || imageState !== 'ready'" @click="confirmAndGenerate">
          {{ generateLabel }}
        </Button>
      </header>

      <div class="canvas-wrap">
        <span v-if="imageState === 'failed'" role="alert">图片加载失败，请关闭后重试</span>
        <span v-else-if="imageState === 'loading'" role="status">正在加载图片…</span>
        <canvas ref="canvasEl" />
      </div>

      <div class="editor-toolbar" :inert="imageState !== 'ready'">
        <div class="tool-group">
          <SegmentedControl :model-value="activeTool" :options="tools" label="标注工具" @update:model-value="setTool">
            <template #icon="{ value }">
              <component :is="toolIcons[value]" :size="16" aria-hidden="true" />
            </template>
          </SegmentedControl>
          <Button class="editor-btn" variant="ghost" title="添加文字" @click="addText">
            <Type aria-hidden="true" />文字
          </Button>
        </div>

        <div class="tool-group">
          <label class="color-pick" title="标注颜色">
            <input v-model="brushColor" type="color" aria-label="标注颜色" />
            <span :style="{ background: brushColor }" />
          </label>
          <label class="brush-size">
            <input v-model.number="brushSize" type="range" min="1" max="40" aria-label="线条粗细" />
            <span>{{ brushSize }} px</span>
          </label>
          <Button class="editor-btn" variant="ghost" size="icon" title="撤销" aria-label="撤销" :disabled="!hasAnnotations" @click="undo">
            <Undo2 aria-hidden="true" />
          </Button>
          <Button class="editor-btn" variant="ghost" size="icon" title="清除标注" aria-label="清除标注" :disabled="!hasAnnotations" @click="clearAll">
            <Trash2 aria-hidden="true" />
          </Button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.editor-overlay {
  position: fixed;
  inset: 0;
  z-index: 9999;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 12px;
  background: rgba(var(--color-black-rgb), 0.75);
}

.editor-box {
  display: flex;
  flex-direction: column;
  min-width: min(680px, 100%);
  max-width: 100%;
  max-height: 100%;
  overflow: hidden;
  border: 0;
  border-radius: var(--radius-lg);
  background: var(--color-gray-deep);
  color: var(--color-text);
  box-shadow: var(--shadow-lift);
}

.editor-inline {
  flex: 1;
  min-width: 0;
  min-height: 0;
}

.editor-inline .editor-box {
  min-width: 0;
  height: 100%;
  border-radius: var(--radius-md);
  box-shadow: none;
}

.editor-header,
.editor-toolbar,
.tool-group {
  display: flex;
  align-items: center;
  gap: 8px;
}

.editor-header {
  padding: 14px 16px;
  flex-wrap: wrap;
}

.editor-header h2 {
  margin-right: auto;
  font-size: 16px;
  font-weight: 600;
}

.canvas-wrap {
  display: flex;
  flex: 1 1 auto;
  overflow: auto;
  padding: 16px;
  background: var(--color-bg);
  color: var(--color-muted);
  font-size: 13px;
}

.canvas-wrap > span + canvas {
  display: none;
}

.canvas-wrap > span,
.canvas-wrap :deep(.canvas-container) {
  flex: none;
  margin: auto;
}

.canvas-wrap > span {
  padding: 64px 0;
}

.editor-toolbar {
  justify-content: center;
  flex-wrap: wrap;
  gap: 12px 24px;
  padding: 14px 12px;
}

.editor-toolbar[inert] {
  opacity: 0.5;
}

.tool-group {
  flex: 1 1 300px;
  max-width: 324px;
  min-width: 0;
}

.tool-group :deep(.segmented-control button) {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 32px;
  font-size: 13px;
}

.editor-btn,
.color-pick {
  height: 36px;
  border: 0;
  border-radius: var(--radius-sm);
  background: var(--color-gray-medium);
  color: var(--color-text-soft);
  cursor: pointer;
  font-size: 13px;
}

.editor-btn:not([data-size="icon"]) {
  padding: 0 14px;
  gap: 6px;
}

.editor-btn.confirm {
  transition-property: box-shadow;
}

.editor-btn:hover:not(:disabled),
.color-pick:hover {
  background: var(--color-gray-pale);
  color: var(--color-white);
}

.editor-btn.confirm:not(:disabled) {
  background: var(--color-white);
  color: var(--color-black);
  font-weight: 600;
}

.editor-btn.confirm:hover:not(:disabled) {
  box-shadow: var(--shadow-lift);
}

.editor-btn:disabled {
  color: var(--color-faint);
  cursor: not-allowed;
  opacity: 1;
}

.color-pick {
  display: grid;
  place-items: center;
  position: relative;
  flex: 0 0 36px;
}

.color-pick input {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  opacity: 0;
  cursor: pointer;
}

.color-pick span {
  width: 20px;
  height: 20px;
  border: 1px solid var(--color-border-strong);
  border-radius: 50%;
}

.brush-size {
  display: flex;
  align-items: center;
  flex: 1;
  min-width: 0;
  gap: 10px;
  color: var(--color-text-soft);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.brush-size input {
  width: 100%;
  min-width: 0;
  height: 24px;
  accent-color: var(--color-white);
  cursor: pointer;
}

.brush-size span {
  min-width: 36px;
  white-space: nowrap;
}

.color-pick:has(:focus-visible),
.brush-size input:focus-visible,
.editor-btn:focus-visible {
  outline: 2px solid var(--color-white);
  outline-offset: 2px;
}

@media (max-width: 600px) {
  .editor-header,
  .canvas-wrap {
    padding: 12px;
  }
}
</style>
