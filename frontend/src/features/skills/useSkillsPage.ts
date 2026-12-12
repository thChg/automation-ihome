import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import {
  seoApi,
  skillsApi,
  type AiSkillRecord,
  type AiSkillScope,
  type AiSkillTaskBinding,
  type AiSkillTaskType,
  type BulkImportSkillsPayload,
  type BulkImportSkillsResponse,
  type CreateSkillPayload,
  type PreviewSkillsResponse,
  type SeoSite,
  type UpdateSkillPayload,
  type UpdateTaskOrderItem,
} from '../../api'
import { extractApiError } from '../../lib/utils'
import { estimateClientSkillTokens, TASK_TYPE_LABELS } from './skill-helpers'

export type SkillsPageTab = 'library' | 'bundles'
export type SkillScopeFilter = 'ALL' | AiSkillScope
export type SkillTaskFilter = 'ALL' | AiSkillTaskType

export const SKILL_SOFT_TOKEN_WARNING = 6_000
export const SKILL_HARD_CHAR_LIMIT = 80_000
export const MAX_SKILL_FILE_BYTES = 100 * 1024
export const MAX_IMPORT_FILES = 50

export const SKILL_TASK_OPTIONS: ReadonlyArray<{
  value: AiSkillTaskType
  label: string
  tabLabel: string
  description: string
  comingSoon?: boolean
}> = [
  {
    value: 'SEO_ARTICLE_WRITING',
    label: TASK_TYPE_LABELS.SEO_ARTICLE_WRITING,
    tabLabel: 'Viết bài SEO',
    description: 'Áp dụng cho luồng viết bài SEO trực tiếp và Job Google Sheets.',
  },
  {
    value: 'SEO_AUDIT_OPTIMIZE',
    label: TASK_TYPE_LABELS.SEO_AUDIT_OPTIMIZE,
    tabLabel: 'Đánh giá & sửa bài',
    description: 'Áp dụng cho luồng phân tích GSC và đề xuất tối ưu SEO bài viết.',
  },
  {
    value: 'WOOCOMMERCE_PRODUCT_WRITING',
    label: TASK_TYPE_LABELS.WOOCOMMERCE_PRODUCT_WRITING,
    tabLabel: 'Viết sản phẩm WooCommerce',
    description: 'Áp dụng cho luồng tạo nội dung mô tả, thông số kỹ thuật và SEO sản phẩm WooCommerce.',
  },
  {
    value: 'COMPETITOR_RESEARCH',
    label: TASK_TYPE_LABELS.COMPETITOR_RESEARCH,
    tabLabel: 'Nghiên cứu đối thủ',
    description: 'Ngăn chờ chuẩn bị tri thức cho luồng Nghiên cứu đối thủ ở Đợt 2.',
    comingSoon: true,
  },
]

export interface CreateSkillDefaults {
  scope?: AiSkillScope
  taskType?: AiSkillTaskType
  siteId?: number | null
}

export interface BundleStats {
  activeSkillCount: number
  totalSkillCount: number
  totalChars: number
  estimatedTokens: number
  exceedsSoftWarning: boolean
  exceedsHardLimit: boolean
}

export function getSkillTaskBinding(
  skill: AiSkillRecord,
  taskType: AiSkillTaskType,
): AiSkillTaskBinding | undefined {
  return skill.taskBindings.find((binding) => binding.taskType === taskType)
}

function sortByTaskOrder(skills: AiSkillRecord[], taskType: AiSkillTaskType): AiSkillRecord[] {
  return [...skills].sort((a, b) => {
    const orderA = getSkillTaskBinding(a, taskType)?.sortOrder ?? 100
    const orderB = getSkillTaskBinding(b, taskType)?.sortOrder ?? 100
    if (orderA !== orderB) return orderA - orderB
    return a.id - b.id
  })
}

function pickDefaultSiteId(sites: SeoSite[]): number | null {
  const activeSites = sites.filter((site) => site.status === 'ACTIVE')
  if (activeSites.length === 0) return null
  const defaultSite = activeSites.find((site) => site.isDefault)
  return defaultSite ? defaultSite.id : activeSites[0].id
}

