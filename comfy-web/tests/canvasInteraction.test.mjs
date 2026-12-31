import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parse } from '@vue/compiler-sfc'
import ts from 'typescript'
import { computed, markRaw, nextTick, reactive, ref, watch } from 'vue'
import { chatReferences, remapMentions, toChatAsset } from '../src/services/chatDraft.ts'
import { DEPTH_NODE_DEFAULTS, DEPTH_NODE_HANDLES, DIRECTOR_NODE, GROUP_NODE, canvasAssetNodes, canvasReferences, collectInputs, makeNode, nodeKinds, seedanceTask, seedanceVersion, validConnection } from '../src/services/canvasGraph.ts'
import { cacheAssetFavoriteTags } from '../src/composables/useAssetFavorites.ts'
import { IMAGE_ASPECT_RATIOS, VIDEO_ASPECT_RATIOS, generationParameterFields, normalizeAspectRatioParameters } from '../src/constants/aspectRatios.ts'

// 直接执行组件的脚本，隔离接口和挂载副作用，避免把处理逻辑复制到测试里。
function loadSetup(path, bindings, names) {
  const { descriptor } = parse(readFileSync(new URL(path, import.meta.url), 'utf8'))
  const script = ts.createSourceFile(path, descriptor.scriptSetup.content, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const source = script.statements.filter(statement => !ts.isImportDeclaration(statement)).map(statement => statement.getText(script)).join('\n')
  const { outputText } = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } })
  return new Function(...Object.keys(bindings), `${outputText}\nreturn { ${names.join(', ')} }`)(...Object.values(bindings))
}

function canvasSetup(extra = {}) {
  const flow = {
    connectionStatus: ref(null), screenToFlowCoordinate: point => point,
    findNode: () => ({ dimensions: { width: 220, height: 180 } }),
  }
  const pane = { closest: selector => selector === '.vue-flow__pane' ? pane : null }
  const window = { document: {
    elementFromPoint: () => pane,
    querySelector: () => ({ getBoundingClientRect: () => ({ left: 0, top: 0, width: 1000, height: 800 }) }),
  } }
  const noop = () => {}
  const ElMessage = { warning: noop, error: noop, success: noop, info: noop }
  const setup = loadSetup('../src/views/Canvas.vue', {
    computed, markRaw, reactive, ref, makeNode, nodeKinds, validConnection, window, ElMessage, normalizeAspectRatioParameters,
    DEPTH_NODE_DEFAULTS, DEPTH_NODE_HANDLES, DIRECTOR_NODE, GROUP_NODE, collectInputs, canvasAssetNodes, canvasReferences, seedanceTask, seedanceVersion, cacheAssetFavoriteTags,
    useVueFlow: () => flow, CanvasNodeComponent: {}, CanvasGroupNode: {}, canvasActionsKey: Symbol(),
    useMediaQuery: () => ref(false),
    useRouter: () => ({}),
    getCurrentUserId: () => undefined, generationParameterFields,
    subscribeCanvasTasks: () => () => {},
    watch: noop, provide: noop, onMounted: noop, onBeforeUnmount: noop, onBeforeRouteLeave: noop,
    ...extra,
  }, ['openBoardTab', 'connectionPaths', 'connectStart', 'connectEnd', 'connect', 'paneClick', 'connectionCandidates', 'addConnectedNode', 'addNode', 'importFiles', 'connectionMenu', 'pendingConnection', 'nodes', 'edges', 'ready', 'normalizeNode', 'syncModelParameters', 'run', 'assets', 'activeId', 'submitting', 'groupSelection', 'ungroupSelection', 'persistedNode', 'canUngroup', 'undo', 'redo', 'homeMode', 'paste', 'restoreNode', 'openPreview', 'stepPreview', 'closePreview', 'editingImage', 'saveEditedImage', 'previewAsset', 'previewItems', 'imageModels', 'videoModels', 'chatPanel', 'optimizePrompt'])
  setup.ready.value = true
  setup.nodes.value.push(makeNode('remote-imageGenerationNode', { x: 0, y: 0 }))
  return { ...setup, flow, window }
}

function directorSetup(bindings, names) {
  const noop = () => {}
  return loadSetup('../src/components/CanvasDirector.vue', {
    ref, computed, watch, chatReferences, remapMentions, toChatAsset, nextTick: noop, onMounted: noop, onBeforeUnmount: noop,
    defineProps: () => ({ canvasId: 1, node: { id: 'a' }, references: [] }),
    defineEmits: () => noop, defineExpose: noop,
    Dog: {}, Coffee: {}, CarFront: {}, Mountain: {}, Headphones: {}, Swords: {}, TrainFront: {}, Rocket: {},
    document: {}, window: { location: { origin: 'http://localhost' } }, getComputedStyle: () => ({}),
    generateUUID: () => '1', directorStorage: () => ({}),
    ...bindings,
  }, names)
}

test('导演台按选择顺序插入资产库引用，与画布素材去重并跟随编号变化', async () => {
  const image = { id: 1, location: 'a.png' }
  const props = reactive({ canvasId: 1, node: { id: 'a' }, references: chatReferences([toChatAsset(image)]) })
  const director = directorSetup({ defineProps: () => props }, ['promptInput', 'prompt', 'addAssets', 'references'])
  director.promptInput.value = { insert(items) { director.prompt.value = items.map(item => item.mention).join(' ') } }
  director.addAssets([{ id: 2, location: 'b.mp4', asset_type: 'video' }, { id: 3, location: 'c.png' }, image])
  await nextTick()
  assert.equal(director.prompt.value, '@视频1 @图片2 @图片1')
  assert.deepEqual(director.references.value.map(item => item.id), [1, 2, 3])
  props.references = chatReferences([toChatAsset(image), toChatAsset({ id: 4, location: 'd.png' })])
  await nextTick()
  assert.equal(director.prompt.value, '@视频1 @图片3 @图片1')
})

