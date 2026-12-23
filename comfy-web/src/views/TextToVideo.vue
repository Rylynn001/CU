<script setup lang="ts">
defineOptions({ name: 'TextToVideo' })
// Vue 核心
import { ref, onActivated, onMounted, onUnmounted, computed, nextTick, watch } from 'vue'
// Element Plus UI 组件
import { ElSelect, ElOption, ElSlider } from 'element-plus'
import { UploadFilled } from '@element-plus/icons-vue'
// 资产选择器弹窗
import AssetSidebar from '../components/AssetSidebar.vue'
// 统一媒体查看器
import MediaViewer from '../components/MediaViewer.vue'
// 历史记录面板
import HistoryPanel from '../components/HistoryPanel.vue'
// 图片编辑器（图生视频时可涂抹参考图）
import ImageEditor from '../components/ImageEditor.vue'
import ModelViewer from '../components/ModelViewer.vue'
import FavoriteHeart from '../components/FavoriteHeart.vue'
import ProjectManager from '../components/ProjectManager.vue'
import RecordContextMenu from '../components/RecordContextMenu.vue'
import MentionTextarea from '../components/MentionTextarea.vue'
import SegmentedControl from '../components/SegmentedControl.vue'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '../components/ui/collapsible'
// 后端 API 接口
import { getApiModels, retryHistory, favoriteAsset, type ApiModel } from '../api/apiService'
// 历史记录管理
import { useGenerationHistory } from '../composables/useGenerationHistory'
// 任务轮询
import { useTaskPolling } from '../composables/useTaskPolling'
// @提及功能
import { useAtMention } from '../composables/useAtMention'
// 历史记录编辑面板
import { useRecordEditor } from '../composables/useRecordEditor'
// 输入媒体管理：统一管理本地上传文件和资产库选择的图片、视频
import { useInputMedia } from '../composables/useInputMedia'
// 跨页面定位历史记录：处理资产库的定位请求并滚动高亮
import { useLocateHistory } from '../composables/useLocateHistory'
// 视频生成服务：封装文生视频和图生视频的 API 调用
import { submitVideoGeneration } from '../services/videoGenerationService'
import { getCurrentUserId } from '../utils/user'
import { generateUUID } from '../utils/uuid'
import { getAssetFavoriteTag, loadAssetFavoriteTags, setAssetFavoriteTag } from '../composables/useAssetFavorites'
import { ElMessage } from 'element-plus'
import { useRouter } from 'vue-router'
import { VIDEO_ASPECT_RATIOS, generationParameterFields, normalizeAspectRatioParameters } from '../constants/aspectRatios'

const router = useRouter()

// ── 生成记录类型 ──
interface VideoRecord {
  id: string                                            // 前端唯一 ID
  createdAt: number                                     // 创建时间戳
  prompt: string                                        // 提示词
  modelName: string                                     // 模型名称
  ratio: string                                         // 宽高比(如 "16:9")
  resolution: string                                    // 分辨率(如 "720p")
  duration: number                                      // 视频时长（秒）
  status: 'generating' | 'done' | 'error'              // 当前状态
  videoUrl?: string                                     // 生成结果的视频 URL
  errorMsg?: string                                     // 失败时的错误信息
  taskId?: string                                       // API 任务 ID，用于轮询
  mode: 'txt2video' | 'img2video'                      // 文生视频或图生视频
  inputAssetIds?: number[]                              // 参考素材在资产库中的 ID
  inputAssetUrls?: Array<{ url: string; type: string }> // 参考素材的线上 URL(展示用)
  dbId?: number                                         // 数据库记录 ID
  modelId?: number                                      // 模型数据库 ID
  outputAssetId?: number                                // 输出视频在资产库中的 ID（用于收藏）
}

// ── 历史记录 ──
const {
  records, saveRecords, searchQuery, expandedInputs, filteredRecords,
  toggleInputExpand, deleteRecord, clearAll, loadFromDb, loadMoreFromDb,
  hasMoreInDb, dbPageSize, markStaleRecords,
} = useGenerationHistory<VideoRecord>('video_generation_history', 'video',
  (r) => ({
    // blob: URL 在页面刷新后失效，保存时过滤，下次从数据库加载线上 URL
    inputAssetUrls: r.inputAssetUrls?.filter(a => !a.url.startsWith('blob:')),
  }),
)

// ── 任务轮询 ──
const { resumeTaskPolling } = useTaskPolling<VideoRecord>(
  () => records.value as VideoRecord[],
  saveRecords,
)

// 启动视频生成任务的轮询，在回调中将结果写入记录
function pollVideo(record: VideoRecord, userId?: number) {
  return resumeTaskPolling(record, (rec, result) => {
    // 从返回的 images 数组中查找视频结果
    const videoItem = result.images.find((i: any) => i.url)
    rec.videoUrl = videoItem?.url || ''
    if (videoItem?.asset_id) rec.outputAssetId = videoItem.asset_id
    // 若后端返回参考素材的线上 URL，则更新到记录中用于展示
    if ((result as any).inputAssetUrls?.length) {
      rec.inputAssetUrls = (result as any).inputAssetUrls
    }
  }, 'video')  // 'video' 表示轮询视频任务
}

// ── 模型 ──
const apiModels = ref<ApiModel[]>([])
const apiModel = ref('')
const apiParameters = ref<Record<string, string | number | boolean>>({})
const selectedApiModel = computed(() => apiModels.value.find(model => model.id === apiModel.value))
const apiParameterFields = computed(() => generationParameterFields('video', selectedApiModel.value?.parameters?.fields))
const showAdvancedApi = ref(false)
function fieldOptions(field: (typeof apiParameterFields.value)[number]) {
  if (field.key === 'aspect_ratio') return VIDEO_ASPECT_RATIOS
  return (field.options || []).map(option => ({ value: String(option), label: String(option) }))
}
function resetApiParameters() {
  showAdvancedApi.value = false
  const next: Record<string, string | number | boolean> = {}
  for (const field of apiParameterFields.value) {
    if (field.default !== undefined) next[field.key] = field.default
  }
  apiParameters.value = next
}
watch([apiModel, apiModels], resetApiParameters, { deep: true })
// 视频页默认使用 API 模式（本地视频生成暂未实现）
const modelSource = ref<'local' | 'api'>('api')
// 当前标签页：文生视频或图生视频
const activeTab = ref<'txt2video' | 'img2video'>('txt2video')
const isImg2Video = computed(() => activeTab.value === 'img2video')

// ── 参数 ──
const prompt = ref('')
const generating = ref(false)
const errorMsg = ref('')
// 防重复提交标志
const justSubmitted = ref(false)
// 视频宽高比
const ratio = ref('16:9')
// 视频分辨率
const resolution = ref('720p')
// 视频时长（秒）
const duration = ref(8)

// 宽高比选项列表
const ratioOptions = VIDEO_ASPECT_RATIOS

// 分辨率选项列表
const resolutionOptions = [
  { label: '480p', value: '480p' },
  { label: '720p', value: '720p' },
  { label: '1080p', value: '1080p' },
  { label: '4K', value: '4k' },
]

// ── 输入媒体 ──

// 音频文件（可选）
const audioFile = ref<File | null>(null)
const audioFileName = computed(() => audioFile.value?.name ?? '')
function handleAudioChange(e: Event) {
  const file = (e.target as HTMLInputElement).files?.[0]
  if (file) audioFile.value = file
}
function removeAudio() {
  audioFile.value = null
}

