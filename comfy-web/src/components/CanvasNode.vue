<script setup lang="ts">
import { computed, inject, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { Handle, Position, useVueFlow, type NodeProps } from '@vue-flow/core'
import { ArrowUp, Box, ChevronDown, CircleDashed, CircleDot, Expand, FileText, FolderOpen, Image, Video, Loader2, Play } from '@lucide/vue'
import { ElButton, ElInput, ElSelect, ElOption, ElInputNumber, ElSwitch, ElCard, ElDropdown, ElDropdownMenu, ElDropdownItem, ElSlider, ElPopover, ElDialog } from 'element-plus'
import { DEPTH_NODE_DEFAULTS, DIRECTOR_NODE, GROUP_NODE, canvasActionsKey, canvasReferences, type CanvasAsset, type CanvasNodeData } from '../services/canvasGraph'
import mediaReferenceInput from './mediaReferenceInput.vue'
import ChatSkillPicker from './ChatSkillPicker.vue'
import SegmentedControl from './SegmentedControl.vue'
import { IMAGE_ASPECT_RATIOS, VIDEO_ASPECT_RATIOS } from '@/constants/aspectRatios'
import { getChatSkills, type ChatSkill } from '@/api/workflow'

const props = defineProps<NodeProps<CanvasNodeData>>()
const actions = inject(canvasActionsKey)!
const { updateNodeInternals, viewport, connectionLookup, findNode, getNodes, getEdges } = useVueFlow()
const references = computed(() => canvasReferences(getNodes.value, actions.assets.value, getEdges.value, props.id))

// 只有当前节点是唯一选中的生成节点时才显示参数面板
const isParameterNode = computed(() => {
  const selected = getNodes.value.filter(n => n.selected && n.type !== GROUP_NODE)
  if (selected.length !== 1) return false
  return selected[0]?.id === props.id
})

const generating = computed(() => props.type.includes('Generation'))
const isDepth = computed(() => props.type === 'remote-depthNode')
const isVideo = computed(() => props.type.includes('video'))
const isText = computed(() => props.type === 'remote-textNode')
const isDirector = computed(() => props.type === DIRECTOR_NODE)
const busy = computed(() => props.data.task?.state === 'pending' || actions.isSubmitting(props.id))
const depthInput = computed(() => references.value[0] ?? actions.assets.value[props.data.inputAssetIds?.[0] ?? 0])
const models = computed(() => isVideo.value ? actions.videoModels.value : actions.imageModels.value)
const selectedModel = computed(() => models.value.find(model => String(model.id) === String(props.data.model)))
const parameterFields = computed(() => (selectedModel.value?.parameters?.fields ?? []).filter(field => !['aspect_ratio', 'ratio', 'size'].includes(field.key)))
const parameterSummary = computed(() => [
  ...parameterFields.value
    .filter(field => field.type === 'select' || field.type === 'slider' || field.type === 'number')
    .map(field => String(parameterValue(field.key, field.default)) + (field.key.includes('duration') ? 's' : '')),
  aspectRatio.value,
].filter(Boolean).join(' · '))
const aspectRatios = computed(() => isVideo.value ? VIDEO_ASPECT_RATIOS : IMAGE_ASPECT_RATIOS)
const aspectRatio = computed(() => String(parameterValue('aspect_ratio', isVideo.value ? '16:9' : '1:1')))
const skills = ref<ChatSkill[]>([])
const selectedSkillId = ref('')
const skillsLoading = ref(false)
const skillsError = ref('')
const promptExpanded = ref(false)
const parameterPopoverOpen = ref(false)
const canOptimizePrompt = computed(() => !busy.value && !!selectedSkillId.value &&
  (!!props.data.prompt.trim() || selectedSkillId.value === 'image-prompt-reverse'))
async function loadSkills() {
  if (skillsLoading.value) return
  skillsLoading.value = true
  skillsError.value = ''
  try {
    skills.value = await getChatSkills()
    if (!skills.value.some(skill => skill.id === selectedSkillId.value)) selectedSkillId.value = ''
  } catch (error) { skillsError.value = error instanceof Error ? error.message : '技能列表加载失败' }
  finally { skillsLoading.value = false }
}
async function optimizePrompt() {
  if (!canOptimizePrompt.value) return
  if (await actions.optimizePrompt(props.id, selectedSkillId.value)) selectedSkillId.value = ''
}
const media = computed<CanvasAsset[]>(() => Object.values(props.data.outputs).flatMap(output =>
  typeof output.value === 'string' ? [] : output.value.assetIds.map(id => actions.assets.value[id] ?? { id, url: '', type: output.dataType === 'VIDEO' ? 'video' : 'image' })
))

function previewMedia(asset = media.value.find(item => item.url)) {
  if (!asset?.url) return
  const images = asset.type === 'image' ? media.value.filter(item => item.type === 'image' && item.url) : undefined
  actions.preview(asset, images)
}

function openMediaPreview(event: MouseEvent, asset: CanvasAsset) {
  event.preventDefault()
  event.stopPropagation()
  previewMedia(asset)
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

function isHandleConnected(handle: CanvasNodeData['handles'][number]) {
  return !!connectionLookup.value.get(`${props.id}-${handle.type}-${handle.id}`)?.size
}
function isHandleNodeActive(handle: CanvasNodeData['handles'][number]) {
  const connections = connectionLookup.value.get(`${props.id}-${handle.type}-${handle.id}`)
  if (!connections?.size) return false
  if (props.selected || props.dragging) return true
  for (const conn of connections.values()) {
    const other = findNode(handle.type === 'source' ? conn.target : conn.source)
    if (other?.selected || other?.dragging) return true
  }
  return false
}

async function refreshBounds() { await nextTick(); updateNodeInternals([props.id]) }
watch(media, refreshBounds)

const nodeArticle = ref<HTMLElement>()
let stopResize: (() => void) | undefined
function startResize(event: PointerEvent) {
  if (event.button !== 0) return
  const element = nodeArticle.value
  if (!element) return
  const bounds = element.getBoundingClientRect()
  const zoom = viewport.value.zoom
  const x = event.clientX
  const y = event.clientY
  const move = (pointer: PointerEvent) => {
    props.data.width = Math.round(Math.max(260, Math.min(1200, (bounds.width + pointer.clientX - x) / zoom)))
    props.data.height = Math.round(Math.max(180, Math.min(1200, (bounds.height + pointer.clientY - y) / zoom)))
    void refreshBounds()
  }
  stopResize = () => {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', finish)
    window.removeEventListener('pointercancel', finish)
  }
  const finish = () => { stopResize?.(); stopResize = undefined }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', finish, { once: true })
  window.addEventListener('pointercancel', finish, { once: true })
}
function resizeWithKeyboard(event: KeyboardEvent) {
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return
  event.preventDefault()
  const dx = event.key === 'ArrowLeft' ? -10 : event.key === 'ArrowRight' ? 10 : 0
  const dy = event.key === 'ArrowUp' ? -10 : event.key === 'ArrowDown' ? 10 : 0
  const el = nodeArticle.value
  if (!el) return
  props.data.width = Math.round(Math.max(260, Math.min(1200, (props.data.width ?? el.offsetWidth) + dx)))
  props.data.height = Math.round(Math.max(180, Math.min(1200, (props.data.height ?? el.offsetHeight) + dy)))
  void refreshBounds()
}
onBeforeUnmount(() => stopResize?.())

const editingLabel = ref(false)
const labelDraft = ref('')
const labelInput = ref<HTMLInputElement>()
async function editLabel() {
  labelDraft.value = props.data.label
  editingLabel.value = true
  await nextTick()
  labelInput.value?.select()
}
function saveLabel() {
  const label = labelDraft.value.trim()
  if (label) props.data.label = label
  editingLabel.value = false
}
function confirmLabel(event: KeyboardEvent) {
  if (event.isComposing) return
  event.preventDefault()
  saveLabel()
}

function setText(value: string) {
  props.data.prompt = value
  props.data.outputs.text = { dataType: 'STRING', value }
}
function setModel(value: string | number) {
  actions.setModel(props.id, String(value))
}
function parameterValue(key: string, fallback?: string | number | boolean) {
  return props.data.parameters?.[key] ?? fallback ?? ''
}
function setParameter(key: string, value: string | number | boolean | undefined) {
  props.data.parameters ??= {}
  if (value !== undefined) props.data.parameters[key] = value
}
function openPromptEditor() {
  parameterPopoverOpen.value = false
  promptExpanded.value = true
}
function handleTop(handle: CanvasNodeData['handles'][number]) {
  const sameType = props.data.handles.filter(item => item.type === handle.type)
  const index = sameType.indexOf(handle)
  return `${((index + 1) / (sameType.length + 1)) * 100}%`
}
function moveHandle(event: PointerEvent) {
  if (event.pointerType === 'touch') return
  const element = event.currentTarget as HTMLElement
  const rect = element.getBoundingClientRect()
  if (!rect.width || !rect.height) return
  const x = ((event.clientX - rect.left - rect.width / 2) / rect.width) * 18
  const y = ((event.clientY - rect.top - rect.height / 2) / rect.height) * 18
  const strength = Math.min(0.3, 6 / (Math.hypot(x, y) || 1))
  element.style.setProperty('--handleX', `${x * strength}px`)
  element.style.setProperty('--handleY', `${y * strength}px`)
}
function resetHandle(event: PointerEvent) {
  const element = event.currentTarget as HTMLElement
  element.style.removeProperty('--handleX')
  element.style.removeProperty('--handleY')
}

function handleCommand(command: string) {
  if (command === 'duplicate') actions.duplicate(props.id)
  if (command === 'delete' && !busy.value) actions.remove(props.id)
}
</script>

<template>
  <article ref="nodeArticle" class="canvas-node" :class="{ selected, generating: busy }" :style="{ width: data.width ? `${data.width}px` : undefined, height: data.height ? `${data.height}px` : undefined }" @dblclick.stop="isDirector ? actions.openDirector(id) : previewMedia()">
    <button
      v-if="data.handles.some(handle => handle.type === 'target')"
      type="button"
      class="node-add node-add-left nodrag nopan"
      aria-label="连接上游节点"
      title="连接上游节点"
      @pointerdown.stop
      @mousedown.stop
      @click.stop="actions.openConnectionMenu(id, 'target', { x: $event.clientX, y: $event.clientY })"
    >+</button>
    <button
      v-if="data.handles.some(handle => handle.type === 'source')"
      type="button"
      class="node-add node-add-right nodrag nopan"
      aria-label="连接下游节点"
      title="连接下游节点"
      @pointerdown.stop
      @mousedown.stop
      @click.stop="actions.openConnectionMenu(id, 'source', { x: $event.clientX, y: $event.clientY })"
    >+</button>
    <header class="node-header">
      <component :is="isDirector ? Box : isText ? FileText : isVideo ? Video : Image" class="node-kind-icon" :size="14" aria-hidden="true" />
      <input
        v-if="editingLabel"
        ref="labelInput"
        v-model="labelDraft"
        class="node-name-input nodrag"
        aria-label="节点名称"
        @pointerdown.stop
        @mousedown.stop
        @dblclick.stop
        @keydown.stop
        @keydown.enter="confirmLabel"
        @keydown.esc.prevent="editingLabel = false"
        @blur="saveLabel"
      />
      <span
        v-else
        class="node-name nodrag"
        :title="`${data.label}（双击编辑名称）`"
        @dblclick.stop="editLabel"
      >{{ data.label }}</span>
      <ElDropdown class="nodrag" trigger="click" placement="bottom-end" :show-timeout="0" :hide-timeout="0" @command="handleCommand">
        <div class="node-menu-trigger">···</div>
        <template #dropdown>
          <ElDropdownMenu>
            <ElDropdownItem command="duplicate">创建副本</ElDropdownItem>
            <ElDropdownItem command="delete" :disabled="busy">移除节点</ElDropdownItem>
          </ElDropdownMenu>
        </template>
      </ElDropdown>
    </header>
    <ElCard class="node-card" shadow="never" :body-style="{ padding: '8px' }">
      <div v-if="isDirector" class="node-empty">
        <Box :size="28" aria-hidden="true" />
        <ElButton class="nodrag" @click.stop="actions.openDirector(id)">打开导演台</ElButton>
      </div>
      <ElInput v-else-if="isText" class="nodrag nowheel" type="textarea" :rows="5" :model-value="data.prompt" placeholder="输入文本，连到生成节点作为提示词" @update:model-value="setText" />
      <div v-else-if="media.length || busy" class="node-preview" :aria-busy="busy">
        <div v-if="busy" class="node-loading" role="status">
          <span>
            <Loader2 class="loading-icon" :size="16" aria-hidden="true" />
            {{ media.length ? '正在重新生成' : isDepth ? '正在生成深度图' : isVideo ? '正在生成视频' : '正在生成图片' }}
          </span>
        </div>
        <div v-if="media.length" class="node-media nopan">
          <template v-for="asset in media" :key="asset.id">
            <div v-if="asset.url && asset.type === 'video'" class="node-video" @mouseenter="playVideoPreview" @mouseleave="pauseVideoPreview" @dblclick="openMediaPreview($event, asset)">
              <video :src="asset.url" muted playsinline preload="metadata" @loadedmetadata="refreshBounds" />
              <button v-if="!busy" type="button" class="node-video-play nodrag nopan" title="播放视频" aria-label="播放视频" @pointerdown.stop @mousedown.stop @click.stop="previewMedia(asset)">
              <Play :size="16" fill="currentColor" aria-hidden="true" />
              </button>
            </div>
            <img v-else-if="asset.url" :src="asset.url" alt="节点图片" draggable="false" @load="refreshBounds" @dblclick="openMediaPreview($event, asset)" />
            <div v-else class="media-missing">资产 {{ asset.id }} 暂不可用</div>
          </template>
        </div>
      </div>
      <div v-else class="node-empty">
        <component :is="isVideo ? Video : Image" :size="24" :stroke-width="1.4" aria-hidden="true" />
        <span>{{ generating ? (isVideo ? '输入描述生成视频' : '输入描述生成图片') : isDepth ? (depthInput?.type === 'video' ? '已选择视频' : depthInput ? '已选择图片' : '连接图片或视频') : '从素材库选择' }}</span>
      </div>
      <p v-if="!busy && data.task?.error" class="node-error" role="alert">{{ data.task.error }}</p>
      <p v-if="!busy && data.task?.warning" class="node-error node-warning" role="status">{{ data.task.warning }}</p>
      <div v-if="!isDepth && !generating && !isText && !isDirector" class="nodrag node-footer">
        <ElButton size="small" circle aria-label="选择素材" title="选择素材" @click="actions.pick(id)"><FolderOpen :size="15" aria-hidden="true" /></ElButton>
      </div>
    </ElCard>
    <button
      v-if="selected"
      class="resize-corner nodrag nopan"
      title="拖动调整节点大小（方向键微调）"
      aria-label="调整节点大小"
      @pointerdown.stop.prevent="startResize"
      @keydown.stop="resizeWithKeyboard"
      @mousedown.stop
      @click.stop
      @dblclick.stop
    />
    <template v-for="handle in data.handles" :key="handle.id">
      <Handle
        :id="handle.id"
        :type="handle.type"
        :position="handle.type === 'target' ? Position.Left : Position.Right"
        class="node-handle"
        :class="{
          connected: isHandleConnected(handle),
          'connected-node-active': isHandleNodeActive(handle),
        }"
        role="button"
        :title="handle.label"
        :aria-label="handle.label"
        :style="{ top: handleTop(handle) }"
        @pointermove="moveHandle"
        @pointerleave="resetHandle"
        @pointercancel="resetHandle"
      >
        <CircleDot class="handle-icon connected-icon" :size="18" aria-hidden="true" />
        <CircleDashed class="handle-icon dashed-icon" :size="18" aria-hidden="true" />
      </Handle>
    </template>
    <section v-if="generating && isParameterNode" class="node-composer nodrag nopan nowheel" @keydown.stop @dblclick.stop>
      <div class="composer-prompt">
        <mediaReferenceInput v-model="data.prompt" :items="references" :disabled="busy" :rows="4" />
        <ElTooltip content="展开编辑提示词" placement="top">
          <button type="button" class="expand-prompt" aria-label="展开编辑提示词" :disabled="busy" @pointerdown.stop @mousedown.stop @click.stop="openPromptEditor">
            <Expand :size="15" aria-hidden="true" />
          </button>
        </ElTooltip>
      </div>
      <div class="composer-toolbar">
        <ElSelect class="composer-model" :model-value="data.model" :disabled="busy" placeholder="选择模型" aria-label="生成模型" @update:model-value="setModel">
          <ElOption v-for="model in models" :key="model.id" :label="model.description || model.name" :value="String(model.id)" />
        </ElSelect>
        <ElPopover v-model:visible="parameterPopoverOpen" trigger="click" placement="bottom-end" :width="340" :teleported="true" :disabled="busy" popper-class="canvas-parameter-popover">
          <template #reference>
            <button type="button" class="parameter-summary" aria-label="选择生成参数" :disabled="busy">
              <span>{{ parameterSummary || '参数' }}</span><ChevronDown :size="14" aria-hidden="true" />
            </button>
          </template>
          <div class="parameter-popover nodrag nopan nowheel" @keydown.stop>
            <div class="parameter-ratio">
              <span>比例</span>
              <SegmentedControl :model-value="aspectRatio" :options="aspectRatios" :disabled="busy" :show-ratio-shapes="true" :label="isVideo ? '视频比例' : '图片比例'" @update:model-value="setParameter('aspect_ratio', $event)" />
            </div>
            <template v-for="field in parameterFields" :key="field.key">
              <label v-if="field.type === 'select' && field.options?.length">{{ field.label }}<ElSelect :model-value="parameterValue(field.key, field.default)" :disabled="busy" @update:model-value="setParameter(field.key, $event)"><ElOption v-for="option in field.options" :key="String(option)" :label="String(option)" :value="option" /></ElSelect></label>
              <label v-else-if="field.type === 'slider' || field.type === 'number'" class="slider-field">
                <span>{{ field.label }}<em class="param-val">{{ parameterValue(field.key, field.default) }}{{ field.key.includes('duration') ? 's' : '' }}</em></span>
                <ElSlider :model-value="Number(parameterValue(field.key, field.default))" :min="field.min ?? 1" :max="field.max ?? 100" :step="field.step ?? 1" :disabled="busy" :show-tooltip="false" @update:model-value="setParameter(field.key, $event)" />
              </label>
              <label v-else-if="field.type === 'boolean'" class="switch-field">{{ field.label }}<ElSwitch :model-value="Boolean(parameterValue(field.key, field.default))" :disabled="busy" @update:model-value="setParameter(field.key, $event)" /></label>
              <label v-else>{{ field.label }}<ElInput :model-value="String(parameterValue(field.key, field.default))" :disabled="busy" @update:model-value="setParameter(field.key, $event)" /></label>
            </template>
          </div>
        </ElPopover>
        <div class="composer-spacer" />
        <ChatSkillPicker v-model="selectedSkillId" :skills="skills" :loading="skillsLoading" :error="skillsError" :disabled="busy" @refresh="loadSkills" />
        <ElButton class="optimize-prompt" size="small" :disabled="!canOptimizePrompt" :title="selectedSkillId ? '使用所选技能优化提示词' : '请先选择技能'" @click="optimizePrompt">优化</ElButton>
        <ElButton class="generate-button" :loading="busy" :disabled="!data.model" :aria-label="busy ? '正在生成' : isVideo ? '生成视频' : '生成图片'" @click="actions.run(id)">
          <ArrowUp v-if="!busy" :size="17" aria-hidden="true" />
        </ElButton>
      </div>
    </section>
    <ElDialog v-model="promptExpanded" :title="isVideo ? '编辑视频提示词' : '编辑图片提示词'" width="min(760px, 88vw)" append-to-body class="prompt-editor-dialog" @keydown.stop>
      <mediaReferenceInput v-model="data.prompt" :items="references" :disabled="busy" :rows="12" />
      <template #footer>
        <ElButton :disabled="busy" @click="promptExpanded = false">完成</ElButton>
      </template>
    </ElDialog>
    <section v-if="isDepth && isParameterNode" class="node-settings nodrag nopan nowheel" @keydown.stop @dblclick.stop>
      <div class="settings-grid">
        <label><span class="depth-slider-label"><span>处理分辨率（112–1008）</span><ElInputNumber class="depth-slider-value" :model-value="Number(parameterValue('process_res', DEPTH_NODE_DEFAULTS.process_res))" :min="112" :max="1008" :step="8" :precision="0" :controls="false" :disabled="busy" aria-label="处理分辨率数值" @update:model-value="setParameter('process_res', $event ?? undefined)" /></span>
          <ElSlider :model-value="Number(parameterValue('process_res', DEPTH_NODE_DEFAULTS.process_res))" :min="112" :max="1008" :step="8" :show-tooltip="false"
            :disabled="busy" aria-label="处理分辨率" @update:model-value="setParameter('process_res', $event ?? undefined)" />
        </label>
        <template v-if="depthInput?.type === 'video'">
          <label><span class="depth-slider-label"><span>抽帧间隔（1–300）</span><ElInputNumber class="depth-slider-value" :model-value="Number(parameterValue('frame_stride', DEPTH_NODE_DEFAULTS.frame_stride))" :min="1" :max="300" :step="1" :precision="0" :controls="false" :disabled="busy" aria-label="抽帧间隔数值" @update:model-value="setParameter('frame_stride', $event ?? undefined)" /></span>
            <ElSlider :model-value="Number(parameterValue('frame_stride', DEPTH_NODE_DEFAULTS.frame_stride))" :min="1" :max="300" :step="1" :show-tooltip="false"
              :disabled="busy" aria-label="抽帧间隔" @update:model-value="setParameter('frame_stride', $event ?? undefined)" />
          </label>
          <label><span class="depth-slider-label"><span>最多处理帧数（1–3000）</span><ElInputNumber class="depth-slider-value" :model-value="Number(parameterValue('max_frames', DEPTH_NODE_DEFAULTS.max_frames))" :min="1" :max="3000" :step="1" :precision="0" :controls="false" :disabled="busy" aria-label="最多处理帧数" @update:model-value="setParameter('max_frames', $event ?? undefined)" /></span>
            <ElSlider :model-value="Number(parameterValue('max_frames', DEPTH_NODE_DEFAULTS.max_frames))" :min="1" :max="3000" :step="1" :show-tooltip="false"
              :disabled="busy" aria-label="最多处理帧数" @update:model-value="setParameter('max_frames', $event ?? undefined)" />
          </label>
        </template>
      </div>
      <ElButton class="generate-button" :loading="busy" :disabled="!depthInput" @click="actions.run(id)">{{ busy ? '正在处理' : '生成深度图' }}</ElButton>
    </section>
  </article>
</template>

<style scoped>
.canvas-node {
  position: relative;
  width: 220px;
  color: var(--el-text-color-primary, var(--color-text));
  text-align: left;
}

.canvas-node.selected { z-index: 2; }

.node-add {
  position: absolute;
  top: 50%;
  z-index: 5;
  display: grid;
  width: 22px;
  height: 22px;
  place-items: center;
  padding: 0;
  border: 1px solid var(--color-border-strong);
  border-radius: 50%;
  background: var(--color-surface-base);
  color: var(--color-info);
  font-size: 17px;
  line-height: 1;
  cursor: pointer;
  opacity: 0;
  pointer-events: none;
  transform: translateY(-50%);
  transition: opacity .16s ease, border-color .16s ease, background .16s ease;
}
.node-add-left { left: -34px; }
.node-add-right { right: -34px; }
.canvas-node:hover .node-add,
.canvas-node:focus-within .node-add { opacity: 1; pointer-events: auto; }
.node-add:hover { border-color: var(--color-info); background: color-mix(in srgb, var(--color-info) 12%, var(--color-surface-base)); }

.node-header {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 4px 8px;
  font-size: 14px;
  line-height: 20px;
}
.node-kind-icon { flex-shrink: 0; color: var(--color-muted); }
.node-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
  user-select: none;
}
.node-name-input {
  flex: 1;
  min-width: 0;
  width: 100%;
  padding: 0 4px;
  border: 1px solid var(--el-color-primary, var(--color-primary));
  border-radius: 3px;
  outline: none;
  background: var(--color-surface-base);
  color: inherit;
  font: inherit;
  font-size: 13px;
  line-height: inherit;
}
.node-menu-trigger {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border-radius: 4px;
  color: var(--color-muted);
  font-size: 16px;
  letter-spacing: 1px;
  cursor: pointer;
  visibility: hidden;
  flex-shrink: 0;
}
.canvas-node:hover .node-menu-trigger,
.canvas-node.selected .node-menu-trigger { visibility: visible; }
.node-menu-trigger:hover { color: var(--color-text); background: var(--color-surface-soft); }

