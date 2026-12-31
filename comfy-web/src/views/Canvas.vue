<script setup lang="ts">
import { generationParameterFields, normalizeAspectRatioParameters } from '@/constants/aspectRatios'
import { computed, markRaw, nextTick, onBeforeUnmount, onMounted, provide, reactive, ref, watch, Teleport } from 'vue'
import { onBeforeRouteLeave, useRouter } from 'vue-router'
import { useMediaQuery } from '@vueuse/core'
import { VueFlow, useVueFlow, getBezierPath, SelectionMode, type Connection, type ConnectionLineProps, type OnConnectStartParams, type ViewportTransform, type GraphEdge } from '@vue-flow/core'
import { Background } from '@vue-flow/background'
import { MiniMap } from '@vue-flow/minimap'
import { ElButton, ElSelect, ElOption, ElMessage, ElDropdown, ElDropdownMenu, ElDropdownItem, ElInputNumber, ElTooltip } from 'element-plus'
import { Box, Focus, Folders, Group, Hand, Image, Layers, Magnet, Map as MapIcon, MousePointer2, Network, Pencil, Plus, Redo2, ShoppingBag, Sparkles, Type, Undo2, Ungroup, Upload, Video, Workflow } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import CanvasFrames from '../components/CanvasFrames.vue'
import CanvasNodeComponent from '../components/CanvasNode.vue'
import ImageEditor from '../components/ImageEditor.vue'
import CanvasConnection from '../components/CanvasConnection.vue'
import CanvasGroupNode from '../components/CanvasGroupNode.vue'
import AssetPicker from '../components/AssetPicker.vue'
import CanvasAssets from '../components/CanvasAssets.vue'
import type { Asset as LibraryAsset } from '../composables/useAssetLibrary'
import { cacheAssetFavoriteTags } from '../composables/useAssetFavorites'
import MediaViewer from '../components/MediaViewer.vue'
import AiChatPanel from '../components/AiChatPanel.vue'
import CanvasDirector from '../components/CanvasDirector.vue'
import { authFetch, createCanvas, deleteCanvas, generateCanvasDepth, getApiModels, getCanvas, getCanvasAssets, listCanvases, renameCanvas, saveCanvas, uploadInputImage, type ApiModel, type CanvasSummary, type CanvasDocument } from '../api/apiService'
import { DEPTH_NODE_DEFAULTS, DEPTH_NODE_HANDLES, DIRECTOR_NODE, GROUP_NODE, canvasActionsKey, canvasAssetNodes, canvasReferences, collectInputs, makeNode, nodeKinds, seedanceTask, seedanceVersion, validConnection, type CanvasAsset, type CanvasNode, type CanvasEdge, type CanvasParameterValue, type PromptOptimizationTarget } from '../services/canvasGraph'
import { arrangeCanvas } from '../services/arrangeCanvas'
import { forgetCanvasTasks, refreshCanvasTasks, setActiveCanvas, subscribeCanvasTasks, trackCanvasTasks } from '../services/canvasTaskMonitor'
import { getCurrentUserId } from '../utils/user'
import '@vue-flow/core/dist/style.css'
import '@vue-flow/core/dist/theme-default.css'
import '@vue-flow/minimap/dist/style.css'

const flow = useVueFlow('creative-canvas')
const showToolLabels = useMediaQuery('(min-width: 641px) and (min-height: 541px) and (hover: hover) and (pointer: fine)')
const router = useRouter()
const { removeEdges } = flow
const nodes = ref<CanvasNode[]>([])
const edges = ref<CanvasEdge[]>([])
const viewport = ref<ViewportTransform>({ x: 0, y: 0, zoom: 1 })
const gridStyle = computed(() => {
  const { x, y, zoom } = flow.viewport.value
  return {
    backgroundImage: `radial-gradient(circle, rgba(255,255,255,.115) ${.65 * zoom}px, transparent ${.85 * zoom}px)`,
    backgroundSize: `${8 * zoom}px ${8 * zoom}px`,
    backgroundPosition: `${x}px ${y}px`,
  }
})
const boards = ref<CanvasSummary[]>([])
const activeId = ref<number>()
const activeBoard = computed(() => boards.value.find(board => board.id === activeId.value))
const name = ref('')
watch(name, (title, _, onCleanup) => {
  const original = window.document.title
  window.document.title = `${title} · ${original}`
  onCleanup(() => { window.document.title = original })
})
const loading = ref(false)
const ready = ref(false)
const loadError = ref('')
const saveState = ref('')
const assets = ref<Record<number, CanvasAsset>>({})
const assetSources = computed(() => canvasAssetNodes(nodes.value))
const assetPanelOpen = ref(false)
const assetTarget = ref<'canvas' | 'chat'>('canvas')
const assetFocus = ref(false)
const unavailableAssets = new Set<number>()
const previewItems = ref<CanvasAsset[]>([])
const previewIndex = ref(0)
const previewNodeId = ref<string>()
const previewAsset = computed(() => previewItems.value[previewIndex.value])
const imageModels = ref<ApiModel[]>([])
const videoModels = ref<ApiModel[]>([])
const chatReferences = computed(() => canvasReferences(nodes.value, assets.value))
const directorNode = ref<{ id: string; label: string }>()
const director = ref<InstanceType<typeof CanvasDirector>>()
const pickerVisible = ref(false)
const pickerNode = ref<string>()
const pickerPosition = ref<{ x: number; y: number }>()
const fileInput = ref<HTMLInputElement>()
const uploadBusy = ref(false)
const editingImage = ref<{ nodeId: string; asset: CanvasAsset }>()
const creating = ref(false)
const chatPanelOpen = ref(false)
const chatPanel = ref<InstanceType<typeof AiChatPanel>>()
const chatBusy = ref(false)
let syncingGenerations = false
const menu = ref<{ x: number; y: number; position: { x: number; y: number } }>()
const connectionMenu = ref<{ x: number; y: number; position: { x: number; y: number }; nodeId: string; handleId: string; handleType: 'source' | 'target' }>()
const pendingConnection = ref<OnConnectStartParams>()
let ignorePaneClick = false
const showEdges = ref(true)
const snapEnabled = ref(false)
const showMap = ref(false)
const handMode = ref(false)
const homeMode = ref(true)
const homeCanvasId = ref<number>()
const listLoading = ref(true)
const submitting = reactive(new Set<string>())
const submissionErrors = reactive(new Map<string, string>())
let saveTimer: ReturnType<typeof setTimeout> | undefined
let saveQueue: Promise<void> = Promise.resolve()
const savedSnapshot = ref('')
let disposed = false
let arranging = false

function generateCanvasId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, char => {
    const random = Math.floor(Math.random() * 16)
    return (char === 'x' ? random : (random & 0x3) | 0x8).toString(16)
  })
}

// 简易撤销/重做历史（最多 50 步）
type HistorySnapshot = { nodes: string; edges: string }
const historyStack = ref<HistorySnapshot[]>([])
const historyIndex = ref(-1)
const MAX_HISTORY = 50

function persistedNode(node: CanvasNode) {
  return {
    id: node.id,
    type: node.type,
    position: { x: node.position.x, y: node.position.y },
    data: node.data,
    ...(node.parentNode ? { parentNode: node.parentNode } : {}),
    ...(node.extent ? { extent: node.extent } : {}),
    ...(node.width ? { width: node.width } : {}),
    ...(node.height ? { height: node.height } : {}),
    ...(node.zIndex !== undefined ? { zIndex: node.zIndex } : {}),
    ...(node.selectable !== undefined ? { selectable: node.selectable } : {}),
    ...(node.draggable !== undefined ? { draggable: node.draggable } : {}),
    ...(node.connectable !== undefined ? { connectable: node.connectable } : {}),
    ...(node.focusable !== undefined ? { focusable: node.focusable } : {}),
    ...(node.deletable !== undefined ? { deletable: node.deletable } : {}),
  }
}

function takeSnapshot(): HistorySnapshot {
  return {
    nodes: JSON.stringify(nodes.value.map(node => ({ ...persistedNode(node), data: JSON.parse(JSON.stringify(node.data)) }))),
    edges: JSON.stringify(edges.value.map(e => ({ id: e.id, source: e.source, target: e.target, sourceHandle: e.sourceHandle, targetHandle: e.targetHandle, type: e.type }))),
  }
}

function pushHistory() {
  const snap = takeSnapshot()
  historyStack.value = historyStack.value.slice(0, historyIndex.value + 1)
  historyStack.value.push(snap)
  if (historyStack.value.length > MAX_HISTORY) historyStack.value.shift()
  historyIndex.value = historyStack.value.length - 1
}

function undo() {
  if (historyIndex.value <= 0) return
  historyIndex.value--
  applySnapshot(historyStack.value[historyIndex.value]!)
}

function redo() {
  if (historyIndex.value >= historyStack.value.length - 1) return
  historyIndex.value++
  applySnapshot(historyStack.value[historyIndex.value]!)
}

function applySnapshot(snap: HistorySnapshot) {
  nodes.value = JSON.parse(snap.nodes).map(restoreNode)
  edges.value = JSON.parse(snap.edges)
}

const canUndo = computed(() => historyIndex.value > 0)
const canRedo = computed(() => historyIndex.value < historyStack.value.length - 1)

// 连线点击断开
const edgeDisconnect = ref<{ id: string; x: number; y: number }>()

function showEdgeDisconnect(event: MouseEvent | TouchEvent, edgeId: string) {
  if (!(event instanceof MouseEvent)) return
  event.stopPropagation()
  edgeDisconnect.value = { id: edgeId, x: event.clientX, y: event.clientY }
}

const nodeTypes = {
  ...Object.fromEntries(nodeKinds.map(kind => [kind.type, markRaw(CanvasNodeComponent)])),
  [GROUP_NODE]: markRaw(CanvasGroupNode),
}
// 节点被选中或拖动时，连接到它的连线高亮并显示流动动画。
const defaultEdgeOptions = markRaw({
  type: 'simplebezier',
  animated: false,
  class: (edge: GraphEdge) => {
    const { sourceNode, targetNode } = edge
    if (!sourceNode?.selected && !sourceNode?.dragging && !targetNode?.selected && !targetNode?.dragging) return ''
    return 'edge-node-active'
  },
  focusable: false,
  interactionWidth: 40,
})
// 与 Toonflow 相同，只持久化文档字段，排除 Vue Flow 的测量及交互状态。
const document = computed<CanvasDocument>(() => ({
  version: 1,
  nodes: nodes.value.map(node => persistedNode(node)),
  edges: edges.value.map(edge => ({ id: edge.id, source: edge.source, target: edge.target, sourceHandle: edge.sourceHandle, targetHandle: edge.targetHandle, type: 'simplebezier' })),
  viewport: viewport.value,
}))
const snapshot = computed(() => JSON.stringify({ name: name.value, document: document.value }))
const dirty = computed(() => ready.value && snapshot.value !== savedSnapshot.value)
const nodeCount = computed(() => nodes.value.filter(node => node.type !== GROUP_NODE).length)
const selectedCount = computed(() => nodes.value.filter(node => node.selected && node.type !== GROUP_NODE).length)
const selectedGroupIds = computed(() => new Set(nodes.value.flatMap(node => {
  if (!node.selected) return []
  if (node.type === GROUP_NODE) return [node.id]
  return node.parentNode ? [node.parentNode] : []
})))
const canGroup = computed(() => selectedCount.value >= 2 && !selectedGroupIds.value.size)
const canUngroup = computed(() => selectedGroupIds.value.size > 0)