// 3D 模型视角截图
const showModelViewer = ref(false)
function handleModelCapture(file: File) {
  const total = inputFiles.value.length + selectedAssetIds.value.length
  const imageCount = [...inputPreviews.value, ...selectedAssetPreviews.value].filter(p => p.type === 'image').length
  if (total >= 12) { errorMsg.value = '最多只能上传 12 个素材'; return }
  if (imageCount >= 9) { errorMsg.value = '最多只能上传 9 张图片'; return }
  inputFiles.value.push(file)
  inputPreviews.value.push({ url: URL.createObjectURL(file), type: file.type.startsWith('video/') ? 'video' : 'image' })
}
// useInputMedia 统一管理图生视频的输入素材：
// inputFiles - 本地上传的文件列表
// inputPreviews - 本地文件预览信息（url + type）
// selectedAssetIds - 从资产库选择的素材 ID 列表
// selectedAssetPreviews - 资产库素材预览信息（url + type + id）
// allMediaItems - 合并后的全部素材（用于 @mention 下拉列表）
// handleFilesChange - 处理文件选择（支持多选，自动检查数量上限）
// removeFile / removeAsset - 删除本地文件或资产
// clearAllInputs - 清空全部输入素材
// handleAssetSelect - 资产选择器回调
// replaceFile / replaceAssetWithFile - 编辑图片后替换原素材
const {
  inputFiles, inputPreviews, selectedAssetIds, selectedAssetPreviews, allMediaItems,
  handleFilesChange, removeFile, removeAsset, clearAllInputs, handleAssetSelect,
  replaceFile, replaceAssetWithFile,
} = useInputMedia((msg) => { errorMsg.value = msg },
  computed(() => selectedApiModel.value?.parameters?.references?.images?.max ?? 9),
  computed(() => selectedApiModel.value?.parameters?.references?.videos?.max ?? 3),
  computed(() => {
    const refs = selectedApiModel.value?.parameters?.references
    return (refs?.images?.max ?? 9) + (refs?.videos?.max ?? 3)
  }),
)

const inputPreviewItems = computed(() => [
  ...inputPreviews.value.map((preview, index) => ({
    preview,
    index,
    source: 'file' as const,
    assetId: undefined,
    key: `file-${index}-${preview.url}`,
  })),
  ...selectedAssetPreviews.value.map((preview, index) => ({
    preview,
    index,
    source: 'asset' as const,
    assetId: preview.id,
    key: `asset-${preview.id}-${preview.url}`,
  })),
])

function openInputEditor(source: 'file' | 'asset', index: number) {
  if (source === 'file') {
    openLocalEditor(index)
  } else {
    openAssetEditor(index)
  }
}

function removeInputMedia(source: 'file' | 'asset', index: number) {
  if (source === 'file') {
    removeFile(index)
  } else {
    removeAsset(index)
  }
}

// 从侧边栏拖拽资产到输入素材区域
function handleAssetDrop(e: DragEvent) {
  const data = e.dataTransfer?.getData('application/json')
  if (!data) return
  try {
    const asset = JSON.parse(data)
    handleAssetSelect([asset])
  } catch {
    // 忽略非资产数据
  }
}

// ── 拖拽视觉反馈 ──────────────────────────────────────────────
// isDragging：全局是否有拖拽进行中（页面变暗）
// isPanelDragOver：拖拽是否悬停在参数面板上（面板高亮）
const isDragging = ref(false)
const isPanelDragOver = ref(false)
function handleGlobalDragStart() { isDragging.value = true }
function handleGlobalDragEnd() { isDragging.value = false; isPanelDragOver.value = false }
// dragenter/dragleave 会在子元素间切换时反复冒泡触发，仅在真正离开面板边界（relatedTarget 不在面板内）时才取消高亮
function handlePanelDragLeave(e: DragEvent) {
  const related = e.relatedTarget as Node | null
  if (!related || !(e.currentTarget as HTMLElement).contains(related)) {
    isPanelDragOver.value = false
  }
}

// ── @mention ──
const promptInputRef = ref<InstanceType<typeof MentionTextarea> | null>(null)
const { atMentionActive, atMentionIndex, onPromptKeyup, onPromptKeydown, insertMention } =
  useAtMention(
    () => prompt.value,
    (v) => { prompt.value = v },
    () => allMediaItems.value,  // @mention 可引用全部已上传的图片和视频
    promptInputRef,
  )

// ── 图片预览 ──
const showImageViewer = ref(false)
const previewImageList = ref<string[]>([])
const currentPreviewIndex = ref(0)

function previewImage(url: string, imageList?: string[]) {
  if (imageList && imageList.length > 0) {
    previewImageList.value = imageList
    const idx = imageList.indexOf(url)
    currentPreviewIndex.value = idx >= 0 ? idx : 0
  } else {
    previewImageList.value = [url]
    currentPreviewIndex.value = 0
  }
  showVideoPlayer.value = false
  showImageViewer.value = true
}

const currentPreviewUrl = computed(() => {
  return previewImageList.value[currentPreviewIndex.value] || ''
})

function goToPrevImage() {
  if (previewImageList.value.length === 0) return
  currentPreviewIndex.value = (currentPreviewIndex.value - 1 + previewImageList.value.length) % previewImageList.value.length
}

function goToNextImage() {
  if (previewImageList.value.length === 0) return
  currentPreviewIndex.value = (currentPreviewIndex.value + 1) % previewImageList.value.length
}

// ── 视频播放器弹窗 ──
// 控制视频播放器弹窗的显示
const showVideoPlayer = ref(false)
// 当前播放的视频 URL
const activeVideoUrl = ref('')
// 当前视频对应的资产 ID（用于收藏等操作）
const activeVideoDbId = ref<number | undefined>(undefined)

// 点击历史记录中的视频缩略图时打开播放器
function openVideo(url: string, dbId?: number) {
  activeVideoUrl.value = url
  activeVideoDbId.value = dbId
  showImageViewer.value = false
  showVideoPlayer.value = true
}

function previewInputMedia(item: (typeof inputPreviewItems.value)[number]) {
  if (item.preview.type === 'video') {
    openVideo(item.preview.url, item.assetId)
    return
  }
  const images = inputPreviewItems.value
    .filter(({ preview }) => preview.type === 'image')
    .map(({ preview }) => preview.url)
  previewImage(item.preview.url, images)
}

function closeMediaViewer() {
  showImageViewer.value = false
  showVideoPlayer.value = false
}

// ── 图片编辑器（输入素材）──
// 控制输入素材编辑器弹窗的显示
const showEditor = ref(false)
// 当前编辑的素材来源：本地文件或资产库
const editingSource = ref<'file' | 'asset'>('file')
// 当前编辑的本地文件索引
const editingFileIndex = ref(-1)
// 当前编辑的资产索引
const editingAssetIndex = ref(-1)

function openLocalEditor(index: number) {
  editingSource.value = 'file'; editingFileIndex.value = index; showEditor.value = true
}
function openAssetEditor(index: number) {
  editingSource.value = 'asset'; editingAssetIndex.value = index; showEditor.value = true
}
function onEditorCancel() { showEditor.value = false }

// 编辑器确认后，根据来源替换对应素材
function onEditorConfirmUnified(file: File) {
  if (editingSource.value === 'file') {
    const idx = editingFileIndex.value
    if (idx >= 0 && idx < inputFiles.value.length) replaceFile(idx, file)
  } else {
    const idx = editingAssetIndex.value
    if (idx >= 0 && idx < selectedAssetPreviews.value.length) replaceAssetWithFile(idx, file)
  }
  showEditor.value = false
}