test('导演台复查时禁止退出，停止后恢复提示词且不再请求模型', async () => {
  const events = []
  const actions = []
  const started = Promise.withResolvers()
  let exposed
  let requests = 0
  const director = directorSetup({
    defineEmits: () => event => events.push(event), defineExpose: api => { exposed = api },
    authFetch: async () => {
      requests++
      return Response.json({ reply: '已搭建', operations: [{ action: 'scene_write' }] })
    },
  }, ['ready', 'modelId', 'prompt', 'busy', 'messages', 'error', 'close', 'backupAndClose', 'stopGeneration',
    'submit', 'frame', 'handleMessage'])
  director.frame.value = { contentWindow: {
    postMessage({ payload: { id, action } }, origin) {
      actions.push(action)
      const respond = data => director.handleMessage({ source: this, origin,
        data: { type: 'storyai:canvas-director-response', payload: { id, data } } })
      if (action === 'scene_capture') started.resolve(respond)
      else void respond({ revision: '1', animated: false })
    },
  } }
  director.ready.value = true
  director.modelId.value = 1
  director.prompt.value = '搭建街景'
  const task = director.submit()
  const finishCapture = await started.promise
  await director.close()
  await director.backupAndClose()
  assert.equal(await exposed.saveBeforeLeave(), false)
  assert.deepEqual(events, [])
  director.stopGeneration()
  await finishCapture({ images: [], frames: [] })
  await task
  assert.deepEqual(actions, ['scene_read', 'scene_control', 'scene_capture'])
  assert.equal(requests, 1)
  assert.equal(director.busy.value, false)
  assert.equal(director.prompt.value, '搭建街景')
  assert.equal(director.error.value, '')
  assert.deepEqual(director.messages.value, [])
  assert.equal(await exposed.saveBeforeLeave(), true)
  await director.close()
  assert.deepEqual(events, ['close'])
})

test('导演台导出的视频和截图分别连接原节点，撤销重做和普通上传不混淆来源', async () => {
  const canvas = canvasSetup({
    uploadInputImage: async asset => asset,
    getCanvasAssets: async () => [],
  })
  const director = canvas.addNode(DIRECTOR_NODE, { x: 500, y: 100 })
  await canvas.importFiles([{ id: 7, asset_type: 'video' }, { id: 8, asset_type: 'picture' }], undefined, director.id)
  const [video, image] = canvas.nodes.value.slice(-2)
  assert.deepEqual(video.data.outputs.video.value.assetIds, [7])
  assert.deepEqual(image.data.outputs.image.value.assetIds, [8])
  assert.ok(video.position.x > director.position.x)
  assert.notDeepEqual(video.position, image.position)
  assert.deepEqual(canvas.edges.value.map(e => [e.source, e.target, e.sourceHandle, e.targetHandle]), [
    [director.id, video.id, 'export', 'origin'],
    [director.id, image.id, 'export', 'origin'],
  ])
  // Vue Flow 挂载和恢复画布时会重新校验已有连线。
  const [edge] = canvas.edges.value
  const accepts = candidate => validConnection(candidate, canvas.nodes.value, canvas.edges.value)
  assert.ok(canvas.edges.value.every(accepts))
  assert.equal(accepts({ ...edge, id: 'duplicate' }), false)
  assert.equal(accepts({ ...edge, target: canvas.nodes.value[0].id }), false)
  assert.equal(accepts({ ...edge, source: image.id }), false)
  assert.equal(accepts({ ...edge, targetHandle: 'in' }), false)
  canvas.undo()
  assert.ok(!canvas.edges.value.some(e => e.target === image.id))
  canvas.redo()
  assert.equal(canvas.edges.value.at(-1).target, image.id)
  await canvas.importFiles([{ id: 9, asset_type: 'video' }])
  assert.equal(canvas.edges.value.length, 2)
})

test('打开其他画布和新建画布使用独立标签页，保留当前画布和编辑内容', () => {
  const canvas = canvasSetup({
    useRouter: () => ({ resolve: ({ path, query }) => ({ href: `#${path}?${new URLSearchParams(query)}` }) }),
  })
  const opened = []
  canvas.window.open = (...args) => opened.push(args)
  canvas.activeId.value = 1
  canvas.nodes.value[0].data.prompt = '未保存的内容'
  canvas.openBoardTab(2)
  canvas.openBoardTab()
  assert.deepEqual(opened, [
    ['#/canvas?id=2', '_blank', 'noopener'],
    ['#/canvas?create=1', '_blank', 'noopener'],
  ])
  assert.equal(canvas.activeId.value, 1)
  assert.equal(canvas.nodes.value[0].data.prompt, '未保存的内容')
})

test('图片和视频的提交错误只显示在对应节点，重试时清除且不写入画布', async () => {
  let actions
  let fail = true
  const canvas = canvasSetup({
    provide: (_, value) => { actions = value },
    trackCanvasTasks: () => {},
    authFetch: async () => fail
      ? new Response(JSON.stringify({ detail: '视频时长超出限制' }), { status: 400 })
      : Response.json({ execution_id: 'exec', task_id: 'task', history_id: 1 }),
  })
  const [image] = canvas.nodes.value
  const video = makeNode('remote-videoGenerationNode', { x: 400, y: 0 })
  Object.assign(video.data, { model: '5', prompt: '天色变亮' })
  canvas.nodes.value.push(video)
  await canvas.run(image.id)
  await canvas.run(video.id)
  assert.equal(actions.submissionError(image.id), '请填写提示词或连接文本节点')
  assert.equal(actions.submissionError(video.id), '视频时长超出限制')
  assert.doesNotMatch(JSON.stringify(canvas.persistedNode(video)), /视频时长超出限制/)
  fail = false
  const retry = canvas.run(video.id)
  assert.equal(actions.submissionError(video.id), undefined)
  await retry
  assert.equal(video.data.task.state, 'pending')
  assert.equal(actions.submissionError(image.id), '请填写提示词或连接文本节点')
})