const canEdit = computed(() => ready.value && !loading.value)

function modelForNode(node: CanvasNode) {
  return (node.type === 'remote-videoGenerationNode' ? videoModels.value : imageModels.value).find(model => String(model.id) === String(node.data.model))
}

function syncModelParameters(node: CanvasNode, model?: ApiModel) {
  // 画布可能先于模型列表加载，此时保留节点已保存的参数。
  if (!model) return
  const fields = model.parameters?.fields ?? []
  const mediaType = node.type === 'remote-videoGenerationNode' ? 'video' : 'image'
  const current = normalizeAspectRatioParameters(mediaType, node.data.parameters ?? {})
  const next: Record<string, CanvasParameterValue> = {}
  for (const field of fields) {
    if (field.key === 'aspect_ratio' || field.key === 'ratio' || field.key === 'size') continue
    if (current[field.key] !== undefined) next[field.key] = current[field.key]
    else if (field.default !== undefined) next[field.key] = field.default
  }
  if (mediaType === 'video') {
    const version = seedanceVersion(model)
    if (version === '2.5') {
      for (const key of ['omni_reference_task_type', 'extend_direction']) {
        if (current[key] !== undefined) next[key] = current[key]
      }
      next.duration ??= current.duration ?? -1
    } else if (!version && next.duration === -1) {
      next.duration = fields.find(field => field.key === 'duration')?.default ?? 8
    }
  }
  next.aspect_ratio = current.aspect_ratio
  node.data.parameters = next
}

function generationSettingsKey(node: CanvasNode) {
  const userId = getCurrentUserId()
  if (userId == null) return
  const type = node.type === 'remote-videoGenerationNode' ? 'video' : 'image'
  return `canvas-generation-settings:${userId}:${type}`
}

function initializeGenerationNode(node: CanvasNode) {
  const video = node.type === 'remote-videoGenerationNode'
  const models = video ? videoModels.value : imageModels.value
  const key = generationSettingsKey(node)
  let saved: Pick<CanvasNode['data'], 'model' | 'parameters'> | undefined
  if (key) {
    try {
      saved = JSON.parse(localStorage.getItem(key) || 'null')
    } catch { /* 缓存不可用时沿用默认设置。 */ }
  }
  const remembered = models.find(item => String(item.id) === saved?.model)
  const model = remembered ?? (video ? models[0] : models.find(item => item.name === 'gpt-image-2') ?? models[0])
  node.data.model = String(model?.id ?? '')
  const params = saved?.parameters
  if (remembered && params && typeof params === 'object' && !Array.isArray(params)) {
    // 模型配置可能已更新，失效的参数交给同步逻辑补默认值。
    delete params.size
    delete params.ratio
    for (const field of generationParameterFields(video ? 'video' : 'image', remembered.parameters?.fields)) {
      const value = params[field.key]
      if (value === undefined) continue
      if (video && field.key === 'duration' && value === -1 && seedanceVersion(remembered)) continue
      if (field.options?.length && !field.options.some(option => String(option) === String(value))
        || field.min !== undefined && Number(value) < field.min
        || field.max !== undefined && Number(value) > field.max
        || !['string', 'number', 'boolean'].includes(typeof value)) delete params[field.key]
    }
    node.data.parameters = params
  }
  syncModelParameters(node, model)
}

// Vue Flow 在首次测量前就会约束子节点，先用文档中的组尺寸计算边界。
function restoreNode(node: CanvasNode) {
  const data: Partial<CanvasNode['data']> = node.data && typeof node.data === 'object' ? node.data : {}
  return {
    ...node, selected: false,
    data: {
      ...data,
      label: typeof data.label === 'string' ? data.label : '节点',
      prompt: typeof data.prompt === 'string' ? data.prompt : '',
      model: typeof data.model === 'string' ? data.model : '',
      parameters: data.parameters && typeof data.parameters === 'object' ? data.parameters : {},
      handles: Array.isArray(data.handles) ? data.handles : [],
      outputs: data.outputs && typeof data.outputs === 'object' ? data.outputs : {},
    },
    extent: node.parentNode ? node.extent : undefined,
    ...(node.type === GROUP_NODE ? { connectable: true, dimensions: { width: node.width, height: node.height } } : {}),
  }
}

function normalizeNode(node: CanvasNode) {
  if (node.type === GROUP_NODE) return
  if (node.type === 'remote-depthNode') {
    const previous = node.data.parameters
    node.data.parameters = {
      process_res: previous?.process_res ?? DEPTH_NODE_DEFAULTS.process_res,
      frame_stride: previous?.frame_stride ?? DEPTH_NODE_DEFAULTS.frame_stride,
      max_frames: previous?.max_frames ?? DEPTH_NODE_DEFAULTS.max_frames,
    }
    node.data.handles = DEPTH_NODE_HANDLES.map(handle => ({ ...handle }))
    const outputs = node.data.outputs
    const depth = outputs.depth ?? outputs.video ?? outputs.image
    node.data.outputs = depth ? { depth } : {}
    delete node.data.task
    return
  }
  if (node.type === DIRECTOR_NODE) return
  node.data.parameters ??= {}
  if (!node.data.parameters.aspect_ratio && node.data.ratio) node.data.parameters.aspect_ratio = node.data.ratio
  if (!node.data.parameters.quality && node.data.quality) node.data.parameters.quality = node.data.quality
  if (!node.data.parameters.resolution && node.data.resolution) node.data.parameters.resolution = node.data.resolution
  if (!node.data.parameters.duration && node.data.duration) node.data.parameters.duration = node.data.duration
  syncModelParameters(node, modelForNode(node))
  delete node.data.ratio
}

function message(error: unknown) { return error instanceof Error ? error.message : '操作失败，请重试' }

function persist(): Promise<void> {
  clearTimeout(saveTimer)
  const operation = saveQueue.catch(() => {}).then(async () => {
    if (!activeId.value || !ready.value || snapshot.value === savedSnapshot.value) return
    const id = activeId.value
    const current = snapshot.value
    saveState.value = '保存中…'
    try {
      const payload = JSON.parse(current)
      const base = savedSnapshot.value ? JSON.parse(savedSnapshot.value).document.nodes : []
      const result = await saveCanvas(id, { ...payload, base_node_ids: base.map((node: CanvasNode) => node.id) })
      if (activeId.value !== id || disposed) return
      mergeGenerationNodes(result.document.nodes as unknown as CanvasNode[], result.document.edges as unknown as CanvasEdge[])
      savedSnapshot.value = JSON.stringify({ name: payload.name, document: result.document })
      saveState.value = '已保存'
      const board = boards.value.find(item => item.id === id)
      if (board) board.name = name.value
    } catch (error) {
      saveState.value = '保存失败，请重试'
      throw error
    }
  })
  saveQueue = operation
  return operation
}

watch(snapshot, () => {
  if (!ready.value || loading.value) return
  if (activeId.value) trackCanvasTasks(activeId.value, name.value, nodes.value)
  if (!dirty.value) { saveState.value = '已保存'; return }
  saveState.value = '未保存'
  clearTimeout(saveTimer)
  saveTimer = setTimeout(() => { void persist().catch(() => {}) }, 700)
})

async function hydrateAssets() {
  const ids = [...assetSources.value.keys()]
  if (!ids.length) return
  const items = await getCanvasAssets(ids)
  cacheAssetFavoriteTags(items)
  // 已删除的资产不会在查询结果中返回，避免每轮任务同步都重复拉取。
  const found = new Set(items.map(asset => asset.id))
  for (const id of ids) {
    if (found.has(id)) continue
    unavailableAssets.add(id)
    delete assets.value[id]
  }
  for (const { id, type, url } of items) assets.value[id] = { id, type, url }
}

function openBoardTab(id?: number) {
  const query = id === undefined ? { create: '1' } : { id }
  window.open(router.resolve({ path: '/canvas', query }).href, '_blank', 'noopener')
}

async function openBoard(id: number, preparing = false) {
  if (loading.value || submitting.size || uploadBusy.value || (chatBusy.value && !preparing)) return false
  loading.value = true
  try {
    await persist()
    const board = await getCanvas(id)
    if (disposed) return false
    ready.value = false
    unavailableAssets.clear()
    submissionErrors.clear()
    nodes.value = (board.document.nodes as unknown as CanvasNode[]).map(restoreNode)
    nodes.value.forEach(normalizeNode)
    edges.value = board.document.edges as unknown as CanvasEdge[]
    // 旧画布按图片和视频分别保存端口，统一指向同一个深度结果。
    const depthIds = new Set(nodes.value.filter(node => node.type === 'remote-depthNode').map(node => node.id))
    for (const edge of edges.value) {
      if (depthIds.has(edge.source)) edge.sourceHandle = 'depth'
    }
    viewport.value = board.document.viewport
    name.value = board.name
    activeId.value = id
    arrangeSnapshot.value = undefined
    savedSnapshot.value = snapshot.value
    ready.value = true
    homeMode.value = false
    void router.replace({ path: '/canvas', query: { id }, state: { studioPrompt: null } })
    setActiveCanvas(id)
    trackCanvasTasks(id, board.name, nodes.value)
    saveState.value = '已保存'
    loadError.value = ''
    await nextTick()
    await flow.setViewport(viewport.value)
    historyStack.value = []
    historyIndex.value = -1
    pushHistory()
    await hydrateAssets().catch(error => ElMessage.warning(message(error)))
    void syncGenerationNodes(id)
    return true
  } catch (error) {
    loadError.value = message(error)
    ElMessage.error(message(error))
    return false
  } finally { loading.value = false }
}

async function prepareChatCanvas(requestedName?: string): Promise<number> {
  if (!activeId.value) {
    if (!homeCanvasId.value) {
      if (!requestedName?.trim()) throw new Error('请输入画布名称')
      const board = await createCanvas(requestedName.trim())
      boards.value.unshift(board)
      homeCanvasId.value = board.id
    }
    if (!await openBoard(homeCanvasId.value, true)) throw new Error('画布加载失败，请重试')
  }
  await persist()
  chatPanelOpen.value = true
  return activeId.value!
}

async function renameBoard(id: number, boardName: string) {
  const nextName = boardName.trim()
  if (!nextName) return
  if (activeId.value === id) await persist()
  await renameCanvas(id, nextName)
  const board = boards.value.find(item => item.id === id)
  if (board) board.name = nextName
  if (activeId.value === id) {
    const saved = JSON.parse(savedSnapshot.value)
    saved.name = nextName
    savedSnapshot.value = JSON.stringify(saved)
    name.value = nextName
  }
}

async function removeBoard(id: number) {
  await deleteCanvas(id)
  forgetCanvasTasks(id)
  boards.value = boards.value.filter(item => item.id !== id)
  if (homeCanvasId.value === id) homeCanvasId.value = undefined
}

