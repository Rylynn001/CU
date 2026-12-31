import { authFetch } from '../api/apiService'

type Asset = { storageKey?: string; fileName: string }
type Project = { assets: Asset[]; animationAssets?: Asset[] }
type Turn = { request_id: string; question: string; reply: string }
type Snapshot = { revision: number; project: Project | null; turns: Turn[] }
type Command = (action: string, options?: Record<string, unknown>) => Promise<unknown>

function files(project: Project | null) {
  const result = new Map<string, string>()
  for (const asset of [...(project?.assets ?? []), ...(project?.animationAssets ?? [])]) {
    if (asset.storageKey) result.set(asset.storageKey, asset.fileName)
  }
  return result
}

export function directorStorage(canvasId: number, nodeId: string, command: Command) {
  const url = `/api/api-proxy/canvases/${canvasId}/nodes/${encodeURIComponent(nodeId)}/director`
  const legacyKey = `storyai-3d-director-desk-demo:canvas-${canvasId}-${nodeId}`
  const draftKey = `director-draft:${canvasId}-${nodeId}`
  const uploaded = new Set<string>()
  let revision = 0
  let migrating = false
  let pending: Turn[] = []
  let backup = ''
  let ownDraft: string | null = null

  async function request(path = '', options?: RequestInit) {
    const response = await authFetch(url + path, options)
    if (!response.ok) {
      const data = await response.json().catch(() => null)
      throw new Error(typeof data?.detail === 'string' ? data.detail : `导演台数据同步失败（${response.status}）`)
    }
    return response
  }

  async function load() {
    const saved: Snapshot = await (await request()).json()
    revision = saved.revision
    let project = saved.project
    const rawDraft = localStorage.getItem(draftKey)
    const draft: Snapshot | null = JSON.parse(rawDraft ?? 'null')
    if (draft?.revision === revision) {
      ownDraft = rawDraft
      project = draft.project
      pending = draft.turns
    } else if (!project) {
      const old = JSON.parse(localStorage.getItem(legacyKey) ?? 'null')
      project = old?.project ?? old
    }
    migrating = !saved.project && !!project
    // 只在新设备缺少文件时下载，恢复原存储键后沿用导演台已有的模型加载器。
    for (const [key, name] of files(saved.project)) {
      uploaded.add(key)
      if (await command('project_asset', { key, check: true })) continue
      const blob = await (await request('/assets/' + encodeURIComponent(key))).blob()
      await command('project_asset', { key, file: new File([blob], name) })
    }
    await command('project_open', { project })
    return { turns: [...saved.turns, ...pending], dirty: migrating || draft?.revision === revision,
      staleDraft: !!draft && draft.revision !== revision }
  }

  async function save() {
    backup = ''
    const project = await command('project_read') as Project
    const turns = pending.slice()
    const body = JSON.stringify({ revision, project, turns })
    backup = body
    for (const [key, name] of files(project)) {
      if (uploaded.has(key)) continue
      const blob = await command('project_asset', { key })
      if (!(blob instanceof Blob)) throw new Error(`找不到本地素材“${name}”，请在原设备上同步`)
      const form = new FormData()
      form.append('file', blob, name)
      await request('/assets/' + encodeURIComponent(key), { method: 'PUT', body: form })
      uploaded.add(key)
    }
    const result = await (await request('', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body,
    })).json()
    revision = result.revision
    pending.splice(0, turns.length)
    backup = ''
    if (ownDraft && localStorage.getItem(draftKey) === ownDraft) localStorage.removeItem(draftKey)
    ownDraft = null
    if (migrating) {
      localStorage.removeItem(legacyKey)
      migrating = false
    }
  }

  function keepDraft() {
    if (!backup) return
    try {
      localStorage.setItem(draftKey, backup)
      ownDraft = backup
    }
    catch { throw new Error('浏览器空间不足，草稿也未保存。请下载备份。') }
  }

  function downloadBackup() {
    if (!backup) return false
    const link = document.createElement('a')
    link.download = `导演台-${canvasId}-${nodeId}.json`
    link.href = URL.createObjectURL(new Blob([backup], { type: 'application/json' }))
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 1000)
    return true
  }

  return { load, save, keepDraft, downloadBackup, addTurn(turn: Turn) { pending.push(turn) } }
}
