// 端口协议及连接校验改编自 Toonflow（MIT），见 THIRD_PARTY_NOTICES.md。
import type { InjectionKey, Ref } from 'vue'
import type { Connection } from '@vue-flow/core'
import type { ApiModel } from '../api/apiService'

export type CanvasParameterValue = string | number | boolean

export const DEPTH_NODE_DEFAULTS = { process_res: 504, frame_stride: 1, max_frames: 300 }
export const DEPTH_NODE_HANDLES: CanvasHandle[] = [
  { id: 'in', type: 'target', dataType: ['IMAGE', 'VIDEO'], label: '输入图片或视频' },
  { id: 'depth', type: 'source', dataType: ['IMAGE', 'VIDEO'], label: '深度图输出' },
]

export type MediaType = 'IMAGE' | 'VIDEO' | 'STRING'
export const DIRECTOR_NODE = 'remote-director3dNode'
export const GROUP_NODE = 'canvas-group'
export interface CanvasHandle {
  id: string
  type: 'source' | 'target'
  dataType: MediaType | MediaType[]
  label: string
}
export interface CanvasNodeData {
  directorCopyOf?: string
  width?: number
  height?: number
  label: string
  prompt: string
  model: string
  parameters: Record<string, CanvasParameterValue>
  inputAssetIds?: number[]
  activeImageId?: number
  editedImageExecutionId?: string
  executionId?: string
  /** 兼容已保存的旧画布；新节点只使用 parameters。 */
  ratio?: string
  quality?: string
  resolution?: string
  duration?: number
  n?: number
  handles: CanvasHandle[]
  outputs: Record<string, { dataType: MediaType; value: { assetIds: number[] } | string }>
  task?: { taskId: string; historyId: number; state: 'pending' | 'completed' | 'failed'; error?: string; warning?: string }
}
export interface CanvasNode {
  id: string
  type: string
  position: { x: number; y: number }
  data: CanvasNodeData
  selected?: boolean
  parentNode?: string
  extent?: 'parent'
  width?: number
  height?: number
  zIndex?: number
  selectable?: boolean
  draggable?: boolean
  connectable?: boolean
  focusable?: boolean
  deletable?: boolean
}
export interface CanvasEdge {
  id: string
  source: string
  target: string
  sourceHandle?: string | null
  targetHandle?: string | null
  type?: string
  selected?: boolean
}
export interface CanvasAsset { id: number; url: string; type: 'image' | 'video' }
export interface CanvasReference extends CanvasAsset { label: string; mention: string; referenceId: number }

export function seedanceVersion(model?: ApiModel) {
  return /seedance[\s_-]*(2[.-][05])(?!\d)/i.exec(`${model?.name} ${model?.description}`)?.[1]?.replace('-', '.')
}

// 只约束当前任务，切回参考模式时仍可使用原来的比例和时长。
export function seedanceTask(parameters: CanvasNodeData['parameters'], references: CanvasReference[]) {
  const hasVideo = references.some(item => item.type === 'video')
  const requested = parameters.omni_reference_task_type
  const type = !references.length ? 'text'
    : hasVideo && (requested === 'edit' || requested === 'extend') ? requested : 'reference'
  const result = { ...parameters }
  if (type === 'text') delete result.omni_reference_task_type
  else result.omni_reference_task_type = type
  if (type === 'edit' || type === 'extend') result.aspect_ratio = 'auto'
  if (type === 'edit') result.duration = -1
  if (type === 'extend') result.extend_direction ??= 'backward'
  else delete result.extend_direction
  return { type, hasVideo, parameters: result }
}

export interface PromptOptimizationTarget {
  canvasId: number
  nodeId: string
  label: string
  prompt: string
  mediaType: 'image' | 'video'
  modelDescription: string
  parameters: Record<string, CanvasParameterValue>
  references: CanvasReference[]
}

function generateNodeId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, char => {
    const random = Math.floor(Math.random() * 16)
    return (char === 'x' ? random : (random & 0x3) | 0x8).toString(16)
  })
}

// 同一份资产只展示一次，定位时保留所有使用它的节点。
export function canvasAssetNodes(nodes: CanvasNode[]) {
  const result = new Map<number, CanvasNode[]>()
  for (const node of nodes) {
    const ids = new Set(node.data.inputAssetIds)
    for (const output of Object.values(node.data.outputs)) {
      if (typeof output.value !== 'string') output.value.assetIds.forEach(id => ids.add(id))
    }
    for (const id of ids) {
      if (!result.has(id)) result.set(id, [])
      result.get(id)!.push(node)
    }
  }
  return result
}

export function canvasReferences(nodes: CanvasNode[], assets: Record<number, CanvasAsset>, edges?: CanvasEdge[], targetId?: string): CanvasReference[] {
  const seen = new Set<number>()
  const counters = { image: 0, video: 0 }
  const sources = edges
    ? edges.filter(edge => edge.target === targetId).map(edge => ({ node: nodes.find(node => node.id === edge.source), port: edge.sourceHandle }))
    : nodes.map(node => ({ node, port: undefined }))
  return sources.flatMap(({ node, port }) => {
    if (!node || node.data.task?.state === 'pending') return []
    const outputs = port ? [node.data.outputs[port]] : Object.values(node.data.outputs)
    return outputs.flatMap(output => {
      if (!output || typeof output.value === 'string') return []
      return output.value.assetIds.flatMap(id => {
        if (seen.has(id)) return []
        seen.add(id)
        const type = output.dataType === 'VIDEO' ? 'video' : 'image'
        counters[type] += 1
        return [{ id, url: assets[id]?.url ?? '', type, label: node.data.label, referenceId: counters[type], mention: `@${type === 'video' ? '视频' : '图片'}${counters[type]}` } satisfies CanvasReference]
      })
    })
  })
}
export const nodeKinds = [
  { type: 'remote-imageGenerationNode', label: '图片生成', output: 'IMAGE' },
  { type: 'remote-videoGenerationNode', label: '视频生成', output: 'VIDEO' },
  { type: 'remote-depthNode', label: '深度图', output: null },
  { type: 'remote-textNode', label: '文本', output: 'STRING' },
  { type: DIRECTOR_NODE, label: '3D导演台', output: null },
  { type: 'remote-imageNode', label: '图片素材', output: 'IMAGE' },
  { type: 'remote-videoNode', label: '视频素材', output: 'VIDEO' },
] as const