test('Seedance 2.5 根据实时连线提交参数，编辑和延长不覆盖手动设置', async () => {
  const requests = []
  const canvas = canvasSetup({
    authFetch: async (_, options) => {
      requests.push(JSON.parse(options.body))
      return { ok: false, json: async () => ({ detail: '测试拦截' }) }
    },
  })
  const model = { id: '5', name: 'doubao-seedance-2-5-260000', parameters: { fields: [{ key: 'duration', default: 8 }] } }
  canvas.videoModels.value = [model]
  const node = makeNode('remote-videoGenerationNode', { x: 400, y: 0 })
  Object.assign(node.data, { model: '5', prompt: '天色变亮', inputAssetIds: [9], parameters: {
    aspect_ratio: '4:3', duration: 12, omni_reference_task_type: 'edit', extend_direction: 'forward',
  } })
  canvas.normalizeNode(node)
  const [image] = canvas.nodes.value
  const video = makeNode('remote-videoNode', { x: 0, y: 200 })
  image.data.outputs.image = { dataType: 'IMAGE', value: { assetIds: [1] } }
  video.data.outputs.video = { dataType: 'VIDEO', value: { assetIds: [2] } }
  canvas.nodes.value.push(video, node)
  const submit = async () => { await canvas.run(node.id); return requests.at(-1) }
  const manual = { aspect_ratio: '4:3', duration: 12 }
  assert.deepEqual((await submit()).parameters, manual)
  canvas.edges.value.push({ source: image.id, sourceHandle: 'image', target: node.id })
  const imageOnly = await submit()
  assert.deepEqual(imageOnly.input_asset_ids, [1])
  assert.deepEqual(imageOnly.parameters, { ...manual, omni_reference_task_type: 'reference' })
  canvas.edges.value.push({ source: video.id, sourceHandle: 'video', target: node.id })
  assert.deepEqual((await submit()).parameters, { aspect_ratio: 'auto', duration: -1, omni_reference_task_type: 'edit' })
  node.data.parameters.omni_reference_task_type = 'extend'
  assert.deepEqual((await submit()).parameters, { aspect_ratio: 'auto', duration: 12, omni_reference_task_type: 'extend', extend_direction: 'forward' })
  node.data.parameters.duration = -1
  assert.equal((await submit()).parameters.duration, -1)
  canvas.edges.value.pop()
  assert.deepEqual((await submit()).parameters, { ...manual, duration: -1, omni_reference_task_type: 'reference' })
  canvas.syncModelParameters(node, { ...model, name: 'seedance2.0' })
  assert.deepEqual(node.data.parameters, { ...manual, duration: -1 })
})

test('打组保留未选节点和跨组连线，撤销、重做及解组保持节点位置', () => {
  const canvas = canvasSetup()
  const [outside] = canvas.nodes.value
  const first = { ...makeNode('remote-textNode', { x: -40, y: 65 }), selected: true }
  const second = { ...makeNode('remote-imageGenerationNode', { x: 260, y: 65 }), selected: true }
  canvas.nodes.value.push(first, second)
  canvas.edges.value = [{ id: 'edge-1', source: outside.id, target: second.id }]
  canvas.groupSelection()

  const [group, untouched, child] = canvas.nodes.value
  assert.equal(untouched.id, outside.id)
  assert.equal(canvas.edges.value[0].source, outside.id)
  assert.equal(group.type, GROUP_NODE)
  assert.equal(group.extent, undefined)
  assert.equal(child.parentNode, group.id)
  assert.equal(child.position.x + group.position.x, first.position.x)
  assert.equal(child.position.y + group.position.y, first.position.y)
  const saved = JSON.parse(JSON.stringify(canvas.nodes.value.map(canvas.persistedNode)))
  assert.equal(saved[2].parentNode, group.id)
  const restored = canvas.restoreNode({ ...saved[0], extent: 'parent' })
  assert.equal(restored.extent, undefined)
  assert.deepEqual(restored.dimensions, { width: 568, height: 246 })

  canvas.undo()
  assert.deepEqual(canvas.nodes.value.map(node => node.id), [outside.id, first.id, second.id])
  canvas.redo()
  canvas.nodes.value = saved.map(canvas.restoreNode)
  canvas.nodes.value.find(node => node.id === second.id).selected = true
  assert.equal(canvas.canUngroup.value, true)
  canvas.ungroupSelection()
  assert.equal(canvas.nodes.value.length, 3)
  assert.deepEqual(canvas.nodes.value.find(node => node.id === first.id).position, first.position)
  assert.deepEqual(canvas.nodes.value.find(node => node.id === second.id).position, second.position)
  assert.ok(canvas.nodes.value.every(node => !node.parentNode))
})

test('粘贴媒体创建带有输出的节点，输入区和画布首页不拦截粘贴', async () => {
  const calls = []
  const canvas = canvasSetup({
    uploadInputImage: async file => {
      calls.push(file.name)
      return { id: calls.length, asset_type: file.type.startsWith('video/') ? 'video' : 'picture' }
    },
    authFetch: async () => ({ ok: true, json: async () => ({ assets: [] }) }),
  })
  let prevented = 0
  const event = {
    preventDefault: () => { prevented++ },
    clipboardData: { files: [{ type: 'image/png', name: '截图.png' }, { type: 'video/mp4', name: '录像.mp4' }, { type: 'text/plain', name: '文本.txt' }] },
  }
  await canvas.paste(event)
  canvas.homeMode.value = false
  await canvas.paste({ ...event, target: { closest: () => true } })
  await canvas.paste({ ...event, clipboardData: { files: [] } })
  assert.equal(prevented, 0)
  await canvas.paste(event)
  assert.equal(prevented, 1)
  assert.deepEqual(calls, ['截图.png', '录像.mp4'])
  assert.ok(canvas.nodes.value[2].position.x - canvas.nodes.value[1].position.x > 220)
  assert.deepEqual(canvas.nodes.value[1].data.outputs.image.value.assetIds, [1])
  assert.deepEqual(canvas.nodes.value[2].data.outputs.video.value.assetIds, [2])
  canvas.undo()
  canvas.redo()
  assert.deepEqual(canvas.nodes.value[2].data.outputs.video.value.assetIds, [2])
})