// ── 历史记录编辑面板 ──
const inlineEditorRef = ref<InstanceType<typeof ImageEditor> | null>(null)
const {
  showRecordEditor, recordEditorPrompt,
  recordEditorEditedPreview, recordEditorEditingSrc, showRecordImageEditor,
  openEditor: openRecordEditor, onImageEditorConfirm: onRecordImageEditorConfirm,
  onImageEditorCancel: onRecordImageEditorCancel, closeEditor: closeRecordEditor, getEditedFile,
} = useRecordEditor(inlineEditorRef)

// 点击历史记录卡片的“继续生成”按钮
function handleRecordEdit(id: string) {
  const rec = (records.value as VideoRecord[]).find(r => r.id === id)
  if (!rec || rec.status !== 'done') return
  openRecordEditor(rec)
}

// 使用编辑后的图片继续生成视频
async function generateFromEdit() {
  if (!apiModel.value) { errorMsg.value = '请先选择 API 模型'; return }
  closeRecordEditor()

  const model = apiModels.value.find(m => m.id === apiModel.value)
  if (!model) { errorMsg.value = '找不到对应模型'; return }

  const editedFile = await getEditedFile()
  const userId = getCurrentUserId()

  // 创建新记录
  const newRecord: VideoRecord = {
    id: generateUUID(), createdAt: Date.now(),
    prompt: recordEditorPrompt.value, modelName: model.name,
    modelId: Number(apiModel.value) || undefined,
    ratio: String(apiParameters.value.aspect_ratio ?? ratio.value),
    resolution: String(apiParameters.value.resolution ?? resolution.value),
    duration: Number(apiParameters.value.duration ?? duration.value),
    status: 'generating', mode: 'img2video',
  }
  records.value.unshift(newRecord)
  saveRecords()

  try {
    let inputAssetIds: number[] = []
    if (editedFile) {
      // 将编辑后的图片上传到资产库，获取资产 ID
      const { uploadInputImage } = await import('../api/apiService')
      const uploaded = await uploadInputImage(editedFile)
      inputAssetIds = [uploaded.id]
    } else if (editedFile) {
      inputAssetIds = []
    }

    newRecord.inputAssetIds = inputAssetIds
    const result = await submitVideoGeneration({
      modelId: model.id, prompt: newRecord.prompt,
      parameters: { ...apiParameters.value },
      userId: userId ?? undefined, inputFiles: [], inputAssetIds,
    })

    newRecord.taskId = result.taskId
    saveRecords()
    pollVideo(newRecord, userId ?? undefined).catch(console.error)
  } catch (e: any) {
    newRecord.status = 'error'; newRecord.errorMsg = e.message; saveRecords()
  }
}

// ── 重试 ──
async function retryRecord(record: VideoRecord) {
  if (!record.dbId) {
    return  // 没有 dbId，无法重试
  }
  const newRecord: VideoRecord = {
    id: generateUUID(), createdAt: Date.now(),
    prompt: record.prompt, modelName: record.modelName,
    ratio: record.ratio, resolution: record.resolution, duration: record.duration,
    status: 'generating', mode: record.mode, inputAssetIds: record.inputAssetIds,
  }
  records.value = [newRecord, ...(records.value as VideoRecord[]).filter(r => r.id !== record.id)] as any
  saveRecords()

  try {
    const result = await retryHistory(record.dbId)
    newRecord.taskId = result.task_id
    newRecord.dbId = result.history_id
    saveRecords()
    const userId = getCurrentUserId()
    pollVideo(newRecord, userId ?? undefined).catch(console.error)
  } catch (e: any) {
    newRecord.status = 'error'; newRecord.errorMsg = e.message; saveRecords()
  }
}

// ── 主生成入口 ──
async function handleGenerate() {
  errorMsg.value = ''
  if (!prompt.value.trim()) { errorMsg.value = '请输入提示词'; return }
  if (generating.value) return  // 防止重复提交
  generating.value = true

  if (modelSource.value === 'api') {
    if (!apiModel.value) { errorMsg.value = '请先在模型管理中添加视频模型'; generating.value = false; return }
    // 图生视频模式必须有输入素材
    if (activeTab.value === 'img2video' && inputFiles.value.length === 0 && selectedAssetIds.value.length === 0) {
      errorMsg.value = '请上传图片、视频，或从资产中选择'; generating.value = false; return
    }

    const modelName = apiModels.value.find(m => m.id === apiModel.value)?.name || apiModel.value
    const userId = getCurrentUserId()

    // 创建记录并立即插入列表
    const record: VideoRecord = {
      id: generateUUID(), createdAt: Date.now(),
      prompt: prompt.value, modelId: Number(apiModel.value) || undefined, modelName,
      ratio: String(apiParameters.value.aspect_ratio ?? ratio.value),
      resolution: String(apiParameters.value.resolution ?? resolution.value),
      duration: Number(apiParameters.value.duration ?? duration.value),
      status: 'generating', mode: activeTab.value,
      // 图生视频时记录参考素材信息
      inputAssetIds: activeTab.value === 'img2video' ? selectedAssetPreviews.value.filter(p => !p.file).map(p => p.id) : undefined,
      inputAssetUrls: activeTab.value === 'img2video'
        ? inputPreviewItems.value.map(item => ({ url: item.preview.url, type: item.preview.type }))
        : undefined,
    }
    records.value.unshift(record)
    saveRecords()
    justSubmitted.value = true
    setTimeout(() => justSubmitted.value = false, 1000)

    try {
      if (activeTab.value === 'img2video') {
        // 图生视频：传入本地文件和资产预览，由服务处理上传
        const result = await submitVideoGeneration({
          modelId: apiModel.value, prompt: prompt.value,
          parameters: { ...apiParameters.value },
          userId: userId ?? undefined,
          inputFiles: inputFiles.value,
          inputAssetPreviews: selectedAssetPreviews.value,
          audioFile: audioFile.value ?? undefined,
        })
        record.taskId = result.taskId
        // 服务可能返回上传后的资产 ID
        if (result.inputAssetIds) record.inputAssetIds = result.inputAssetIds
      } else {
        // 文生视频
        const result = await submitVideoGeneration({
          modelId: apiModel.value, prompt: prompt.value,
          parameters: { ...apiParameters.value },
          userId: userId ?? undefined,
        })
        if (result.taskId) {
          record.taskId = result.taskId
        } else {
          // 少数情况下同步返回结果
          record.videoUrl = result.videoUrl; record.status = 'done'
          saveRecords(); generating.value = false; return
        }
      }

      saveRecords()
      // 延迟 1.5 秒解除 generating 状态，展示提交成功的反馈
      setTimeout(() => generating.value = false, 1500)
      pollVideo(record, userId ?? undefined).catch(console.error)
    } catch (e: any) {
      errorMsg.value = 'API 生成失败：' + e.message
      record.status = 'error'; record.errorMsg = e.message
      saveRecords(); generating.value = false
    }
    return
  }

  // 本地视频生成暂未实现
  errorMsg.value = '本地视频生成暂未实现，请使用 API 调用'
  generating.value = false
}

// 下载视频到本地
function downloadVideo(url: string, filename?: string) {
  const a = document.createElement('a')
  a.href = url
  a.download = filename || url.split('/').pop() || 'video.mp4'
  a.click()
}

// 设置视频记录的收藏颜色
async function setVideoFavorite(rec: VideoRecord, tag: 0 | 1 | 2 | 3 | 4) {
  if (!rec.outputAssetId) return
  const userStr = localStorage.getItem('user')
  if (!userStr) return
  try {
    await favoriteAsset(rec.outputAssetId, tag)
    setAssetFavoriteTag(rec.outputAssetId, tag)
    window.dispatchEvent(new CustomEvent('asset-favorite-changed', {
      detail: { assetId: rec.outputAssetId, tag },
    }))
  } catch {
    // 忽略收藏失败
  }
}