export function useSkillsPage() {
  const [sites, setSites] = useState<SeoSite[]>([])
  const [skills, setSkills] = useState<AiSkillRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [busyAction, setBusyAction] = useState<string | null>(null)

  const [activeTab, setActiveTab] = useState<SkillsPageTab>('library')

  // Tab 1 filters
  const [searchQuery, setSearchQuery] = useState('')
  const [scopeFilter, setScopeFilter] = useState<SkillScopeFilter>('ALL')
  const [siteFilter, setSiteFilter] = useState<string>('ALL')
  const [taskFilter, setTaskFilter] = useState<SkillTaskFilter>('ALL')

  // Tab 2 bundle selection
  const [bundleSiteId, setBundleSiteId] = useState<number | null>(null)
  const [bundleTaskType, setBundleTaskType] = useState<AiSkillTaskType>('SEO_ARTICLE_WRITING')

  // Modals & Drawers
  const [editorOpen, setEditorOpen] = useState(false)
  const [editingSkill, setEditingSkill] = useState<AiSkillRecord | null>(null)
  const [createDefaults, setCreateDefaults] = useState<CreateSkillDefaults | null>(null)
  const [importOpen, setImportOpen] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<AiSkillRecord | null>(null)

  // Prompt preview drawer
  const [previewOpen, setPreviewOpen] = useState(false)
  const [previewLoading, setPreviewLoading] = useState(false)
  const [previewData, setPreviewData] = useState<PreviewSkillsResponse | null>(null)
  const [previewError, setPreviewError] = useState('')

  const mountedRef = useRef(true)
  const requestSeqRef = useRef(0)
  const previewSeqRef = useRef(0)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    let active = true
    const seq = ++requestSeqRef.current

    async function loadInitial() {
      try {
        const [sitesRes, skillsRes] = await Promise.all([seoApi.listSites(), skillsApi.list()])
        if (!active || requestSeqRef.current !== seq) return
        setSites(sitesRes.data)
        setSkills(skillsRes.data)
        setBundleSiteId((current) => {
          if (current !== null && sitesRes.data.some((s) => s.id === current && s.status === 'ACTIVE')) {
            return current
          }
          return pickDefaultSiteId(sitesRes.data)
        })
      } catch (err) {
        if (active && requestSeqRef.current === seq) {
          toast.error(extractApiError(err, 'Không thể tải dữ liệu Thư viện Skill'))
        }
      } finally {
        if (active && requestSeqRef.current === seq) {
          setLoading(false)
        }
      }
    }

    void loadInitial()
    return () => {
      active = false
    }
  }, [])

  const activeSites = useMemo(
    () => sites.filter((site) => site.status === 'ACTIVE'),
    [sites],
  )

  const siteMap = useMemo(() => {
    const map = new Map<number, SeoSite>()
    for (const site of sites) {
      map.set(site.id, site)
    }
    return map
  }, [sites])

  const selectedBundleSite = useMemo(
    () => (bundleSiteId !== null ? (siteMap.get(bundleSiteId) ?? null) : null),
    [bundleSiteId, siteMap],
  )

  const refreshAll = useCallback(async () => {
    const seq = ++requestSeqRef.current
    setRefreshing(true)
    try {
      const [sitesRes, skillsRes] = await Promise.all([seoApi.listSites(), skillsApi.list()])
      if (!mountedRef.current || requestSeqRef.current !== seq) return
      setSites(sitesRes.data)
      setSkills(skillsRes.data)
      setBundleSiteId((current) => {
        if (current !== null && sitesRes.data.some((s) => s.id === current && s.status === 'ACTIVE')) {
          return current
        }
        return pickDefaultSiteId(sitesRes.data)
      })
    } catch (err) {
      if (mountedRef.current && requestSeqRef.current === seq) {
        toast.error(extractApiError(err, 'Không thể làm mới danh sách Skill'))
      }
    } finally {
      if (mountedRef.current && requestSeqRef.current === seq) {
        setRefreshing(false)
      }
    }
  }, [])

  const reloadSkillsOnly = useCallback(async () => {
    const seq = ++requestSeqRef.current
    const res = await skillsApi.list()
    if (mountedRef.current && requestSeqRef.current === seq) {
      setSkills(res.data)
    }
  }, [])

  const handleScopeFilterChange = useCallback((nextScope: SkillScopeFilter) => {
    setScopeFilter(nextScope)
    if (nextScope === 'GLOBAL') {
      setSiteFilter('ALL')
    }
  }, [])

  const resetLibraryFilters = useCallback(() => {
    setSearchQuery('')
    setScopeFilter('ALL')
    setSiteFilter('ALL')
    setTaskFilter('ALL')
  }, [])

  const hasActiveFilters =
    searchQuery.trim() !== '' || scopeFilter !== 'ALL' || siteFilter !== 'ALL' || taskFilter !== 'ALL'

  const filteredSkills = useMemo(() => {
    const normalizedQuery = searchQuery.trim().toLowerCase()
    return skills.filter((skill) => {
      if (scopeFilter === 'GLOBAL' && skill.scope !== 'GLOBAL') return false
      if (scopeFilter === 'SITE' && skill.scope !== 'SITE') return false

      if (siteFilter !== 'ALL') {
        const numericSiteId = Number(siteFilter)
        if (skill.scope !== 'SITE' || skill.siteId !== numericSiteId) return false
      }

      if (taskFilter !== 'ALL') {
        const hasTask = skill.taskBindings.some((binding) => binding.taskType === taskFilter)
        if (!hasTask) return false
      }

      if (normalizedQuery) {
        const siteName = skill.siteId !== null ? (siteMap.get(skill.siteId)?.name ?? '') : ''
        const haystack = `${skill.name} ${skill.slug} ${skill.description} ${skill.sourceFilename ?? ''} ${siteName}`.toLowerCase()
        if (!haystack.includes(normalizedQuery)) return false
      }

      return true
    })
  }, [skills, scopeFilter, siteFilter, taskFilter, searchQuery, siteMap])

  const librarySummary = useMemo(() => {
    let activeCount = 0
    let globalCount = 0
    let siteCount = 0
    for (const skill of skills) {
      if (skill.isActive) activeCount += 1
      if (skill.scope === 'GLOBAL') globalCount += 1
      else siteCount += 1
    }
    return {
      total: skills.length,
      activeCount,
      globalCount,
      siteCount,
    }
  }, [skills])

  const globalBundleSkills = useMemo(() => {
    const matching = skills.filter(
      (skill) => skill.scope === 'GLOBAL' && getSkillTaskBinding(skill, bundleTaskType) !== undefined,
    )
    return sortByTaskOrder(matching, bundleTaskType)
  }, [skills, bundleTaskType])

  const siteBundleSkills = useMemo(() => {
    if (bundleSiteId === null) return []
    const matching = skills.filter(
      (skill) =>
        skill.scope === 'SITE' &&
        skill.siteId === bundleSiteId &&
        getSkillTaskBinding(skill, bundleTaskType) !== undefined,
    )
    return sortByTaskOrder(matching, bundleTaskType)
  }, [skills, bundleSiteId, bundleTaskType])

  const bundleStats = useMemo<BundleStats>(() => {
    const combined = [...globalBundleSkills, ...siteBundleSkills]
    const activeSkills = combined.filter((skill) => {
      if (!skill.isActive) return false
      const binding = getSkillTaskBinding(skill, bundleTaskType)
      return Boolean(binding?.isEnabled)
    })
    const totalChars = activeSkills.reduce((sum, skill) => sum + skill.contentChars, 0)
    const estimatedTokens = estimateClientSkillTokens(totalChars)
    return {
      activeSkillCount: activeSkills.length,
      totalSkillCount: combined.length,
      totalChars,
      estimatedTokens,
      exceedsSoftWarning: estimatedTokens > SKILL_SOFT_TOKEN_WARNING,
      exceedsHardLimit: totalChars > SKILL_HARD_CHAR_LIMIT,
    }
  }, [globalBundleSkills, siteBundleSkills, bundleTaskType])

  const taskActiveCounts = useMemo(() => {
    const counts: Record<AiSkillTaskType, number> = {
      SEO_ARTICLE_WRITING: 0,
      SEO_AUDIT_OPTIMIZE: 0,
      COMPETITOR_RESEARCH: 0,
      WOOCOMMERCE_PRODUCT_WRITING: 0,
    }
    for (const skill of skills) {
      if (!skill.isActive) continue
      const appliesToSite =
        skill.scope === 'GLOBAL' || (bundleSiteId !== null && skill.scope === 'SITE' && skill.siteId === bundleSiteId)
      if (!appliesToSite) continue
      for (const binding of skill.taskBindings) {
        if (binding.isEnabled) {
          counts[binding.taskType] += 1
        }
      }
    }
    return counts
  }, [skills, bundleSiteId])

  const openCreateSkill = useCallback((defaults?: CreateSkillDefaults) => {
    setEditingSkill(null)
    setCreateDefaults(defaults ?? null)
    setEditorOpen(true)
  }, [])

  const openEditSkill = useCallback((skill: AiSkillRecord) => {
    setCreateDefaults(null)
    setEditingSkill(skill)
    setEditorOpen(true)
  }, [])

  const saveSkill = useCallback(
    async (payload: CreateSkillPayload | UpdateSkillPayload, skillId?: number): Promise<boolean> => {
      setBusyAction(skillId ? `save-${skillId}` : 'create')
      try {
        if (skillId) {
          await skillsApi.update(skillId, payload as UpdateSkillPayload)
          toast.success('Đã cập nhật Skill thành công')
        } else {
          await skillsApi.create(payload as CreateSkillPayload)
          toast.success('Đã tạo Skill mới thành công')
        }
        await reloadSkillsOnly()
        if (mountedRef.current) {
          setEditorOpen(false)
          setEditingSkill(null)
        }
        return true
      } catch (err) {
        toast.error(extractApiError(err, skillId ? 'Không thể cập nhật Skill' : 'Không thể tạo Skill mới'))
        return false
      } finally {
        if (mountedRef.current) {
          setBusyAction(null)
        }
      }
    },
    [reloadSkillsOnly],
  )

  const toggleSkillActive = useCallback(async (skill: AiSkillRecord, nextActive: boolean) => {
    setBusyAction(`toggle-active-${skill.id}`)
    try {
      const res = await skillsApi.update(skill.id, { isActive: nextActive })
      if (mountedRef.current) {
        setSkills((current) => current.map((item) => (item.id === skill.id ? res.data : item)))
      }
      toast.success(
        nextActive ? `Đã kích hoạt Skill "${skill.name}"` : `Đã tạm tắt Skill "${skill.name}"`,
      )
    } catch (err) {
      toast.error(extractApiError(err, 'Không thể đổi trạng thái hoạt động của Skill'))
    } finally {
      if (mountedRef.current) {
        setBusyAction(null)
      }
    }
  }, [])

  const confirmDeleteSkill = useCallback(async () => {
    if (!deleteTarget) return
    const target = deleteTarget
    setBusyAction(`delete-${target.id}`)
    try {
      await skillsApi.remove(target.id)
      if (mountedRef.current) {
        setSkills((current) => current.filter((item) => item.id !== target.id))
        setDeleteTarget(null)
      }
      toast.success(`Đã xóa Skill "${target.name}"`)
    } catch (err) {
      toast.error(extractApiError(err, `Không thể xóa Skill "${target.name}"`))
    } finally {
      if (mountedRef.current) {
        setBusyAction(null)
      }
    }
  }, [deleteTarget])

  const bulkImportSkills = useCallback(
    async (payload: BulkImportSkillsPayload): Promise<BulkImportSkillsResponse | null> => {
      setBusyAction('bulk-import')
      try {
        const res = await skillsApi.bulkImport(payload)
        await reloadSkillsOnly()
        const { createdCount, updatedCount, skippedCount } = res.data.summary
        const parts: string[] = []
        if (createdCount > 0) parts.push(`${createdCount} tạo mới`)
        if (updatedCount > 0) parts.push(`${updatedCount} cập nhật đè`)
        if (skippedCount > 0) parts.push(`${skippedCount} bỏ qua`)
        toast.success(`Đã nạp xong: ${parts.join(', ') || 'không có thay đổi'}`)
        if (mountedRef.current) {
          setImportOpen(false)
        }
        return res.data
      } catch (err) {
        toast.error(extractApiError(err, 'Không thể nhập file Markdown'))
        return null
      } finally {
        if (mountedRef.current) {
          setBusyAction(null)
        }
      }
    },
    [reloadSkillsOnly],
  )

  const persistTaskBlockOrder = useCallback(
    async (scope: AiSkillScope, orderedSkills: AiSkillRecord[], enabledOverrides?: Map<number, boolean>) => {
      if (scope === 'SITE' && bundleSiteId === null) return

      const items: UpdateTaskOrderItem[] = orderedSkills.map((skill, index) => {
        const currentEnabled = getSkillTaskBinding(skill, bundleTaskType)?.isEnabled ?? true
        const isEnabled = enabledOverrides?.has(skill.id) ? Boolean(enabledOverrides.get(skill.id)) : currentEnabled
        return {
          skillId: skill.id,
          isEnabled,
          sortOrder: (index + 1) * 10,
        }
      })

      setBusyAction(`reorder-${scope}`)
      try {
        await skillsApi.updateTaskOrder({
          taskType: bundleTaskType,
          scope,
          siteId: scope === 'SITE' ? bundleSiteId : null,
          items,
        })
        await reloadSkillsOnly()
        toast.success(
          scope === 'GLOBAL'
            ? 'Đã cập nhật thứ tự & trạng thái khối Toàn hệ thống'
            : 'Đã cập nhật thứ tự & trạng thái khối Website',
        )
      } catch (err) {
        toast.error(extractApiError(err, 'Không thể lưu thứ tự Bộ Skill'))
      } finally {
        if (mountedRef.current) {
          setBusyAction(null)
        }
      }
    },
    [bundleSiteId, bundleTaskType, reloadSkillsOnly],
  )

  const moveTaskSkill = useCallback(
    async (scope: AiSkillScope, skillId: number, direction: 'up' | 'down') => {
      const list = scope === 'GLOBAL' ? globalBundleSkills : siteBundleSkills
      const currentIndex = list.findIndex((skill) => skill.id === skillId)
      if (currentIndex === -1) return
      const targetIndex = direction === 'up' ? currentIndex - 1 : currentIndex + 1
      if (targetIndex < 0 || targetIndex >= list.length) return

      const reordered = [...list]
      const [moved] = reordered.splice(currentIndex, 1)
      reordered.splice(targetIndex, 0, moved)
      await persistTaskBlockOrder(scope, reordered)
    },
    [globalBundleSkills, siteBundleSkills, persistTaskBlockOrder],
  )

  const toggleTaskSkillEnabled = useCallback(
    async (scope: AiSkillScope, skillId: number, nextEnabled: boolean) => {
      const list = scope === 'GLOBAL' ? globalBundleSkills : siteBundleSkills
      const overrides = new Map<number, boolean>([[skillId, nextEnabled]])
      await persistTaskBlockOrder(scope, list, overrides)
    },
    [globalBundleSkills, siteBundleSkills, persistTaskBlockOrder],
  )

  const loadPromptPreview = useCallback(async () => {
    const seq = ++previewSeqRef.current
    setPreviewLoading(true)
    setPreviewError('')
    try {
      const res = await skillsApi.preview({
        taskType: bundleTaskType,
        siteId: bundleSiteId,
      })
      if (!mountedRef.current || previewSeqRef.current !== seq) return
      setPreviewData(res.data)
    } catch (err) {
      if (mountedRef.current && previewSeqRef.current === seq) {
        const msg = extractApiError(err, 'Không thể biên dịch xem trước Prompt')
        setPreviewError(msg)
        toast.error(msg)
      }
    } finally {
      if (mountedRef.current && previewSeqRef.current === seq) {
        setPreviewLoading(false)
      }
    }
  }, [bundleTaskType, bundleSiteId])

  const openPromptPreview = useCallback(() => {
    setPreviewOpen(true)
    setPreviewData(null)
    void loadPromptPreview()
  }, [loadPromptPreview])

  return {
    sites,
    activeSites,
    siteMap,
    skills,
    loading,
    refreshing,
    busyAction,
    activeTab,
    setActiveTab,
    searchQuery,
    setSearchQuery,
    scopeFilter,
    handleScopeFilterChange,
    siteFilter,
    setSiteFilter,
    taskFilter,
    setTaskFilter,
    hasActiveFilters,
    resetLibraryFilters,
    filteredSkills,
    librarySummary,
    bundleSiteId,
    setBundleSiteId,
    selectedBundleSite,
    bundleTaskType,
    setBundleTaskType,
    globalBundleSkills,
    siteBundleSkills,
    bundleStats,
    taskActiveCounts,
    editorOpen,
    setEditorOpen,
    editingSkill,
    createDefaults,
    openCreateSkill,
    openEditSkill,
    importOpen,
    setImportOpen,
    deleteTarget,
    setDeleteTarget,
    previewOpen,
    setPreviewOpen,
    previewLoading,
    previewData,
    previewError,
    openPromptPreview,
    loadPromptPreview,
    refreshAll,
    saveSkill,
    toggleSkillActive,
    confirmDeleteSkill,
    bulkImportSkills,
    moveTaskSkill,
    toggleTaskSkillEnabled,
  }
}
