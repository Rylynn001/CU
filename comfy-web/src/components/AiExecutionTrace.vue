<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Brain, Check, ChevronDown, CircleAlert, LoaderCircle, Sparkles } from '@lucide/vue'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Tool, ToolContent, ToolHeader, ToolInput, ToolOutput } from '@/components/ai-elements/tool'
import type { WorkflowTrace } from '@/api/workflow'

const props = defineProps<{
  events?: WorkflowTrace[]
  steps?: string[]
  processing: boolean
  failed?: boolean
  stopped?: boolean
}>()
const expanded = ref(props.processing)
watch(() => props.processing, value => { expanded.value = value })
const skillEvent = computed(() => props.events?.find(event => event.type === 'skill_call'))
const visibleSteps = computed(() => [...new Set(props.steps ?? [])])
const modelRounds = computed(() => {
  const rounds = new Map<number, { request?: Extract<WorkflowTrace, { type: 'model_request' }>; response?: Extract<WorkflowTrace, { type: 'model_response' }> }>()
  for (const event of props.events ?? []) {
    if (event.type !== 'model_request' && event.type !== 'model_response') continue
    const round = rounds.get(event.round ?? 0) ?? {}
    if (event.type === 'model_request') round.request = event
    else round.response = event
    rounds.set(event.round ?? 0, round)
  }
  return [...rounds].map(([round, events]) => ({ round, ...events }))
})

const toolNames: Record<string, string> = {
  discover_tools: '查找可用工具',
  txt2img: '文字生成图片',
  txt2video: '文字生成视频',
  img2img: '参考图片生成图片',
  img2video: '参考图片生成视频',
  generation_plan: '创建多步生成计划',
}

const entries = computed(() => {
  const events = props.events ?? []
  return events.flatMap<{ key: string; event: Exclude<WorkflowTrace, { type: 'tool_result' }>; result: Extract<WorkflowTrace, { type: 'tool_result' }> | undefined }>((event, index) => {
    if (event.type === 'tool_result') return []
    if (event.type === 'skill_call') return [{ key: `skill-${index}`, event, result: undefined }]
    if (event.type === 'model_request' || event.type === 'model_response') return []
    const result = events.find(candidate => candidate.type === 'tool_result'
      && candidate.round === event.round && candidate.call_id === event.call_id)
    return [{ key: `tool-${index}`, event, result: result?.type === 'tool_result' ? result : undefined }]
  })
})

function toolError(entry: typeof entries.value[number]) {
  const error = entry.result?.output.error
  if (error) return typeof error === 'string' ? error : JSON.stringify(error)
  if (!entry.result && !props.processing) return '未收到工具返回结果。'
  return undefined
}

function toolState(entry: typeof entries.value[number]) {
  if (toolError(entry)) return 'output-error' as const
  if (entry.result?.output.selection_required) return 'approval-requested' as const
  return entry.result ? 'output-available' as const : 'input-available' as const
}
</script>

