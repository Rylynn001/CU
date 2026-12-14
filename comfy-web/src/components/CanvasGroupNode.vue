<script setup lang="ts">
import { computed, inject, ref } from 'vue'
import type { NodeProps } from '@vue-flow/core'
import { useVueFlow } from '@vue-flow/core'
import { ElInput } from 'element-plus'

interface GroupData {
  label: string
}

const props = defineProps<NodeProps<GroupData>>()
const { getNodes, getEdges, updateNode } = useVueFlow()

// 获取组内的所有子节点
const childNodes = computed(() => {
  return getNodes.value.filter(node => node.parentNode === props.id)
})

// 编辑状态
const editingLabel = ref(false)
const labelDraft = ref('')
const labelInput = ref<HTMLInputElement | null>(null)

// 计算组的标题位置
const titleWidth = computed(() => {
  return props.data.label.length * 8 + 40 // 粗略估计标题宽度
})

function startEditLabel() {
  labelDraft.value = props.data.label
  editingLabel.value = true
}

function saveLabel() {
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
  <div class="canvas-group-node" :class="{ selected }" @dblclick.stop="editingLabel = true">
    <div class="canvas-group-title" :class="{ editing }" @pointerdown.stop>
      <input
        v-if="editingLabel"
        ref="labelInput"
        v-model="labelDraft"
        class="canvas-group-title-input"
        aria-label="组名称"
        @pointerdown.stop
        @keydown.stop
        @keydown.enter="confirmLabel"
        @keydown.esc.prevent="cancelEdit"
        @blur="saveLabel"
      />
      <span v-else class="canvas-group-title-text" @dblclick.stop="startEditLabel">
        {{ props.data.label }}
      </span>
    </div>
    <div class="canvas-group-content">
      <slot />
    </div>
  </div>
</template>

<style scoped>
.canvas-group-node {
  width: 100%;
  height: 100%;
  padding-top: 28px;
  border: 2px dashed color-mix(in srgb, var(--color-primary) 40%, var(--color-border));
  border-radius: 12px;
  background: color-mix(in srgb, var(--color-primary) 3%, transparent);
  pointer-events: auto;
  user-select: none;
  position: relative;
}

.canvas-group-node.selected {
  border-color: var(--color-primary);
  background: color-mix(in srgb, var(--color-primary) 8%, transparent);
  border-style: solid;
}

.canvas-group-title {
  position: absolute;
  top: 4px;
  left: 50%;
  transform: translateX(-50%);
  padding: 2px 12px;
  color: var(--color-primary);
  font-size: 12px;
  font-weight: 600;
  background: color-mix(in srgb, var(--color-surface-base) 80%, transparent);
  border-radius: 10px;
  white-space: nowrap;
  cursor: text;
}

.canvas-group-title-text {
  cursor: text;
}

.canvas-group-title-input {
  padding: 2px 8px;
  border: 1px solid var(--color-primary);
  border-radius: 4px;
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  color: var(--color-primary);
  background: var(--color-surface-base);
  outline: none;
}

.canvas-group-content {
  width: 100%;
  height: 100%;
}
</style>