// 数据库记录转换函数，加载更多时复用
function mapVideoDbRecord(r: any) {
  return {
    id: String(r.id), dbId: r.id, createdAt: 0,
    prompt: r.prompt || '', modelName: r.model_name || '',
    ratio: '', resolution: '', duration: 0,
    status: (r.status === 'error' ? 'error' : 'done') as 'done' | 'error',
    mode: (r.type === 'img2video' ? 'img2video' : 'txt2video') as 'txt2video' | 'img2video',
    videoUrl: r.output_urls.find((o: any) => o.type === 'video')?.url || r.output_urls[0]?.url,
    outputAssetId: r.output_urls.find((o: any) => o.type === 'video')?.id || r.output_urls[0]?.id,
    inputAssetIds: r.input_asset_ids,
    inputAssetUrls: r.input_asset_urls || [],
    errorMsg: r.status === 'error' ? (r.message || '生成失败') : undefined,
  }
}
const filterVideoDbRecord = (r: any) => r.status !== 'pending' && r.status !== 'processing'

// ── 定位历史记录（从资产库右键菜单跳转）──
const { pendingRecord, consumePendingLocate } = useLocateHistory()
const locatedRecordId = ref<string | null>(null)

async function locatePendingRecord() {
  const target = consumePendingLocate()
  if (!target) return
  let rec = (records.value as VideoRecord[]).find(r => r.dbId === target.id)
  if (!rec) {
    rec = mapVideoDbRecord(target) as VideoRecord
    records.value.unshift(rec)
  }
  await nextTick()
  const el = document.querySelector(`[data-record-id="${rec.id}"]`)
  el?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  locatedRecordId.value = rec.id
  setTimeout(() => {
    if (locatedRecordId.value === rec!.id) locatedRecordId.value = null
  }, 1800)
}
// 同页定位时，pendingRecord 会在页面已挂载后变化
watch(pendingRecord, (r) => { if (r) locatePendingRecord() })

const loadingMore = ref(false)
async function loadVideoFavoriteTags() {
  await loadAssetFavoriteTags(
    (records.value as VideoRecord[]).flatMap(record => record.outputAssetId ? [record.outputAssetId] : []),
  )
}

async function loadVideoHistory() {
  const userId = await loadFromDb(mapVideoDbRecord, filterVideoDbRecord)
  await loadVideoFavoriteTags()
  return userId
}

async function loadMoreHistory() {
  if (loadingMore.value) return
  loadingMore.value = true
  try {
    await loadMoreFromDb(mapVideoDbRecord, filterVideoDbRecord)
    await loadVideoFavoriteTags()
  } finally {
    loadingMore.value = false
  }
}

// ── 添加到项目 ──
const showProjectManager = ref(false)
const currentAssetId = ref<number | undefined>(undefined)

// 历史记录右键菜单
const recordMenu = ref<InstanceType<typeof RecordContextMenu> | null>(null)
function openRecordMenu(e: MouseEvent, assetId: number, location: string) {
  recordMenu.value?.open(e, { assetId, location, asset_type: 'video' })
}

function openAddToProjectDialog(assetId: number) {
  currentAssetId.value = assetId
  showProjectManager.value = true
}

function handleProjectManagerClose() {
  showProjectManager.value = false
  currentAssetId.value = undefined
}

onActivated(() => {
  const { studioTab, studioPrompt } = window.history.state
  if (studioTab === 'txt2video' || studioTab === 'img2video') activeTab.value = studioTab
  if (studioPrompt) prompt.value = studioPrompt
})

// ── 初始化 ──
onMounted(async () => {
  try {
    // 获取视频类型的 API 模型列表
    apiModels.value = await getApiModels('video')
    const defaultModel = apiModels.value.find(model =>
      model.name === 'seedance2.0' || model.description === 'seedance2.0'
    )
    if (apiModels.value.length > 0) apiModel.value = (defaultModel || apiModels.value[0]).id
  } catch {}

  // 从数据库加载历史记录
  const userId = await loadVideoHistory()

  // 恢复页面刷新前未完成的任务轮询
  const pending = markStaleRecords()
  for (const rec of pending) {
    pollVideo(rec as VideoRecord, userId).catch(console.error)
  }
  saveRecords()

  // 处理从资产库跳转过来的待定位记录
  await locatePendingRecord()

  // 检查是否有从图片页面跳转过来的复用参数
  const reuseData = localStorage.getItem('reuse_record')
  if (reuseData) {
    try {
      const record = JSON.parse(reuseData)
      localStorage.removeItem('reuse_record')
      // 延迟执行，确保数据已加载
      nextTick(() => {
        handleReuseParams(record, true)  // fromStorage = true
      })
    } catch (e) {
      console.error('解析复用参数失败:', e)
    }
  }

  // 注册全局拖拽事件监听
  // 全局拖拽监听：拖拽任意资产时页面变暗
  window.addEventListener('dragstart', handleGlobalDragStart)
  window.addEventListener('dragend', handleGlobalDragEnd)
})

// 复用生成记录的参数
function handleReuseParams(record: any, fromStorage = false) {
  // 仅从侧边栏直接调用时检查跨页面跳转
  if (!fromStorage && (record.type === 'txt2img' || record.type === 'img2img')) {
    // 图片生成记录：跳转到图片生成页面
    localStorage.setItem('reuse_record', JSON.stringify(record))
    router.push('/image')
    ElMessage.success('已跳转到图片生成页面')
    return
  }

  // 视频生成记录：在当前页面处理
  // 1. 清空视频生成的提示词和参考素材
  prompt.value = ''
  clearAllInputs()  // 清空输入素材

  // 2. 根据记录类型切换标签页
  if (record.type === 'img2video') {
    activeTab.value = 'img2video'
  } else {
    activeTab.value = 'txt2video'
  }

  // 3. 填充提示词
  prompt.value = record.prompt || ''

  // 4. 尝试匹配模型
  if (record.model_name && apiModels.value.length > 0) {
    const matchedModel = apiModels.value.find(m => m.name === record.model_name)
    if (matchedModel) {
      apiModel.value = matchedModel.id
    }
  }

  // 5. 从 payload 恢复完整参数
  if (record.payload) {
    const p = record.payload
    if (p.parameters && typeof p.parameters === 'object') {
      apiParameters.value = { ...apiParameters.value, ...normalizeAspectRatioParameters('video', p.parameters) }
    } else {
      if (p.aspect_ratio || p.ratio) apiParameters.value.aspect_ratio = (p.aspect_ratio || p.ratio) === 'adaptive' ? 'auto' : (p.aspect_ratio || p.ratio)
      if (p.resolution) apiParameters.value.resolution = p.resolution
      if (p.duration) apiParameters.value.duration = p.duration
    }
  }

  // 6. 加载输入资产作为参考素材
  if (record.input_asset_ids && record.input_asset_ids.length > 0 && record.input_asset_urls) {
    activeTab.value = 'img2video'
    // 直接使用后端返回的 URL
    const assets = record.input_asset_ids.map((id: number, idx: number) => {
      const assetUrl = record.input_asset_urls[idx]
      return {
        id,
        location: assetUrl?.url || `asset_${id}`,
        asset_type: assetUrl?.type === 'video' ? 'video' : 'picture'
      }
    })
    handleAssetSelect(assets)
  }
}

onUnmounted(() => {
  // 移除全局拖拽事件监听
  window.removeEventListener('dragstart', handleGlobalDragStart)
  window.removeEventListener('dragend', handleGlobalDragEnd)
})
</script>