export function makeNode(type: string, position: { x: number; y: number }): CanvasNode {
  const kind = nodeKinds.find(item => item.type === type) ?? nodeKinds[0]
  const generating = type.includes('Generation')
  const isDepth = type === 'remote-depthNode'
  const handles: CanvasHandle[] = []
  if (generating) handles.push({ id: 'in', type: 'target', dataType: kind.output === 'IMAGE' ? ['IMAGE', 'STRING'] : ['IMAGE', 'VIDEO', 'STRING'], label: '参考素材、文本输入' })
  if (isDepth) handles.push(...DEPTH_NODE_HANDLES.map(handle => ({ ...handle })))
  if (kind.output) handles.push({ id: kind.output === 'STRING' ? 'text' : kind.output.toLowerCase(), type: 'source', dataType: kind.output, label: `${kind.label}输出` })
  return {
    id: generateNodeId(), type, position,
    data: { label: kind.label, prompt: '', model: '', parameters: isDepth ? { ...DEPTH_NODE_DEFAULTS } : {}, handles, outputs: {} },
  }
}

export function validConnection(connection: Connection & { id?: string }, nodes: CanvasNode[], edges: CanvasEdge[]): boolean {
  if (connection.source === connection.target) return false
  if (edges.some(edge => edge.id !== connection.id && edge.source === connection.source && edge.target === connection.target && edge.sourceHandle === connection.sourceHandle && edge.targetHandle === connection.targetHandle)) return false
  const sourceNode = nodes.find(node => node.id === connection.source)
  const targetNode = nodes.find(node => node.id === connection.target)
  // 导出连线只记录素材来源，专用端口不在可拖拽的输入输出列表中。
  if (sourceNode?.type === DIRECTOR_NODE) {
    return !!connection.id && connection.sourceHandle === 'export' && connection.targetHandle === 'origin'
      && (targetNode?.type === 'remote-videoNode' || targetNode?.type === 'remote-imageNode')
  }
  const source = sourceNode?.data.handles.find(handle => handle.id === connection.sourceHandle && handle.type === 'source')
  const target = targetNode?.data?.handles.find(handle => handle.id === connection.targetHandle && handle.type === 'target')
  if (!source || !target) return false
  const sourceType = sourceNode?.data.outputs[source.id]?.dataType ?? source.dataType
  const sourceTypes = Array.isArray(sourceType) ? sourceType : [sourceType]
  const targetTypes = Array.isArray(target.dataType) ? target.dataType : [target.dataType]
  if (!sourceTypes.some(type => targetTypes.includes(type))) return false
  // 阻止环路，保证引用关系可以沿上游解释。
  const pending = [connection.target]
  const seen = new Set<string>()
  while (pending.length) {
    const id = pending.pop()!
    if (id === connection.source) return false
    if (seen.has(id)) continue
    seen.add(id)
    edges.filter(edge => edge.source === id).forEach(edge => pending.push(edge.target))
  }
  return true
}

export function collectInputs(nodeId: string, nodes: CanvasNode[], edges: CanvasEdge[]) {
  const assetIds: number[] = []
  const texts: string[] = []
  for (const edge of edges.filter(edge => edge.target === nodeId)) {
    const node = nodes.find(item => item.id === edge.source)
    const output = node?.data?.outputs[edge.sourceHandle ?? '']
    if (!output) throw new Error(`“${node?.data?.label ?? '上游节点'}”暂无输出，请先生成或选择素材`)
    if (node?.data?.task?.state === 'pending') throw new Error('上游节点正在生成，请等待完成')
    if (output.dataType === 'VIDEO' && nodes.find(node => node.id === nodeId)?.type === 'remote-imageGenerationNode') {
      throw new Error('图片生成节点不支持视频参考素材')
    }
    if (typeof output.value === 'string') texts.push(output.value)
    else assetIds.push(...output.value.assetIds)
  }
  return { assetIds: [...new Set(assetIds)], texts }
}

export interface CanvasActions {
  openDirector: (id: string) => void
  isSubmitting: (id: string) => boolean
  submissionError: (id: string) => string | undefined
  assets: Ref<Record<number, CanvasAsset>>
  imageModels: Ref<ApiModel[]>
  videoModels: Ref<ApiModel[]>
  setModel: (id: string, model: string) => void
  run: (id: string) => void
  pick: (id: string) => void
  editImage: (id: string, assetId: number) => void
  preview: (asset: CanvasAsset, images?: CanvasAsset[], nodeId?: string) => void
  duplicate: (id: string) => void
  remove: (id: string) => void
  optimizePrompt: (id: string, skillId: string) => Promise<boolean>
  openConnectionMenu: (id: string, handleType: 'source' | 'target', point: { x: number; y: number }) => void
}
export const canvasActionsKey: InjectionKey<CanvasActions> = Symbol('canvasActions')
