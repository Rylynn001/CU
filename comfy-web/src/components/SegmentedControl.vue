<script setup lang="ts" generic="T extends string | number">
defineProps<{
  modelValue: string | number
  options: ReadonlyArray<{ value: T; label: string; width?: number; height?: number }>
  label: string
  disabled?: boolean
  variant?: 'prominent' | 'tabs'
  showRatioShapes?: boolean
}>()

function ratioShapeStyle(option: { width?: number; height?: number }) {
  const width = option.width || 4
  const height = option.height || 3
  const scale = Math.min(20 / width, 16 / height)
  return { width: `${width * scale}px`, height: `${height * scale}px` }
}

const emit = defineEmits<{
  'update:modelValue': [value: T]
}>()
</script>

<template>
  <div class="segmented-control" :class="[variant, { 'ratio-control': showRatioShapes }]" role="group" :aria-label="label">
    <button
      v-for="option in options"
      :key="option.value"
      type="button"
      :class="{ active: String(modelValue) === String(option.value), 'ratio-option': showRatioShapes }"
      :aria-pressed="String(modelValue) === String(option.value)"
      :disabled="disabled"
      @click="emit('update:modelValue', option.value)"
    >
      <span v-if="showRatioShapes" class="ratio-shape" :class="{ automatic: option.value === 'auto' }" :style="ratioShapeStyle(option)" aria-hidden="true" />
      {{ option.label }}
    </button>
  </div>
</template>

<style scoped>
.segmented-control {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(42px, 1fr));
  width: 100%;
  min-width: 0;
  gap: 3px;
  background: var(--color-gray-medium);
  border: 0;
  border-radius: var(--radius-sm);
  padding: 2px;
}

.segmented-control button {
  min-width: 0;
  padding: 5px 4px;
  background: none;
  border: 0;
  color: var(--color-muted);
  font-size: 12px;
  border-radius: 6px;
  line-height: 1.2;
  white-space: nowrap;
  cursor: pointer;
  transition: background 0.2s, color 0.2s;
}

.ratio-control { grid-template-columns: repeat(auto-fit, minmax(62px, 1fr)); }

.segmented-control button.ratio-option {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  min-height: 34px;
  color: var(--color-text-soft);
}

.ratio-shape {
  display: inline-block;
  box-sizing: border-box;
  flex-shrink: 0;
  border: 1px solid currentColor;
  border-radius: 2px;
}

.ratio-shape.automatic { border-style: dashed; }

.segmented-control:not(.tabs, .prominent, .ratio-control) button {
  white-space: normal;
  overflow-wrap: anywhere;
}

.segmented-control:not(.tabs, .prominent) button:is(:hover, :focus-visible):not(:disabled, .active) {
  background: var(--color-gray-pale);
  color: var(--color-text);
}

.segmented-control:not(.tabs, .prominent) button.active {
  background: var(--color-white);
  color: var(--color-black);
  font-weight: 600;
}

.segmented-control:is(.tabs, .prominent) button:hover:not(:disabled, .active) {
  background: var(--color-surface-soft);
  color: var(--color-text);
}

.segmented-control.prominent {
  width: min(320px, 100%);
  height: 40px;
  grid-template-columns: repeat(2, 1fr);
  border-radius: 22px;
  background: var(--color-track);
}

.prominent button {
  color: var(--color-white);
  border-radius: 20px;
  font-size: 14px;
  font-weight: 500;
}

.prominent button.active {
  background: var(--color-highlight);
  color: var(--color-bg);
}

.segmented-control.tabs {
  display: flex;
  padding: 0;
  overflow: auto;
  background: transparent;
  scrollbar-width: none;
}

.tabs button {
  flex: none;
  padding: 0 16px;
  height: 36px;
  font-size: 13px;
  border-radius: 20px;
  color: var(--color-text-soft);
}

.tabs button.active {
  color: var(--color-white);
  background: radial-gradient(ellipse 32px 38px at 100% 110%, var(--color-info), transparent), var(--color-raised);
}

.segmented-control button:disabled {
  cursor: not-allowed;
  opacity: 0.5;
}
</style>