<template>
  <div class="page" :class="{ dragging: isDragging }">

    <div class="layout" :class="{ 'record-editing': showRecordEditor }">
      <!-- ── 左侧参数面板 ── -->
      <aside class="left-panel" v-show="!showRecordEditor">
        <!-- tab bar -->
        <div class="tab-bar">
          <SegmentedControl v-model="activeTab" label="生成方式" variant="prominent"
            :options="[{ value: 'txt2video', label: '文生视频' }, { value: 'img2video', label: '图生视频' }]" />
        </div>

        <div class="panel-body" :class="{ 'panel-drag-over': isPanelDragOver }"
             @dragover.prevent
             @dragenter.prevent="isPanelDragOver = true"
             @dragleave.prevent="handlePanelDragLeave"
             @drop.prevent="isPanelDragOver = false; handleAssetDrop($event)">
          <p v-if="errorMsg" class="error-msg">{{ errorMsg }}</p>

          <!-- model source toggle -->
          <div class="row-item">
            <span class="row-label">调用方式</span>
            <div class="source-toggle">
              <button :class="{ active: modelSource === 'local' }" @click="modelSource = 'local'">本地模型</button>
              <button :class="{ active: modelSource === 'api' }" @click="modelSource = 'api'">API 调用</button>
            </div>
          </div>

          <!-- API model select -->
          <div v-if="modelSource === 'api' && apiModels.length > 0" class="row-item">
            <span class="row-label">API 模型</span>
            <ElSelect v-model="apiModel" placeholder="选择模型" class="row-select">
              <ElOption v-for="m in apiModels" :key="m.id" :label="m.description" :value="m.id" />
            </ElSelect>
          </div>
          <div v-else-if="modelSource === 'api'" class="api-tip">
            <span>请先在</span>
            <router-link to="/models" class="api-tip-link">模型管理</router-link>
            <span>中添加视频模型</span>
          </div>
          <div v-else class="api-tip">
            <span>本地视频生成暂未实现</span>
          </div>

          <div class="divider" />

          <!-- 视频参数：API 模型从数据库参数定义渲染 -->
          <div v-if="modelSource === 'api'" class="api-parameter-panel">
            <div class="parameter-panel-heading">
              <div>
                <span class="parameter-panel-kicker">MODEL CONTROLS</span>
                <strong>生成参数</strong>
              </div>
              <small>{{ selectedApiModel?.description || selectedApiModel?.name || '选择模型' }}</small>
            </div>
            <div class="api-parameter-list">
              <div v-for="field in apiParameterFields.slice(0, 3)" :key="field.key" class="api-parameter">
                <span class="parameter-label">{{ field.label }}<span v-if="field.key === 'duration' || field.type === 'slider'" class="duration-value">{{ apiParameters[field.key] }}{{ field.key === 'duration' ? ' 秒' : '' }}</span></span>
                <ElSlider v-if="field.key === 'duration' || field.type === 'slider'" :model-value="Number(apiParameters[field.key] ?? field.default ?? field.min ?? 1)" :min="field.min ?? 1" :max="field.max ?? 60" :step="field.step ?? 1" :show-tooltip="false" :aria-label="field.label" class="parameter-control" @update:model-value="apiParameters[field.key] = Number($event)" />
                <SegmentedControl
                  v-else-if="field.type === 'select' && (field.key === 'aspect_ratio' || (field.options?.length || 0) <= 5)"
                  :model-value="String(apiParameters[field.key] ?? '')"
                  :options="fieldOptions(field)"
                  :label="field.label"
                  :show-ratio-shapes="field.key === 'aspect_ratio'"
                  class="parameter-control"
                  @update:model-value="apiParameters[field.key] = $event"
                />
                <ElSelect v-else-if="field.type === 'select'" v-model="apiParameters[field.key]" class="row-select parameter-control">
                <ElOption v-for="option in field.options || []" :key="String(option)" :label="String(option)" :value="option" />
              </ElSelect>
                <input v-else-if="field.type === 'number'" v-model.number="apiParameters[field.key]" class="stepper-input parameter-control" type="number"
                :min="field.min" :max="field.max" :step="field.step || 1" />
                <label v-else-if="field.type === 'boolean'" class="parameter-switch parameter-control"><input v-model="apiParameters[field.key]" type="checkbox" /><span>启用</span></label>
                <input v-else v-model="apiParameters[field.key]" class="parameter-text parameter-control" type="text" />
              </div>
            </div>
            <Collapsible v-if="apiParameterFields.length > 3" v-model:open="showAdvancedApi" class="advanced-api-controls">
              <CollapsibleTrigger class="advanced-api-trigger">
                <span>{{ showAdvancedApi ? '收起更多参数' : `更多参数 · ${apiParameterFields.length - 3}` }}</span>
                <span class="advanced-api-chevron" :class="{ open: showAdvancedApi }">›</span>
              </CollapsibleTrigger>
              <CollapsibleContent class="advanced-api-content">
                <div v-for="field in apiParameterFields.slice(3)" :key="field.key" class="api-parameter">
                  <span class="parameter-label">{{ field.label }}<span v-if="field.key === 'duration' || field.type === 'slider'" class="duration-value">{{ apiParameters[field.key] }}{{ field.key === 'duration' ? ' 秒' : '' }}</span></span>
                  <ElSlider v-if="field.key === 'duration' || field.type === 'slider'" :model-value="Number(apiParameters[field.key] ?? field.default ?? field.min ?? 1)" :min="field.min ?? 1" :max="field.max ?? 60" :step="field.step ?? 1" :show-tooltip="false" :aria-label="field.label" class="parameter-control" @update:model-value="apiParameters[field.key] = Number($event)" />
                  <SegmentedControl
                    v-else-if="field.type === 'select' && (field.key === 'aspect_ratio' || (field.options?.length || 0) <= 5)"
                    :model-value="String(apiParameters[field.key] ?? '')"
                    :options="fieldOptions(field)"
                    :label="field.label"
                    :show-ratio-shapes="field.key === 'aspect_ratio'"
                    class="parameter-control"
                    @update:model-value="apiParameters[field.key] = $event"
                  />
                  <ElSelect v-else-if="field.type === 'select'" v-model="apiParameters[field.key]" class="row-select parameter-control">
                    <ElOption v-for="option in field.options || []" :key="String(option)" :label="String(option)" :value="option" />
                  </ElSelect>
                  <input v-else-if="field.type === 'number'" v-model.number="apiParameters[field.key]" class="stepper-input parameter-control" type="number" :min="field.min" :max="field.max" :step="field.step || 1" />
                  <label v-else-if="field.type === 'boolean'" class="parameter-switch parameter-control"><input v-model="apiParameters[field.key]" type="checkbox" /><span>启用</span></label>
                  <input v-else v-model="apiParameters[field.key]" class="parameter-text parameter-control" type="text" />
                </div>
              </CollapsibleContent>
            </Collapsible>
          </div>
          <div v-if="modelSource === 'local'" class="row-item">
            <span class="row-label">比例</span>
            <SegmentedControl v-model="ratio" :options="ratioOptions" label="视频比例" :show-ratio-shapes="true" />
          </div>

          <div v-if="modelSource === 'local'" class="row-item">
            <span class="row-label">分辨率</span>
            <div class="filter-group">
              <button
                v-for="opt in resolutionOptions"
                :key="opt.value"
                class="filter-btn"
                :class="{ active: resolution === opt.value }"
                @click="resolution = opt.value"
              >
                {{ opt.label }}
              </button>
            </div>
          </div>

          <div v-if="modelSource === 'local'" class="row-item">
            <span class="row-label">时长(秒)</span>
            <div class="stepper">
              <button class="stepper-btn" @click="duration = Math.max(1, duration - 1)">-</button>
              <input
                v-model.number="duration"
                type="number"
                class="stepper-input"
                :min="1"
                :max="60"
              />
              <button class="stepper-btn" @click="duration = Math.min(60, duration + 1)">+</button>
            </div>
          </div>

          <div class="divider" />

          <!-- img2video upload -->
          <div v-if="activeTab === 'img2video'" class="media-upload-section">
            <div class="section-label">输入素材（图片最多 9 张，视频最多 3 个，总计最多 12 个）</div>

            <!-- 已上传文件预览 -->
            <div v-if="inputPreviewItems.length > 0" class="previews-grid">
              <div v-for="(item, displayIndex) in inputPreviewItems" :key="item.key" class="preview-item">
                <video
                  v-if="item.preview.type === 'video'"
                  :src="item.preview.url"
                  class="preview-media"
                  muted
                  playsinline
                  preload="metadata"
                  @click="previewInputMedia(item)"
                />
                <img v-else :src="item.preview.url" class="preview-media" @click="previewInputMedia(item)" loading="lazy" />
                <button v-if="item.preview.type === 'image'" class="edit-btn" @click="openInputEditor(item.source, item.index)" title="编辑图片">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 19l7-7-3-3-7 7v3h3z"/><path d="M18 13l1.5-1.5a2.12 2.12 0 0 0-3-3L15 10"/></svg>
                </button>
                <button class="remove-btn" @click="removeInputMedia(item.source, item.index)">×</button>
                <span class="preview-badge">{{ item.preview.type === 'video' ? '视频' : '图片' }}{{ displayIndex + 1 }}</span>
              </div>
            </div>

            <!-- 已选择资产预览 -->
            <!-- 上传按钮 -->
            <div class="upload-actions">
              <label class="local-upload-btn">
                <input type="file" accept="image/*,video/*" multiple @change="(e) => handleFilesChange((e.target as HTMLInputElement).files)" hidden />
                <el-icon><UploadFilled /></el-icon>
                <span>本地上传</span>
              </label>
              <button class="asset-btn" @click="showModelViewer = true">
                <span>3D 截图</span>
              </button>
              <button v-if="inputPreviewItems.length > 0" class="clear-all-btn-small" @click="clearAllInputs">
                清空全部
              </button>
            </div>

            <!-- 音频上传（可选） -->
            <div class="audio-upload-row">
              <template v-if="!audioFile">
                <label class="audio-upload-btn">
                  <input type="file" accept="audio/*" @change="handleAudioChange" hidden />
                  <span>+ 上传音频（可选）</span>
                </label>
              </template>
              <template v-else>
                <div class="audio-file-card">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>
                  <span class="audio-file-name">{{ audioFileName }}</span>
                  <button class="audio-remove-btn" @click="removeAudio" title="移除音频">×</button>
                </div>
              </template>
            </div>
          </div>

          <!-- prompt -->
          <div class="section-label">
            {{ activeTab === 'txt2video' ? '描述你想生成的视频' : '描述生成方向' }}
            <span v-if="activeTab === 'img2video' && allMediaItems.length > 0" class="prompt-hint">
              （已上传 {{ allMediaItems.length }} 个素材，可用 @ 引用）
            </span>
          </div>
          <div class="prompt-wrap">
            <MentionTextarea
              ref="promptInputRef"
              v-model="prompt"
              :rows="6"
              :placeholder="activeTab === 'txt2video' ? '输入提示词，描述视频内容、场景、动作...（@ 选择参考素材）' : '描述生成方向...（@ 选择参考素材）'"
              class="prompt-input"
              @keyup="onPromptKeyup"
              @keydown="onPromptKeydown"
              @blur="atMentionActive = false"
            />
            <div v-if="atMentionActive && allMediaItems.length > 0" class="mention-dropdown">
              <div
                v-for="(media, idx) in allMediaItems"
                :key="idx"
                class="mention-item"
                :class="{ active: atMentionIndex === idx }"
                @mousedown.prevent="insertMention(idx)"
              >
                <video v-if="media.type === 'video'" :src="media.url" class="mention-thumb" />
                <img v-else :src="media.url" class="mention-thumb" loading="lazy" />
                <span>@{{ media.type === 'video' ? '视频' : '图片' }}{{ idx + 1 }}</span>
              </div>
            </div>
          </div>

          <!-- generate -->
          <button class="generate-btn" :class="{ loading: generating, submitted: justSubmitted }" :disabled="generating" @click="handleGenerate">
            <span class="btn-glow" />
            <span class="btn-label">{{ justSubmitted ? '已提交' : generating ? '生成中...' : '开始生成' }}</span>
          </button>
        </div>
      </aside>

      <!-- ── 右侧历史记录 ── -->
      <main class="right-panel">
        <!-- 编辑模式：编辑器 + 提示词侧边栏 -->
        <template v-if="showRecordEditor">
          <div class="editor-area">
            <ImageEditor
              v-if="recordEditorEditingSrc"
              ref="inlineEditorRef"
              :image-src="recordEditorEditedPreview || recordEditorEditingSrc"
              :visible="true"
              :inline="true"
              @confirm="onRecordImageEditorConfirm"
              @cancel="showRecordEditor = false"
            />
          </div>
          <div class="edit-sidebar">
            <div class="record-edit-header">
              <span class="record-edit-title">继续生成</span>
              <button class="record-edit-close" @click="showRecordEditor = false">×</button>
            </div>
            <div class="record-edit-label">提示词</div>
            <textarea
              v-model="recordEditorPrompt"
              class="record-edit-textarea"
              rows="4"
              placeholder="修改提示词..."
            />
            <button class="generate-btn record-edit-generate-btn" @click="generateFromEdit">
              <span class="btn-glow" />
              <span class="btn-label">继续生成</span>
            </button>
          </div>
        </template>

        <!-- 历史记录（始终保留 DOM，防止滚动位置重置） -->
        <HistoryPanel
          v-show="!showRecordEditor"
          :records="filteredRecords"
          :total-count="records.length"
          reference-label="参考素材"
          v-model:search-query="searchQuery"
          :expanded-inputs="expandedInputs"
          v-model:db-page-size="dbPageSize"
          :has-more-in-db="hasMoreInDb"
          :loading-more="loadingMore"
          :show-edit-button="false"
          :located-record-id="locatedRecordId"
          @toggle-input-expand="toggleInputExpand"
          @preview-image="(url) => previewImage(url)"
          @delete="deleteRecord"
          @retry="(r) => retryRecord(r as any)"
          @edit="handleRecordEdit"
          @page-size-change="loadVideoHistory"
          @load-more="loadMoreHistory"
        >
          <template #prompt="{ record: rec }">
            <p class="card-prompt">{{ rec.prompt }}</p>
          </template>
          <template #result="{ record: rec }">
            <div v-if="rec.videoUrl" class="card-video">
              <div
                class="video-thumb"
                @click="openVideo(rec.videoUrl, rec.outputAssetId)"
                @contextmenu.prevent="rec.outputAssetId && openRecordMenu($event, rec.outputAssetId, rec.videoUrl)"
              >
                <video :src="rec.videoUrl" class="video-player" preload="metadata" />
                <div class="video-play-icon">▶</div>
                <button class="download-btn" @click.stop="downloadVideo(rec.videoUrl)" title="下载">
                  <span>⬇</span>
                </button>
                <button v-if="rec.outputAssetId" class="add-to-project-btn" @click.stop="openAddToProjectDialog(rec.outputAssetId)" title="添加到项目">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>
                  </svg>
                </button>
                <span v-if="rec.outputAssetId" class="fav-slot" @click.stop>
                  <FavoriteHeart
                    :tag="getAssetFavoriteTag(rec.outputAssetId)"
                    :size="14"
                    @change="(t) => setVideoFavorite(rec, t)"
                  />
                </span>
              </div>
            </div>
          </template>
        </HistoryPanel>
      </main>
      <!-- ── 右侧资产侧边栏 ── -->
      <AssetSidebar v-show="!showRecordEditor" @select="handleAssetSelect" @reuse-params="handleReuseParams" />
    </div>

    <!-- 历史记录右键菜单 -->
    <RecordContextMenu ref="recordMenu" @select="handleAssetSelect" @reuse-params="handleReuseParams" />

    <MediaViewer
      :visible="showImageViewer || showVideoPlayer"
      :src="showVideoPlayer ? activeVideoUrl : currentPreviewUrl"
      :type="showVideoPlayer ? 'video' : 'image'"
      :asset-id="showVideoPlayer ? activeVideoDbId : undefined"
      :show-nav="showImageViewer && previewImageList.length > 1"
      :index-text="showImageViewer && previewImageList.length > 1 ? `${currentPreviewIndex + 1} / ${previewImageList.length}` : ''"
      @close="closeMediaViewer"
      @prev="goToPrevImage"
      @next="goToNextImage"
    />

    <!-- 图片编辑器（输入素材编辑） -->
    <ImageEditor
      v-if="showEditor"
      :image-src="editingSource === 'file' ? (inputPreviews[editingFileIndex]?.url ?? '') : (selectedAssetPreviews[editingAssetIndex]?.url ?? '')"
      :visible="showEditor"
      @confirm="onEditorConfirmUnified"
      @cancel="onEditorCancel"
    />

    <!-- 历史记录图片编辑器（已内联到侧边栏） -->

    <!-- 3D 模型视角截图 -->
    <ModelViewer v-model:visible="showModelViewer" @capture="handleModelCapture" />

    <!-- 项目管理器 -->
    <ProjectManager
      :visible="showProjectManager"
      :asset-id="currentAssetId"
      mode="add"
      @close="handleProjectManagerClose"
    />
  </div>