async function returnToCanvases() {
  if (loading.value || submitting.size || uploadBusy.value || chatBusy.value) return
  try {
    await persist()
    await router.push('/')
  } catch (error) { ElMessage.error(message(error)) }
}

async function createNamedBoard(boardName: string) {
  if (loading.value || creating.value || submitting.size || uploadBusy.value || chatBusy.value) return
  creating.value = true
  try {
    await persist()
    const board = await createCanvas(boardName.trim())
    boards.value.unshift(board)
    await openBoard(board.id)
  } finally { creating.value = false }
}

function addNode(type: string, position?: { x: number; y: number }, assetId?: number, director?: CanvasNode) {
  if (!canEdit.value) return
  const element = window.document.querySelector('.canvas-workspace')!.getBoundingClientRect()
  // 从工具栏新建时为节点下方的参数面板和移动端工具栏留出空间。
  const generating = type.includes('Generation')
  const videoGeneration = type === 'remote-videoGenerationNode'
  const halfWidth = generating ? (videoGeneration ? 288 : 162) * viewport.value.zoom : 150
  const centerY = element.height / 2
  const nodeTop = generating ? Math.max(76, centerY - (element.width <= 640 ? 350 : 300)) : centerY - 120
  const point = position ?? flow.screenToFlowCoordinate({
    x: element.left + element.width / 2 - halfWidth,
    y: element.top + nodeTop,
  })
  if (director) {
    const source = flow.findNode(director.id)
    const origin = source?.computedPosition ?? director.position
    point.x = origin.x + (source?.dimensions.width || director.data.width || 324) + 160
    point.y = origin.y
    while (nodes.value.some(node => Math.abs(node.position.x - point.x) < 340 && Math.abs(node.position.y - point.y) < 360)) point.y += 400
  } else if (!position) {
    while (nodes.value.some(node => Math.abs(node.position.x - point.x) < 340 && Math.abs(node.position.y - point.y) < 300)) point.x += 360
  }
  const node = makeNode(type, point)
  if (assetId !== undefined) {
    const video = type === 'remote-videoNode'
    node.data.outputs[video ? 'video' : 'image'] = { dataType: video ? 'VIDEO' : 'IMAGE', value: { assetIds: [assetId] } }
  }
  if (generating) initializeGenerationNode(node)
  nodes.value.forEach(item => { item.selected = false })
  node.selected = true
  nodes.value.push(node)
  if (director) {
    edges.value.push({ id: generateCanvasId(), source: director.id, sourceHandle: 'export', target: node.id, targetHandle: 'origin', type: 'simplebezier' })
  }
  menu.value = undefined
  pushHistory()
  return node
}

function rememberCurrentGraph() {
  const current = takeSnapshot()
  const previous = historyStack.value[historyIndex.value]
  if (current.nodes !== previous?.nodes || current.edges !== previous?.edges) pushHistory()
}

function groupSelection() {
  if (!canEdit.value || !canGroup.value) return
  const bounds = nodes.value.filter(node => node.selected).map(node => {
    const size = flow.findNode(node.id)?.dimensions
    return {
      position: node.position,
      width: size?.width || node.width || 220,
      height: size?.height || node.height || 180,
    }
  })
  const padding = 24
  const left = Math.min(...bounds.map(item => item.position.x)) - padding
  const top = Math.min(...bounds.map(item => item.position.y)) - padding - 18
  const right = Math.max(...bounds.map(item => item.position.x + item.width)) + padding
  const bottom = Math.max(...bounds.map(item => item.position.y + item.height)) + padding

  const group: CanvasNode = {
    id: generateCanvasId(),
    type: GROUP_NODE,
    position: { x: left, y: top },
    width: right - left,
    height: bottom - top,
    data: { label: '节点组', prompt: '', model: '', parameters: {}, handles: [], outputs: {} },
  }
  rememberCurrentGraph()
  const children = nodes.value.map((node): CanvasNode => node.selected ? {
    ...node, selected: false, parentNode: group.id, extent: 'parent',
    position: { x: node.position.x - left, y: node.position.y - top },
  } : node)
  nodes.value = [{ ...restoreNode(group), selected: true }, ...children]
  menu.value = undefined
  pushHistory()
}

function detachGroups(ids: Set<string>) {
  const groups = new Map(nodes.value.filter(node => ids.has(node.id)).map(node => [node.id, node]))
  nodes.value = nodes.value.filter(node => !ids.has(node.id)).map(node => {
    const parent = node.parentNode ? groups.get(node.parentNode) : undefined
    if (!parent) return node
    return {
      ...node, parentNode: undefined, extent: undefined,
      position: { x: node.position.x + parent.position.x, y: node.position.y + parent.position.y },
    }
  })
}

function ungroupSelection() {
  if (!canEdit.value || !canUngroup.value) return
  rememberCurrentGraph()
  detachGroups(selectedGroupIds.value)
  menu.value = undefined
  pushHistory()
}

function batchSources(groupId: string) {
  return nodes.value.flatMap(child => {
    if (child.parentNode !== groupId || child.data.task?.state === 'pending' || submitting.has(child.id)) return []
    return Object.entries(child.data.outputs).flatMap(([port, output]) => {
      if (typeof output.value === 'string' || !output.value.assetIds.length || output.value.assetIds.some(id => unavailableAssets.has(id))) return []
      return [{ source: child.id, sourceHandle: port, count: output.value.assetIds.length }]
    })
  })
}

function connectionPaths(line: ConnectionLineProps) {
  if (line.sourceHandle?.id !== 'batch') return [getBezierPath(line)[0]]
  return batchSources(line.sourceNode.id).flatMap(({ source, sourceHandle }) => {
    const node = flow.findNode(source)
    const handle = node?.handleBounds.source?.find(item => item.id === sourceHandle)
    if (!node || !handle) return []
    // 子节点的绝对位置与鼠标终点都在画布坐标系中。
    const sourceX = node.computedPosition.x + handle.x + handle.width
    const sourceY = node.computedPosition.y + handle.y + handle.height / 2
    return [getBezierPath({ ...line, sourceX, sourceY })[0]]
  })
}

function resolveConnections(connection: Connection): Connection[] {
  const { source, target, sourceHandle } = connection
  if (sourceHandle !== 'batch') return validConnection(connection, nodes.value, edges.value) ? [connection] : []

  const destination = nodes.value.find(node => node.id === target)
  if (!destination || destination.parentNode === source) return []
  const isDepth = destination.type === 'remote-depthNode'
  if (isDepth && edges.value.some(edge => edge.target === target)) return []
  const connections: Connection[] = []
  for (const { source: childId, sourceHandle: port, count } of batchSources(source)) {
    const candidate = { ...connection, source: childId, sourceHandle: port }
    if (!validConnection(candidate, nodes.value, edges.value)) continue
    // 深度图一次只能处理一个素材，单个输出也可能包含多张图。
    if (isDepth && (connections.length || count > 1)) return []
    connections.push(candidate)
  }
  return connections
}

function connect(connection: Connection) {
  if (!canEdit.value) return
  const connections = resolveConnections(connection)
  if (!connections.length) return
  rememberCurrentGraph()
  edges.value.push(...connections.map(item => ({ ...item, id: generateCanvasId(), type: 'simplebezier' })))
  pendingConnection.value = undefined
  connectionMenu.value = undefined
  pushHistory()
}

function connectStart(start: OnConnectStartParams) {
  if (!canEdit.value || !start.nodeId || !start.handleId || !start.handleType) return
  pendingConnection.value = start
  connectionMenu.value = undefined
}

function isCompatible(left: CanvasNode['data']['handles'][number]['dataType'], right: CanvasNode['data']['handles'][number]['dataType']) {
  const leftTypes = Array.isArray(left) ? left : [left]
  const rightTypes = Array.isArray(right) ? right : [right]
  return leftTypes.some(type => rightTypes.includes(type))
}

function connectionCandidates() {
  const pending = connectionMenu.value
  const start = pending ? { nodeId: pending.nodeId, handleId: pending.handleId, handleType: pending.handleType } : pendingConnection.value
  if (!start?.nodeId || !start.handleId || !start.handleType) return []
  const source = nodes.value.find(node => node.id === start.nodeId)?.data.handles.find(handle => handle.id === start.handleId && handle.type === start.handleType)
  if (!source) return []
  return nodeKinds.filter(kind => {
    const handles = makeNode(kind.type, { x: 0, y: 0 }).data.handles
    return handles.some(handle => handle.type !== source.type && isCompatible(source.dataType, handle.dataType))
  })
}

function connectEnd(event?: MouseEvent | TouchEvent) {
  const start = pendingConnection.value
  pendingConnection.value = undefined
  if (!start?.nodeId || !start.handleId || !start.handleType || !event) return
  if (event.type === 'touchcancel' || flow.connectionStatus.value === 'valid') return
  const point = 'changedTouches' in event ? event.changedTouches[0] : event
  if (!point) return
  const element = window.document.elementFromPoint(point.clientX, point.clientY)
  if (start.handleId === 'batch') {
    const target = element?.closest('.vue-flow__node')?.getAttribute('data-id')
    if (target) connect({ source: start.nodeId, sourceHandle: 'batch', target, targetHandle: 'in' })
    return
  }
  if (!element?.closest('.vue-flow__pane')) return
  const position = flow.screenToFlowCoordinate({ x: point.clientX, y: point.clientY })
  connectionMenu.value = { x: point.clientX, y: point.clientY, position, nodeId: start.nodeId, handleId: start.handleId, handleType: start.handleType }
  if (!connectionCandidates().length) connectionMenu.value = undefined
  ignorePaneClick = !!connectionMenu.value
}

function paneClick() {
  if (ignorePaneClick) { ignorePaneClick = false; return }
  menu.value = undefined
  connectionMenu.value = undefined
  edgeDisconnect.value = undefined
}

function addConnectedNode(type: string) {
  const pending = connectionMenu.value
  if (!pending) return
  const node = addNode(type, pending.position)
  if (!node) return
  const startNode = nodes.value.find(item => item.id === pending.nodeId)
  const startHandle = startNode?.data.handles.find(handle => handle.id === pending.handleId && handle.type === pending.handleType)
  const targetHandle = node.data.handles.find(handle => handle.type !== pending.handleType && startHandle && isCompatible(startHandle.dataType, handle.dataType))
  if (startNode && startHandle && targetHandle) {
    const connection: Connection = pending.handleType === 'source'
      ? { source: startNode.id, target: node.id, sourceHandle: startHandle.id, targetHandle: targetHandle.id }
      : { source: node.id, target: startNode.id, sourceHandle: targetHandle.id, targetHandle: startHandle.id }
    if (validConnection(connection, nodes.value, edges.value)) edges.value.push({ ...connection, id: generateCanvasId(), type: 'simplebezier' })
  }
  connectionMenu.value = undefined
}

function openCenterNodeMenu() {
  const workspace = window.document.querySelector('.canvas-workspace')!.getBoundingClientRect()
  contextMenu({ clientX: workspace.left + workspace.width / 2, clientY: workspace.top + workspace.height / 2 } as MouseEvent)
}

