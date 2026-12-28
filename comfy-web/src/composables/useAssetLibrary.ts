import { computed, reactive, ref } from 'vue'
import { useIntersectionObserver } from '@vueuse/core'
import { ElMessage } from 'element-plus'
import { authFetch, favoriteAsset } from '../api/apiService'
import { cacheAssetFavoriteTags, setAssetFavoriteTag, type FavoriteTag } from './useAssetFavorites'

export interface Asset {
  id: number
  location: string
  asset_type?: string
  tag?: number
}

export const savingFavorites = reactive(new Set<number>())
export const favoriteChange = ref(0)

export async function saveFavorite(id: number, tag: FavoriteTag) {
  if (savingFavorites.has(id)) return false
  savingFavorites.add(id)
  try {
    await favoriteAsset(id, tag)
    setAssetFavoriteTag(id, tag)
    favoriteChange.value++
    ElMessage.success(tag === 0 ? '已取消收藏' : '已收藏')
    return true
  } catch {
    ElMessage.error('操作失败')
    return false
  } finally {
    savingFavorites.delete(id)
  }
}

export function useAssetLibrary() {
  const assets = ref<Asset[]>([])
  const search = ref('')
  const loading = ref(false)
  const loadingMore = ref(false)
  const activeFilter = ref<'all' | 'picture' | 'video'>('all')
  // 收藏颜色筛选：0=不筛选，1=红，2=黄，3=绿，4=蓝
  const favoriteTag = ref<0 | 1 | 2 | 3 | 4>(1)
  const currentPage = ref(1)
  const total = ref(0)
  const PAGE_SIZE = 30
  const hasMore = computed(() => assets.value.length < total.value)
  let requestId = 0

  async function loadAssets(page = 1) {
    const id = ++requestId
    loading.value = page === 1
    loadingMore.value = page > 1
    try {
      const params = new URLSearchParams({ page: String(page), page_size: String(PAGE_SIZE) })
      if (activeFilter.value !== 'all') params.set('asset_type', activeFilter.value)
      if (search.value) params.set('search', search.value)
      if (favoriteTag.value) params.set('tag', String(favoriteTag.value))
      const res = await authFetch(`/api/api-proxy/user/assets?${params}`)
      if (!res.ok) throw new Error('加载资产失败')
      const data = await res.json()
      // 快速切换颜色时，旧请求不能覆盖新筛选结果。
      if (id !== requestId) return
      cacheAssetFavoriteTags(data.assets)
      assets.value = page === 1 ? data.assets : [...assets.value, ...data.assets]
      total.value = data.total
      currentPage.value = page
    } catch {
      if (id !== requestId) return
      if (page === 1) { assets.value = []; total.value = 0 }
      ElMessage.error('加载资产失败')
    } finally {
      if (id === requestId) loading.value = loadingMore.value = false
    }
  }

  function loadMore() {
    if (!loading.value && !loadingMore.value && hasMore.value) return loadAssets(currentPage.value + 1)
  }

  const loadTrigger = ref<HTMLElement>()
  useIntersectionObserver(loadTrigger, ([entry]) => {
    if (entry?.isIntersecting) void loadMore()
  })

  function setFilter(filter: 'all' | 'picture' | 'video') {
    activeFilter.value = filter
    return loadAssets()
  }

  function setFavoriteTag(tag: 0 | 1 | 2 | 3 | 4) {
    favoriteTag.value = favoriteTag.value === tag ? 0 : tag
    return loadAssets()
  }

  async function setFavorite(asset: Asset, tag: FavoriteTag) {
    if (!await saveFavorite(asset.id, tag)) return
    asset.tag = tag
    if (favoriteTag.value && tag !== favoriteTag.value) await loadAssets()
  }

  return { assets, search, loading, loadingMore, activeFilter, favoriteTag, total, hasMore,
    loadAssets, loadMore, loadTrigger, setFilter, setFavoriteTag, setFavorite }
}
