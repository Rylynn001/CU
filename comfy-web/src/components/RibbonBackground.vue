<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from 'vue'
import { usePreferredReducedMotion } from '@vueuse/core'
import { ShaderMount, getShaderColorFromString } from '@paper-design/shaders'

const surface = ref<HTMLElement>()
const reducedMotion = usePreferredReducedMotion()
let shader: ShaderMount | undefined

// 使用 Inspira UI 演示页的参数，初始时间对应参考图中的丝带位置。
const speed = 0.85
const startFrame = 11920
const fragmentShader = `#version 300 es
precision highp float;
uniform mediump vec2 u_resolution;
uniform float u_time;
uniform vec4 u_colors[5];
out vec4 fragColor;

void main() {
  float pixel = 1.0 / u_resolution.y;
  float aspect = u_resolution.x / u_resolution.y;
  vec2 center = vec2(0.5 * aspect, 0.5);
  vec2 uv = gl_FragCoord.xy * pixel - vec2(0.25 * aspect, 0.0);
  float angle = radians(30.0);
  uv = mat2(cos(angle), -sin(angle), sin(angle), cos(angle)) * (uv - center) + center;

  float time = u_time * 0.25;
  vec4 color = vec4(0.0);
  for (int index = 0; index < 5; index++) {
    float i = float(index);
    float depth = (5.0 - i) / 5.0;
    float line = 0.5 + 0.3 * sin(3.0 * time + 2.0 * uv.x + 0.3 * i)
      * sin(2.0 * time + uv.x);
    float width = 1.4 * (0.14 + 0.12 * sin(1.5 * time + sin(0.5 * time) * 1.5 * uv.x + i)
      * sin(0.5 * time + 0.5 * uv.x));
    float spacing = 0.3 * sin(time + 2.0 * uv.x) * depth;
    float distanceToRibbon = abs(uv.y - line + spacing) - width * depth * 0.5;
    float shadowDrop = 20.0 / (abs(spacing) + 0.1);
    color.rgb *= 1.0 - 0.25 * exp(-shadowDrop * max(distanceToRibbon, 0.0));
    color = mix(u_colors[index], color, smoothstep(-pixel, pixel, distanceToRibbon));
  }
  fragColor = color;
}`

onMounted(() => {
  if (!surface.value) return
  const colors = ['#2563eb', '#06b6d4', '#14b8a6', '#f97316', '#fb7185']
  try {
    shader = new ShaderMount(surface.value, fragmentShader, {
      u_colors: colors.map(getShaderColorFromString),
    }, undefined, reducedMotion.value === 'reduce' ? 0 : speed, startFrame, 1, 1920 * 1080)
  } catch {
    // 不支持 WebGL 2 时保留登录页原有底色。
    surface.value.replaceChildren()
  }
})

watch(reducedMotion, value => shader?.setSpeed(value === 'reduce' ? 0 : speed))
onUnmounted(() => shader?.dispose())
</script>

<template>
  <div ref="surface" class="ribbon-background" aria-hidden="true" />
</template>

<style scoped>
.ribbon-background {
  position: absolute;
  inset: 0;
  z-index: -1;
  pointer-events: none;
}
.ribbon-background[data-paper-shader] {
  background: rgba(var(--color-black-rgb), 0.72);
}
</style>
