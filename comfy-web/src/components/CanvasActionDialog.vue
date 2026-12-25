<script setup lang="ts">
import { computed, ref } from 'vue'
import type { CanvasSummary } from '@/api/apiService'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog'

const props = defineProps<{
  renameCanvas?: (id: number, name: string) => Promise<void>
  deleteCanvas?: (id: number) => Promise<void>
  createCanvas?: (name: string) => Promise<void>
}>()

type CanvasDialog = { type: 'create'; submit?: (name: string) => Promise<unknown> } | { type: 'rename' | 'delete'; board: CanvasSummary }
const canvasDialog = ref<CanvasDialog>()
const canvasName = ref('')
const canvasDialogBusy = ref(false)
const canvasDialogError = ref('')
const canvasDialogOpen = computed({
  get: () => !!canvasDialog.value,
  set: open => { if (!open && !canvasDialogBusy.value) canvasDialog.value = undefined },
})

function openCanvasDialog(type: 'rename' | 'delete', board: CanvasSummary) {
  canvasName.value = board.name
  canvasDialogError.value = ''
  canvasDialog.value = { type, board }
}

function openCreateCanvasDialog(submit?: (name: string) => Promise<unknown>) {
  canvasName.value = ''
  canvasDialogError.value = ''
  canvasDialog.value = { type: 'create', submit }
}

async function confirmCanvasDialog() {
  const dialog = canvasDialog.value
  if (!dialog || canvasDialogBusy.value) return
  const nextName = canvasName.value.trim()
  if (dialog.type !== 'delete' && !nextName) { canvasDialogError.value = '请输入画布名称'; return }
  if (dialog.type === 'rename' && nextName === dialog.board.name) {
    canvasDialog.value = undefined
    return
  }
  if (dialog.type === 'create' && dialog.submit) {
    canvasDialog.value = undefined
    await dialog.submit(nextName)
    return
  }
  canvasDialogBusy.value = true
  canvasDialogError.value = ''
  try {
    if (dialog.type === 'create') await props.createCanvas?.(nextName)
    else if (dialog.type === 'rename') await props.renameCanvas?.(dialog.board.id, nextName)
    else await props.deleteCanvas?.(dialog.board.id)
    canvasDialog.value = undefined
  } catch (error) { canvasDialogError.value = error instanceof Error ? error.message : '操作失败，请重试' }
  finally { canvasDialogBusy.value = false }
}

defineExpose({ openCanvasDialog, openCreateCanvasDialog })
</script>

<template>
  <Dialog v-model:open="canvasDialogOpen">
    <DialogContent class="ai-elements canvas-dialog">
      <DialogHeader>
        <DialogTitle>{{ canvasDialog?.type === 'create' ? '新建画布' : canvasDialog?.type === 'rename' ? '重命名画布' : '删除画布' }}</DialogTitle>
        <DialogDescription v-if="canvasDialog?.type === 'delete'">确定删除画布「{{ canvasDialog.board.name }}」吗？已生成的素材仍会保留。</DialogDescription>
        <DialogDescription v-else>给这个画布取一个容易识别的名称。</DialogDescription>
      </DialogHeader>
      <Input v-if="canvasDialog?.type !== 'delete'" v-model="canvasName" :disabled="canvasDialogBusy" :maxlength="100" aria-label="画布名称" autofocus placeholder="例如：品牌海报方案" @keydown.enter.prevent="!$event.isComposing && confirmCanvasDialog()" />
      <p v-if="canvasDialogError" role="alert" class="task-error">{{ canvasDialogError }}</p>
      <DialogFooter>
        <Button variant="outline" :disabled="canvasDialogBusy" @click="canvasDialog = undefined">取消</Button>
        <Button :variant="canvasDialog?.type === 'delete' ? 'destructive' : 'default'" :disabled="canvasDialogBusy" @click="confirmCanvasDialog">
          {{ canvasDialogBusy ? '处理中…' : canvasDialog?.type === 'delete' ? '确认删除' : canvasDialog?.type === 'create' ? (canvasDialog.submit ? '创建并发送' : '创建') : '保存' }}
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>

<style scoped>
:global([data-slot="dialog-overlay"]:has(+ .canvas-dialog)) { z-index: 201; }
:global(.ai-elements.canvas-dialog) { z-index: 202; max-width: min(420px, calc(100vw - 32px)); overflow-wrap: anywhere; --ai-background: var(--color-gray-deep); }
:global(.canvas-dialog input) { min-height: 40px; color: var(--color-text); }
:global(.canvas-dialog input::selection) { background: var(--color-gray-pale); color: var(--color-white); }
:global(.canvas-dialog [data-variant="destructive"]) { color: var(--color-black); }
.task-error { color: var(--color-danger); font-size: 12px; margin-top: 4px; }
</style>