</template>

<style scoped>
@import '../styles/generation-page.css';
.duration-value { display: block; color: var(--color-text); font-variant-numeric: tabular-nums; }

/* ── 视频页专属样式 ── */

.prompt-hint {
  color: rgba(var(--color-white-rgb), 0.6);
  font-size: 10px;
  margin-left: 8px;
}

/* filter group */
.filter-group { display: flex; gap: 6px; flex-wrap: wrap; }

.filter-btn {
  padding: 5px 12px; border-radius: 6px;
  border: 1px solid rgba(var(--color-white-rgb), 0.1);
  background: rgba(var(--color-white-rgb), 0.03);
  color: rgba(var(--color-white-rgb), 0.5); font-size: 11px;
  cursor: pointer; transition: all 0.2s;
}
.filter-btn:hover { border-color: rgba(var(--color-white-rgb), 0.3); background: rgba(var(--color-white-rgb), 0.05); }
.filter-btn.active {
  border-color: rgba(var(--color-white-rgb), 0.6);
  background: rgba(var(--color-white-rgb), 0.2);
  color: rgba(var(--color-white-rgb), 0.9);
}

/* stepper */
.stepper {
  display: flex; align-items: center;
  background: rgba(var(--color-white-rgb), 0.04);
  border: 1px solid rgba(var(--color-white-rgb), 0.08);
  border-radius: 8px; overflow: hidden;
  height: 34px; width: 120px; transition: border-color 0.2s;
}
.stepper:hover { border-color: rgba(var(--color-white-rgb), 0.35); }