.node-card {
  --el-card-border-color: var(--color-border);
  --el-card-bg-color: var(--color-surface-base);
  min-height: 100px;
  border-radius: 12px;
  box-shadow: 0 8px 24px rgba(var(--color-black-rgb), .14);
}
.node-card :deep(.el-textarea__inner) { padding: 10px; line-height: 1.7; resize: none; box-shadow: none; border-radius: 10px; }

.canvas-node.selected :deep(.el-card) {
  border-color: var(--color-info);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--color-info) 14%, transparent);
}

.node-preview { position: relative; }
.node-preview:has(.node-loading:only-child) { min-height: 120px; }
.node-loading {
  position: absolute;
  inset: 0;
  z-index: 1;
  display: grid;
  place-items: center;
  overflow: hidden;
  border-radius: 9px;
  pointer-events: none;
  background: color-mix(in srgb, var(--color-surface-base) 46%, transparent);
  animation: nodeReveal 180ms ease-out;
}
.node-loading::before {
  content: '';
  position: absolute;
  inset: 0;
  background: linear-gradient(110deg, transparent 20%, rgba(var(--color-info-rgb), .08) 40%,
    rgba(var(--color-info-rgb), .28) 52%, transparent 76%);
  animation: nodeSweep 2.2s ease-in-out infinite;
}
.node-loading span {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 8px 13px;
  border: 1px solid var(--color-border);
  border-radius: 20px;
  background: var(--color-surface-base);
  color: var(--color-text);
  font-size: 13px;
}
.loading-icon {
  color: var(--color-info);
  animation: nodeLoading 1s linear infinite;
}
@keyframes nodeSweep { from { transform: translateX(-100%); } to { transform: translateX(100%); } }
@keyframes nodeReveal { from { opacity: 0; } }
@keyframes nodeLoading { to { transform: rotate(360deg); } }
.node-media img, .node-media video { animation: nodeReveal 220ms ease-out; }
@media (prefers-reduced-motion: reduce) { .loading-icon, .node-loading::before { animation: none; } }

