<script setup lang="ts">
import { ref, watch } from 'vue'
import { useMediaQuery } from '@vueuse/core'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { PanelLeft, Sparkle, Compass, Frame, FolderClosed, Image, Video, Clapperboard,
  Activity, LogOut, PanelsTopLeft, Pencil, Plus, Trash2 } from '@lucide/vue'
import { getCurrentUserName } from '../utils/user'
import { deleteCanvas, renameCanvas, type CanvasSummary } from '../api/apiService'
import { forgetCanvasTasks } from '../services/canvasTaskMonitor'

defineProps<{ recent: CanvasSummary[] }>()
const emit = defineEmits<{ 'boards-changed': [] }>()
const updating = ref(false)
const compact = defineModel<boolean>('compact', { required: true })
const narrow = useMediaQuery('(max-width: 1100px)')
watch(narrow, value => { compact.value = value }, { immediate: true })
const router = useRouter()
const route = useRoute()
const currentUserName = getCurrentUserName() || '个人空间'

const groups = [
  [
    { path: '/', icon: Sparkle, label: '创作' },
    { path: '/#inspiration', icon: Compass, label: '探索' },
    { path: '/canvas', icon: Frame, label: '画布' },
    { path: '/assets', icon: FolderClosed, label: '我的资产' },
  ],
  [
    { path: '/image', icon: Image, label: '图片生成' },
    { path: '/video', icon: Video, label: '视频生成' },
    { path: '/drama', icon: Clapperboard, label: '导演台' },
    { path: '/node-panel', icon: PanelsTopLeft, label: '节点面板' },
  ],
  [
    { path: '/gecko', icon: Activity, label: 'Gecko' },
  ],
]

function isActive(path: string) {
  if (route.path === '/') return path === '/' + route.hash
  return route.path === path || route.path.startsWith(path + '/')
}

function closeMobileNav() {
  if (window.matchMedia('(max-width: 760px)').matches) compact.value = true
}

async function editBoard(board: CanvasSummary, action: 'rename' | 'delete') {
  if (updating.value) return
  updating.value = true
  try {
    if (action === 'delete') {
      await ElMessageBox.confirm(`确定删除画布「${board.name}」吗？已生成的素材仍会保留。`, '删除画布', {
        confirmButtonText: '确认删除', cancelButtonText: '取消', type: 'warning', autofocus: false,
        customClass: 'board-dialog', confirmButtonClass: 'board-delete',
      })
      await deleteCanvas(board.id)
      forgetCanvasTasks(board.id)
    } else {
      const { value } = await ElMessageBox.prompt('画布名称', '重命名画布', {
        confirmButtonText: '保存', cancelButtonText: '取消', inputValue: board.name,
        inputValidator: value => (value?.trim() && value.length <= 100) || '请输入 1 至 100 个字符的画布名称',
        customClass: 'board-dialog',
      })
      if (value.trim() === board.name) return
      await renameCanvas(board.id, value.trim())
    }
    emit('boards-changed')
  } catch (error) {
    if (error instanceof Error) ElMessage.error(error.message)
  } finally { updating.value = false }
}

async function handleLogout() {
  try {
    await ElMessageBox.confirm('退出后，需要重新登录才能继续使用。', '退出登录', {
      confirmButtonText: '退出登录',
      cancelButtonText: '继续使用',
      confirmButtonClass: 'logout-confirm-button',
      cancelButtonClass: 'logout-cancel-button',
      customClass: 'logout-confirm',
      type: 'warning',
      showClose: false,
      closeOnClickModal: false,
      autofocus: false,
    })

    localStorage.removeItem('token')
    localStorage.removeItem('user')
    router.push('/login')
  } catch {
    // 用户取消
  }
}
</script>