.stepper-btn {
  width: 30px; height: 100%;
  background: none; border: none;
  color: rgba(var(--color-white-rgb), 0.45); font-size: 15px; cursor: pointer;
  transition: background 0.15s, color 0.15s;
}
.stepper-btn:hover { background: rgba(var(--color-white-rgb), 0.2); color: var(--color-white); }

.stepper-input {
  flex: 1; height: 100%;
  background: transparent; border: none; outline: none;
  color: rgba(var(--color-white-rgb), 0.9); font-size: 13px; text-align: center;
  -moz-appearance: textfield;
}
.stepper-input::-webkit-outer-spin-button,
.stepper-input::-webkit-inner-spin-button { -webkit-appearance: none; }

/* upload */
.upload-actions { display: flex; gap: 10px; flex-wrap: wrap; }
.audio-upload-row { margin-top: 8px; }
.audio-upload-btn {
  display: inline-flex; align-items: center; justify-content: center;
  height: 36px; padding: 0 16px; border-radius: 8px;
  border: 1px dashed rgba(var(--color-white-rgb), 0.15);
  background: transparent; color: rgba(var(--color-white-rgb), 0.4);
  font-size: 12px; cursor: pointer; transition: all 0.2s;
}
.audio-upload-btn:hover { border-color: rgba(var(--color-white-rgb), 0.45); color: rgba(var(--color-white-rgb), 0.8); }
.audio-file-card {
  display: inline-flex; align-items: center; gap: 8px;
  height: 36px; padding: 0 10px 0 12px; border-radius: 8px;
  background: rgba(var(--color-white-rgb), 0.05); border: 1px solid rgba(var(--color-white-rgb), 0.1);
  color: rgba(var(--color-white-rgb), 0.6); font-size: 12px; max-width: 100%;
}
.audio-file-name {
  max-width: 220px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.audio-remove-btn {
  flex-shrink: 0; width: 18px; height: 18px; border-radius: 50%;
  border: none; background: rgba(var(--color-white-rgb), 0.1);
  color: rgba(var(--color-white-rgb), 0.5); font-size: 12px; line-height: 1;
  cursor: pointer; display: flex; align-items: center; justify-content: center;
  transition: background 0.2s;
}
.audio-remove-btn:hover { background: rgba(var(--color-danger-rgb), 0.3); color: var(--color-white); }

.asset-btn, .local-upload-btn {
  flex: 1; min-width: 120px; height: 60px;
  border-radius: 10px; border: 1px dashed rgba(var(--color-white-rgb), 0.1);
  background: rgba(var(--color-white-rgb), 0.03); color: rgba(var(--color-white-rgb), 0.5);
  font-size: 12px; cursor: pointer;
  display: flex; flex-direction: column; align-items: center; justify-content: center;
  gap: 6px; transition: all 0.3s;
}
.asset-btn:hover, .local-upload-btn:hover {
  border-color: rgba(var(--color-white-rgb), 0.45);
  background: rgba(var(--color-white-rgb), 0.04);
  color: rgba(var(--color-white-rgb), 0.8);
}

.clear-all-btn-small {
  height: 60px; padding: 0 16px; border-radius: 10px;
  border: 1px solid rgba(var(--color-danger-rgb), 0.2);
  background: rgba(var(--color-danger-rgb), 0.1); color: var(--color-danger);
  font-size: 12px; cursor: pointer; transition: all 0.2s;
}
.clear-all-btn-small:hover { background: rgba(var(--color-danger-rgb), 0.2); border-color: rgba(var(--color-danger-rgb), 0.4); }

/* previews grid */
.previews-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(100px, 1fr));
  gap: 10px; margin-bottom: 12px;
}

