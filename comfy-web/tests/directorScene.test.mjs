import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'

const source = readFileSync(new URL('../src/services/directorScene.ts', import.meta.url), 'utf8')
const script = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText

const legacy = 'storyai-3d-director-desk-demo:canvas-1-a'
const project = { version: 1, assets: [], scene: { program: '场景脚本' }, cameras: [], objects: [] }
const turn = { request_id: '1', question: '修改机位', reply: '已调整' }

function fixture() {
  const local = new Map()
  const localStorage = {
    getItem: key => local.get(key) ?? null,
    setItem: (key, value) => local.set(key, value),
    removeItem: key => local.delete(key),
  }
  const files = new Map()
  const serverFiles = new Map()
  const board = { revision: 0, project: null, turns: [] }
  const request = async (url, options) => {
    if (url.includes('/assets/')) {
      if (options?.body) serverFiles.set(url, options.body.get('file'))
      return new Response(serverFiles.get(url))
    }
    if (options?.method === 'PUT') {
      const body = JSON.parse(options.body)
      if (body.revision !== board.revision) return Response.json({ detail: '版本冲突' }, { status: 409 })
      board.project = body.project
      board.turns.push(...body.turns)
      board.revision++
    }
    return Response.json(board)
  }
  const exports = {}
  new Function('exports', 'require', 'localStorage', script)(exports, () => ({ authFetch: request }), localStorage)
  const open = () => {
    const frame = {}
    const storage = exports.directorStorage(1, 'a', async (action, data) => {
      if (action === 'project_open') frame.project = data.project
      if (action === 'project_read') return frame.project
      if (action === 'project_asset') {
        if (data.file) files.set(data.key, data.file)
        return files.get(data.key)
      }
    })
    return { ...storage, frame }
  }
  return { open, board, local, files, serverFiles }
}

test('旧场景只在确认保存后清理，换设备可恢复模型、工程和历史对话', async () => {
  const { open, board, local, files, serverFiles } = fixture()
  const scene = { ...project, assets: [{ storageKey: 'model', fileName: 'a.glb' }] }
  local.set(legacy, JSON.stringify({ project: scene }))
  const first = open()
  assert.equal((await first.load()).dirty, true)
  first.addTurn(turn)
  await assert.rejects(first.save(), /找不到本地素材/)
  assert.equal(local.has(legacy), true)
  assert.equal(board.revision, 0)
  files.set('model', new Blob(['model bytes']))
  await first.save()
  assert.equal(local.has(legacy), false)
  assert.equal(serverFiles.size, 1)
  files.clear()
  const second = open()
  assert.deepEqual((await second.load()).turns, [turn])
  assert.deepEqual(second.frame.project, scene)
  assert.equal(await files.get('model').text(), 'model bytes')
  await second.save()
  assert.equal(board.turns.length, 1)
})

test('两个窗口保存时保留服务器新版本，旧草稿不会覆盖新场景', async () => {
  const { open, board } = fixture()
  const a = open(), b = open()
  await a.load()
  await b.load()
  a.frame.project = project
  await a.save()
  b.frame.project = { ...project, scene: { program: '过期修改' } }
  b.addTurn(turn)
  await assert.rejects(b.save(), /版本冲突/)
  b.keepDraft()
  const reopened = open()
  assert.equal((await reopened.load()).staleDraft, true)
  assert.deepEqual(reopened.frame.project, project)
  assert.equal(board.turns.length, 0)
})