.node-empty { min-height: 120px; display: flex; flex-direction: column; justify-content: center; align-items: center; gap: 10px; color: var(--color-muted); font-size: 13px; }
.node-media { max-height: 360px; overflow: auto; display: grid; gap: 6px; }
.node-media img, .node-media video { display: block; width: 100%; max-height: 300px; object-fit: contain; border-radius: 6px; }
.node-video { position: relative; }
.node-video-play {
  position: absolute;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: var(--color-white);
  cursor: pointer;
  transition: opacity .15s;
}
.node-video:hover .node-video-play { opacity: 0; pointer-events: none; }
.node-video-play:focus-visible { opacity: 1; pointer-events: auto; outline: 2px solid var(--color-white); outline-offset: 3px; }
.media-missing { padding: 30px 10px; color: var(--color-muted); font-size: 12px; }
.node-footer { padding-top: 6px; display: flex; justify-content: flex-end; }
.node-error { color: var(--color-danger); font-size: 12px; padding: 8px; overflow-wrap: anywhere; }
.node-warning { color: var(--color-warning); }

.resize-corner {
  position: absolute;
  right: 2px;
  bottom: 2px;
  width: 10px;
  height: 10px;
  padding: 0;
  border: 1px solid var(--color-border-strong);
  border-radius: 2px;
  background: var(--color-surface-base);
  opacity: 0;
  cursor: nwse-resize;
  transition: opacity .12s;
}
.resize-corner::before { content: ''; position: absolute; inset: -4px; }
.canvas-node:hover .resize-corner,
.canvas-node.selected .resize-corner { opacity: .55; }
.resize-corner:focus-visible { opacity: 1; outline: 1px solid var(--color-primary); }