test('拖线在空白处松手不报错，松手后仍可选择兼容节点并自动连接', () => {
  const canvas = canvasSetup()
  const source = canvas.nodes.value[0]
  canvas.connectStart({ nodeId: source.id, handleId: 'image', handleType: 'source' })
  assert.doesNotThrow(() => canvas.connectEnd({ type: 'mouseup', clientX: 500, clientY: 200 }))
  assert.equal(canvas.pendingConnection.value, undefined)
  assert.ok(canvas.connectionMenu.value)
  canvas.paneClick()
  assert.ok(canvas.connectionMenu.value, '松手产生的点击不应关闭菜单')
  assert.ok(canvas.connectionCandidates().some(kind => kind.type === 'remote-videoGenerationNode'))
  canvas.addConnectedNode('remote-videoGenerationNode')
  assert.equal(canvas.nodes.value.length, 2)
  assert.equal(canvas.edges.value.length, 1)
  assert.equal(canvas.edges.value[0].source, source.id)
  assert.equal(canvas.connectionMenu.value, undefined)
})

test('成功连接、无效位置松手及取消触摸均清理起始状态，不打开创建菜单', () => {
  for (const state of ['valid', 'outside', 'touchcancel']) {
    const canvas = canvasSetup()
    const source = canvas.nodes.value[0]
    canvas.connectStart({ nodeId: source.id, handleId: 'image', handleType: 'source' })
    if (state === 'valid') canvas.flow.connectionStatus.value = 'valid'
    if (state === 'outside') canvas.window.document.elementFromPoint = () => null
    canvas.connectEnd({ type: state === 'touchcancel' ? state : 'mouseup', clientX: 500, clientY: 200 })
    assert.equal(canvas.pendingConnection.value, undefined)
    assert.equal(canvas.connectionMenu.value, undefined)
  }
})

test('画布历史和模型切换保留所选比例，清理旧尺寸字段', () => {
  const canvas = canvasSetup()
  const node = canvas.nodes.value[0]
  node.data.parameters = { size: '1536x1024', quality: 'high' }
  canvas.syncModelParameters(node, { parameters: { fields: [{ key: 'aspect_ratio', default: '1:1' }, { key: 'quality', default: 'medium' }] } })
  assert.deepEqual(node.data.parameters, { aspect_ratio: '3:2', quality: 'high' })
  canvas.syncModelParameters(node, { parameters: { fields: [{ key: 'size', default: 'auto' }, { key: 'image_size', default: '2K' }] } })
  assert.deepEqual(node.data.parameters, { aspect_ratio: '3:2', image_size: '2K' })
})

test('新图片生成节点优先使用配置完整的 GPT 图片模型', () => {
  const canvas = canvasSetup()
  canvas.imageModels.value = [
    { id: 1, name: 'gemini-3.1-flash-image-preview', parameters: { fields: [{ key: 'image_size', default: '2K' }] } },
    { id: 4, name: 'gpt-image-2', parameters: { fields: [
      { key: 'image_size', default: '1K' }, { key: 'quality', default: 'auto' }, { key: 'n', default: 1 },
      { key: 'background', default: 'auto' }, { key: 'output_format', default: 'png' }, { key: 'output_compression', default: 100 },
    ] } },
  ]
  const node = canvas.addNode('remote-imageGenerationNode')
  assert.equal(node.data.model, '4')
  assert.deepEqual(node.data.parameters, {
    aspect_ratio: '1:1', image_size: '1K', quality: 'auto', n: 1, background: 'auto', output_format: 'png', output_compression: 100,
  })
  canvas.imageModels.value = canvas.imageModels.value.slice(0, 1)
  const gemini = canvas.addNode('remote-imageGenerationNode')
  assert.equal(gemini.data.model, '1')
  assert.deepEqual(gemini.data.parameters, { aspect_ratio: '1:1', image_size: '2K' })
})

test('提交后按账号分别记住图片和视频设置，刷新后只应用于新节点', async () => {
  const cache = new Map()
  const setup = (userId = 1) => {
    const canvas = canvasSetup({
      getCurrentUserId: () => userId,
      localStorage: { getItem: key => cache.get(key), setItem: (key, value) => cache.set(key, value) },
      authFetch: async () => Response.json({ execution_id: 'exec', task_id: 'task', history_id: 1 }),
      trackCanvasTasks: () => {},
    })
    canvas.imageModels.value = [{ id: 1, name: 'gpt-image-2' }, { id: 2, parameters: { fields: [
      { key: 'quality', default: 'auto', options: ['auto', 'high'] }, { key: 'n', default: 1 },
    ] } }]
    canvas.videoModels.value = [{ id: 3 }, { id: 4, name: 'seedance-2.5', parameters: { fields: [
      { key: 'duration', default: 8, min: 4 }, { key: 'audio', default: true },
    ] } }]
    return canvas
  }
  const canvas = setup()
  const image = canvas.addNode('remote-imageGenerationNode')
  const video = canvas.addNode('remote-videoGenerationNode')
  const imageParams = { aspect_ratio: '4:3', quality: 'high', n: 2 }
  const videoParams = { aspect_ratio: '9:16', duration: -1, audio: false }
  Object.assign(image.data, { model: '2', prompt: '日出', parameters: imageParams, inputAssetIds: [9] })
  Object.assign(video.data, { model: '4', prompt: '天色变亮', parameters: videoParams })
  await canvas.run(image.id)
  await canvas.run(video.id)
  assert.deepEqual([...cache.values()].map(value => JSON.parse(value)), [
    { model: '2', parameters: imageParams }, { model: '4', parameters: videoParams },
  ])
  const next = canvas.addNode(image.type)
  next.data.parameters.n = 3
  assert.equal(image.data.parameters.n, 2)
  const refreshed = setup()
  for (const original of [image, video]) {
    const node = refreshed.addNode(original.type)
    assert.equal(node.data.model, original.data.model)
    assert.deepEqual(node.data.parameters, original.data.parameters)
    assert.equal(node.data.prompt, '')
    assert.equal(node.data.inputAssetIds, undefined)
  }
  assert.equal(setup(2).addNode(image.type).data.model, '1')
  refreshed.imageModels.value[1].parameters.fields[0].options = ['auto', 'low']
  assert.deepEqual(refreshed.addNode(image.type).data.parameters, { ...imageParams, quality: 'auto' })
  refreshed.imageModels.value.pop()
  assert.deepEqual(refreshed.addNode(image.type).data.parameters, { aspect_ratio: '1:1' })
})