.preview-item {
  position: relative; aspect-ratio: 16 / 9;
  border-radius: 8px; overflow: hidden;
  border: 1px solid rgba(var(--color-white-rgb), 0.08);
  background: rgba(var(--color-black-rgb), 0.3);
}

.preview-media { width: 100%; height: 100%; object-fit: cover; display: block; cursor: pointer; }

.remove-btn {
  position: absolute; top: 4px; right: 4px;
  width: 20px; height: 20px; border-radius: 50%;
  background: rgba(var(--color-black-rgb), 0.7); border: none;
  color: white; font-size: 14px; line-height: 1; cursor: pointer;
  display: flex; align-items: center; justify-content: center;
  transition: all 0.2s;
}
.remove-btn:hover { background: rgba(var(--color-danger-rgb), 0.9); transform: scale(1.1); }

.edit-btn {
  position: absolute; top: 4px; right: 28px;
  width: 20px; height: 20px; border-radius: 50%;
  background: rgba(var(--color-black-rgb), 0.6); border: none; color: white;
  cursor: pointer; display: flex; align-items: center; justify-content: center;
  transition: all 0.2s; z-index: 2;
}
.edit-btn:hover { background: rgba(var(--color-white-rgb), 0.9); transform: scale(1.1); }

.preview-badge {
  position: absolute; bottom: 4px; left: 4px;
  padding: 2px 6px; border-radius: 4px;
  background: rgba(var(--color-black-rgb), 0.7); color: rgba(var(--color-white-rgb), 0.8); font-size: 10px;
}

/* 视频结果 */
.card-video {
  position: relative; border-radius: 12px; overflow: hidden; background: var(--color-black);
  display: inline-block;
}

.video-player {
  width: 100%; max-width: 560px; height: 280px;
  display: block; border-radius: 10px;
  object-fit: contain;
  pointer-events: none;
}

.video-thumb {
  position: relative;
  cursor: pointer;
  border-radius: 10px;
  overflow: hidden;
}
.video-play-icon {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 36px;
  color: rgba(var(--color-white-rgb), 0.85);
  background: rgba(var(--color-black-rgb), 0.3);
  transition: background 0.2s;
}
.video-thumb:hover .video-play-icon {
  background: rgba(var(--color-black-rgb), 0.5);
}
.video-thumb:hover .download-btn {
  opacity: 1;
}
.video-thumb:hover .add-to-project-btn {
  opacity: 1;
}
.video-thumb:hover .fav-slot {
  opacity: 1;
}

.fav-slot {
  position: absolute;
  top: 10px; right: 10px;
  opacity: 0;
  transition: opacity 0.2s;
}
.fav-slot:has(.favorited) { opacity: 1; }

.add-to-project-btn {
  position: absolute;
  top: 10px; right: 38px;
  width: 28px; height: 28px;
  border-radius: 50%;
  background: rgba(var(--color-black-rgb), 0.65);
  border: 1px solid rgba(var(--color-white-rgb), 0.15);
  color: rgba(var(--color-white-rgb), 0.8);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: all 0.2s;
  opacity: 0;
}
.add-to-project-btn:hover {
  background: rgba(var(--color-white-rgb), 0.8);
  border-color: rgba(var(--color-white-rgb), 0.5);
  transform: scale(1.1);
}

.record-row { align-items: center; }
.record-input-col { width: 240px; }

.record-row.record-located {
  border-radius: 16px;
  animation: record-locate-pulse 1.8s ease;
}
@keyframes record-locate-pulse {
  0% { box-shadow: 0 0 0 0 rgba(var(--color-white-rgb), 0.6); background: rgba(var(--color-white-rgb), 0.12); }
  60% { box-shadow: 0 0 0 8px rgba(var(--color-white-rgb), 0); background: rgba(var(--color-white-rgb), 0.12); }
  100% { box-shadow: 0 0 0 0 rgba(var(--color-white-rgb), 0); background: transparent; }
}

.history-pagination {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 4px 4px;
  flex-wrap: wrap;
}

.page-size-group {
  display: flex;
  align-items: center;
  gap: 4px;
}

.page-size-label {
  font-size: 11px;
  color: rgba(var(--color-white-rgb), 0.35);
}

.page-size-btn {
  padding: 3px 10px;
  border-radius: 5px;
  border: 1px solid rgba(var(--color-white-rgb), 0.1);
  background: rgba(var(--color-white-rgb), 0.03);
  color: rgba(var(--color-white-rgb), 0.45);
  font-size: 11px;
  cursor: pointer;
  transition: all 0.2s;
}
.page-size-btn:hover { border-color: rgba(var(--color-white-rgb), 0.3); color: rgba(var(--color-white-rgb), 0.8); }
.page-size-btn.active {
  border-color: rgba(var(--color-white-rgb), 0.6);
  background: rgba(var(--color-white-rgb), 0.2);
  color: rgba(var(--color-white-rgb), 0.9);
}

.load-more-btn {
  padding: 4px 16px;
  border-radius: 6px;
  border: 1px solid rgba(var(--color-white-rgb), 0.4);
  background: rgba(var(--color-white-rgb), 0.12);
  color: rgba(var(--color-white-rgb), 0.7);
  font-size: 12px;
  cursor: pointer;
  transition: all 0.2s;
}
.load-more-btn:hover:not(:disabled) { background: rgba(var(--color-white-rgb), 0.25); color: var(--color-white); }
.load-more-btn:disabled { opacity: 0.5; cursor: not-allowed; }

.no-more-text {
  font-size: 11px;
  color: rgba(var(--color-white-rgb), 0.25);
}

/* 统一为参数面板风格 */
.prompt-hint {
  color: var(--color-muted);
}

.filter-btn {
  border-color: var(--color-border);
  background: rgba(var(--color-white-rgb), 0.03);
  color: var(--color-faint);
}
.filter-btn:hover {
  border-color: rgba(var(--color-white-rgb), 0.22);
  background: rgba(var(--color-white-rgb), 0.06);
  color: var(--color-muted);
}
.filter-btn.active {
  border-color: rgba(var(--color-white-rgb), 0.24);
  background: rgba(var(--color-white-rgb), 0.1);
  color: var(--color-text);
}

.stepper:hover,
.asset-btn:hover,
.local-upload-btn:hover,
.audio-upload-btn:hover {
  border-color: rgba(var(--color-white-rgb), 0.24);
  background: rgba(var(--color-white-rgb), 0.06);
  color: var(--color-text);
}
.stepper-btn:hover,
.edit-btn:hover,
.add-to-project-btn:hover {
  background: rgba(var(--color-white-rgb), 0.18);
  border-color: rgba(var(--color-white-rgb), 0.34);
}

.record-row.record-located {
  animation: record-locate-soft 1.8s ease;
}
@keyframes record-locate-soft {
  0% { box-shadow: 0 0 0 0 rgba(var(--color-white-rgb), 0.32); background: rgba(var(--color-white-rgb), 0.08); }
  60% { box-shadow: 0 0 0 8px rgba(var(--color-white-rgb), 0); background: rgba(var(--color-white-rgb), 0.08); }
  100% { box-shadow: 0 0 0 0 rgba(var(--color-white-rgb), 0); background: transparent; }
}

.page-size-btn:hover,
.page-size-btn.active,
.load-more-btn {
  border-color: var(--color-border);
}
.page-size-btn.active {
  background: rgba(var(--color-white-rgb), 0.1);
  color: var(--color-text);
}
.load-more-btn {
  background: rgba(var(--color-white-rgb), 0.055);
  color: var(--color-muted);
}
.load-more-btn:hover:not(:disabled) {
  background: rgba(var(--color-white-rgb), 0.1);
  color: var(--color-text);
}
</style>

