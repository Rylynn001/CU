import type { ChatAsset } from '@/api/workflow'
import type { Asset } from '@/composables/useAssetLibrary'
import type { CanvasReference } from './canvasGraph'

export interface ChatDraft {
  prompt: string
  skillId: string
  assets: ChatAsset[]
}

export function toChatAsset(asset: Asset): ChatAsset {
  const filename = asset.location.split(/[/\\]/).pop()
  return { id: asset.id, asset_type: asset.asset_type === 'video' ? 'video' : 'picture', url: `/api/api-proxy/output/${filename}` }
}

export function chatReferences(assets: ChatAsset[], existing: CanvasReference[] = []) {
  const items = new Map(existing.map(item => [item.id, item]))
  for (const { id, url, asset_type } of assets) {
    if (items.has(id)) continue
    const type = asset_type === 'video' ? 'video' : 'image'
    items.set(id, { id, url, type, label: type === 'video' ? '视频素材' : '图片素材', referenceId: 0, mention: '' })
  }
  const counters = { image: 0, video: 0 }
  return [...items.values()].map(item => {
    const referenceId = ++counters[item.type]
    return { ...item, referenceId, mention: `@${item.type === 'video' ? '视频' : '图片'}${referenceId}` }
  })
}

// 删除素材或进入已有画布后，按资产 ID 对齐新的引用编号。
export function remapMentions(text: string, before: CanvasReference[], after: CanvasReference[]) {
  return text.replace(/@(图|图片|视频)(\d+)/g, (match, kind, index) => {
    const type = kind === '视频' ? 'video' : 'image'
    const source = before.find(item => item.type === type && item.referenceId === Number(index))
    if (!source) return match
    return after.find(item => item.id === source.id)?.mention ?? ''
  })
}