function duplicate(id: string) {
  const source = nodes.value.find(node => node.id === id)
  if (!source || source.type === GROUP_NODE || !canEdit.value) return
  const copy = JSON.parse(JSON.stringify({ id: source.id, type: source.type, position: source.position, data: source.data })) as CanvasNode
  copy.id = generateCanvasId()
  if (source.type === DIRECTOR_NODE) {
    copy.data.directorCopyOf = id
    // 尚未打开迁移的旧工程只存在当前浏览器。
    const prefix = `storyai-3d-director-desk-demo:canvas-${activeId.value}-`
    const legacy = localStorage.getItem(prefix + id)
    if (legacy) {
      try { localStorage.setItem(prefix + copy.id, legacy) }
      catch { ElMessage.warning('本地空间不足，请先打开原导演台完成同步再复制'); return }
    }
  }
  const point = flow.findNode(id)?.computedPosition ?? source.position
  copy.position = { x: point.x + 40, y: point.y + 60 }
  delete copy.data!.task
  nodes.value.forEach(node => { node.selected = false })
  copy.selected = true
  nodes.value.push(copy)
  pushHistory()
}

function remove(id: string) {
  if (!canEdit.value) return
  const target = nodes.value.find(node => node.id === id)
  if (target?.data?.task?.state === 'pending' || submitting.has(id)) {
    ElMessage.warning('请等待节点生成完成后再移除')
    return
  }
  submissionErrors.delete(id)
  if (target?.type === GROUP_NODE) detachGroups(new Set([id]))
  else nodes.value = nodes.value.filter(node => node.id !== id)
  edges.value = edges.value.filter(edge => edge.source !== id && edge.target !== id)
  if (target?.parentNode && !nodes.value.some(node => node.parentNode === target.parentNode)) {
    nodes.value = nodes.value.filter(node => node.id !== target.parentNode)
  }
  pushHistory()
}

function deleteSelection() {
  nodes.value.filter(node => node.selected).forEach(node => remove(node.id))
  edges.value = edges.value.filter(edge => !edge.selected)
}

// 整理画布前的位置快照，用于撤销。
const arrangeSnapshot = ref<Array<{ id: string; position: { x: number; y: number } }>>()
let arrangeController: AbortController | undefined

async function arrangeNodes() {
  if (!canEdit.value || !nodes.value.length || arranging) return
  arranging = true
  arrangeController = new AbortController()
  try {
    const { snapshot } = await arrangeCanvas(flow, arrangeController.signal)
    arrangeSnapshot.value = snapshot
    saveState.value = '未保存'
  } catch (error) {
    if (!arrangeController.signal.aborted) ElMessage.error(message(error))
  } finally {
    arrangeController = undefined
    arranging = false
  }
}

function undoArrange() {
  const snapshot = arrangeSnapshot.value
  if (!snapshot) return
  const ids = new Set(nodes.value.map(node => node.id))
  for (const item of snapshot) {
    if (ids.has(item.id)) {
      const node = nodes.value.find(n => n.id === item.id)
      if (node) node.position = { ...item.position }
    }
  }
  arrangeSnapshot.value = undefined
  saveState.value = '未保存'
}

function pick(id?: string, position?: { x: number; y: number }) {
  pickerNode.value = id
  pickerPosition.value = position
  pickerVisible.value = true
}

function openAssetLibrary(target: 'canvas' | 'chat' = 'canvas') {
  assetTarget.value = target
  assetFocus.value = target === 'chat'
  assetPanelOpen.value = true
  if (target === 'chat') chatPanelOpen.value = true
}

function closeAssetLibrary() {
  assetPanelOpen.value = false
  assetFocus.value = false
  assetTarget.value = 'canvas'
}

function attachChatAssets(selected: LibraryAsset[]) {
  chatPanel.value?.addAssets(selected)
  closeAssetLibrary()
}

function previewLibraryAsset(asset: LibraryAsset) {
  openPreview({
    id: asset.id,
    type: asset.asset_type === 'video' ? 'video' : 'image',
    url: '/api/api-proxy/output/' + encodeURIComponent(asset.location.split(/[/\\]/).pop()!),
  })
}

function openUpload(position?: { x: number; y: number }) {
  pickerPosition.value = position
  fileInput.value?.click()
}

type ImportedAsset = { id: number; location: string; asset_type?: string }

function applyAssets(selected: ImportedAsset[], position?: CanvasNode['position'], targetId?: string) {
  const target = nodes.value.find(node => node.id === targetId)
  for (const [index, asset] of selected.entries()) {
    const video = asset.asset_type === 'video'
    if (target?.type === 'remote-depthNode') {
      target.data.inputAssetIds = [asset.id]
    } else if (target?.type === DIRECTOR_NODE) {
      addNode(video ? 'remote-videoNode' : 'remote-imageNode', undefined, asset.id, target)
    } else if (target) {
      if ((target.type === 'remote-videoNode') !== video) { ElMessage.warning('素材类型与节点不匹配'); continue }
      target.data.outputs[video ? 'video' : 'image'] = { dataType: video ? 'VIDEO' : 'IMAGE', value: { assetIds: [asset.id] } }
    } else {
      addNode(video ? 'remote-videoNode' : 'remote-imageNode', position
        ? { x: position.x + index * 252, y: position.y }
        : undefined, asset.id)
    }
  }
  void hydrateAssets().catch(error => ElMessage.warning(message(error)))
}

async function locateAssets(ids: string[]) {
  if (window.matchMedia('(max-width: 760px)').matches) assetPanelOpen.value = false
  nodes.value.forEach(node => { node.selected = ids.includes(node.id) })
  await nextTick()
  await flow.fitView({ nodes: ids, maxZoom: 1, padding: .3 })
}

async function importFiles(files: File[], position?: { x: number; y: number }, directorId?: string) {
  if (!canEdit.value || !files.length) return
  if (uploadBusy.value) { ElMessage.info('请等待当前素材上传完成'); return }
  const boardId = activeId.value
  const imported: ImportedAsset[] = []
  uploadBusy.value = true
  try {
    for (const file of files) {
      const asset = await uploadInputImage(file)
      if (activeId.value !== boardId || disposed) return
      imported.push(asset)
    }
  } catch (error) { ElMessage.error(message(error)) }
  finally {
    uploadBusy.value = false
    if (imported.length && activeId.value === boardId && !disposed) {
      applyAssets(imported, position, directorId)
    }
  }
}

function upload(event: Event) {
  const input = event.target as HTMLInputElement
  void importFiles(Array.from(input.files ?? []), pickerPosition.value)
  input.value = ''
}

async function saveEditedImage(file: File) {
  const target = editingImage.value
  const boardId = activeId.value
  if (!target || !boardId || uploadBusy.value) return
  uploadBusy.value = true
  try {
    const uploaded = await uploadInputImage(file)
    if (activeId.value !== boardId || disposed || editingImage.value !== target) return
    const node = nodes.value.find(item => item.id === target.nodeId)
    const output = node?.data.outputs.image
    if (!node || !output || typeof output.value === 'string' || !output.value.assetIds.includes(target.asset.id)) {
      ElMessage.warning('节点图片已变化，请重新打开编辑器')
      return
    }
    assets.value[uploaded.id] = {
      id: uploaded.id, type: 'image',
      url: `/api/api-proxy/output/${encodeURIComponent(uploaded.location.split(/[/\\]/).pop()!)}`,
    }
    rememberCurrentGraph()
    output.value.assetIds = output.value.assetIds.map(id => id === target.asset.id ? uploaded.id : id)
    if (node.data.activeImageId === target.asset.id) node.data.activeImageId = uploaded.id
    if (node.data.executionId) node.data.editedImageExecutionId = node.data.executionId
    pushHistory()
    editingImage.value = undefined
  } catch (error) {
    ElMessage.error(message(error))
  } finally {
    uploadBusy.value = false
  }
}

function isMediaFile(file: File | DataTransferItem) {
  return file.type.startsWith('image/') || file.type.startsWith('video/') ||
    (!file.type && 'name' in file && /\.(png|jpe?g|gif|webp|bmp|mp4|mov|avi|mkv|webm|flv|wmv)$/i.test(file.name))
}

function paste(event: ClipboardEvent) {
  if (homeMode.value || !canEdit.value || editingImage.value || previewAsset.value || directorNode.value || pickerVisible.value || event.defaultPrevented) return
  if ((event.target as HTMLElement)?.closest?.('input,textarea,select,[contenteditable],.ai-panel,[role="dialog"]')) return
  const files = Array.from(event.clipboardData?.files ?? []).filter(isMediaFile)
  if (!files.length) return
  event.preventDefault()
  const bounds = window.document.querySelector('.canvas-workspace')!.getBoundingClientRect()
  const center = flow.screenToFlowCoordinate({ x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 })
  const point = { x: center.x - 110 - (files.length - 1) * 126, y: center.y - 100 }
  while (nodes.value.some(node => Math.abs(node.position.x - point.x) < 20 && Math.abs(node.position.y - point.y) < 20)) {
    point.x += 36
    point.y += 36
  }
  return importFiles(files, point)
}

function dragover(event: DragEvent) {
  if (!canEdit.value) return
  if (event.dataTransfer?.types.includes('application/x-comfy-canvas-assets')) {
    event.dataTransfer.dropEffect = 'copy'
    return
  }
  const files = Array.from(event.dataTransfer?.items ?? [])
  if (files.some(item => item.kind === 'file' && isMediaFile(item))) event.dataTransfer!.dropEffect = 'copy'
}

function drop(event: DragEvent) {
  const rawAssets = event.dataTransfer?.getData('application/x-comfy-canvas-assets')
  if (rawAssets) {
    try {
      applyAssets(JSON.parse(rawAssets), flow.screenToFlowCoordinate({ x: event.clientX, y: event.clientY }))
    } catch {
      ElMessage.warning('无法读取拖入的资产')
    }
    return
  }
  const files = Array.from(event.dataTransfer?.files ?? []).filter(isMediaFile)
  void importFiles(files, flow.screenToFlowCoordinate({ x: event.clientX, y: event.clientY }))
}

