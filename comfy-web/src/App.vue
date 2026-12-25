<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import SideNav from './components/SideNav.vue'
import { listCanvases, type CanvasSummary } from './api/apiService'
import { startCanvasTaskMonitor, stopCanvasTaskMonitor } from './services/canvasTaskMonitor'

const route = useRoute()
const hideSideNav = computed(() => route.path === '/login' || (route.path === '/canvas' && !!route.query.id))
const compact = ref(false)
const recent = ref<CanvasSummary[]>([])

async function refreshRecent() {
  if (!localStorage.getItem('token')) return
  const boards = await listCanvases().catch(() => [])
  if (!hideSideNav.value) recent.value = boards.sort((a, b) => b.updated_at - a.updated_at).slice(0, 5)
}

watch(() => route.path, path => {
  if (path === '/login' || !localStorage.getItem('token')) {
    stopCanvasTaskMonitor()
    recent.value = []
    return
  }
  startCanvasTaskMonitor()
}, { immediate: true })
onBeforeUnmount(stopCanvasTaskMonitor)
</script>

<template>
  <div class="workspace-shell" :class="{ compact, standalone: hideSideNav }">
    <SideNav v-if="!hideSideNav" v-model:compact="compact" :recent="recent" @vue:mounted="refreshRecent" @boards-changed="refreshRecent" />
    <div class="main-content">
      <RouterView v-slot="{ Component, route }">
        <KeepAlive :include="['TextToImage', 'TextToVideo']">
          <component :is="Component" :key="route.name" v-bind="route.name === 'Home' ? { recent } : {}" />
        </KeepAlive>
      </RouterView>
    </div>
  </div>
</template>

<style>
.workspace-shell { --nav-width: clamp(200px, 12.5vw, 240px); }
.workspace-shell.compact { --nav-width: 64px; }
.workspace-shell.standalone { --nav-width: 0px; }
.workspace-shell > .main-content {
  position: relative;
  min-height: 100vh;
  margin-left: var(--nav-width);
  transition: margin-left 240ms cubic-bezier(0.2, 0, 0, 1);
}

@media (prefers-reduced-motion: reduce) {
  .workspace-shell > .main-content { transition: none; }
}

@media (max-width: 760px) {
  .workspace-shell:not(.standalone) > .main-content { margin-left: 52px; }
  .workspace-shell.compact:not(.standalone) { --nav-width: 52px; }
}
</style>
