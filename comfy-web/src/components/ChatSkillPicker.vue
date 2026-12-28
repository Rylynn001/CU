<script setup lang="ts">
import { computed, watch } from 'vue'
import { WandSparkles, X } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem } from '@/components/ui/dropdown-menu'
import type { ChatSkill } from '@/api/workflow'

const props = defineProps<{ modelValue: string; skills: ChatSkill[]; loading?: boolean; error?: string; disabled?: boolean; showLabel?: boolean; showIcon?: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [string]; refresh: [] }>()
const selectedSkill = computed(() => props.skills.find(skill => skill.id === props.modelValue))
const open = defineModel<boolean>('open', { default: false })
watch(open, value => { if (value) emit('refresh') })
</script>

<template>
  <div class="ai-elements skill-picker">
    <DropdownMenu v-model:open="open">
      <DropdownMenuTrigger as-child>
        <Button type="button" variant="ghost" size="sm" class="skill-trigger" :disabled="disabled" aria-label="选择技能" :title="selectedSkill ? `当前技能：${selectedSkill.name}` : '选择本轮对话使用的技能'" @pointerdown.stop @mousedown.stop @click.stop>
          <WandSparkles v-if="!showLabel || showIcon" :size="14" />
          <span v-if="showLabel">{{ selectedSkill?.name || '技能' }}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent class="ai-elements composer-menu skill-menu" align="end">
        <DropdownMenuRadioGroup :model-value="modelValue" @update:model-value="emit('update:modelValue', $event)">
          <DropdownMenuRadioItem value="">不指定技能</DropdownMenuRadioItem>
          <DropdownMenuRadioItem v-for="skill in skills" :key="skill.id" :value="skill.id" :title="skill.description">{{ skill.name }}</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
        <p v-if="error" role="alert" class="skill-status">{{ error }}</p>
        <p v-else-if="!skills.length" class="skill-status" role="status">{{ loading ? '正在加载技能…' : '暂无可用技能' }}</p>
      </DropdownMenuContent>
    </DropdownMenu>
    <Button v-if="modelValue" type="button" variant="ghost" size="icon-xs" :disabled="disabled" aria-label="取消所选技能" title="取消所选技能" @pointerdown.stop @mousedown.stop @click.stop="emit('update:modelValue', '')"><X :size="12" /></Button>
  </div>
</template>

<style scoped>
.skill-picker { display: inline-flex; align-items: center; min-width: 0; max-width: min(150px, 40vw); flex-shrink: 1; }
.skill-trigger { min-width: 0; max-width: 125px; flex-shrink: 1; color: var(--color-muted); }
.skill-trigger span { display: block; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
:global(.ai-elements.skill-menu) {
  max-height: 320px;
  overflow-y: auto;
}
.skill-status { padding: 8px; color: var(--color-muted); font-size: 12px; }
</style>