async function run(id: string) {
  const node = nodes.value.find(item => item.id === id)
  if (!node || !canEdit.value || submitting.has(id) || node.data?.task?.state === 'pending') return
  submitting.add(id)
  submissionErrors.delete(id)
  try {
    const data = node.data!
    const input = collectInputs(id, nodes.value, edges.value)
    if (node.type === 'remote-depthNode') {
      const inputAssetId = input.assetIds[0] ?? data.inputAssetIds?.[0]
      const asset = inputAssetId ? assets.value[inputAssetId] : undefined
      if (!asset) throw new Error('请连接图片或视频节点，或从素材库选择素材')
      const parameters = { ...DEPTH_NODE_DEFAULTS, ...data.parameters }
      const canvasId = activeId.value!
      await persist()
      const result = await generateCanvasDepth(canvasId, id, {
        input_asset_id: asset.id,
        process_res: Number(parameters.process_res),
        ...(asset.type === 'video' ? { frame_stride: Number(parameters.frame_stride), max_frames: Number(parameters.max_frames) } : {}),
      })
      const current = nodes.value.find(item => item.id === id)
      if (!current || activeId.value !== canvasId || disposed) return
      const type = result.asset_type === 'video' ? 'video' : 'image'
      assets.value[result.asset_id] = { id: result.asset_id, type, url: result.url }
      current.data.outputs = {
        depth: { dataType: type === 'video' ? 'VIDEO' : 'IMAGE', value: { assetIds: [result.asset_id] } },
      }
      await persist()
      ElMessage.success('深度图已生成')
      return
    }
    const prompt = [...input.texts, data.prompt].filter(Boolean).join('\n').trim()
    if (!prompt) throw new Error('请填写提示词或连接文本节点')
    if (!data.model) throw new Error('请选择模型')
    const settingsKey = generationSettingsKey(node)
    const settings = { model: data.model, parameters: { ...data.parameters } }
    const useTask = node.type === 'remote-videoGenerationNode' && seedanceVersion(modelForNode(node)) === '2.5'
    const parameters = useTask
      ? seedanceTask(settings.parameters, canvasReferences(nodes.value, assets.value, edges.value, id)).parameters
      : settings.parameters
    // inputAssetIds 还包含历史任务的素材，断开连线后不应再次发送。
    const assetIds = useTask ? input.assetIds : [...new Set([...input.assetIds, ...(data.inputAssetIds ?? [])])]
    await persist()
    const response = await authFetch(`/api/api-proxy/canvases/${activeId.value}/nodes/${id}/generate`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: Number(settings.model), prompt, parameters, input_asset_ids: assetIds }),
    })
    if (!response.ok) {
      const { detail } = await response.json().catch(() => ({}))
      throw new Error(typeof detail === 'string' && detail.trim() ? detail : '任务提交失败，请重试')
    }
    const result = await response.json()
    if (settingsKey) {
      try {
        localStorage.setItem(settingsKey, JSON.stringify(settings))
      } catch { /* 存储已满或被禁用时不影响已提交的任务。 */ }
    }
    data.executionId = result.execution_id
    data.task = { taskId: result.task_id, historyId: result.history_id, state: 'pending' }
    trackCanvasTasks(activeId.value!, name.value, nodes.value)
    // 先保存任务归属，离开页面后也能通过历史记录恢复结果。
    await persist()
    void syncGenerationNodes(activeId.value)
  } catch (error) {
    const errorMessage = message(error)
    if (node.type !== 'remote-depthNode' && node.data.task?.state !== 'pending') submissionErrors.set(id, errorMessage)
    ElMessage.error(errorMessage)
    if (node.type !== 'remote-depthNode') void syncGenerationNodes(activeId.value)
  }
  finally { submitting.delete(id) }
}

function mergeGenerationNodes(incoming: CanvasNode[], incomingEdges: CanvasEdge[] = []) {
  const added: string[] = []
  const known = new Set<string>(savedSnapshot.value ? JSON.parse(savedSnapshot.value).document.nodes.map((node: CanvasNode) => node.id) : [])
  for (const rawServerNode of incoming) {
      const serverNode = restoreNode(rawServerNode)
    const local = nodes.value.find(node => node.id === serverNode.id)
    if (!local) {
      // 已加载后被用户删除的节点不再补回；只补入助手新建的节点。
      if (!known.has(serverNode.id)) { nodes.value.push(serverNode); added.push(serverNode.id) }
    } else if (serverNode.data?.executionId) {
      if (serverNode.data.executionId !== local.data.executionId) submissionErrors.delete(local.id)
      local.data.executionId = serverNode.data.executionId
      if (serverNode.data.task) local.data.task = serverNode.data.task
      // 本地编辑可能尚未自动保存，旧任务的轮询结果不能覆盖它。
      if (serverNode.data.task?.state === 'completed' && local.data.editedImageExecutionId !== serverNode.data.executionId) {
        local.data.outputs = serverNode.data.outputs
      }
    } else if (serverNode.data.task?.state === 'failed' && local.data.task?.state === 'pending' && serverNode.data.task.taskId === local.data.task.taskId) {
      // 旧画布没有执行编号，只同步同一任务的失败状态。
      local.data.task = serverNode.data.task
    }
  }
  const nodeIds = new Set(nodes.value.map(node => node.id))
  for (const edge of incomingEdges) {
    if (added.includes(edge.target) && nodeIds.has(edge.source) && !edges.value.some(local => local.id === edge.id)) edges.value.push(edge)
  }
  return added
}

async function syncGenerationNodes(canvasId?: number, incoming?: Awaited<ReturnType<typeof getCanvas>>) {
  if (!canvasId || canvasId !== activeId.value || !ready.value || loading.value || syncingGenerations || disposed) return
  syncingGenerations = true
  try {
    const board = incoming ?? await refreshCanvasTasks(canvasId)
    if (canvasId !== activeId.value || disposed || loading.value) return
    const added = mergeGenerationNodes(board.document.nodes as unknown as CanvasNode[], board.document.edges as unknown as CanvasEdge[])
    if (added.length) {
      await nextTick()
      await flow.fitView({ nodes: added, maxZoom: 1, padding: .3, duration: 250 })
    }
    const missingAssets = [...assetSources.value.keys()].some(id => !assets.value[id] && !unavailableAssets.has(id))
    if (missingAssets) await hydrateAssets()
  } catch (error) {
    if (canvasId === activeId.value && chatBusy.value) saveState.value = message(error)
  } finally { syncingGenerations = false }
}

function contextMenu(event: MouseEvent) {
  if (!canEdit.value) return
  menu.value = { x: Math.max(8, Math.min(event.clientX, window.innerWidth - 208)), y: Math.max(8, Math.min(event.clientY, window.innerHeight - 410)), position: flow.screenToFlowCoordinate({ x: event.clientX, y: event.clientY }) }
}

function keydown(event: KeyboardEvent) {
  if (editingImage.value) {
    if (event.key === 'Escape' && !uploadBusy.value) editingImage.value = undefined
    return
  }
  if (!canEdit.value || previewAsset.value || directorNode.value || pickerVisible.value) return
  if (event.key === 'Escape') { menu.value = undefined; connectionMenu.value = undefined }
  if ((event.target as HTMLElement).closest('input,textarea,select,[contenteditable="true"],.el-dialog,[role="dialog"]')) return
  if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); deleteSelection() }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'd') { event.preventDefault(); nodes.value.filter(node => node.selected).forEach(node => duplicate(node.id)) }
  if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === 'z') { event.preventDefault(); undo() }
  if ((event.ctrlKey || event.metaKey) && (event.shiftKey && event.key.toLowerCase() === 'z' || event.key.toLowerCase() === 'y')) { event.preventDefault(); redo() }
}

function beforeUnload(event: BeforeUnloadEvent) { if (dirty.value || submitting.size || uploadBusy.value || chatBusy.value) { event.preventDefault(); event.returnValue = '' } }
function preventBrowserZoom(event: WheelEvent) {
  // 模型参数等弹层挂载在 body，画布打开期间统一阻止网页缩放。
  if ((event.ctrlKey || event.metaKey) && event.cancelable) event.preventDefault()
}
onBeforeRouteLeave(async () => {
  if (submitting.size || uploadBusy.value || chatBusy.value) { ElMessage.warning('当前操作完成后即可离开画布'); return false }
  if (director.value && !await director.value.saveBeforeLeave()) return false
  try { await persist(); return true } catch (error) { ElMessage.error(message(error)); return false }
})
async function optimizePrompt(id: string, skillId: string) {
  const node = nodes.value.find(item => item.id === id)
  if (!node || !activeId.value || !skillId || (!node.data.prompt.trim() && skillId !== 'image-prompt-reverse')) return false
  return !!await chatPanel.value?.startPromptOptimization({
    canvasId: activeId.value, nodeId: id, label: node.data.label, prompt: node.data.prompt,
    mediaType: node.type.includes('video') ? 'video' : 'image', parameters: { ...node.data.parameters },
    modelDescription: modelForNode(node)?.description ?? '',
    references: canvasReferences(nodes.value, assets.value, edges.value, id),
  }, skillId)
}

function applyOptimizedPrompt(target: PromptOptimizationTarget, prompt: string) {
  const node = nodes.value.find(item => item.id === target.nodeId)
  if (target.canvasId !== activeId.value || !node) { ElMessage.warning('原节点已移除或画布已切换，无法回填'); return }
  if (submitting.has(node.id) || node.data.task?.state === 'pending') { ElMessage.warning('节点正在生成，请完成后再应用'); return }
  if (node.data.prompt !== target.prompt) { ElMessage.warning('原提示词已修改，请重新发起优化，避免覆盖你的编辑'); return }
  node.data.prompt = prompt
  target.prompt = prompt
  ElMessage.success('已应用到原节点提示词')
}

function openPreview(asset: CanvasAsset, images = [asset], nodeId?: string) {
  previewItems.value = images
  previewIndex.value = images.findIndex(item => item.id === asset.id)
  previewNodeId.value = nodeId
}

function stepPreview(direction: -1 | 1) {
  const count = previewItems.value.length
  if (count > 1) previewIndex.value = (previewIndex.value + direction + count) % count
}

function closePreview() {
  const node = nodes.value.find(item => item.id === previewNodeId.value)
  const output = node?.data.outputs.image?.value
  const selected = previewAsset.value
  if (node && output && typeof output !== 'string' && selected && output.assetIds.includes(selected.id)) {
    node.data.activeImageId = selected.id
  }
  previewItems.value = []
  previewNodeId.value = undefined
}

provide(canvasActionsKey, {
  openDirector: async id => {
    const node = nodes.value.find(item => item.id === id && item.type === DIRECTOR_NODE)
    if (!node || !activeId.value) return
    const board = activeId.value
    try {
      await persist()
      if (activeId.value === board && nodes.value.some(item => item.id === id)) directorNode.value = { id, label: node.data.label }
    } catch (error) { ElMessage.error(message(error)) }
  },
  assets,
  imageModels,
  videoModels,
  setModel: (id, model) => {
    const node = nodes.value.find(item => item.id === id)
    if (!node) return
    node.data.model = model
    syncModelParameters(node, modelForNode(node))
  },
  isSubmitting: id => submitting.has(id),
  submissionError: id => submissionErrors.get(id),
  optimizePrompt,
  run: id => { void run(id) },
  pick,
  editImage: (id, assetId) => {
    if (!canEdit.value || uploadBusy.value) return
    const asset = assets.value[assetId]
    if (asset?.type === 'image' && asset.url) editingImage.value = { nodeId: id, asset }
  },
  preview: openPreview,
  duplicate,
  remove,
  openConnectionMenu: (id, handleType, point) => {
    if (!canEdit.value) return
    const node = nodes.value.find(item => item.id === id)
    const handle = node?.data.handles.find(item => item.type === handleType)
    if (!node || !handle) return
    connectionMenu.value = { x: point.x, y: point.y, position: flow.screenToFlowCoordinate(point), nodeId: id, handleId: handle.id, handleType }
    ignorePaneClick = true
  },
})
const unsubscribeTasks = subscribeCanvasTasks(board => { void syncGenerationNodes(board.id, board) })
async function openCanvasFromRoute() {
  const { id, create, all } = router.currentRoute.value.query
  const draftKey = `canvasDraft:${id}`
  const draft = id && sessionStorage.getItem(draftKey)
  if (create === '1') {
    void router.replace({ path: '/canvas', query: { all: '1' } })
    chatPanel.value?.openCreateCanvasDialog()
  } else if (draft) {
    if (await openBoard(Number(id))) {
      chatPanelOpen.value = true
      await nextTick()
      chatPanel.value?.applyDraft(JSON.parse(draft))
      sessionStorage.removeItem(draftKey)
    }
  } else if (all !== '1' && !window.history.state?.studioPrompt) {
    const board = id ? boards.value.find(item => item.id === Number(id)) : boards.value[0]
    if (board) await openBoard(board.id)
  }
}

