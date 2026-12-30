<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Brain, ChevronDown, CircleAlert, LoaderCircle, Sparkles } from '@lucide/vue'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Tool, ToolContent, ToolHeader, ToolInput, ToolOutput } from '@/components/ai-elements/tool'
import { DEFAULT_CHAT_SKILLS, type WorkflowTrace } from '@/api/workflow'

const props = defineProps<{
  events?: WorkflowTrace[]
  analysis?: { round: number; text: string }
  steps?: string[]
  processing: boolean
  failed?: boolean
  stopped?: boolean
}>()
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
const summaries = computed(() => modelRounds.value.flatMap(({ round, request, response }) => {
  const preview = props.processing && props.analysis?.round === round ? props.analysis.text : ''
  if (response && response.status !== 'received') return []
  const text = response ? response.analysis_summary || response.reasoning_content : preview
  return text?.trim() ? [{ round, title: request?.stage || '分析摘要', text }] : []
}))
const expanded = ref(props.processing || summaries.value.length > 0)
watch(() => props.processing, value => {
  if (value || !summaries.value.length) expanded.value = value
})
const currentStep = computed(() => {
  const last = modelRounds.value.at(-1)
  if (!props.processing || (last && summaries.value.at(-1)?.round === last.round)) return ''
  return last?.request?.stage && !last.response ? last.request.stage : props.steps?.at(-1) || '正在准备执行…'
})

function skillName(id: string | null) {
  return DEFAULT_CHAT_SKILLS.find(skill => skill.id === id)?.name ?? id
}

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
    <CollapsibleTrigger class="trace-trigger">
      <LoaderCircle v-if="processing" :size="15" class="trace-spinner" />
      <CircleAlert v-else-if="failed" :size="15" class="trace-error" />
      <Brain v-else :size="15" />
      <span>{{ processing ? '正在分析与执行' : stopped ? '已停止' : failed ? '处理已中断' : summaries.length ? '分析摘要与执行过程' : '执行记录' }}</span>
      <ChevronDown :size="14" class="trace-chevron" :class="{ expanded }" />
    </CollapsibleTrigger>
    <CollapsibleContent class="trace-content">
      <div v-for="item in summaries" :key="item.round" class="analysis-summary">
        <strong>{{ item.title }}</strong>
        <p>{{ item.text }}</p>
      </div>
      <p v-if="currentStep" class="trace-waiting">{{ currentStep }}</p>
      <template v-for="entry in entries" :key="entry.key">
        <div v-if="entry.event.type === 'skill_call'" class="trace-step">
          <Sparkles :size="14" />
          <span>{{ entry.event.status === 'loaded' ? `已加载技能 · ${skillName(entry.event.skill_id)}` : entry.event.message }}</span>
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
          <span v-else-if="item.response?.status === 'invalid'">返回格式未通过校验</span>
          <span v-else-if="item.response" class="model-round-muted">{{ item.request?.stage || '模型调用' }}已完成</span>
          <span v-else class="model-round-muted">{{ processing ? '等待模型返回' : '未收到完整响应' }}</span>
        </div>
      </details>
    </CollapsibleContent>
  </Collapsible>
</template>

<style scoped>
.execution-trace { width: 100%; min-width: 0; margin-bottom: 10px; color: var(--color-muted); }
.trace-trigger { display: flex; align-items: center; gap: 8px; width: 100%; padding: 8px 0; border: 0; background: transparent; color: inherit; text-align: left; font-size: 12px; cursor: pointer; }
.trace-trigger:hover { color: var(--color-text); }
.trace-trigger > svg { flex-shrink: 0; }
.trace-chevron { margin-left: auto; transition: transform .2s; }
.trace-chevron.expanded { transform: rotate(180deg); }
.trace-content { padding: 6px 0 2px 14px; border-left: 1px solid var(--color-border); margin-left: 7px; }
.trace-step { display: flex; align-items: flex-start; gap: 8px; padding: 5px 0; font-size: 12px; line-height: 1.6; overflow-wrap: anywhere; }
.trace-step > svg { flex-shrink: 0; margin-top: 3px; }
.model-rounds { margin: 8px 0 2px; font-size: 11px; }
.model-rounds summary { cursor: pointer; color: var(--color-faint); }
.model-round { display: flex; flex-direction: column; gap: 4px; padding: 8px 0 4px 8px; border-left: 1px solid var(--color-border); }
.model-round strong { color: var(--color-muted); font-size: 11px; font-weight: 500; }
.analysis-summary { padding: 4px 0 8px; font-size: 13px; line-height: 1.65; overflow-wrap: anywhere; }
.analysis-summary strong { color: var(--color-text); font-weight: 500; }
.analysis-summary p { margin: 3px 0 0; white-space: pre-wrap; }
.model-round-muted { color: var(--color-faint); }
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