.node-settings { position: absolute; top: calc(100% + 12px); left: 50%; transform: translateX(-50%); width: 420px; max-width: 80vw; padding: 16px; display: grid; gap: 14px; border: 1px solid var(--color-border); border-radius: 16px; background: color-mix(in srgb, var(--color-surface-base) 94%, transparent); backdrop-filter: blur(18px); box-shadow: var(--shadow-soft); z-index: 10; }
.node-settings :deep(.el-slider__runway), .node-settings :deep(.el-slider__bar) { height: 6px; border-radius: 3px; }
.node-settings :deep(.el-slider__runway) { background: var(--color-border); }
.node-settings :deep(.el-slider__bar) { background: var(--color-text-soft); }
.node-settings :deep(.el-slider__button) { width: 14px; height: 14px; border: 2px solid var(--color-text-soft); background: var(--color-surface-base); }
.depth-slider-label { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.depth-slider-label > span:first-child { min-width: 0; }
.depth-slider-value { width: 72px; flex: 0 0 72px; }
.depth-slider-value :deep(.el-input__wrapper) { min-height: 26px; padding: 0 7px; }
.node-composer {
  position: absolute;
  top: calc(100% + 10px);
  left: 50%;
  z-index: 10;
  box-sizing: border-box;
  width: min(680px, 86vw);
  max-width: min(86vw, 680px);
  padding: 10px;
  transform: translateX(-50%);
  border: 1px solid var(--color-border);
  border-radius: 16px;
  background: color-mix(in srgb, var(--color-surface-base) 96%, transparent);
  box-shadow: var(--shadow-soft);
}
.composer-prompt { position: relative; }
.composer-prompt :deep(.mention-textarea) { background: transparent; }
.composer-prompt :deep(.el-textarea__inner) {
  min-height: 112px !important;
  padding: 10px 38px 8px 10px;
  resize: none;
  line-height: 1.5;
}
.expand-prompt {
  position: absolute;
  top: 5px;
  right: 5px;
  z-index: 2;
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 7px;
  background: var(--color-surface-soft);
  color: var(--color-muted);
  cursor: pointer;
  transition: color 140ms ease-out, background 140ms ease-out;
}
.expand-prompt:hover:not(:disabled) { color: var(--color-text); background: var(--color-border); }
.expand-prompt:disabled { opacity: .5; cursor: not-allowed; }
.expand-prompt:focus-visible, .parameter-summary:focus-visible { outline: 2px solid var(--color-info); outline-offset: 2px; }
.composer-toolbar { display: flex; align-items: center; gap: 7px; padding-top: 8px; }
.composer-model { flex: 0 1 180px; min-width: 110px; }
.composer-toolbar :deep(.el-select__wrapper) { min-height: 34px; border-radius: 9px; box-shadow: none; background: var(--color-surface-soft); }
.composer-spacer { flex: 1; min-width: 4px; }
.parameter-summary {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  max-width: 230px;
  min-width: 0;
  padding: 8px 10px;
  border: 1px solid var(--color-border);
  border-radius: 9px;
  background: var(--color-surface-soft);
  color: var(--color-text);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.parameter-summary span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.parameter-summary svg { flex: 0 0 auto; color: var(--color-muted); }
.parameter-summary:disabled { opacity: .5; cursor: not-allowed; }
.parameter-popover { display: grid; gap: 12px; max-height: min(62vh, 480px); overflow-y: auto; padding: 2px; }
:global(.canvas-parameter-popover.el-popper) {
  border: 1px solid var(--color-border);
  border-radius: 12px;
  background: var(--color-surface-base);
  color: var(--color-text);
  box-shadow: var(--shadow-soft);
}
:global(.canvas-parameter-popover .el-popper__arrow::before) {
  border-color: var(--color-border);
  background: var(--color-surface-base);
}
.parameter-popover label { display: grid; gap: 6px; min-width: 0; color: var(--color-muted); font-size: 12px; }
.parameter-popover :deep(.el-select), .parameter-popover :deep(.el-input) { width: 100%; }
.parameter-ratio { display: grid; gap: 6px; color: var(--color-muted); font-size: 12px; }
.parameter-popover .slider-field > span { display: flex; align-items: center; justify-content: space-between; }
.parameter-popover .param-val { color: var(--color-text); font-style: normal; font-variant-numeric: tabular-nums; }
.parameter-popover .switch-field { display: flex; align-items: center; justify-content: space-between; }
.optimize-prompt { flex: 0 0 auto; }
.composer-toolbar .generate-button {
  flex: 0 0 36px;
  width: 36px;
  height: 36px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: var(--color-surface-soft);
  color: var(--color-text);
}
.composer-toolbar .generate-button:hover:not(:disabled) { background: var(--color-info); color: var(--color-bg); }
.composer-toolbar .generate-button:active { transform: scale(.97); }
.prompt-editor-dialog :deep(.el-dialog) { border: 1px solid var(--color-border); border-radius: 16px; background: var(--color-surface-base); }
.prompt-editor-dialog :deep(.reference-prompt .el-textarea__inner) { min-height: 280px !important; resize: vertical; }
.prompt-editor-dialog :deep(.mention-textarea) { min-height: 280px; }
.settings-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.settings-grid label { min-width: 0; display: grid; gap: 6px; font-size: 11px; color: var(--color-muted); }
.settings-grid .switch-field { display: flex; align-items: center; justify-content: space-between; gap: 10px; min-height: 32px; }
.settings-grid :deep(.el-select), .settings-grid :deep(.el-input-number) { width: 100%; }
.settings-grid .slider-field { grid-column: span 2; gap: 4px; }
.settings-grid .slider-field > span { display: flex; justify-content: space-between; align-items: center; }
.settings-grid .slider-field .param-val { font-style: normal; font-variant-numeric: tabular-nums; color: var(--color-text); font-size: 12px; }
.settings-grid :deep(.el-slider) { width: 100%; }
.generate-button { width: 100%; }
@media (max-width: 620px) {
  .node-composer { max-width: 92vw; }
  .composer-toolbar { flex-wrap: wrap; }
  .composer-model { flex: 1 1 132px; }
  .composer-spacer { display: none; }
  .parameter-summary { flex: 1 1 130px; }
  .optimize-prompt { margin-left: auto; }
}

:deep(.node-handle) {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 14px;
  height: 14px;
  border: 0;
  border-radius: 0;
  background: transparent;
  color: var(--color-muted);
}
:deep(.node-handle.vue-flow__handle-left) { left: -9px; }
:deep(.node-handle.vue-flow__handle-right) { right: -9px; }
:deep(.node-handle)::before { content: ''; position: absolute; inset: -13px; border-radius: 50%; }
:deep(.handle-icon) {
  pointer-events: none;
  opacity: 0;
  transform: translate(var(--handleX, 0px), var(--handleY, 0px));
  transition: opacity .12s ease-out, transform .12s ease-out;
}
:deep(.handle-icon.connected-icon) { display: none; }
:deep(.node-handle.connecting .handle-icon),
:deep(.node-handle.connected .handle-icon),
:deep(.node-handle.connected-node-active .handle-icon) { opacity: 1; }
:deep(.node-handle.connected .dashed-icon) { display: none; }
:deep(.node-handle.connected .connected-icon) { display: block; }
:deep(.node-handle:hover),
:deep(.node-handle.connecting),
:deep(.node-handle[data-connection-status="valid"]) { color: var(--color-primary); }
:deep(.node-handle[data-connection-status="invalid"]) { color: var(--color-danger); cursor: not-allowed; }
@media (prefers-reduced-motion: reduce) { :deep(.handle-icon) { transform: none; transition: none; } }
</style>