test('缓存损坏或无法写入时仍能创建节点和提交任务', async () => {
  const canvas = canvasSetup({
    getCurrentUserId: () => 1,
    localStorage: { getItem: () => '{', setItem: () => { throw new Error('存储已满') } },
    authFetch: async () => Response.json({ execution_id: 'exec', task_id: 'task', history_id: 1 }),
    trackCanvasTasks: () => {},
  })
  canvas.imageModels.value = [{ id: 1 }]
  const node = canvas.addNode('remote-imageGenerationNode')
  node.data.prompt = '日出'
  await canvas.run(node.id)
  assert.equal(node.data.task.state, 'pending')
})

test('画布先于模型列表加载时，保留已保存的图片参数', () => {
  const canvas = canvasSetup()
  const node = canvas.nodes.value[0]
  node.data.model = '4'
  const saved = { aspect_ratio: '16:9', image_size: '4K', quality: 'high', n: 2, background: 'opaque', output_format: 'webp', output_compression: 80 }
  node.data.parameters = { ...saved }
  canvas.normalizeNode(node)
  canvas.imageModels.value = [{ id: 4, parameters: { fields: Object.keys(saved).map(key => ({ key })) } }]
  canvas.normalizeNode(node)
  assert.deepEqual(node.data.parameters, saved)
})

test('批量拖线从三个子节点的实际输出口出发并汇聚到指针，普通拖线保留一条', () => {
  const canvas = canvasSetup({ getBezierPath: ({ sourceX, sourceY, targetX, targetY }) => [[sourceX, sourceY, targetX, targetY]] })
  canvas.flow.findNode = id => ({
    computedPosition: { x: 100, y: Number(id) * 200 },
    handleBounds: { source: [{ id: 'image', x: 210, y: 80, width: 18, height: 18 }] },
  })
  for (const id of [1, 2, 3]) {
    const node = makeNode('remote-imageNode', { x: 0, y: 0 })
    node.id = String(id)
    node.parentNode = 'group'
    node.data.outputs.image = { dataType: 'IMAGE', value: { assetIds: [id] } }
    canvas.nodes.value.push(node)
  }
  const line = { sourceNode: { id: 'group' }, sourceHandle: { id: 'batch' }, targetX: 680, targetY: 400 }
  assert.deepEqual(canvas.connectionPaths(line), [[328, 289, 680, 400], [328, 489, 680, 400], [328, 689, 680, 400]])
  assert.equal(canvas.connectionPaths({ ...line, sourceHandle: { id: 'image' } }).length, 1)
})

test('组输出展开成可用素材的独立连线，跳过空节点、重复和不兼容素材，支持整批撤销', () => {
  const canvas = canvasSetup()
  const picture = canvas.nodes.value[0]
  const video = makeNode('remote-videoNode', { x: 0, y: 300 })
  const empty = makeNode('remote-imageNode', { x: 0, y: 600 })
  const target = makeNode('remote-videoGenerationNode', { x: 500, y: 0 })
  const imageTarget = makeNode('remote-imageGenerationNode', { x: 500, y: 300 })
  picture.data.outputs.image = { dataType: 'IMAGE', value: { assetIds: [1, 2] } }
  video.data.outputs.video = { dataType: 'VIDEO', value: { assetIds: [3] } }
  picture.selected = video.selected = empty.selected = true
  canvas.nodes.value.push(video, empty, target, imageTarget)
  canvas.groupSelection()
  const group = canvas.nodes.value[0]
  assert.equal(canvas.restoreNode({ ...group, connectable: false }).connectable, true)
  const connectTo = node => canvas.connect({ source: group.id, sourceHandle: 'batch', target: node.id, targetHandle: 'in' })
  connectTo(target)
  connectTo(target)
  assert.equal(canvas.edges.value.length, 2)
  assert.deepEqual(collectInputs(target.id, canvas.nodes.value, canvas.edges.value).assetIds, [1, 2, 3])
  canvas.undo()
  assert.equal(canvas.edges.value.length, 0)
  canvas.redo()
  const depth = makeNode('remote-depthNode', { x: 500, y: 600 })
  canvas.nodes.value.push(depth)
  connectTo(depth)
  assert.equal(canvas.edges.value.length, 2)
  connectTo(imageTarget)
  assert.deepEqual(collectInputs(imageTarget.id, canvas.nodes.value, canvas.edges.value).assetIds, [1, 2])
})