<template>
  <Collapsible v-model:open="expanded" class="ai-elements execution-trace">
    <div v-if="skillEvent" class="trace-step skill-summary" role="status">
      <Sparkles :size="14" />
      <span>{{ skillEvent.status === 'loaded' ? `已加载技能 · ${skillEvent.skill_id}` : skillEvent.message }}</span>
    </div>
    <CollapsibleTrigger class="trace-trigger">
      <LoaderCircle v-if="processing" :size="15" class="trace-spinner" />
      <CircleAlert v-else-if="failed" :size="15" class="trace-error" />
      <Brain v-else :size="15" />
      <span>{{ processing ? '正在思考与执行' : stopped ? '已停止' : failed ? '处理已中断' : '思考与执行过程' }}</span>
      <span v-if="entries.length || visibleSteps.length" class="trace-count">{{ visibleSteps.length + entries.length }} 个步骤</span>
      <ChevronDown :size="14" class="trace-chevron" :class="{ expanded }" />
    </CollapsibleTrigger>
    <CollapsibleContent class="trace-content">
      <div v-for="(step, index) in visibleSteps" :key="step" class="trace-step">
        <LoaderCircle v-if="processing && index === visibleSteps.length - 1" :size="13" class="trace-spinner" />
        <CircleAlert v-else-if="failed && index === visibleSteps.length - 1" :size="13" class="trace-error" />
        <Check v-else :size="13" />
        <span>{{ step }}</span>
      </div>
      <template v-for="entry in entries" :key="entry.key">
        <div v-if="entry.event.type === 'skill_call'" class="trace-step skill-step">
          <Sparkles :size="14" />
          <div><span>{{ entry.event.status === 'loaded' ? `加载技能 · ${entry.event.skill_id}` : '通用提示词优化' }}</span><small>{{ entry.event.message }}</small></div>
        </div>
        <Tool v-else class="trace-tool">
          <ToolHeader type="dynamic-tool" :tool-name="entry.event.name" :title="toolNames[entry.event.name] || entry.event.name" :state="toolState(entry)" />
          <ToolContent class="trace-tool-content">
            <ToolInput :input="entry.event.input" />
            <ToolOutput :output="entry.result?.output" :error-text="toolError(entry)" />
          </ToolContent>
        </Tool>
      </template>
      <details v-if="modelRounds.length" class="model-rounds">
        <summary>模型调用详情 · {{ modelRounds.length }} 轮</summary>
        <div v-for="item in modelRounds" :key="item.round" class="model-round">
          <strong>第 {{ item.round }} 轮 · {{ item.request?.model ?? item.response?.model }}</strong>
          <span v-if="item.response?.status === 'error' || item.response?.status === 'empty'">{{ item.response.status === 'empty' ? '模型没有返回可见内容' : '模型调用失败' }}</span>
          <pre v-if="item.response?.reasoning_content">{{ item.response.reasoning_content }}</pre>
          <span v-else-if="item.response?.status === 'received'" class="model-round-muted">模型服务未提供可展示的思考内容</span>
          <span v-else-if="!item.response" class="model-round-muted">等待模型返回</span>
        </div>
      </details>
      <p v-if="!visibleSteps.length && !entries.length && !modelRounds.length" class="trace-waiting">正在准备执行…</p>
    </CollapsibleContent>
  </Collapsible>
</template>

<style scoped>
.execution-trace { width: 100%; min-width: 0; margin-bottom: 10px; color: var(--color-muted); }
.trace-trigger { display: flex; align-items: center; gap: 8px; width: 100%; padding: 8px 0; border: 0; background: transparent; color: inherit; text-align: left; font-size: 12px; cursor: pointer; }
.trace-trigger:hover { color: var(--color-text); }
.trace-trigger > svg { flex-shrink: 0; }
.trace-count { margin-left: auto; font-size: 11px; color: var(--color-faint); }
.trace-chevron { margin-left: auto; transition: transform .2s; }
.trace-count + .trace-chevron { margin-left: 0; }
.trace-chevron.expanded { transform: rotate(180deg); }
.trace-content { padding: 6px 0 2px 14px; border-left: 1px solid var(--color-border); margin-left: 7px; }
.trace-step { display: flex; align-items: flex-start; gap: 8px; padding: 5px 0; font-size: 12px; line-height: 1.6; overflow-wrap: anywhere; }
.trace-step > svg { flex-shrink: 0; margin-top: 3px; }
.model-rounds { margin: 8px 0 2px; font-size: 11px; }
.model-rounds summary { cursor: pointer; color: var(--color-faint); }
.model-round { display: flex; flex-direction: column; gap: 4px; padding: 8px 0 4px 8px; border-left: 1px solid var(--color-border); }
.model-round strong { color: var(--color-muted); font-size: 11px; font-weight: 500; }
.model-round pre { max-height: 220px; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; color: var(--color-text); font: inherit; line-height: 1.6; }
.model-round-muted { color: var(--color-faint); }
.skill-step small { display: block; color: var(--color-faint); font-size: 11px; }
.skill-summary { color: var(--color-text); }
.trace-tool { margin: 8px 0; overflow: hidden; border-radius: 10px; background: var(--color-surface-soft); }
.trace-tool :deep(button) { gap: 8px; text-align: left; }
.trace-tool :deep(button > div) { min-width: 0; flex-wrap: wrap; }
.trace-tool :deep(button .font-medium) { font-size: 12px; overflow-wrap: anywhere; }
.trace-tool-content { max-height: 280px; overflow: auto; }
.trace-waiting { padding: 5px 0; font-size: 12px; }
.trace-error { color: var(--color-danger); }
.trace-spinner { animation: trace-spin 1s linear infinite; }
@keyframes trace-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .trace-spinner { animation: none; } .trace-chevron { transition: none; } }
</style>