<template>
  <button v-if="!compact" class="nav-overlay" aria-label="收起导航" @click="compact = true" />
  <nav class="side-nav" :class="{ collapsed: compact }" aria-label="主导航">
    <div class="brand">
      <RouterLink v-if="!compact" to="/" aria-label="若晴首页" @click="closeMobileNav">
        <img class="brand-logo" src="/logo.svg" alt="若晴AI" />
      </RouterLink>
      <button :aria-expanded="!compact" :title="compact ? '展开导航' : '收起导航'" @click="compact = !compact">
        <PanelLeft :size="16" />
      </button>
    </div>
    <RouterLink to="/assets" class="item account" :title="currentUserName" @click="closeMobileNav">
      <span class="avatar">{{ currentUserName.slice(0, 1) }}</span>
      <span v-if="!compact">{{ currentUserName }}</span>
    </RouterLink>
    <div class="nav-scroll" @click="closeMobileNav">
      <div v-for="group in groups" :key="group[0]!.path" class="group-links">
        <RouterLink v-for="item in group" :key="item.path" :to="item.path" class="item"
          :class="{ selected: isActive(item.path) }" :title="item.label">
          <component :is="item.icon" :size="18" :fill="item.path === '/' ? 'currentColor' : 'none'" />
          <span v-if="!compact">{{ item.label }}</span>
        </RouterLink>
      </div>
      <section v-if="!compact" aria-label="最近画布">
        <div class="section-title">最近画布<RouterLink to="/canvas?all=1">全部</RouterLink></div>
        <div v-for="board in recent" :key="board.id" class="board-row">
          <RouterLink class="item" :title="board.name" :to="{ path: '/canvas', query: { id: board.id } }">
            <Frame :size="16" /><span>{{ board.name }}</span>
          </RouterLink>
          <button title="重命名画布" :aria-label="`重命名画布「${board.name}」`" :disabled="updating" @click.stop="editBoard(board, 'rename')"><Pencil :size="14" /></button>
          <button title="删除画布" :aria-label="`删除画布「${board.name}」`" :disabled="updating" @click.stop="editBoard(board, 'delete')"><Trash2 :size="14" /></button>
        </div>
        <RouterLink to="/canvas?create=1" class="item"><Plus :size="16" />新建画布</RouterLink>
      </section>
    </div>
    <button class="item logout" title="退出登录" @click="handleLogout">
      <LogOut :size="17" /><span v-if="!compact">退出登录</span>
    </button>
  </nav>
</template>

<style scoped>
.side-nav {
  position: fixed;
  inset: 0 auto 0 0;
  width: var(--nav-width);
  z-index: 100;
  background: var(--color-nav);
  padding: 0 12px 14px;
  display: flex;
  flex-direction: column;
  font-size: 14px;
  transition: width 240ms cubic-bezier(0.2, 0, 0, 1), padding 240ms cubic-bezier(0.2, 0, 0, 1);
}
.brand, .item, .brand button, .avatar {
  display: flex;
  align-items: center;
}
.brand { justify-content: space-between; min-height: 70px; padding-left: 7px; }
.brand > a { display: inline-flex; align-items: center; color: var(--color-white); }
.brand-logo { width: 124px; height: auto; display: block; }
.brand button { justify-content: center; width: 30px; height: 32px; color: var(--color-muted); }
.nav-scroll { overflow-y: auto; scrollbar-width: thin; flex: 1; }
.group-links, section { display: grid; gap: 4px; padding: 10px 0; border-top: 1px solid var(--color-surface-soft); }
.group-links:first-child { padding-top: 6px; border: 0; }
.item {
  height: 32px;
  width: 100%;
  gap: 11px;
  padding: 0 11px;
  border-radius: var(--radius-sm);
  color: var(--color-text);
  text-decoration: none;
  min-width: 0;
  transition: padding 240ms cubic-bezier(0.2, 0, 0, 1), gap 240ms cubic-bezier(0.2, 0, 0, 1), background-color 160ms ease, color 160ms ease;
}
.item svg, .avatar, .account { flex-shrink: 0; }
.item span { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
button { cursor: pointer; border: 0; background: transparent; border-radius: var(--radius-sm); }
.item:hover, .brand button:hover { background: var(--color-raised); color: var(--color-white); }
.item.selected { background: var(--color-selected); font-weight: 600; }
.account { border: 1px solid var(--color-border); padding-inline: 9px; }
.avatar { width: 20px; height: 20px; justify-content: center; border-radius: 5px; background: #9067ed; font-size: 12px; }
.section-title, .logout { color: var(--color-muted); font-size: 13px; }
.section-title, .board-row { display: flex; align-items: center; min-width: 0; }
.section-title { justify-content: space-between; margin: 0 4px 4px 10px; }
.section-title a, .board-row button { padding: 7px; color: var(--color-muted); border-radius: var(--radius-sm); }
.section-title a:hover, .board-row button:hover { background: var(--color-raised); color: var(--color-text); }
.board-row button:last-child:hover { color: var(--color-danger); }
.board-row button:disabled { opacity: .45; cursor: not-allowed; }
.board-row .item { flex: 1; padding-right: 4px; }
:global(.board-dialog.el-message-box) { background: var(--color-gray-deep); border-color: var(--color-border); overflow-wrap: anywhere; }
:global(.board-dialog .el-button--primary) { color: var(--color-black); }
:global(.board-dialog .board-delete) { background: var(--color-danger); border-color: var(--color-danger); }
:global(.board-dialog .board-delete:hover) { opacity: .86; }
section .item { font-size: 13px; }
.collapsed { padding-inline: 7px; }
.collapsed .brand, .collapsed .item { justify-content: center; padding: 0; }
.nav-overlay { display: none; }
@media (prefers-reduced-motion: reduce) {
  .side-nav, .item { transition: none; }
}
@media (max-width: 760px) {
  .nav-overlay { display: block; position: fixed; inset: 0; background: rgba(var(--color-black-rgb), .55); z-index: 99; }
  .brand { min-height: 54px; }
}
</style>