test('打开旧画布时移除深度图轮询状态，保留旧视频输出并补齐 DV3 参数', () => {
  const { normalizeNode } = canvasSetup()
  const node = makeNode('remote-depthNode', { x: 0, y: 0 })
  node.data.parameters = { model_name: 'vitl', pred_only: false, grayscale: true, process_res: 700 }
  node.data.handles = [{ id: 'video', type: 'source', dataType: 'VIDEO' }]
  node.data.task = { taskId: 'old-job', historyId: 0, state: 'pending' }
  node.data.outputs.video = { dataType: 'VIDEO', value: { assetIds: [42] } }
  normalizeNode(node)
  assert.deepEqual(node.data.parameters, { process_res: 700, frame_stride: 1, max_frames: 300 })
  assert.deepEqual(node.data.handles.map(handle => handle.id), ['in', 'depth'])
  assert.equal(node.data.task, undefined)
  assert.deepEqual(node.data.outputs.depth.value.assetIds, [42])
})

test('深度图同步请求只发送相应参数，等待期间禁用生成并把结果保存到对应端口', async () => {
  for (const type of ['image', 'video']) {
    const calls = []
    let complete
    const result = new Promise(resolve => { complete = resolve })
    const setup = canvasSetup({
      generateCanvasDepth: (...args) => { calls.push(args); return result },
      saveCanvas: async (_id, payload) => ({ document: payload.document }),
      ElMessage: { success: () => {}, error: error => assert.fail(error) },
    })
    const node = makeNode('remote-depthNode', { x: 0, y: 0 })
    node.data.inputAssetIds = [9]
    setup.nodes.value.push(node)
    setup.assets.value[9] = { id: 9, type, url: '/input' }
    setup.activeId.value = 1
    const running = setup.run(node.id)
    assert.equal(setup.submitting.has(node.id), true)
    await new Promise(resolve => setImmediate(resolve))
    assert.deepEqual(calls, [[1, node.id, {
      input_asset_id: 9, process_res: 504, ...(type === 'video' ? { frame_stride: 1, max_frames: 300 } : {}),
    }]])
    complete({ asset_id: 42, asset_type: type === 'video' ? 'video' : 'picture', url: '/result' })
    await running
    assert.equal(setup.submitting.has(node.id), false)
    assert.equal(node.data.task, undefined)
    assert.deepEqual(node.data.outputs, { depth: { dataType: type.toUpperCase(), value: { assetIds: [42] } } })
  }
})

test('画布拦截页面缩放，包括挂载在画布外的弹层，保留普通滚轮', async () => {
  const window = new EventTarget()
  let mount, unmount
  canvasSetup({
    window, onMounted: fn => { mount = fn }, onBeforeUnmount: fn => { unmount = fn },
    useRouter: () => ({ currentRoute: ref({ query: { all: '1' } }) }),
    listCanvases: async () => [], getApiModels: async () => [], setActiveCanvas: () => {},
  })
  await mount()
  for (const inside of [false, true]) {
    window.closest = () => inside
    for (const modifiers of [{ ctrlKey: true }, { metaKey: true }, {}]) {
      const event = Object.assign(new Event('wheel', { cancelable: true }), modifiers)
      window.dispatchEvent(event)
      assert.equal(event.defaultPrevented, !!(modifiers.ctrlKey || modifiers.metaKey))
      assert.equal(event.cancelBubble, false)
    }
  }
  unmount()
  const event = Object.assign(new Event('wheel', { cancelable: true }), { ctrlKey: true })
  assert.equal(window.dispatchEvent(event), true)
})

test('图片和视频优化只读取所选模型的 description，缺失时不使用内部名称', async () => {
  const canvas = canvasSetup()
  canvas.activeId.value = 1
  const descriptions = []
  canvas.chatPanel.value = { startPromptOptimization: target => descriptions.push(target.modelDescription) }
  canvas.imageModels.value = [{ id: '1', name: 'internal-image', description: 'GPT Image 2' }]
  canvas.videoModels.value = [
    { id: '2', name: 'internal-video-a', description: 'Seedance 2.0' },
    { id: '3', name: 'internal-video-b', description: 'Seedance 2.5' },
    { id: '4', name: 'internal-video-c', description: '' },
  ]
  const [image] = canvas.nodes.value
  Object.assign(image.data, { model: '1', prompt: '日出' })
  await canvas.optimizePrompt(image.id, 'gpt-image-2-style-library')
  const video = makeNode('remote-videoGenerationNode', { x: 400, y: 0 })
  canvas.nodes.value.push(video)
  for (const model of ['2', '3', '4']) {
    Object.assign(video.data, { model, prompt: '天色变亮' })
    await canvas.optimizePrompt(video.id, 'seedance-prompt')
  }
  assert.deepEqual(descriptions, ['GPT Image 2', 'Seedance 2.0', 'Seedance 2.5', ''])
})

test('图片和视频节点未选技能时按节点类型优化，手选技能优先，反推允许空提示词', async () => {
  for (const type of ['remote-imageGenerationNode', 'remote-videoGenerationNode']) {
    const props = reactive({ id: 'target', type, data: makeNode(type, { x: 0, y: 0 }).data })
    props.data.prompt = '原始提示词'
    const requests = []
    const state = loadSetup('../src/components/CanvasNode.vue', {
      computed, ref, defineProps: () => props, canvasActionsKey: Symbol(),
      inject: () => ({ isSubmitting: () => false, optimizePrompt: async (...args) => { requests.push(args); return true } }),
      useVueFlow: () => ({}), watch: () => {}, onBeforeUnmount: () => {},
    }, ['canOptimizePrompt', 'optimizePrompt', 'selectedSkillId'])
    assert.equal(state.canOptimizePrompt.value, true)
    await state.optimizePrompt()
    assert.deepEqual(requests, [['target', type.includes('video') ? 'seedance-prompt' : 'gpt-image-2-style-library']])
    state.selectedSkillId.value = 'seedance-prompt'
    assert.equal(state.canOptimizePrompt.value, true)
    await state.optimizePrompt()
    assert.deepEqual(requests.at(-1), ['target', 'seedance-prompt'])
    assert.equal(state.selectedSkillId.value, '')
    props.data.prompt = ''
    state.selectedSkillId.value = 'seedance-prompt'
    assert.equal(state.canOptimizePrompt.value, false)
    state.selectedSkillId.value = 'image-prompt-reverse'
    assert.equal(state.canOptimizePrompt.value, true)
    await state.optimizePrompt()
    assert.deepEqual(requests.at(-1), ['target', 'image-prompt-reverse'])
  }
})

