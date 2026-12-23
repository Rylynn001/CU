<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { Handle, Position, useVueFlow, type NodeProps } from '@vue-flow/core'
import { Group, Plus } from '@lucide/vue'

const props = defineProps<NodeProps<{ label: string }>>()
const { getNodes, updateNode } = useVueFlow()
const childCount = computed(() => getNodes.value.filter(node => node.parentNode === props.id).length)
const editingLabel = ref(false)
const labelDraft = ref('')
const labelInput = ref<HTMLInputElement>()

async function startEditLabel() {
  labelDraft.value = props.data.label
  editingLabel.value = true
  await nextTick()
  labelInput.value?.select()
}

function saveLabel() {
  if (!editingLabel.value) return
  const label = labelDraft.value.trim()
  if (label && label !== props.data.label) {
    updateNode(props.id, { data: { ...props.data, label } })
  }
  editingLabel.value = false
}

function confirmLabel(event: KeyboardEvent) {
  if (event.isComposing) return
  event.preventDefault()
  saveLabel()
}

function cancelEdit() {
  editingLabel.value = false
  labelDraft.value = props.data.label
}
</script>

<template>
  <div class="canvas-group-node" :class="{ selected }" @dblclick.stop="startEditLabel">
    <div class="canvas-group-title">
      <Group :size="14" />
      <input
        v-if="editingLabel"
        ref="labelInput"
        v-model="labelDraft"
        class="canvas-group-title-input nodrag"
        aria-label="组名称"
        @pointerdown.stop
        @keydown.stop
        @keydown.enter="confirmLabel"
        @keydown.esc.prevent="cancelEdit"
        @blur="saveLabel"
      />
      <span v-else class="canvas-group-title-text" title="双击重命名">{{ data.label }}</span>
      <span class="group-count">{{ childCount }}</span>
    </div>
    <Handle id="batch" type="source" :position="Position.Right" class="group-output"
      title="拖动以连接组内图片和视频" aria-label="批量连接组内资产">
      <Plus :size="13" :stroke-width="2.4" aria-hidden="true" />
    </Handle>
  </div>
</template>

<style scoped>
.canvas-group-node {
  width: 100%;
  height: 100%;
  padding: 10px 18px;
  border: 1px solid var(--color-border-strong);
  border-radius: 20px;
  background: color-mix(in srgb, var(--color-surface-base) 50%, transparent);
  user-select: none;
}
.canvas-group-node.selected {
  border-color: var(--color-info);
  background: color-mix(in srgb, var(--color-info) 6%, var(--color-surface));
}
.canvas-group-title { display: flex; align-items: center; gap: 8px; height: 22px; font-size: 13px; font-weight: 600; }
.canvas-group-title-text { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.group-output {
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  right: -6px;
  border: 1px solid rgba(184, 192, 198, .5);
  border-radius: 50%;
  background: rgba(24, 27, 30, .88);
  color: #aeb8c0;
  box-shadow: 0 1px 5px rgba(0, 0, 0, .38);
}
.group-output svg { pointer-events: none; }
.group-output:hover, .group-output.connecting { color: #8bcaff; border-color: #48aaff; background: #1d2b36; }
.group-count { color: var(--color-muted); font-weight: 400; font-variant-numeric: tabular-nums; }
.canvas-group-title-input { min-width: 0; padding: 2px 6px; border: 1px solid var(--color-info); border-radius: 5px; font: inherit; color: var(--color-text); background: var(--color-surface-base); }
</style>
