<script setup lang="ts">
import { computed, inject, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { Handle, Position, useVueFlow, type NodeProps } from '@vue-flow/core'
import { ArrowUp, Box, ChevronDown, CircleAlert, Expand, FileText, FolderOpen, Image, Pencil, SlidersHorizontal, WandSparkles, Video, Loader2, Play, Plus } from '@lucide/vue'
import { ElButton, ElInput, ElSelect, ElOption, ElInputNumber, ElSwitch, ElCard, ElSlider, ElPopover, ElDialog, ElTooltip } from 'element-plus'
import { DEPTH_NODE_DEFAULTS, DIRECTOR_NODE, GROUP_NODE, canvasActionsKey, canvasReferences, seedanceTask, seedanceVersion, type CanvasAsset, type CanvasNode, type CanvasNodeData } from '../services/canvasGraph'
import mediaReferenceInput from './mediaReferenceInput.vue'
import ChatSkillPicker from './ChatSkillPicker.vue'
import SegmentedControl from './SegmentedControl.vue'
import CanvasFavorite from './CanvasFavorite.vue'
import { IMAGE_ASPECT_RATIOS, VIDEO_ASPECT_RATIOS } from '@/constants/aspectRatios'
import { DEFAULT_CHAT_SKILLS, getChatSkills, type ChatSkill } from '@/api/workflow'

const props = defineProps<NodeProps<CanvasNodeData>>()
const actions = inject(canvasActionsKey)!
const { updateNodeInternals, viewport, getNodes, getEdges } = useVueFlow()
const references = computed(() => canvasReferences(getNodes.value as CanvasNode[], actions.assets.value, getEdges.value, props.id))

const isSingleSelected = computed(() => {
  if (!props.selected) return false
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
const generationError = computed(() => {
  if (busy.value) return ''
  const task = props.data.task
  return actions.submissionError(props.id) || task?.error?.trim() || (task?.state === 'failed' ? '请重试' : '')
})
const depthInput = computed(() => references.value[0] ?? actions.assets.value[props.data.inputAssetIds?.[0] ?? 0])
const models = computed(() => isVideo.value ? actions.videoModels.value : actions.imageModels.value)
const selectedModel = computed(() => models.value.find(model => String(model.id) === String(props.data.model)))
const seedance = computed(() => isVideo.value && seedanceVersion(selectedModel.value))
const videoTask = computed(() => seedance.value === '2.5' ? seedanceTask(props.data.parameters, references.value) : undefined)
const taskOptions = computed(() => {
  if (videoTask.value?.type === 'text') return [{ value: 'text', label: '文生视频' }]
  const options = [{ value: 'reference', label: '多模态参考' }]
  if (videoTask.value?.hasVideo) options.push({ value: 'edit', label: '视频编辑' }, { value: 'extend', label: '视频延长' })
  return options
})
const ratioLocked = computed(() => videoTask.value?.type === 'edit' || videoTask.value?.type === 'extend')
const durationField = computed(() => selectedModel.value?.parameters?.fields?.find(field => field.key === 'duration'))
const duration = computed(() => Number(parameterValue('duration', durationField.value?.default ?? -1)))
const imageOptionLabels: Record<string, string> = {
  auto: '自动', low: '低', medium: '中', high: '高', xhigh: '超高', max: '最高',
  opaque: '不透明', transparent: '透明', png: 'PNG', jpeg: 'JPEG', webp: 'WebP',
}
const parameterFields = computed(() => {
  const fields = selectedModel.value?.parameters?.fields ?? []
  const hidden = ['aspect_ratio', 'ratio', 'size']
  if (videoTask.value) hidden.push('omni_reference_task_type', 'extend_direction')
  const visible = fields.filter(field => !hidden.includes(field.key))
  if (videoTask.value && !durationField.value) visible.push({ key: 'duration', label: '时长', type: 'number', default: -1 })
  return visible.map(field => {
    if (!isVideo.value && field.key === 'n' && field.type === 'number' && field.min === 1 && field.max && field.max <= 10 && field.step === 1) {
      return { ...field, type: 'select' as const, options: Array.from({ length: field.max }, (_, index) => index + 1) }
    }
    return field
  })
})
const parameterSummary = computed(() => [
  ...parameterFields.value
    .filter(field => field.type === 'select' || field.type === 'slider' || field.type === 'number')
    .map(field => {
      const value = String(parameterValue(field.key, field.default))
      if (seedance.value && field.key === 'duration' && duration.value === -1) return '自动时长'
      if (isVideo.value) return value + (field.key.includes('duration') ? 's' : '')
      return field.key === 'n' ? value + '张' : imageOptionLabels[value] ?? value
    }),
  videoTask.value && aspectRatio.value === 'auto' ? '自动比例' : aspectRatio.value,
].filter(Boolean).join(' · '))
const aspectRatios = computed(() => isVideo.value ? VIDEO_ASPECT_RATIOS : IMAGE_ASPECT_RATIOS)
const aspectRatio = computed(() => String(parameterValue('aspect_ratio', isVideo.value ? '16:9' : '1:1')))
const skills = ref<ChatSkill[]>([])
const selectedSkillId = ref('')
const skillsLoading = ref(false)
const skillsError = ref('')
const promptExpanded = ref(false)
const parameterPopoverOpen = ref(false)
const parameterPopover = ref<InstanceType<typeof ElPopover>>()
const optimizationSkillId = computed(() => selectedSkillId.value || (isVideo.value ? 'seedance-prompt' : 'gpt-image-2-style-library'))
const canOptimizePrompt = computed(() => !busy.value &&
  (!!props.data.prompt.trim() || optimizationSkillId.value === 'image-prompt-reverse'))
const canSubmitPrompt = computed(() => selectedSkillId.value ? canOptimizePrompt.value : !busy.value && !!props.data.model)
function submitPrompt() {
  if (!canSubmitPrompt.value) return
  if (selectedSkillId.value) return optimizePrompt()
  return actions.run(props.id)
}
async function loadSkills() {
  if (skillsLoading.value) return
  skillsLoading.value = true
  skillsError.value = ''
  try {
    const loadedSkills = await getChatSkills()
    skills.value = loadedSkills.length ? loadedSkills : DEFAULT_CHAT_SKILLS
    if (!skills.value.some(skill => skill.id === selectedSkillId.value)) selectedSkillId.value = ''
  } catch (error) {
    skills.value = DEFAULT_CHAT_SKILLS
    skillsError.value = error instanceof Error ? error.message : '技能列表加载失败'
  }
  finally { skillsLoading.value = false }
}
async function optimizePrompt() {
  if (!canOptimizePrompt.value) return
  if (await actions.optimizePrompt(props.id, optimizationSkillId.value)) selectedSkillId.value = ''
}
const media = computed<CanvasAsset[]>(() => Object.values(props.data.outputs).flatMap(output =>
  typeof output.value === 'string' ? [] : output.value.assetIds.map(id => actions.assets.value[id] ?? { id, url: '', type: output.dataType === 'VIDEO' ? 'video' : 'image' })
))
const previewImages = computed(() => media.value.filter(item => item.type === 'image' && item.url))
const activeImageIndex = computed(() => Math.max(0, previewImages.value.findIndex(item => item.id === props.data.activeImageId)))
const displayedMedia = computed(() => {
  if (media.value.length < 2 || !props.data.outputs.image) return media.value
  return [previewImages.value[activeImageIndex.value] ?? media.value[0]!]
})
const editableImage = computed(() => {
  if (!isSingleSelected.value || !props.data.outputs.image) return
  const asset = displayedMedia.value[0]
  return asset?.type === 'image' && asset.url ? asset : undefined
})
const favoriteAsset = computed(() => {
  if (displayedMedia.value.length) return displayedMedia.value.length === 1 ? displayedMedia.value[0] : undefined
  if (isDepth.value) return depthInput.value
  return undefined
})

function previewMedia(asset = displayedMedia.value.find(item => item.url)) {
  if (!asset?.url) return
  const images = asset.type === 'image' ? previewImages.value : undefined
  actions.preview(asset, images, images && images.length > 1 ? props.id : undefined)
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

const measuredMedia = ref<{ id: number; ratio: number }>()
function measureMedia(asset: CanvasAsset, event: Event) {
  if (!generating.value || asset.id !== displayedMedia.value[0]?.id) return
  const element = event.currentTarget as HTMLImageElement | HTMLVideoElement
  const width = 'videoWidth' in element ? element.videoWidth : element.naturalWidth
  const height = 'videoHeight' in element ? element.videoHeight : element.naturalHeight
  if (width && height) measuredMedia.value = { id: asset.id, ratio: width / height }
}

const nodeRatio = computed(() => {
  if (!generating.value) return
  if (aspectRatio.value === 'auto') {
    const media = measuredMedia.value
    return media && media.id === displayedMedia.value[0]?.id ? media.ratio : undefined
  }
  const option = aspectRatios.value.find(item => item.value === aspectRatio.value)
  return option && option.width / option.height
})
const nodeSize = computed(() => {
  const width = props.data.width ?? (isVideo.value ? 576 : 324)
  const ratio = nodeRatio.value
  if (!ratio) return { width, height: props.data.height ?? 324 }
  // 竖屏预览限制长边，避免把下方的操作面板推得过远。
  const height = Math.min(width / ratio, props.data.width ? 1200 : 432)
  return { width: height * ratio, height }
})
watch(nodeSize, async () => {
  await nextTick()
  updateNodeInternals([props.id])
  if (parameterPopoverOpen.value) void parameterPopover.value?.popperRef?.popperInstanceRef?.update()
})

const nodeArticle = ref<HTMLElement>()
const nodeStyle = computed(() => ({
  '--node-width': `${nodeSize.value.width}px`,
  height: `${nodeSize.value.height}px`,
  '--canvas-zoom': viewport.value.zoom,
  '--inverse-zoom': 1 / viewport.value.zoom,
}))
const composerCollapsed = ref(false)
let stopResize: (() => void) | undefined
function resizeNode(width: number, height: number, dx: number, dy: number) {
  const ratio = nodeRatio.value
  if (ratio) {
    // 将拖动量投影到节点对角线，横向和纵向拖动都能等比缩放。
    const delta = (dx * ratio + dy) * ratio / (ratio * ratio + 1)
    props.data.width = Math.min(1200, 1200 * ratio, Math.max(240, width + delta))
    props.data.height = props.data.width / ratio
  } else {
    props.data.width = Math.round(Math.max(260, Math.min(1200, width + dx)))
    props.data.height = Math.round(Math.max(180, Math.min(1200, height + dy)))
  }
}
function startResize(event: PointerEvent) {
  if (event.button !== 0) return
  const element = nodeArticle.value
  if (!element) return
  const bounds = element.getBoundingClientRect()
  const zoom = viewport.value.zoom
  const x = event.clientX
  const y = event.clientY
  const move = (pointer: PointerEvent) => {
    resizeNode(bounds.width / zoom, bounds.height / zoom, (pointer.clientX - x) / zoom, (pointer.clientY - y) / zoom)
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
  resizeNode(nodeSize.value.width, nodeSize.value.height, dx, dy)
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
  return videoTask.value?.parameters[key] ?? props.data.parameters?.[key] ?? fallback ?? ''
}
function setParameter(key: string, value: string | number | boolean | undefined) {
  props.data.parameters ??= {}
  if (value !== undefined) props.data.parameters[key] = value
}
function setDurationMode(mode: string) {
  if (mode === 'auto') setParameter('duration', -1)
  else if (duration.value === -1) {
    const seconds = Number(durationField.value?.default)
    setParameter('duration', seconds > 0 ? seconds : 8)
  }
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
  const ball = element.firstElementChild as HTMLElement
  const x = event.clientX - rect.left - (ball.offsetLeft + ball.offsetWidth / 2)
  const y = event.clientY - rect.top
  const distance = Math.hypot(x, y)
  const strength = distance > 60 ? 0 : Math.min(.3, 6 / (distance || 1))
  element.style.setProperty('--handleX', `${x * strength}px`)
  element.style.setProperty('--handleY', `${y * strength}px`)
}
function resetHandle(event: PointerEvent) {
  const element = event.currentTarget as HTMLElement
  element.style.removeProperty('--handleX')
  element.style.removeProperty('--handleY')
}

</script>

<template>
  <article ref="nodeArticle" class="canvas-node" :class="{ selected, generating: busy, 'text-node': isText }" :style="nodeStyle" @dblclick.stop="isDirector ? actions.openDirector(id) : previewMedia()">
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
      <ElButton v-if="editableImage" class="node-edit-image nodrag nopan" size="small" :disabled="busy"
        @pointerdown.stop @mousedown.stop @dblclick.stop @click.stop="actions.editImage(id, editableImage.id)">
        <Pencil :size="13" aria-hidden="true" />编辑图片
      </ElButton>
      <CanvasFavorite v-if="favoriteAsset?.url" :asset-id="favoriteAsset.id" />
    </header>
    <ElCard class="node-card" :class="{ 'media-card': !isText && !isDirector }" shadow="never" :body-style="{ padding: '8px' }">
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
        <div v-if="displayedMedia.length" class="node-media nopan">
          <div v-for="asset in displayedMedia" :key="asset.id" class="media-item">
            <div v-if="asset.url && asset.type === 'video'" class="node-video" @mouseenter="playVideoPreview" @mouseleave="pauseVideoPreview" @dblclick="openMediaPreview($event, asset)">
              <video :src="asset.url" muted playsinline preload="metadata" @loadedmetadata="measureMedia(asset, $event)" />
              <button v-if="!busy" type="button" class="node-video-play nodrag nopan" title="播放视频" aria-label="播放视频" @pointerdown.stop @mousedown.stop @click.stop="previewMedia(asset)">
              <Play :size="16" fill="currentColor" aria-hidden="true" />
              </button>
            </div>
            <img v-else-if="asset.url" :src="asset.url" alt="节点图片" draggable="false"
              @load="measureMedia(asset, $event)" @dblclick="openMediaPreview($event, asset)" />
            <div v-else class="media-missing">资产 {{ asset.id }} 暂不可用</div>
            <ElButton v-if="previewImages.length > 1" class="image-count nodrag nopan" size="small"
              title="查看全部图片" aria-label="查看全部图片" @pointerdown.stop @mousedown.stop @dblclick.stop @click.stop="previewMedia(asset)">
              {{ activeImageIndex + 1 }} / {{ previewImages.length }}
            </ElButton>
            <div v-if="displayedMedia.length > 1 && asset.url" class="media-favorite"><CanvasFavorite :asset-id="asset.id" /></div>
          </div>
        </div>
      </div>
      <div v-else-if="!generationError" class="node-empty" :aria-label="isVideo ? '视频预览' : '图片预览'">
        <component :is="isVideo ? Video : Image" :size="20" :stroke-width="1.5" aria-hidden="true" />
        <span v-if="isDepth">{{ depthInput?.type === 'video' ? '已选择视频' : depthInput ? '已选择图片' : '连接图片或视频' }}</span>
      </div>
      <div v-if="generationError" class="node-error nowheel" role="alert" @dblclick.stop>
        <strong><CircleAlert :size="16" aria-hidden="true" />{{ isVideo ? '视频' : '图片' }}生成失败</strong>
        {{ generationError }}
      </div>
      <p v-else-if="!busy && data.task?.warning" class="node-error node-warning nowheel" role="status">{{ data.task.warning }}</p>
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
    <!-- 导出连线只标记来源，不参与素材输入和手动连接。 -->
    <Handle v-if="isDirector" id="export" type="source" :position="Position.Right" :connectable="false" class="node-handle invisible" />
    <Handle v-else-if="type === 'remote-imageNode' || type === 'remote-videoNode'" id="origin" type="target" :position="Position.Left" :connectable="false" class="node-handle invisible" />
    <template v-for="handle in data.handles" :key="handle.id">
      <Handle
        :id="handle.id"
        :type="handle.type"
        :position="handle.type === 'target' ? Position.Left : Position.Right"
        class="node-handle"
        role="button"
        :title="`拖动连接：${handle.label}`"
        :aria-label="handle.label"
        :style="{ top: handleTop(handle) }"
        @pointermove="moveHandle"
        @pointerleave="resetHandle"
        @pointercancel="resetHandle"
      >
        <span class="handle-affordance"><Plus class="handle-icon" :size="12" :stroke-width="1.5" aria-hidden="true" /></span>
      </Handle>
    </template>
    <section v-if="generating && isSingleSelected" class="node-composer nodrag nopan nowheel"
      :style="{ '--node-x': `${position.x * viewport.zoom + viewport.x}px` }" @keydown.stop @dblclick.stop>
      <div class="composer-options">
        <div class="composer-skill"><span class="composer-option-icon"><WandSparkles :size="22" /></span><ChatSkillPicker v-model="selectedSkillId" show-label :skills="skills" :loading="skillsLoading" :error="skillsError" :disabled="busy" @refresh="loadSkills" /></div>
        <button type="button" class="composer-option" :disabled="!canOptimizePrompt" :title="selectedSkillId ? '使用所选技能优化提示词' : isVideo ? '使用视频提示词技能优化' : '使用图片提示词技能优化'" @click="optimizePrompt"><span class="composer-option-icon"><component :is="isVideo ? Video : Image" :size="22" /></span><span>优化提示词</span></button>
        <button type="button" class="composer-option" :disabled="busy" @click="parameterPopoverOpen = !parameterPopoverOpen"><span class="composer-option-icon"><SlidersHorizontal :size="22" /></span><span><small>生成设置</small>参数 <span class="option-plus">+</span></span></button>
        <button type="button" class="composer-collapse" :aria-expanded="!composerCollapsed" :aria-label="composerCollapsed ? '展开参数面板' : '收起参数面板'" @click="composerCollapsed = !composerCollapsed"><ChevronDown :size="15" /></button>
      </div>
      <div v-show="!composerCollapsed" class="composer-body">
      <div v-if="videoTask" class="video-task">
        <SegmentedControl variant="tabs" label="视频任务类型" :model-value="videoTask.type" :options="taskOptions" :disabled="busy || !videoTask.hasVideo" @update:model-value="setParameter('omni_reference_task_type', $event)" />
        <span v-if="videoTask.type === 'edit'">待编辑视频需为 4–30 秒，比例和时长跟随原视频</span>
        <SegmentedControl v-if="videoTask.type === 'extend'" label="延长方向" :model-value="String(videoTask.parameters.extend_direction)" :options="[{ value: 'forward', label: '向前延长' }, { value: 'backward', label: '向后延长' }]" :disabled="busy" @update:model-value="setParameter('extend_direction', $event)" />
      </div>
      <div class="composer-head">
        <div class="composer-references">
          <button v-for="reference in references" :key="reference.id" type="button" class="composer-reference" :disabled="busy || !reference.url" :title="`${reference.mention} · ${reference.label}`" :aria-label="`预览${reference.label} ${reference.mention}`" @pointerdown.stop @mousedown.stop @click.stop="actions.preview(reference)">
            <span class="composer-reference-image" :style="{ backgroundImage: reference.url ? `url(${reference.url})` : undefined }" aria-hidden="true" />
            <span>{{ reference.mention }}</span>
          </button>
          <button type="button" class="composer-asset-button" aria-label="添加参考素材" title="添加参考素材" :disabled="busy" @click.stop="actions.pick(id)"><Plus :size="18" /></button>
        </div>
      </div>
      <div class="composer-prompt">
        <mediaReferenceInput v-model="data.prompt" :items="references" :disabled="busy" :rows="3" :show-references="false" placeholder="使用 @ 快速调用参考内容，例如：@图片1 的构图、@视频1 的动作" />
        <ElTooltip content="展开编辑提示词" placement="top">
          <button type="button" class="expand-prompt" aria-label="展开编辑提示词" :disabled="busy" @pointerdown.stop @mousedown.stop @click.stop="openPromptEditor">
            <Expand :size="15" aria-hidden="true" />
          </button>
        </ElTooltip>
      </div>
      <div class="composer-toolbar" :class="{ 'video-task-toolbar': videoTask }">
        <ElSelect class="composer-model" popper-class="canvas-parameter-popover" :model-value="data.model" :disabled="busy" placeholder="选择模型" aria-label="生成模型" @update:model-value="setModel">
          <ElOption v-for="model in models" :key="model.id" :label="model.description || model.name" :value="String(model.id)" />
        </ElSelect>
        <ElPopover ref="parameterPopover" v-model:visible="parameterPopoverOpen" trigger="click" placement="bottom-end" :width="340" :teleported="true" :disabled="busy" popper-class="canvas-parameter-popover">
          <template #reference>
            <button type="button" class="parameter-summary" aria-label="选择生成参数" :disabled="busy">
              <span>{{ parameterSummary || '参数' }}</span><ChevronDown :size="14" aria-hidden="true" />
            </button>
          </template>
          <div class="parameter-popover nodrag nopan nowheel" @keydown.stop>
            <div class="parameter-ratio">
              <span>比例</span>
              <SegmentedControl :model-value="aspectRatio" :options="aspectRatios" :disabled="busy || ratioLocked" :show-ratio-shapes="true" :label="isVideo ? '视频比例' : '图片比例'" @update:model-value="setParameter('aspect_ratio', $event)" />
            </div>
            <template v-for="field in parameterFields" :key="field.key">
              <div v-if="seedance && field.key === 'duration'" class="parameter-choices slider-field">
                <span>生成时长<em v-if="duration !== -1" class="param-val">{{ duration }} 秒</em></span>
                <SegmentedControl label="生成时长" :model-value="duration === -1 ? 'auto' : 'manual'"
                  :options="[{ value: 'auto', label: '自动' }, { value: 'manual', label: '自定义' }]"
                  :disabled="busy || videoTask?.type === 'edit'"
                  @update:model-value="setDurationMode" />
                <ElSlider v-if="duration !== -1" :model-value="duration" :min="Math.max(4, field.min ?? 4)" :max="field.max ?? (videoTask ? 30 : 15)" :step="1" :disabled="busy" :show-tooltip="false" aria-label="生成秒数" @update:model-value="setParameter('duration', Number($event))" />
              </div>
              <div v-else-if="field.type === 'select' && field.options?.length" class="parameter-choices">
                <span>{{ field.label }}</span>
                <SegmentedControl
                  :model-value="String(parameterValue(field.key, field.default))"
                  :options="field.options.map(value => ({ value, label: isVideo ? String(value) : imageOptionLabels[value] ?? String(value) }))"
                  :label="field.label"
                  :disabled="busy"
                  @update:model-value="setParameter(field.key, $event)"
                />
              </div>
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
        <ElButton class="generate-button" :loading="busy" :disabled="!canSubmitPrompt" :aria-label="busy ? '正在生成' : selectedSkillId ? '发送给助手' : isVideo ? '生成视频' : '生成图片'" @click="submitPrompt">
          <template v-if="!busy" #default>
            <ArrowUp :size="17" aria-hidden="true" />
          </template>
        </ElButton>
      </div>
      </div>
    </section>
    <ElDialog v-model="promptExpanded" :title="isVideo ? '编辑视频提示词' : '编辑图片提示词'" width="min(760px, 88vw)" append-to-body class="prompt-editor-dialog" @keydown.stop>
      <mediaReferenceInput v-model="data.prompt" class="expanded-prompt" :items="references" :disabled="busy" :rows="12" />
      <template #footer>
        <ElButton :disabled="busy" @click="promptExpanded = false">完成</ElButton>
      </template>
    </ElDialog>
    <section v-if="isDepth && isSingleSelected" class="node-settings nodrag nopan nowheel" @keydown.stop @dblclick.stop>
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
  width: var(--node-width);
  color: var(--el-text-color-primary, var(--color-text));
  text-align: left;
}

.canvas-node.selected { z-index: 2; }

.node-header {
  position: absolute;
  bottom: calc(100% + 8px * var(--inverse-zoom));
  left: 0;
  width: calc(100% * var(--canvas-zoom));
  height: 20px;
  transform: scale(var(--inverse-zoom));
  transform-origin: bottom left;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0;
  color: #666;
  font-size: 14px;
  line-height: 20px;
}
.node-kind-icon { flex-shrink: 0; color: #666; }
.node-header .node-edit-image {
  position: absolute;
  bottom: calc(100% + 8px);
  left: 50%;
  transform: translateX(-50%);
  border: 0;
  background: var(--color-gray-deep);
  color: var(--color-white);
}
.node-edit-image svg { margin-right: 4px; }
.node-edit-image:hover:not(:disabled) { box-shadow: 0 2px 8px rgba(var(--color-black-rgb), .5); }
.node-edit-image:focus-visible { outline: 2px solid var(--color-info); outline-offset: 2px; }
.node-edit-image:disabled { opacity: .5; }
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
.node-card {
  position: relative;
  transition: transform 180ms ease-out, border-color 160ms ease;
  border: 0;
  --el-card-bg-color: transparent;
  height: 100%;
  border-radius: calc(5px * var(--inverse-zoom));
  background: var(--color-gray-deep);
  overflow: visible;
}
.node-card.media-card { background: var(--canvas-media-background); }
.node-card :deep(.el-card__body) { height: 100%; padding: 0 !important; overflow: hidden; border-radius: inherit; }
.node-card:has(.node-error) :deep(.el-card__body) { display: flex; flex-direction: column; }
.node-card:has(.node-error) :is(.node-preview, .node-empty) { min-height: 0; flex: 1; }
.node-card::after { content: ''; position: absolute; inset: calc(-4px * var(--inverse-zoom)); border: calc(1px * var(--inverse-zoom)) solid #444; border-radius: calc(8px * var(--inverse-zoom)); opacity: 0; pointer-events: none; transition: opacity 160ms ease, border-color 160ms ease; }
.canvas-node:hover .node-card::after { opacity: .7; }
.canvas-node.selected .node-card::after,
.canvas-node:has(.node-handle.connecting.valid) .node-card::after { opacity: 1; border-color: #a6a6ac; box-shadow: 0 0 0 2px #ffffff0c; }
.canvas-node:focus-within .node-card::after { opacity: 1; }
.text-node .node-card :deep(.el-textarea), .text-node .node-card :deep(.el-textarea__inner) { height: 100%; }
.node-card :deep(.el-textarea__inner) { padding: 10px; line-height: 1.7; resize: none; box-shadow: none; border-radius: 10px; }

/* 仅在拖线命中可连接端口时倾斜卡片，端口和标题保持原位。 */
.canvas-node:has(.node-handle.connecting.valid) .handle-affordance { opacity: 0; }
@media (prefers-reduced-motion: no-preference) {
  .canvas-node:has(.node-handle.connecting.valid) .node-card {
    transform: perspective(calc(var(--node-width) * 1.8)) rotateY(var(--connection-turn, -9deg)) scale(1.065);
  }
  .canvas-node:has(.vue-flow__handle-right.connecting.valid) .node-card { --connection-turn: 9deg; }
}

.node-preview { position: relative; height: 100%; }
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

.node-empty { height: 100%; display: flex; flex-direction: column; justify-content: center; align-items: center; gap: 10px; color: #555; font-size: 13px; }
.node-media { height: 100%; overflow: auto; display: grid; gap: 6px; }
.media-item { position: relative; min-height: 100%; }
.media-item:only-child { min-height: 0; }
.media-item .node-video { height: 100%; }
.media-favorite { position: absolute; top: 6px; right: 6px; transform: scale(var(--inverse-zoom)); transform-origin: top right; }
.media-item .image-count {
  position: absolute;
  right: 6px;
  bottom: 6px;
  transform: scale(var(--inverse-zoom));
  transform-origin: bottom right;
  border: 0;
  background: var(--color-gray-medium);
  color: var(--color-white);
}
.image-count:is(:hover, :focus-visible) { background: var(--color-gray-pale); }
.node-media img, .node-media video { display: block; width: 100%; height: 100%; object-fit: contain; }
.node-video { position: relative; min-height: 0; }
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
.node-footer { position: absolute; right: 8px; bottom: 8px; display: flex; justify-content: flex-end; opacity: 0; }
.canvas-node:hover .node-footer, .canvas-node.selected .node-footer, .node-footer:focus-within { opacity: 1; }
.node-error {
  flex: none;
  max-height: 45%;
  margin: 0;
  padding: 12px 16px;
  overflow-y: auto;
  overflow-wrap: anywhere;
  color: var(--color-text-soft);
  background: var(--color-gray-medium);
  font-size: 13px;
  line-height: 1.6;
}
.node-error:only-child { margin: auto 0; max-height: 100%; background: inherit; text-align: center; }
.node-error strong { display: flex; align-items: center; gap: 6px; margin-bottom: 4px; color: var(--color-danger); font-size: 14px; }
.node-error:only-child strong { justify-content: center; }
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

.node-settings { position: absolute; top: calc(100% + 12px); left: 50%; transform: translateX(-50%); width: 420px; max-width: 80vw; padding: 16px; display: grid; gap: 14px; border: 0; border-radius: 16px; background: color-mix(in srgb, var(--color-surface-base) 94%, transparent); backdrop-filter: blur(18px); box-shadow: var(--shadow-soft); z-index: 10; }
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
  top: calc(100% + 20px * var(--inverse-zoom));
  left: 50%;
  z-index: 10;
  box-sizing: border-box;
  width: min(680px, calc(100vw - 100px));
  padding: 8px 0 0;
  transform: translateX(-50%) scale(var(--inverse-zoom));
  transform-origin: top center;
  border: 0;
  border-radius: 22px;
  background: var(--color-gray-deep);
  box-shadow: 0 8px 32px #0003;
}
.composer-options { display: flex; gap: 8px; padding: 0 8px 8px; }
.composer-option, .composer-skill { display: flex; flex: 1; align-items: center; gap: 10px; min-width: 0; height: 44px; padding: 0 10px; border: 0; border-radius: 14px; background: var(--color-gray-medium); color: var(--color-text-soft); text-align: left; font-size: 12px; }
.composer-option { cursor: pointer; }
.composer-option:hover:not(:disabled), .composer-skill:hover, .composer-collapse:hover { background: var(--color-gray-light); }
.composer-option:disabled { color: var(--color-faint); cursor: default; }
.composer-option small { display: block; color: var(--color-muted); font-size: 10px; line-height: 12px; }
.composer-option-icon { display: grid; flex: 0 0 25px; height: 27px; place-items: center; color: var(--color-text-soft); }
.composer-skill :deep(.skill-picker) { flex: 1; height: 100%; max-width: 100%; --color-surface-soft: transparent; }
.composer-skill :deep(.skill-trigger) { justify-content: flex-start; flex: 1; height: 100%; max-width: 100%; padding: 0; color: var(--color-text-soft); font-size: 12px; }
.option-plus { margin-left: 3px; color: var(--color-muted); }
.composer-collapse { display: grid; flex: 0 0 26px; place-items: center; border: 0; border-radius: 14px; background: var(--color-gray-medium); color: var(--color-muted); cursor: pointer; }
.composer-collapse[aria-expanded=false] svg { transform: rotate(180deg); }
.composer-body { padding: 16px; border: 0; border-radius: 20px; background: var(--color-gray-medium); }
.video-task { display: grid; gap: 8px; margin-bottom: 12px; color: var(--color-muted); font-size: 12px; }
.composer-head { display: flex; align-items: center; gap: 8px; margin: 0 0 8px; }
.composer-references { display: flex; gap: 8px; min-width: 0; max-width: calc(100% - 60px); overflow-x: auto; }
.composer-reference { position: relative; flex: 0 0 64px; height: 48px; overflow: hidden; padding: 0; border: 1px solid var(--color-border); border-radius: 7px; background: var(--color-gray-light); cursor: pointer; }
.composer-reference-image { display: block; width: 100%; height: 100%; background-position: center; background-size: cover; }
.composer-reference::after { content: ''; position: absolute; inset: 20px 0 0; background: linear-gradient(transparent, #000b); }
.composer-reference span { position: absolute; z-index: 1; bottom: 3px; left: 5px; color: white; font-size: 9px; }
.composer-reference:disabled { opacity: .5; cursor: default; }
.composer-asset-button { position: relative; flex: 0 0 48px; display: grid; width: 48px; height: 48px; place-items: center; border: 1px solid var(--color-border); border-radius: 9px; background: var(--color-gray-medium); color: var(--color-text-soft); cursor: pointer; }
.composer-asset-button:hover:not(:disabled) { background: var(--color-gray-light); }
.composer-asset-button:disabled { opacity: .5; cursor: default; }
.composer-asset-count { position: absolute; top: 2px; left: 2px; display: grid; min-width: 14px; height: 14px; place-items: center; padding: 0 3px; border-radius: 8px; background: var(--color-gray-medium); color: var(--color-text-soft); font-size: 10px; }
.composer-prompt { position: relative; }
.composer-prompt :deep(.reference-picker), .expanded-prompt :deep(.reference-picker) {
  background: var(--color-gray-light);
  --color-surface-soft: var(--color-gray-pale);
}
.composer-prompt :deep(.mention-textarea) { background: transparent; }
.composer-prompt :deep(.el-textarea__inner) {
  min-height: 78px !important;
  padding: 6px 30px 8px 0;
  border: 0 !important;
  border-radius: 0 !important;
  background: transparent !important;
  resize: none;
  line-height: 1.5;
}
.composer-prompt :deep(.mention-highlight) { padding: 6px 30px 8px 0; }
.composer-prompt :deep(.el-textarea__inner::placeholder) { color: var(--color-faint); -webkit-text-fill-color: var(--color-faint); }
.expand-prompt {
  position: absolute;
  top: -60px;
  right: -6px;
  z-index: 2;
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 7px;
  background: transparent;
  color: var(--color-faint);
  cursor: pointer;
  transition: color 140ms ease-out, background 140ms ease-out;
}
.expand-prompt:hover:not(:disabled) { color: var(--color-text); background: var(--color-gray-light); }
.expand-prompt:disabled { opacity: .5; cursor: not-allowed; }
.expand-prompt:focus-visible, .parameter-summary:focus-visible { outline: 2px solid var(--color-info); outline-offset: 2px; }
.composer-toolbar { display: flex; align-items: center; gap: 7px; padding-top: 8px; }
.composer-model { flex: 0 1 210px; min-width: 110px; }
.composer-toolbar :deep(.el-select__wrapper) { min-height: 30px; padding: 0 6px; border: 0 !important; border-radius: 6px !important; box-shadow: none; background: transparent !important; }
.composer-model :deep(.el-select__wrapper:is(:hover, .is-focused):not(.is-disabled)) { background: var(--color-gray-light) !important; }
.composer-toolbar :deep(.el-select__selected-item) { font-size: 12px; font-weight: 500; }
.composer-spacer { flex: 1; min-width: 4px; }
.parameter-summary {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  max-width: 230px;
  min-width: 0;
  padding: 6px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--color-text);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.parameter-summary span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.parameter-summary svg { flex: 0 0 auto; color: var(--color-muted); }
.parameter-summary:is(:hover, [aria-expanded="true"]):not(:disabled) { background: var(--color-gray-light); }
.parameter-summary:disabled { opacity: .5; cursor: not-allowed; }
.parameter-popover { display: grid; gap: 10px; max-height: min(70dvh, 600px); overflow-y: auto; padding: 2px; }
:global(.canvas-parameter-popover.el-popper) {
  --el-bg-color-overlay: var(--color-gray-light);
  border: 0;
  border-radius: 12px;
  background: var(--el-bg-color-overlay);
  color: var(--color-text);
  box-shadow: var(--shadow-lift);
}
:global(.canvas-parameter-popover .el-select-dropdown) {
  background: var(--color-gray-light) !important;
  box-shadow: none !important;
}
:global(.canvas-parameter-popover .el-select-dropdown__item:is(.is-hovering, .is-selected)) {
  background: var(--color-gray-pale) !important;
  color: var(--color-white) !important;
}
.parameter-popover :deep(.el-input__wrapper) { background: var(--color-gray-medium) !important; }
.parameter-popover :deep(.el-slider__runway) { background: var(--color-gray-pale) !important; }
.parameter-popover label, .parameter-choices, .parameter-ratio { display: grid; gap: 6px; min-width: 0; color: var(--color-muted); font-size: 12px; }
.parameter-popover .parameter-choices :deep(.segmented-control) { grid-template-columns: repeat(auto-fit, minmax(56px, 1fr)); }
.parameter-choices :deep(button) { min-height: 30px; }
.parameter-popover :deep(.el-input) { width: 100%; }
.parameter-popover .slider-field :deep(.el-slider) { width: auto; margin: 0 16px; }
.parameter-popover .slider-field > span { display: flex; align-items: center; justify-content: space-between; }
.parameter-popover .param-val { color: var(--color-text); font-style: normal; font-variant-numeric: tabular-nums; }
.parameter-popover .switch-field { display: flex; align-items: center; justify-content: space-between; }
.node-composer .composer-toolbar .generate-button {
  flex: 0 0 32px;
  width: 32px;
  height: 32px;
  padding: 0;
  border-radius: 50%;
}
:global(.prompt-editor-dialog.el-dialog) { background: var(--color-gray-light) !important; }
:global(.prompt-editor-dialog .el-button) { --el-button-bg-color: var(--color-gray-medium); --el-button-hover-bg-color: var(--color-gray-pale); }
.expanded-prompt :deep(.reference-prompt .el-textarea__inner) { min-height: 280px !important; resize: vertical; background: transparent !important; }
.expanded-prompt :deep(.mention-textarea) { min-height: 280px; background: var(--color-gray-medium); }
.settings-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.settings-grid label { min-width: 0; display: grid; gap: 6px; font-size: 11px; color: var(--color-muted); }
.settings-grid .switch-field { display: flex; align-items: center; justify-content: space-between; gap: 10px; min-height: 32px; }
.settings-grid :deep(.el-select), .settings-grid :deep(.el-input-number) { width: 100%; }
.settings-grid .slider-field { grid-column: span 2; gap: 4px; }
.settings-grid .slider-field > span { display: flex; justify-content: space-between; align-items: center; }
.settings-grid .slider-field .param-val { font-style: normal; font-variant-numeric: tabular-nums; color: var(--color-text); font-size: 12px; }
.settings-grid :deep(.el-slider) { width: 100%; }
.canvas-node .el-button.generate-button {
  border: 0;
  background: var(--color-white);
  color: var(--color-black);
}
.node-settings .generate-button { width: 100%; }
.generate-button:hover:not(:disabled) { transform: translateY(-1px); }
.generate-button:active:not(:disabled) { transform: scale(.97); }
.generate-button:disabled { opacity: .5; }
@media (max-width: 620px) {
  .node-composer {
    width: 92vw;
    left: clamp(calc((46vw - var(--node-x)) * var(--inverse-zoom)), 50%, calc((54vw - var(--node-x)) * var(--inverse-zoom)));
  }
  .composer-body { padding: 10px 12px; }
  .composer-toolbar { flex-wrap: wrap; }
  .composer-model { flex: 1 1 132px; }
  .composer-spacer { display: none; }
  .parameter-summary { flex: 1 1 130px; }
  .video-task-toolbar .composer-model { flex: 1 1 110px; }
  .video-task-toolbar .parameter-summary { flex: 0 1 auto; }
  .composer-options { gap: 5px; }
  .composer-option, .composer-skill { gap: 5px; padding: 0 7px; }
  .composer-option-icon { display: none; }
}

/* 连线锚点留在卡片边缘，外侧的热区覆盖提示球和中间的空隙。 */
:deep(.node-handle) {
  width: 0;
  height: 0;
  min-width: 0;
  min-height: 0;
  border: 0;
  background: transparent;
  color: #8e8e8e;
  transform: scale(var(--inverse-zoom));
}
:deep(.node-handle.vue-flow__handle-left) { left: 0; }
:deep(.node-handle.vue-flow__handle-right) { right: 0; }
:deep(.node-handle)::before { content: ''; position: absolute; top: -16px; width: 38px; height: 32px; }
:deep(.node-handle.vue-flow__handle-left)::before { right: 0; }
:deep(.node-handle.vue-flow__handle-right)::before { left: 0; }
:deep(.node-handle.vue-flow__handle-left .handle-affordance) { right: 12px; }
:deep(.node-handle.vue-flow__handle-right .handle-affordance) { left: 12px; }
:deep(.handle-affordance) {
  position: absolute;
  top: -10px;
  display: grid;
  width: 20px;
  height: 20px;
  place-items: center;
  border: 1px solid #7778;
  border-radius: 50%;
  background: var(--color-gray-medium);
  pointer-events: none;
  opacity: 0;
  transform: translate(var(--handleX, 0px), var(--handleY, 0px)) scale(.65);
  transition: opacity 180ms ease, transform 180ms ease;
}
.canvas-node:hover :deep(.handle-affordance), .canvas-node.selected :deep(.handle-affordance), :deep(.node-handle:hover .handle-affordance), :deep(.node-handle:focus-visible .handle-affordance), :deep(.node-handle.connecting .handle-affordance), :deep(.node-handle[data-connection-status] .handle-affordance) { opacity: 1; transform: translate(var(--handleX, 0px), var(--handleY, 0px)); }
:deep(.node-handle:hover),
:deep(.node-handle.connecting),
:deep(.node-handle[data-connection-status="valid"]) { color: #ddd; }
:deep(.node-handle[data-connection-status="valid"] .handle-affordance) { border-color: #66d9f1; background: #13313aaa; }
:deep(.node-handle[data-connection-status="invalid"]) { color: var(--color-danger); cursor: not-allowed; }
@media (prefers-reduced-motion: reduce) { :deep(.handle-affordance), .node-card::after, .node-card { transition: none; } }
</style>