test('图片和视频节点选中技能时只发给助手，未选技能时直接生成', async () => {
  for (const type of ['remote-imageGenerationNode', 'remote-videoGenerationNode']) {
    const props = reactive({ id: 'target', type, data: makeNode(type, { x: 0, y: 0 }).data })
    Object.assign(props.data, { prompt: '日出', model: '1' })
    const requests = []
    const { selectedSkillId, submitPrompt, canSubmitPrompt } = loadSetup('../src/components/CanvasNode.vue', {
      computed, ref, defineProps: () => props, canvasActionsKey: Symbol(),
      inject: () => ({
        isSubmitting: () => false,
        run: id => requests.push(['生成', id]),
        optimizePrompt: async (id, skill) => { requests.push(['助手', id, skill]); return true },
      }),
      useVueFlow: () => ({}), watch: () => {}, onBeforeUnmount: () => {},
    }, ['selectedSkillId', 'submitPrompt', 'canSubmitPrompt'])
    selectedSkillId.value = 'seedance-prompt'
    await submitPrompt()
    assert.deepEqual(requests, [['助手', 'target', 'seedance-prompt']])
    assert.equal(selectedSkillId.value, '')
    await submitPrompt()
    assert.deepEqual(requests.at(-1), ['生成', 'target'])

    props.data.model = ''
    assert.equal(canSubmitPrompt.value, false)
    selectedSkillId.value = 'image-prompt-reverse'
    props.data.prompt = ''
    assert.equal(canSubmitPrompt.value, true)
    await submitPrompt()
    assert.deepEqual(requests.at(-1), ['助手', 'target', 'image-prompt-reverse'])
  }
})

test('生成节点立即应用所选比例，自动模式跟随当前图片或视频的真实宽高', () => {
  for (const kind of ['image', 'video']) {
    const node = reactive(makeNode(`remote-${kind}GenerationNode`, { x: 0, y: 0 }))
    const assets = ref({ 1: { id: 1, type: kind, url: '/1' }, 2: { id: 2, type: kind, url: '/2' } })
    const { nodeSize, setParameter, measureMedia, resizeNode } = loadSetup('../src/components/CanvasNode.vue', {
      computed, ref, defineProps: () => node, canvasActionsKey: Symbol(), IMAGE_ASPECT_RATIOS, VIDEO_ASPECT_RATIOS,
      inject: () => ({ assets, videoModels: ref([]) }), seedanceVersion,
      useVueFlow: () => ({}), watch: () => {}, onBeforeUnmount: () => {},
    }, ['nodeSize', 'setParameter', 'measureMedia', 'resizeNode'])
    const ratio = () => nodeSize.value.width / nodeSize.value.height
    const load = (id, width, height) => measureMedia(assets.value[id], {
      currentTarget: kind === 'image' ? { naturalWidth: width, naturalHeight: height } : { videoWidth: width, videoHeight: height },
    })
    setParameter('aspect_ratio', '9:16')
    assert.equal(ratio(), 9 / 16)
    setParameter('aspect_ratio', '16:9')
    assert.equal(ratio(), 16 / 9)
    node.data.outputs[kind] = { dataType: kind.toUpperCase(), value: { assetIds: [1] } }
    load(1, 512, 512)
    assert.equal(ratio(), 16 / 9)
    setParameter('aspect_ratio', 'auto')
    assert.equal(ratio(), 1)
    node.data.outputs[kind].value.assetIds = kind === 'image' ? [1, 2] : [2]
    node.data.activeImageId = 2
    load(2, 1024, 768)
    load(1, 512, 512)
    assert.equal(ratio(), 4 / 3)
    resizeNode(nodeSize.value.width, nodeSize.value.height, 0, 30)
    assert.equal(ratio(), 4 / 3)
    assert.equal(node.data.parameters.aspect_ratio, 'auto')
  }
})

test('多图节点只显示当前图，关闭预览后保留选择，编辑只替换该图', async () => {
  const canvas = canvasSetup({ uploadInputImage: async () => ({ id: 5, location: 'edited.png' }) })
  canvas.activeId.value = 1
  const node = canvas.nodes.value[0]
  node.selected = true
  const ids = [1, 2, 3, 4]
  node.data.outputs.image = { dataType: 'IMAGE', value: { assetIds: ids } }
  for (const id of ids) canvas.assets.value[id] = { id, type: 'image', url: '/' + id + '.png' }
  const { displayedMedia, previewMedia, editableImage, favoriteAsset } = loadSetup('../src/components/CanvasNode.vue', {
    computed, ref, defineProps: () => node, inject: () => ({ assets: canvas.assets, preview: canvas.openPreview }),
    GROUP_NODE, canvasActionsKey: Symbol(), useVueFlow: () => ({ getNodes: canvas.nodes }), watch: () => {}, onBeforeUnmount: () => {},
  }, ['displayedMedia', 'previewMedia', 'editableImage', 'favoriteAsset'])
  const visibleIds = () => displayedMedia.value.map(item => item.id)
  assert.deepEqual(visibleIds(), [1])
  previewMedia()
  canvas.stepPreview(1)
  canvas.stepPreview(1)
  canvas.closePreview()
  assert.deepEqual(visibleIds(), [3])
  assert.equal(editableImage.value.id, 3)
  assert.equal(favoriteAsset.value.id, 3)
  assert.deepEqual(node.data.outputs.image.value.assetIds, [1, 2, 3, 4])
  previewMedia()
  assert.equal(canvas.previewAsset.value.id, 3)
  canvas.closePreview()
  canvas.editingImage.value = { nodeId: node.id, asset: editableImage.value }
  await canvas.saveEditedImage(new File([], 'edited.png'))
  assert.deepEqual(visibleIds(), [5])
  assert.deepEqual(node.data.outputs.image.value.assetIds, [1, 2, 5, 4])
  node.data.outputs.image.value.assetIds = [4, 2]
  assert.deepEqual(visibleIds(), [4])
})

