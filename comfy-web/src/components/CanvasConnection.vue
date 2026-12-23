<script setup lang="ts">
import { computed } from 'vue'
import { BaseEdge, getBezierPath, type EdgeProps } from '@vue-flow/core'

const props = defineProps<EdgeProps>()
const path = computed(() => getBezierPath({
  sourceX: props.sourceX, sourceY: props.sourceY,
  targetX: props.targetX, targetY: props.targetY,
  sourcePosition: props.sourcePosition, targetPosition: props.targetPosition,
  curvature: .5,
})[0])
const active = computed(() => props.selected || props.sourceNode?.selected || props.sourceNode?.dragging || props.targetNode?.selected || props.targetNode?.dragging)
</script>

<template>
  <BaseEdge :id="props.id" :path="path" :interaction-width="24" class="canvas-connection" :class="{ active }" />
  <g v-if="active" class="connection-light" aria-hidden="true">
    <!-- 每层周期均为 150，前置空段让亮部落在拖尾前方。 -->
    <path :d="path" pathLength="100" stroke="#00baff" stroke-width="5" stroke-opacity=".14" stroke-dasharray="40 110" />
    <path :d="path" pathLength="100" stroke="#00baff" stroke-width="3" stroke-opacity=".5" stroke-dasharray="0 4 32 114" />
    <path :d="path" pathLength="100" stroke="#22caff" stroke-width="2" stroke-dasharray="0 7 26 117" />
    <path :d="path" pathLength="100" stroke="#83f5ec" stroke-width="1.5" stroke-dasharray="0 18 12 120" />
  </g>
</template>

<style scoped>
:global(.vue-flow__edge-path.canvas-connection) { stroke: #5a5a5a; stroke-width: 1; vector-effect: non-scaling-stroke; transition: stroke 180ms ease; }
:global(.vue-flow__edge-path.canvas-connection.active) { stroke: #009ed0; }
.connection-light { pointer-events: none; fill: none; animation: connection-flow 2.4s linear infinite; }
.connection-light path { vector-effect: non-scaling-stroke; }
@keyframes connection-flow {
  from { stroke-dashoffset: 40; }
  to { stroke-dashoffset: -110; }
}
@media (prefers-reduced-motion: reduce) {
  :global(.vue-flow__edge-path.canvas-connection) { transition: none; }
  .connection-light { display: none; }
}
</style>

