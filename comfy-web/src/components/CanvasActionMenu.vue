<script setup lang="ts">
import { ExternalLink, MoreVertical, Pencil, Trash2 } from '@lucide/vue'
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu'
import type { CanvasSummary } from '@/api/apiService'

defineProps<{ board: CanvasSummary; disabled?: boolean }>()
const emit = defineEmits<{ open: []; edit: [type: 'rename' | 'delete', board: CanvasSummary] }>()
</script>

<template>
  <DropdownMenu>
    <DropdownMenuTrigger as-child>
      <button type="button" class="canvas-menu-trigger" :disabled="disabled" :aria-label="`${board.name}的画布操作`" title="画布操作" @click.stop>
        <MoreVertical :size="16" />
      </button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end" class="ai-elements canvas-menu-content">
      <DropdownMenuItem @select="emit('open')"><ExternalLink :size="14" />打开</DropdownMenuItem>
      <DropdownMenuItem @select="emit('edit', 'rename', board)"><Pencil :size="14" />重命名</DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem variant="destructive" @select="emit('edit', 'delete', board)"><Trash2 :size="14" />删除</DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>
</template>

<style scoped>
.canvas-menu-trigger {
  display: grid;
  flex-shrink: 0;
  width: 28px;
  height: 28px;
  place-items: center;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--color-muted);
  cursor: pointer;
  transition: background .2s, color .2s;
}
.canvas-menu-trigger:is(:hover, :focus-visible, [aria-expanded="true"]):enabled { background: var(--color-raised); color: var(--color-text); }
.canvas-menu-trigger:disabled { opacity: .45; cursor: not-allowed; }
:global(.ai-elements.canvas-menu-content) {
  --ai-background: var(--color-gray-medium);
  min-width: 132px;
  z-index: 201;
}
:global(.canvas-menu-content [role="menuitem"][data-highlighted]) { background: var(--color-gray-pale); }
</style>