test('多图预览从打开的图片开始循环切换，跳过不可用素材', () => {
  const { openPreview, stepPreview, previewAsset, previewItems, assets } = canvasSetup()
  assets.value = {
    1: { id: 1, type: 'image', url: '/first.png' },
    2: { id: 2, type: 'image', url: '/second.png' },
    3: { id: 3, type: 'video', url: '/clip.mp4' },
  }
  const data = makeNode('remote-imageGenerationNode', { x: 0, y: 0 }).data
  data.outputs.image = { dataType: 'IMAGE', value: { assetIds: [1, 4, 2] } }
  data.outputs.video = { dataType: 'VIDEO', value: { assetIds: [3] } }
  const { previewMedia } = loadSetup('../src/components/CanvasNode.vue', {
    computed, ref, defineProps: () => ({ data }), inject: () => ({ assets, preview: openPreview }),
    canvasActionsKey: Symbol(), useVueFlow: () => ({}), watch: () => {}, onBeforeUnmount: () => {},
  }, ['previewMedia'])

  previewMedia(assets.value[2])
  assert.deepEqual(previewItems.value.map(item => item.id), [1, 2])
  assert.equal(previewAsset.value.id, 2)
  stepPreview(1)
  assert.equal(previewAsset.value.id, 1)
  stepPreview(-1)
  assert.equal(previewAsset.value.id, 2)
  previewMedia()
  assert.equal(previewAsset.value.id, 1)
  previewMedia(assets.value[3])
  stepPreview(1)
  assert.deepEqual(previewItems.value.map(item => item.id), [3])
  assert.equal(previewAsset.value.id, 3)
})

test('图片和视频预览可以拖动节点，播放按钮保持独立操作', () => {
  const { descriptor } = parse(readFileSync(new URL('../src/components/CanvasNode.vue', import.meta.url), 'utf8'))
  const targets = new Map()
  function visit(node, parentBlocksDrag = false) {
    const classes = node.props?.find(prop => prop.name === 'class')?.value?.content.split(/\s+/) ?? []
    const blocksDrag = parentBlocksDrag || classes.includes('nodrag')
    if (node.tag === 'img' || node.tag === 'video') targets.set(node.tag, blocksDrag)
    if (classes.includes('node-video-play')) targets.set('play', blocksDrag)
    if (Array.isArray(node.children)) node.children.forEach(child => visit(child, blocksDrag))
  }
  visit(descriptor.template.ast)
  assert.equal(targets.get('img'), false)
  assert.equal(targets.get('video'), false)
  assert.equal(targets.get('play'), true)
})

test('左右端口相对提示球中心跟随光标，限制最大偏移并在离开时复位', () => {
  const props = { data: makeNode('remote-imageGenerationNode', { x: 0, y: 0 }).data }
  const { moveHandle, resetHandle } = loadSetup('../src/components/CanvasNode.vue', {
    computed, ref, defineProps: () => props, inject: () => ({}), canvasActionsKey: Symbol(),
    useVueFlow: () => ({ viewport: ref({ zoom: 1 }) }), watch: () => {}, onBeforeUnmount: () => {},
  }, ['moveHandle', 'resetHandle'])
  const values = new Map()
  const element = { style: { setProperty: (key, value) => values.set(key, value), removeProperty: key => values.delete(key) } }
  element.getBoundingClientRect = () => ({ left: 100, top: 80 })
  for (const side of [-1, 1]) {
    element.firstElementChild = { offsetLeft: side * 22 - 10, offsetWidth: 20 }
    moveHandle({ pointerType: 'mouse', currentTarget: element, clientX: 100 + side * 31, clientY: 80 })
    assert.ok(Math.abs(Number.parseFloat(values.get('--handleX')) - side * 2.7) < 0.000001)
    assert.equal(Number.parseFloat(values.get('--handleY')), 0)
  }
  moveHandle({ pointerType: 'mouse', currentTarget: element, clientX: 1000, clientY: 1000 })
  assert.ok(Math.hypot(Number.parseFloat(values.get('--handleX')), Number.parseFloat(values.get('--handleY'))) <= 6.000001)
  resetHandle({ currentTarget: element })
  assert.equal(values.size, 0)
  moveHandle({ pointerType: 'touch', currentTarget: element, clientX: 1000, clientY: 1000 })
  assert.equal(values.size, 0)
})

test('连接端口锚定节点边框，视觉加号在边框外，选中连线启用流光', () => {
  const nodeSource = readFileSync(new URL('../src/components/CanvasNode.vue', import.meta.url), 'utf8')
  const edgeSource = readFileSync(new URL('../src/components/CanvasConnection.vue', import.meta.url), 'utf8')
  assert.match(nodeSource, /node-handle\.vue-flow__handle-left\)\s*\{\s*left:\s*0/)
  assert.match(nodeSource, /node-handle\.vue-flow__handle-right\)\s*\{\s*right:\s*0/)
  assert.match(nodeSource, /vue-flow__handle-left \.handle-affordance\)\s*\{\s*right: 12px/)
  assert.match(nodeSource, /vue-flow__handle-right \.handle-affordance\)\s*\{\s*left: 12px/)
  assert.match(edgeSource, /\.connection-light\s*\{[^}]*animation: connection-flow 2\.4s linear infinite/)
  assert.match(edgeSource, /@keyframes connection-flow\s*\{\s*from \{ stroke-dashoffset: 40; \}\s*to \{ stroke-dashoffset: -110;/)
  assert.match(edgeSource, /v-if="active" class="connection-light"/)
})