// 返回标签页时只更新可选画布，保留当前文档和撤销记录。
async function refreshBoardList() {
  if (listLoading.value || creating.value) return
  const list = await listCanvases().catch(() => undefined)
  if (list && !disposed) boards.value = list
}

watch(() => router.currentRoute.value.query, () => {
  if (homeMode.value && !listLoading.value && router.currentRoute.value.path === '/canvas') {
    void openCanvasFromRoute()
  }
})

onMounted(async () => {
  window.addEventListener('focus', refreshBoardList)
  window.addEventListener('wheel', preventBrowserZoom, { capture: true, passive: false })
  window.addEventListener('keydown', keydown)
  window.addEventListener('paste', paste)
  window.addEventListener('beforeunload', beforeUnload)
  // 打开画布前一并加载模型，避免刚新建的节点错过上次设置。
  const [list, images, videos] = await Promise.allSettled([listCanvases(), getApiModels('image'), getApiModels('video')])
  listLoading.value = false
  if (disposed) return
  if (list.status === 'fulfilled') boards.value = list.value
  else loadError.value = message(list.reason)
  if (images.status === 'fulfilled') imageModels.value = images.value
  if (videos.status === 'fulfilled') videoModels.value = videos.value
  if (images.status === 'rejected' || videos.status === 'rejected') ElMessage.warning('部分模型加载失败，请刷新页面重试')
  await openCanvasFromRoute()
})
onBeforeUnmount(() => { disposed = true; clearTimeout(saveTimer); unsubscribeTasks(); setActiveCanvas(); window.removeEventListener('focus', refreshBoardList); window.removeEventListener('keydown', keydown); window.removeEventListener('paste', paste); window.removeEventListener('beforeunload', beforeUnload); window.removeEventListener('wheel', preventBrowserZoom, { capture: true }) })
</script>

<template>
  <main class="canvas-page" :class="{ 'library-page': homeMode, 'assets-open': assetPanelOpen, 'assets-focus': assetFocus }">
    <header v-if="!homeMode" class="canvas-topbar">
      <button type="button" class="canvas-brand" aria-label="返回首页" title="返回首页" @click="returnToCanvases">
        <span class="brand-swoosh" aria-hidden="true" />
      </button>
      <ElSelect :model-value="activeId" :disabled="loading" placeholder="选择画布" class="board-select" @change="openBoardTab">
        <ElOption v-for="board in boards" :key="board.id" :value="board.id" :label="board.name" />
      </ElSelect>
      <Button v-if="activeBoard" variant="ghost" size="icon-sm" title="重命名画布" aria-label="重命名画布"
        :disabled="loading || submitting.size > 0 || uploadBusy || chatBusy" @click="chatPanel?.openCanvasDialog('rename', activeBoard)">
        <Pencil :size="15" />
      </Button>
      <template v-if="!assetPanelOpen">
        <span class="topbar-divider" />
        <Button type="button" variant="ghost" size="sm" class="topbar-link" @click="openAssetLibrary()">
          <ShoppingBag />资产管理
        </Button>
      </template>
      <span class="save-state" role="status" :class="{ failed: saveState.includes('失败') }">{{ uploadBusy ? '上传中…' : saveState }}</span>
    </header>
    <div v-if="!homeMode" class="canvas-workspace" :style="gridStyle" :class="{ 'hand-mode': handMode }" @contextmenu.prevent="contextMenu" @dblclick="($event.target as Element).closest('.vue-flow__pane') && contextMenu($event)" @pointerdown.capture="ignorePaneClick = false" @dragover.prevent="dragover" @drop.prevent="drop">
      <VueFlow v-model:nodes="nodes" v-model:edges="edges" id="creative-canvas" :node-types="nodeTypes" :default-edge-options="defaultEdgeOptions" :min-zoom="0.2" :max-zoom="8" :pan-on-drag="handMode ? true : [1, 2]" :selection-mode="SelectionMode.Partial" :selection-key-code="!handMode" :select-nodes-on-drag="!handMode" :snap-to-grid="snapEnabled" :snap-grid="[16, 16]" :delete-key-code="null" :zoom-on-double-click="false" :zoom-on-scroll="false" pan-on-scroll zoom-activation-key-code="Control" :nodes-draggable="canEdit" :nodes-connectable="canEdit" :connect-on-click="false" :is-valid-connection="(connection) => resolveConnections(connection).length > 0" :class="{ 'edges-hidden': !showEdges }" @connect="connect" @connect-start="connectStart" @connect-end="connectEnd" @edge-click="({ event, edge }) => showEdgeDisconnect(event, edge.id)" @move-end="({ flowTransform }) => viewport = flowTransform" @pane-click="paneClick">
        <template #edge-simplebezier="edge"><CanvasConnection v-bind="edge" /></template>
        <template #connection-line="line">
          <path v-for="(path, index) in connectionPaths(line)" :key="index" :d="path"
            class="vue-flow__connection-path" :class="[line.connectionStatus, { 'batch-preview': line.sourceHandle?.id === 'batch' }]" />
        </template>
        <Background :gap="24" :size="1.1" pattern-color="var(--color-border)" />
        <MiniMap v-if="showMap && nodes.length" class="canvas-map" pannable zoomable :width="180" :height="120" />
      </VueFlow>
      <input ref="fileInput" hidden type="file" accept="image/*,video/*" multiple @change="upload" />
      <div v-if="ready && !nodes.length" class="canvas-empty">
        <div class="canvas-onboarding-mark"><span>⌁</span></div>
        <p class="canvas-onboarding-tip"><b>双击画布</b><span>创建节点</span></p>
        <div class="canvas-onboarding-cards">
          <button type="button" class="onboarding-card" @click="addNode('remote-imageGenerationNode')"><span class="onboarding-icon">▣</span><strong>从素材开始</strong><small>上传本地素材，开启创作</small></button>
          <button type="button" class="onboarding-card" @click="openCenterNodeMenu"><span class="onboarding-icon onboarding-grid">▦</span><strong>从模板开始</strong><small>挑选心仪的模板，自由编辑</small></button>
          <button type="button" class="onboarding-card" @click="addNode('remote-imageGenerationNode')"><span class="onboarding-icon">◉</span><strong>从角色开始</strong><small>设计角色形象，展开创作</small></button>
          <button type="button" class="onboarding-card" @click="chatPanelOpen = true"><span class="onboarding-icon onboarding-blue">〰</span><strong>从灵感开始</strong><small>和 AI 聊聊，挖点创作灵感</small></button>
        </div>
      </div>
      <button type="button" class="chat-toggle" :aria-expanded="chatPanelOpen" @click="chatPanelOpen = !chatPanelOpen">
        <Sparkles :size="17" />与 AI 对话
      </button>
      <div class="canvas-controls creation-tools" :class="{ 'with-labels': showToolLabels }" role="toolbar" aria-label="创作工具">
        <ElTooltip content="文本节点" placement="right" :disabled="showToolLabels"><Button variant="ghost" size="icon" aria-label="文本节点" @click="addNode('remote-textNode')"><Type /></Button></ElTooltip>
        <ElTooltip content="图片节点" placement="right" :disabled="showToolLabels"><Button variant="ghost" size="icon" aria-label="图片节点" @click="addNode('remote-imageGenerationNode')"><Image /></Button></ElTooltip>
        <ElTooltip content="视频节点" placement="right" :disabled="showToolLabels"><Button variant="ghost" size="icon" aria-label="视频节点" @click="addNode('remote-videoGenerationNode')"><Video /></Button></ElTooltip>
        <ElTooltip content="资产管理" placement="right" :disabled="showToolLabels"><Button variant="ghost" size="icon" aria-label="画布资产栏" data-label="资产管理" :aria-pressed="assetPanelOpen" @click="assetPanelOpen ? closeAssetLibrary() : openAssetLibrary()"><ShoppingBag /></Button></ElTooltip>
        <ElTooltip content="添加节点" placement="right" :disabled="showToolLabels">
          <Button class="add-tool" size="icon" aria-label="添加节点" @click="openCenterNodeMenu"><Plus /></Button>
        </ElTooltip>
        <ElTooltip :content="handMode ? '切换到选择工具' : '切换到抓手工具'" placement="right" :disabled="showToolLabels">
          <Button variant="ghost" size="icon" aria-label="抓手工具" :data-label="handMode ? '选择工具' : '抓手工具'" :aria-pressed="handMode" @click="handMode = !handMode"><component :is="handMode ? Hand : MousePointer2" /></Button>
        </ElTooltip>
        <span class="divider" />
        <ElTooltip content="素材库" placement="right" :disabled="showToolLabels">
          <Button variant="ghost" size="icon" aria-label="素材库" :aria-pressed="assetPanelOpen" @click="assetPanelOpen ? closeAssetLibrary() : openAssetLibrary()"><Folders /></Button>
        </ElTooltip>
        <ElTooltip content="上传素材" placement="right" :disabled="showToolLabels">
          <Button variant="ghost" size="icon" aria-label="上传素材" :disabled="uploadBusy" @click="openUpload()"><Upload /></Button>
        </ElTooltip>
        <span class="divider" />
        <ElTooltip content="整理画布" placement="right" :disabled="showToolLabels">
          <Button variant="ghost" size="icon" aria-label="整理画布" :disabled="!nodeCount" @click="arrangeNodes"><Network /></Button>
        </ElTooltip>
        <ElTooltip v-if="arrangeSnapshot" content="撤销整理" placement="right" :disabled="showToolLabels">
          <Button variant="ghost" size="icon" aria-label="撤销整理" @click="undoArrange"><Undo2 /></Button>
        </ElTooltip>
        <ElTooltip content="网格吸附" placement="right" :disabled="showToolLabels">
          <Button variant="ghost" size="icon" aria-label="网格吸附" :aria-pressed="snapEnabled" @click="snapEnabled = !snapEnabled"><Magnet /></Button>
        </ElTooltip>
        <ElTooltip :content="showEdges ? '隐藏连线' : '显示连线'" placement="right" :disabled="showToolLabels">
          <Button variant="ghost" size="icon" aria-label="显示连线" :data-label="showEdges ? '隐藏连线' : '显示连线'" :aria-pressed="showEdges" @click="showEdges = !showEdges"><Workflow /></Button>
        </ElTooltip>
      </div>
      <footer class="canvas-status">{{ nodeCount }} 个节点 · {{ edges.length }} 条连线</footer>
      <div class="canvas-controls view-tools" role="toolbar" aria-label="画布控制">
        <ElTooltip content="撤销 (Ctrl+Z)">
          <Button variant="ghost" size="icon" aria-label="撤销" :disabled="!canUndo" @click="undo"><Undo2 /></Button>
        </ElTooltip>
        <ElTooltip content="重做 (Ctrl+Y)">
          <Button variant="ghost" size="icon" aria-label="重做" :disabled="!canRedo" @click="redo"><Redo2 /></Button>
        </ElTooltip>
        <span class="divider" />
        <ElTooltip :content="showMap ? '隐藏地图' : '显示地图'">
          <Button variant="ghost" size="icon" aria-label="显示地图" :aria-pressed="showMap" @click="showMap = !showMap"><MapIcon /></Button>
        </ElTooltip>
        <ElTooltip content="适应视图">
          <Button variant="ghost" size="icon" aria-label="适应视图" :disabled="!nodeCount" @click="flow.fitView({ padding: .3 })"><Focus /></Button>
        </ElTooltip>
        <ElDropdown trigger="click" placement="top-start" :show-timeout="0" :hide-timeout="0">
          <ElButton text aria-label="缩放菜单" class="zoom-pct-btn">{{ Math.round(viewport.zoom * 100) }}%</ElButton>
          <template #dropdown>
            <ElDropdownMenu>
              <div class="zoom-menu">
                <ElInputNumber :model-value="Math.round(viewport.zoom * 100)" :min="20" :max="800" :controls="false" aria-label="缩放百分比" @change="v => v != null && flow.zoomTo(v / 100)" /><span class="zoom-suffix">%</span>
              </div>
              <ElDropdownItem @click="flow.zoomIn()">放大</ElDropdownItem>
              <ElDropdownItem @click="flow.zoomOut()">缩小</ElDropdownItem>
              <ElDropdownItem @click="flow.fitView({ padding: .3, duration: 250 })">适合屏幕</ElDropdownItem>
            </ElDropdownMenu>
          </template>
        </ElDropdown>
      </div>
      <div v-if="canGroup || canUngroup" class="canvas-controls selection-tools">
        <span v-if="selectedCount">已选 {{ selectedCount }} 个节点</span>
        <Button v-if="canGroup" variant="ghost" aria-label="打组" @click="groupSelection"><Group />打组</Button>
        <Button v-if="canUngroup" variant="ghost" aria-label="取消打组" @click="ungroupSelection"><Ungroup />取消打组</Button>
      </div>
    </div>
    <div v-if="menu" class="canvas-menu" :style="{ left: `${menu.x}px`, top: `${menu.y}px` }" @click.stop>
      <button @click="openAssetLibrary(); menu = undefined"><Folders :size="16" />素材库</button>
      <button @click="openUpload(menu?.position); menu = undefined"><Upload :size="16" />上传素材</button>
      <template v-if="canGroup || canUngroup">
        <span class="canvas-menu-divider" />
        <button v-if="canGroup" @click="groupSelection">打组</button>
        <button v-if="canUngroup" @click="ungroupSelection">取消打组</button>
      </template>
      <span class="canvas-menu-divider" />
      <button v-for="kind in nodeKinds" :key="kind.type" @click="addNode(kind.type, menu?.position)">{{ kind.label }}</button>
    </div>
    <div v-if="connectionMenu" class="canvas-menu connection-menu" :style="{ left: `${connectionMenu.x}px`, top: `${connectionMenu.y}px` }" @click.stop>
      <p class="connection-menu-title">连接到节点</p>
      <button v-for="kind in connectionCandidates()" :key="kind.type" @click="addConnectedNode(kind.type)">{{ kind.label }}</button>
    </div>
    <CanvasAssets v-if="assetPanelOpen" :key="activeId" :sources="assetSources" :assets="assets" :busy="loading || uploadBusy" :target="assetTarget"
      @locate="locateAssets" @attach="attachChatAssets" @preview="previewLibraryAsset" @close="closeAssetLibrary" @drag-start="assetFocus = false" />
    <AssetPicker v-model:visible="pickerVisible" :max-select="pickerNode ? 1 : 20" allow-video @select="applyAssets($event, pickerPosition, pickerNode)" />
    <ImageEditor v-if="editingImage" visible :image-src="editingImage.asset.url" :saving="uploadBusy"
      confirm-label="保存到画布" @confirm="saveEditedImage" @cancel="editingImage = undefined" />
    <CanvasDirector v-if="directorNode && activeId" ref="director" :canvas-id="activeId" :node="directorNode" :references="chatReferences"
      @close="directorNode = undefined" @captures="importFiles($event, undefined, directorNode.id)" />
    <MediaViewer
      :visible="!!previewAsset" :src="previewAsset?.url ?? ''" :type="previewAsset?.type"
      :autoplay="previewAsset?.type === 'video'" :asset-id="previewAsset?.id" bottom-nav
      :show-nav="previewItems.length > 1" :index-text="previewItems.length > 1 ? `${previewIndex + 1} / ${previewItems.length}` : ''"
      @prev="stepPreview(-1)" @next="stepPreview(1)" @close="closePreview"
    />
    <AiChatPanel ref="chatPanel" v-model="chatPanelOpen" :canvas-id="homeMode ? homeCanvasId : activeId" :prepare-canvas="prepareChatCanvas" :references="chatReferences" :boards="boards" :rename-canvas="renameBoard" :delete-canvas="removeBoard" :create-canvas="createNamedBoard"
      :home-mode="homeMode" :home-loading="listLoading || loading || creating" :home-error="loadError" @select-canvas="homeCanvasId = $event"
      @apply-prompt="applyOptimizedPrompt" @assets-request="openAssetLibrary('chat')"
      @create-canvas="openBoardTab()" @open-canvas="openBoardTab" @canvas-changed="syncGenerationNodes" @busy-change="chatBusy = $event" />
    <Teleport to="body">
      <ElButton
        v-if="edgeDisconnect && flow.findEdge(edgeDisconnect.id)"
        class="edge-disconnect-btn"
        type="danger"
        circle
        aria-label="断开连接"
        title="断开连接"
        :style="{ left: `${edgeDisconnect.x}px`, top: `${edgeDisconnect.y}px` }"
        @click.stop="removeEdges(edgeDisconnect.id); edgeDisconnect = undefined"
        @mouseleave="edgeDisconnect = undefined"
      >×</ElButton>
    </Teleport>
  </main>
</template>

<style scoped>
.canvas-page { position: relative; height: 100dvh; color: var(--color-text); }
.library-page { height: auto; min-height: 100dvh; padding: 24px 12px 64px; }
.canvas-topbar, .canvas-controls, .chat-toggle {
  position: absolute;
  z-index: 20;
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 6px;
  border: 0;
  border-radius: 16px;
  background: color-mix(in srgb, var(--color-surface-base) 90%, transparent);
  backdrop-filter: blur(20px);
  box-shadow: 0 6px 24px rgba(var(--color-black-rgb), .2);
}
.canvas-topbar { top: 22px; left: 24px; }
.canvas-exit, .chat-toggle { color: var(--color-text); cursor: pointer; }
.canvas-exit { display: grid; width: 34px; height: 34px; place-items: center; border: 0; border-radius: 10px; background: transparent; }
.canvas-exit:hover { background: var(--color-surface-soft); }
.board-select { width: clamp(138px, 13vw, 210px); }
.board-select :deep(.el-select__wrapper) { padding: 0 8px; background: transparent !important; border: none !important; box-shadow: none !important; }
.board-select :deep(.el-select__selected-item) { color: var(--color-text); font-size: 14px; font-weight: 600; }
.save-state { margin: 0 10px; font-size: 12px; color: var(--color-muted); }
.save-state.failed { color: var(--color-danger); }
.chat-toggle { position: fixed; z-index: 80; bottom: 16px; right: 16px; height: 42px; gap: 9px; padding: 0 18px; font-size: 13px; }
.chat-toggle:hover, .chat-toggle[aria-expanded=true] { border-color: var(--color-border-strong); }
.canvas-workspace { position: relative; width: 100%; height: 100%; min-height: 0; container-type: inline-size; }
.assets-focus::before { content: ''; position: fixed; z-index: 60; inset: 0; pointer-events: none; background: rgba(var(--color-black-rgb), .52); backdrop-filter: blur(4px); }
.assets-focus .canvas-assets { z-index: 70; }
.assets-open { --assets-width: 320px; padding-left: var(--assets-width); }
.assets-open .save-state { position: absolute; left: var(--assets-width); top: 8px; white-space: nowrap; }
.canvas-workspace:not(.hand-mode) :deep(.vue-flow__pane:not(.dragging)),
.canvas-workspace:not(.hand-mode) :deep(.vue-flow__node:not(.dragging)),
.canvas-workspace:not(.hand-mode) :deep(.vue-flow__nodesselection-rect:not(.dragging)) { cursor: default; }
.batch-preview { stroke: var(--color-primary); stroke-width: 2; }
.batch-preview.valid { stroke: var(--color-info); }
.canvas-workspace.hand-mode :deep(.vue-flow__pane) { cursor: grab; }
.canvas-workspace.hand-mode :deep(.vue-flow__pane:active) { cursor: grabbing; }
.canvas-workspace.hand-mode :deep(.vue-flow__node) { pointer-events: none; }
.canvas-controls :deep(button), .empty-actions :deep(button) {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  border: 0;
  background: transparent;
  color: var(--color-primary);
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition: background .16s, color .16s;
}
.canvas-controls :deep(button) { width: 36px; height: 36px; padding: 0; border-radius: 10px; }
.canvas-controls :deep(svg) { width: 18px; height: 18px; }
.canvas-controls :deep(button:disabled) { color: var(--color-faint); pointer-events: none; opacity: 1; }
.canvas-controls :deep(button:hover), .empty-actions :deep(button:hover) { background: var(--color-border); color: var(--color-text); }
.canvas-controls :deep(button[aria-pressed=true]) { color: var(--color-info); background: color-mix(in srgb, var(--color-info) 12%, transparent); }
.creation-tools :deep(.add-tool) { background: var(--color-text); color: var(--color-bg); }
.creation-tools :deep(.add-tool:hover) { background: var(--color-info); color: var(--color-bg); }
.canvas-page :deep(button:focus-visible) { outline: 2px solid var(--color-info); outline-offset: 3px; }
.creation-tools { left: 24px; top: 50%; transform: translateY(-50%); flex-direction: column; }
.view-tools { bottom: 16px; left: 12px; right: auto; }
.selection-tools { bottom: 24px; left: 50%; transform: translateX(-50%); }
.selection-tools :deep(button) { width: auto; padding: 0 14px; }
.selection-tools span { padding-left: 12px; color: var(--color-muted); font-size: 12px; }
.divider { width: 1px; height: 20px; margin: 0 4px; background: var(--color-border); }
.creation-tools .divider { width: 22px; height: 1px; margin: 4px 0; }
.canvas-status { position: absolute; bottom: 36px; left: 28px; color: var(--color-muted); font-size: 12px; pointer-events: none; }
.canvas-empty { pointer-events: none; position: absolute; inset: 0; z-index: 4; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 24px; padding: 24px 80px; user-select: none; }
.empty-frames { width: min(320px, 75%); }
.canvas-empty h2 { font-size: clamp(24px, 3vw, 32px); font-weight: 500; letter-spacing: .04em; }
.canvas-empty p { font-size: 13px; color: var(--color-muted); text-align: center; }
.canvas-empty kbd { border: 1px solid var(--color-border); padding: 1px 5px; border-radius: 5px; font: 12px 'Space Grotesk', sans-serif; }
.empty-actions { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; }
.canvas-empty :deep(button) { pointer-events: auto; }
.canvas-onboarding-mark { width: 130px; height: 90px; display: grid; place-items: center; color: #4aa9ff; background: radial-gradient(ellipse at center, rgba(43,155,255,.32), transparent 68%); }
.canvas-onboarding-mark span { font-size: 54px; line-height: 1; transform: rotate(-25deg); }
.canvas-onboarding-tip { display: flex; gap: 54px; align-items: center; margin: -22px 0 26px; font-size: 14px; color: var(--color-muted); }
.canvas-onboarding-tip b { font-weight: 500; color: #bdbdbf; }
.canvas-onboarding-cards { display: grid; grid-template-columns: repeat(4, minmax(150px, 1fr)); gap: 24px; width: min(950px, calc(100vw - 130px)); }
.onboarding-card { min-height: 128px; padding: 20px 22px; border: 1px solid rgba(255,255,255,.09); border-radius: 17px; background: var(--color-black); color: var(--color-text); text-align: left; cursor: pointer; transition: background .16s, border-color .16s, transform .16s; }
.onboarding-card:hover { border-color: rgba(91,168,255,.58); background: #222528; transform: translateY(-2px); }
.onboarding-icon { display: block; margin-bottom: 14px; color: #d3e6fb; font-size: 26px; }
.onboarding-grid { color: #8ed0ff; }.onboarding-blue { color: #4ba8ff; font-size: 32px; }
.onboarding-card strong, .onboarding-card small { display: block; }.onboarding-card strong { margin-bottom: 6px; font-size: 14px; }.onboarding-card small { color: var(--color-muted); font-size: 11px; }
.empty-actions :deep(button) { padding: 0 18px; height: 46px; background: var(--color-surface); border: 1px solid var(--color-border); border-radius: 14px; }
.empty-actions :deep(svg) { width: 17px; height: 17px; }
.canvas-menu { position: fixed; z-index: 200; width: 200px; max-height: calc(100dvh - 16px); overflow: auto; padding: 6px; border: 0; border-radius: 16px; background: var(--color-surface-base); box-shadow: var(--shadow-soft); }
.canvas-menu button { display: flex; align-items: center; gap: 10px; width: 100%; text-align: left; border: 0; border-radius: 10px; background: transparent; color: var(--color-text); padding: 9px 12px; cursor: pointer; font-size: 13px; }
.canvas-menu button:hover { background: var(--color-surface-soft); }
.canvas-menu-divider { display: block; height: 1px; margin: 4px 6px; background: var(--color-border); }
.connection-menu-title { margin: 4px 8px 6px; color: var(--color-muted); font-size: 11px; }
:deep(.vue-flow__node) { background: transparent; border: 0; padding: 0; }:deep(.vue-flow__node:hover .handle-icon) { opacity: 1; }:deep(.vue-flow__edge-path) { stroke-linecap: round; fill: none; }:deep(.vue-flow.edges-hidden .vue-flow__edge) { opacity: 0; pointer-events: none; }:deep(.vue-flow__minimap) { border: 0; border-radius: 10px; background: color-mix(in srgb, var(--color-surface-base) 90%, transparent); margin: 0 24px 90px; overflow: hidden; }:deep(.vue-flow__minimap-mask) { fill: var(--color-surface); }:deep(.vue-flow__minimap-node) { fill: var(--color-muted); }
.canvas-page { --el-bg-color: var(--color-surface-base); --el-bg-color-overlay: var(--color-surface-base); --el-fill-color-blank: var(--color-surface-base); --el-text-color-regular: var(--color-text); --el-text-color-primary: var(--color-text); --el-text-color-placeholder: var(--color-muted); --el-border-color: var(--color-border); --el-border-color-light: var(--color-border); --el-fill-color-light: var(--color-surface-soft); }
:deep(.el-textarea__inner) { background: var(--color-surface-soft); color: var(--color-text); }:deep(.el-button) { background: var(--color-surface-soft); color: var(--color-text); border-color: var(--color-border); }:deep(.el-button:hover) { border-color: var(--color-border-strong); background: var(--color-surface-soft); }:deep(.el-button.is-disabled) { color: var(--color-faint); }
.zoom-menu { display: flex; align-items: center; gap: 4px; padding: 8px 12px 4px; }
.zoom-menu :deep(.el-input-number) { width: 90px; }
.zoom-suffix { font-size: 12px; color: var(--color-muted); }
.canvas-controls :deep(.zoom-pct-btn) { min-width: 42px; width: auto; padding: 0 4px; }
.edge-disconnect-btn { position: fixed; z-index: 1000; width: 28px; height: 28px; padding: 0; transform: translate(-50%, -50%); font-size: 16px; line-height: 1; }
@media (max-width: 860px) {
  .selection-tools { bottom: 86px; }
  .canvas-status { display: none; }
}
@media (max-width: 640px), (max-height: 540px) {
  .canvas-topbar { top: 12px; left: 12px; }
  .chat-toggle { bottom: 12px; right: 12px; padding: 0 12px; }
  .save-state { position: absolute; top: 52px; left: 2px; }
  .creation-tools, .view-tools { left: 50%; right: auto; transform: translateX(-50%); flex-direction: row; max-width: calc(100% - 24px); overflow-x: auto; gap: 2px; }
  .view-tools { bottom: 12px; }
  .creation-tools { top: auto; bottom: 70px; }
  .creation-tools .divider { width: 1px; height: 18px; flex-shrink: 0; margin: 0 2px; }
  .selection-tools { bottom: 126px; white-space: nowrap; }
  .canvas-empty { padding: 80px 18px 126px; gap: 16px; }
  .canvas-onboarding-cards { grid-template-columns: repeat(2, minmax(130px, 1fr)); gap: 10px; width: calc(100vw - 78px); }
  .empty-actions :deep(button) { padding: 0 12px; height: 40px; }
  :deep(.vue-flow__minimap) { margin: 0 12px 180px; }
}
@media (max-height: 580px) { .empty-frames { display: none; } }
@media (prefers-reduced-motion: reduce) { .canvas-controls :deep(button), .empty-actions :deep(button) { transition: none; } :deep(.vue-flow__edge-path) { animation: none; } }

/* 参考图中的沉浸式工作台布局 */
.canvas-page { background: var(--color-bg); }
.canvas-workspace { background-color: var(--color-bg); background-repeat: repeat; }
:deep(.vue-flow__background) { opacity: .8; }
.canvas-topbar { top: 10px; left: 16px; padding: 0; border: 0; border-radius: 0; background: transparent; box-shadow: none; backdrop-filter: none; gap: 10px; }
.canvas-brand { width: 28px; height: 28px; border: 0; background: transparent; cursor: pointer; position: relative; }
.brand-swoosh { position: absolute; inset: 4px 3px 3px 4px; clip-path: polygon(0 0, 100% 32%, 42% 100%, 46% 54%); background: linear-gradient(155deg, #5de1ff 0 35%, #2076ff 38% 72%, #18335f 74%); }
.board-select { width: 112px; }
.board-select :deep(.el-select__wrapper) { padding: 0; min-height: 28px; }
.board-select :deep(.el-select__selected-item) { font-size: 13px; }
.topbar-divider { width: 1px; height: 16px; background: var(--color-border); }
.topbar-link { display: inline-flex; align-items: center; gap: 6px; padding: 6px 8px; border: 0; border-radius: 9px; background: transparent; color: var(--color-text); cursor: pointer; font-size: 12px; }
.topbar-link:hover { background: var(--color-selected); }
.save-state { margin: 0; font-size: 11px; }
.save-state::before { content: '·'; margin-right: 6px; color: #6fdae7; }
.creation-tools { top: 50%; left: 12px; gap: 2px; padding: 8px 5px; border-radius: 13px; background: rgba(33,34,36,.92); }
.creation-tools .divider { margin: 4px 0; }
.creation-tools :deep(button) { width: 34px; height: 34px; color: #ddd; }
.creation-tools :deep(.add-tool) { margin-top: 3px; background: transparent; color: #ddd; }
.creation-tools :deep(.add-tool:hover) { background: var(--color-border); }
.creation-tools.with-labels { backdrop-filter: none; background: transparent; }
.with-labels::after {
  content: '';
  position: absolute;
  z-index: -1;
  inset: 0;
  border-radius: inherit;
  background: var(--color-gray-medium);
}
.with-labels::before {
  content: '';
  position: absolute;
  z-index: -2;
  inset: -24px auto -24px -12px;
  width: 216px;
  background: rgba(var(--color-black-rgb), .92);
  backdrop-filter: blur(10px);
  mask-image: linear-gradient(to right, black 120px, transparent),
    linear-gradient(to bottom, transparent, black 32px, black calc(100% - 32px), transparent);
  mask-composite: intersect;
}
.with-labels :deep(button) { position: relative; }
.with-labels :deep(button)::after {
  content: attr(aria-label);
  position: absolute;
  left: calc(100% + 20px);
  white-space: nowrap;
  font-size: 12px;
  font-weight: 400;
  color: var(--color-muted);
}
.with-labels :deep(button[data-label])::after { content: attr(data-label); }
.with-labels :deep(button:disabled)::after { color: var(--color-faint); }
.with-labels :deep(button:is(:hover, :focus-visible))::after { color: var(--color-white); }
.with-labels::before, .with-labels :deep(button)::after {
  pointer-events: none;
  opacity: 0;
  transform: translateX(-16px);
  transition: opacity .18s ease-out, transform .18s ease-out, color .12s;
}
.with-labels:is(:hover, :has(:focus-visible))::before,
.with-labels:is(:hover, :has(:focus-visible)) :deep(button)::after {
  opacity: 1;
  transform: translateX(0);
  transition-duration: .25s, .25s, .12s;
}
.view-tools { left: 12px; bottom: 12px; right: auto; gap: 2px; padding: 3px; border-radius: 11px; background: rgba(25,25,26,.94); }
.view-tools :deep(button) { width: 30px; height: 30px; }
.view-tools :deep(.zoom-pct-btn) { width: 48px; font-size: 11px; color: #8deaff; }
.canvas-status { display: none; }
:deep(.vue-flow__edge.selected .vue-flow__edge-path) { stroke: #45caff; }
:deep(.vue-flow__connection-path) { stroke: #36c8f1; stroke-width: 1.5; fill: none; }
.chat-toggle { bottom: 12px; right: 16px; height: 38px; border: 0; border-radius: 22px; background: rgba(31,32,34,.96); box-shadow: none; }
@media (max-width: 640px) {
  .creation-tools { top: auto; left: 50%; bottom: 106px; }
  .view-tools { left: 50%; bottom: 12px; transform: translateX(-50%); }
  .chat-toggle { bottom: 58px; right: 12px; }
}
@media (max-width: 800px) {
  .topbar-divider, .save-state { display: none; }
}
@media (max-width: 760px) {
  .assets-open { --assets-width: 100%; padding-left: 0; }
  .assets-open .canvas-workspace { visibility: hidden; }
}
</style>
