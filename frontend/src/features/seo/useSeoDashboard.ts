import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import {
  automationApi,
  seoApi,
  type SeoConfigResponse,
  type SeoHistoryItem,
  type SeoOptimizationRun,
  type SeoOverviewResponse,
  type SeoRunDetailResponse,
  type SeoSite,
  type SeoTaskLog,
  type SeoTrackedArticle,
  type SeoUrlTask,
  type SkillOverride,
} from '../../api'
import { extractApiError } from '../../lib/utils'
import { parseSeoQuickSettings, pickInitialSiteId } from './seo-validation'

const SELECTED_SITE_STORAGE_KEY = 'seo-selected-site-id'

interface SeoDashboardBundle {
  config: SeoConfigResponse
  overview: SeoOverviewResponse
  runs: SeoOptimizationRun[]
  history: SeoHistoryItem[]
  articles: SeoTrackedArticle[]
  nextRunId: number | null
  runDetail: SeoRunDetailResponse | null
}

function readQuerySiteId(): string | null {
  if (typeof window === 'undefined') return null
  return new URLSearchParams(window.location.search).get('siteId')
}

function readStoredSiteId(): string | null {
  if (typeof window === 'undefined') return null
  try {
    return window.localStorage.getItem(SELECTED_SITE_STORAGE_KEY)
  } catch {
    return null
  }
}

function persistSelectedSiteId(siteId: number | null) {
  if (typeof window === 'undefined') return
  try {
    if (siteId === null) {
      window.localStorage.removeItem(SELECTED_SITE_STORAGE_KEY)
    } else {
      window.localStorage.setItem(SELECTED_SITE_STORAGE_KEY, String(siteId))
    }
  } catch {
    // Ignore storage access errors in restricted contexts
  }

  const url = new URL(window.location.href)
  if (siteId === null) {
    url.searchParams.delete('siteId')
  } else {
    url.searchParams.set('siteId', String(siteId))
  }
  window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`)
}

async function fetchSeoDashboardBundle(
  targetDays: number,
  preferredRunId?: number | null,
  siteId?: number,
): Promise<SeoDashboardBundle> {
  const [cfg, ov, runList, histList, artList] = await Promise.all([
    seoApi.getConfig(siteId),
    seoApi.getOverview(targetDays, siteId),
    seoApi.listRuns(siteId),
    seoApi.listHistory(siteId),
    seoApi.listTrackedArticles(siteId),
  ])
  const hasPreferred = preferredRunId != null && runList.data.some((r) => r.id === preferredRunId)
  const nextRunId = hasPreferred ? preferredRunId : (runList.data[0]?.id ?? null)
  const detail = nextRunId ? (await seoApi.getRun(nextRunId)).data : null

  return {
    config: cfg.data,
    overview: ov.data,
    runs: runList.data,
    history: histList.data,
    articles: artList.data,
    nextRunId,
    runDetail: detail,
  }
}

export function useSeoDashboard() {
  const [sites, setSites] = useState<SeoSite[]>([])
  const [selectedSiteId, setSelectedSiteId] = useState<number | null>(null)
  const [days, setDays] = useState(28)
  const [loading, setLoading] = useState(true)
  const [configRes, setConfigRes] = useState<SeoConfigResponse | null>(null)
  const [overview, setOverview] = useState<SeoOverviewResponse | null>(null)
  const [runs, setRuns] = useState<SeoOptimizationRun[]>([])
  const [selectedRunId, setSelectedRunId] = useState<number | null>(null)
  const [runDetail, setRunDetail] = useState<SeoRunDetailResponse | null>(null)
  const [history, setHistory] = useState<SeoHistoryItem[]>([])
  const [articles, setArticles] = useState<SeoTrackedArticle[]>([])
  const [zaloGroups, setZaloGroups] = useState<Array<{ groupId: string; name: string }>>([])

  const [settingsOpen, setSettingsOpen] = useState(false)
  const [draftAutoApply, setDraftAutoApply] = useState(false)
  const [draftMaxUrls, setDraftMaxUrls] = useState('15')
  const [draftMinConf, setDraftMinConf] = useState('80')
  const [draftZaloIds, setDraftZaloIds] = useState<string[]>([])
  const [draftSkillOverride, setDraftSkillOverride] = useState<SkillOverride>({ mode: 'DEFAULT' })

  const [selectedTask, setSelectedTask] = useState<SeoUrlTask | null>(null)
  const [selectedHistoryItem, setSelectedHistoryItem] = useState<SeoHistoryItem | null>(null)
  const [rollbackTarget, setRollbackTarget] = useState<SeoHistoryItem | null>(null)
  const [cancelTargetRun, setCancelTargetRun] = useState<SeoOptimizationRun | null>(null)
  const [logDrawerTask, setLogDrawerTask] = useState<SeoUrlTask | null>(null)
  const [taskLogs, setTaskLogs] = useState<SeoTaskLog[]>([])
  const [loadingLogs, setLoadingLogs] = useState(false)

  const [busyAction, setBusyAction] = useState<string | null>(null)
  const [refreshingRun, setRefreshingRun] = useState(false)
  const [activeTab, setActiveTab] = useState('runs')
  const [modalError, setModalError] = useState('')
  const monitorSectionRef = useRef<HTMLDivElement | null>(null)
  const prevWatchedRunRef = useRef<{ id: number; status: SeoOptimizationRun['status'] } | null>(null)
  const requestSeqRef = useRef(0)
  const selectedSiteIdRef = useRef<number | null>(null)
  const mountedRef = useRef(true)

  const selectedSite = useMemo(
    () => sites.find((site) => site.id === selectedSiteId) ?? null,
    [sites, selectedSiteId],
  )

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const applyBundle = useCallback((bundle: SeoDashboardBundle) => {
    setConfigRes(bundle.config)
    setOverview(bundle.overview)
    setRuns(bundle.runs)
    setHistory(bundle.history)
    setArticles(bundle.articles)
    setSelectedRunId(bundle.nextRunId)
    setRunDetail(bundle.runDetail)
  }, [])

  const clearBundle = useCallback(() => {
    prevWatchedRunRef.current = null
    setConfigRes(null)
    setOverview(null)
    setRuns([])
    setHistory([])
    setArticles([])
    setSelectedRunId(null)
    setRunDetail(null)
  }, [])

  const loadAll = useCallback(
    async (targetDays: number, preferredRunId?: number | null, siteIdOverride?: number | null) => {
      const targetSiteId = siteIdOverride !== undefined ? siteIdOverride : selectedSiteIdRef.current
      if (targetSiteId === null) {
        clearBundle()
        setLoading(false)
        return
      }

      const seq = ++requestSeqRef.current
      try {
        const bundle = await fetchSeoDashboardBundle(targetDays, preferredRunId, targetSiteId)
        if (!mountedRef.current || requestSeqRef.current !== seq) return
        applyBundle(bundle)
      } catch (err) {
        if (mountedRef.current && requestSeqRef.current === seq) {
          toast.error(extractApiError(err, 'Không thể tải dữ liệu SEO Analytics'))
        }
      } finally {
        if (mountedRef.current && requestSeqRef.current === seq) {
          setLoading(false)
        }
      }
    },
    [applyBundle, clearBundle],
  )

  useEffect(() => {
    let active = true
    const seq = ++requestSeqRef.current

    async function loadInitial() {
      try {
        const sitesRes = await seoApi.listSites()
        if (!active || requestSeqRef.current !== seq) return

        const nextSites = sitesRes.data
        const initialSiteId = pickInitialSiteId(nextSites, readQuerySiteId(), readStoredSiteId())
        selectedSiteIdRef.current = initialSiteId
        setSites(nextSites)
        setSelectedSiteId(initialSiteId)
        persistSelectedSiteId(initialSiteId)

        if (initialSiteId === null) {
          clearBundle()
          return
        }

        const bundle = await fetchSeoDashboardBundle(28, undefined, initialSiteId)
        if (!active || requestSeqRef.current !== seq) return
        applyBundle(bundle)
      } catch (err) {
        if (active && requestSeqRef.current === seq) {
          toast.error(extractApiError(err, 'Không thể tải dữ liệu SEO Analytics'))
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
  }, [applyBundle, clearBundle])

  useEffect(() => {
    automationApi
      .listZaloGroups()
      .then((res) => setZaloGroups(res.data.groups))
      .catch(() => {
        // Zalo OA optional
      })
  }, [])

  const selectSite = useCallback(
    async (nextSiteId: number) => {
      if (nextSiteId === selectedSiteIdRef.current) return

      const seq = ++requestSeqRef.current
      selectedSiteIdRef.current = nextSiteId
      setSelectedSiteId(nextSiteId)
      persistSelectedSiteId(nextSiteId)
      clearBundle()
      setSelectedTask(null)
      setSelectedHistoryItem(null)
      setRollbackTarget(null)
      setCancelTargetRun(null)
      setLogDrawerTask(null)
      setModalError('')
      setSettingsOpen(false)
      setLoading(true)

      try {
        const bundle = await fetchSeoDashboardBundle(days, null, nextSiteId)
        if (!mountedRef.current || requestSeqRef.current !== seq) return
        applyBundle(bundle)
      } catch (err) {
        if (mountedRef.current && requestSeqRef.current === seq) {
          toast.error(extractApiError(err, 'Không thể tải dữ liệu SEO Analytics'))
        }
      } finally {
        if (mountedRef.current && requestSeqRef.current === seq) {
          setLoading(false)
        }
      }
    },
    [applyBundle, clearBundle, days],
  )

  const reloadSites = useCallback(
    async (preferredSiteId?: number | null) => {
      const seq = ++requestSeqRef.current
      try {
        const sitesRes = await seoApi.listSites()
        if (!mountedRef.current || requestSeqRef.current !== seq) return

        const nextSites = sitesRes.data
        setSites(nextSites)

        let nextSiteId: number | null = null
        if (preferredSiteId != null && nextSites.some((site) => site.id === preferredSiteId)) {
          nextSiteId = preferredSiteId
        } else if (
          selectedSiteIdRef.current != null &&
          nextSites.some((site) => site.id === selectedSiteIdRef.current)
        ) {
          nextSiteId = selectedSiteIdRef.current
        } else {
          nextSiteId = pickInitialSiteId(nextSites, readQuerySiteId(), readStoredSiteId())
        }

        const siteChanged = nextSiteId !== selectedSiteIdRef.current
        selectedSiteIdRef.current = nextSiteId
        setSelectedSiteId(nextSiteId)
        persistSelectedSiteId(nextSiteId)

        if (siteChanged) {
          clearBundle()
          setSelectedTask(null)
          setSelectedHistoryItem(null)
          setRollbackTarget(null)
          setCancelTargetRun(null)
          setLogDrawerTask(null)
          setModalError('')
        }

        if (nextSiteId === null) {
          clearBundle()
          return
        }

        const bundle = await fetchSeoDashboardBundle(days, siteChanged ? null : selectedRunId, nextSiteId)
        if (!mountedRef.current || requestSeqRef.current !== seq) return
        applyBundle(bundle)
      } catch (err) {
        if (mountedRef.current && requestSeqRef.current === seq) {
          toast.error(extractApiError(err, 'Không thể tải danh sách website SEO'))
        }
      } finally {
        if (mountedRef.current && requestSeqRef.current === seq) {
          setLoading(false)
        }
      }
    },
    [applyBundle, clearBundle, days, selectedRunId],
  )

  const isRunning = runDetail?.status === 'RUNNING' || overview?.latestRun?.status === 'RUNNING'
  const activeBannerRun =
    runDetail?.status === 'RUNNING'
      ? runDetail
      : overview?.latestRun?.status === 'RUNNING'
        ? overview.latestRun
        : null

  useEffect(() => {
    if (!runDetail) return
    const prev = prevWatchedRunRef.current
    if (prev && prev.id === runDetail.id && prev.status === 'RUNNING' && runDetail.status !== 'RUNNING') {
      if (runDetail.status === 'COMPLETED') {
        toast.success(
          runDetail.totalUrls > 0
            ? `Workflow Run #${runDetail.id} đã hoàn thành (${runDetail.processedUrls}/${runDetail.totalUrls} URL)`
            : `Workflow Run #${runDetail.id} đã hoàn thành đồng bộ GSC`,
        )
      } else if (runDetail.status === 'PARTIAL_FAILED') {
        toast.warning(`Workflow Run #${runDetail.id} hoàn thành một phần (${runDetail.failedUrls} URL lỗi)`)
      } else if (runDetail.status === 'FAILED') {
        toast.error(runDetail.errorDetails || `Workflow Run #${runDetail.id} thất bại`)
      }
    }
    prevWatchedRunRef.current = { id: runDetail.id, status: runDetail.status }
  }, [runDetail])

  useEffect(() => {
    if (!isRunning || selectedSiteId === null) return
    const timer = window.setInterval(() => {
      void loadAll(days, selectedRunId, selectedSiteId)
    }, 3000)
    return () => window.clearInterval(timer)
  }, [isRunning, days, selectedRunId, selectedSiteId, loadAll])

  const openSettingsDrawer = useCallback(() => {
    if (configRes) {
      setDraftAutoApply(configRes.config.autoApplyMeta)
      setDraftMaxUrls(String(configRes.config.maxUrlsPerRun))
      setDraftMinConf(String(configRes.config.minConfidenceScore))
      setDraftZaloIds(configRes.config.notifyZaloGroupIds)
      setDraftSkillOverride(
        configRes.config.skillOverride?.mode === 'CUSTOM'
          ? {
            mode: 'CUSTOM',
            skillIds: [...(configRes.config.skillOverride.skillIds ?? [])],
          }
          : { mode: 'DEFAULT' },
      )
    } else {
      setDraftSkillOverride({ mode: 'DEFAULT' })
    }
    setSettingsOpen(true)
  }, [configRes])

  async function handleChangeDays(nextDays: number) {
    setDays(nextDays)
    const activeSiteId = selectedSiteIdRef.current
    if (activeSiteId === null) return
    const seqSnapshot = requestSeqRef.current
    try {
      const ov = await seoApi.getOverview(nextDays, activeSiteId)
      if (!mountedRef.current || requestSeqRef.current !== seqSnapshot || selectedSiteIdRef.current !== activeSiteId) {
        return
      }
      setOverview(ov.data)
    } catch (err) {
      if (mountedRef.current && requestSeqRef.current === seqSnapshot && selectedSiteIdRef.current === activeSiteId) {
        toast.error(extractApiError(err, 'Không thể tải biểu đồ xu hướng SEO'))
      }
    }
  }

  async function refreshRunMonitor() {
    setRefreshingRun(true)
    try {
      await loadAll(days, selectedRunId)
    } finally {
      setRefreshingRun(false)
    }
  }

  function jumpToMonitor() {
    setActiveTab('runs')
    window.requestAnimationFrame(() => {
      monitorSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    })
  }

  async function confirmCancelRun() {
    if (!cancelTargetRun) return
    const targetId = cancelTargetRun.id
    const activeSiteId = selectedSiteIdRef.current
    setBusyAction(`cancel-${targetId}`)
    try {
      await seoApi.cancelRun(targetId)
      if (selectedSiteIdRef.current === activeSiteId) {
        prevWatchedRunRef.current = { id: targetId, status: 'CANCELLED' }
        setCancelTargetRun(null)
      }
      toast.success(`Đã dừng đợt chạy SEO #${targetId}`)
      if (selectedSiteIdRef.current === activeSiteId) {
        await loadAll(days, targetId, activeSiteId)
      }
    } catch (err) {
      toast.error(extractApiError(err, `Không thể dừng đợt chạy #${targetId}`))
    } finally {
      setBusyAction(null)
    }
  }

  async function toggleDryRun(checked: boolean) {
    const activeSiteId = selectedSiteIdRef.current
    if (activeSiteId === null) return
    setBusyAction('dry-run')
    try {
      const updated = await seoApi.updateConfig({ dryRun: checked }, activeSiteId)
      if (mountedRef.current && selectedSiteIdRef.current === activeSiteId) {
        setConfigRes(updated.data)
      }
      toast.success(
        checked
          ? 'Đã BẬT Dry-Run (cả bấm tay và lịch Cron chỉ chạy thử, chưa ghi WordPress)'
          : 'Đã TẮT Dry-Run (chuyển sang chế độ Live)',
      )
    } catch (err) {
      toast.error(extractApiError(err, 'Không thể cập nhật trạng thái Dry-Run'))
    } finally {
      setBusyAction(null)
    }
  }

  async function saveQuickSettings(event: FormEvent) {
    event.preventDefault()
    const activeSiteId = selectedSiteIdRef.current
    if (activeSiteId === null) return
    const parsed = parseSeoQuickSettings(draftMaxUrls, draftMinConf)
    if (!parsed.ok) {
      toast.error(parsed.error)
      return
    }
    setBusyAction('save-settings')
    try {
      const updated = await seoApi.updateConfig(
        {
          autoApplyMeta: draftAutoApply,
          maxUrlsPerRun: parsed.maxUrlsPerRun,
          minConfidenceScore: parsed.minConfidenceScore,
          notifyZaloGroupIds: draftZaloIds,
          skillOverride:
            draftSkillOverride.mode === 'CUSTOM'
              ? { mode: 'CUSTOM', skillIds: [...(draftSkillOverride.skillIds ?? [])] }
              : { mode: 'DEFAULT' },
        },
        activeSiteId,
      )
      if (mountedRef.current && selectedSiteIdRef.current === activeSiteId) {
        setConfigRes(updated.data)
        setSettingsOpen(false)
      }
      toast.success('Đã lưu cấu hình Job SEO chính')
    } catch (err) {
      toast.error(extractApiError(err, 'Không thể lưu cấu hình SEO'))
    } finally {
      setBusyAction(null)
    }
  }

  async function triggerRun(mode: 'SYNC_ONLY' | 'SYNC_AND_OPTIMIZE') {
    const activeSiteId = selectedSiteIdRef.current
    if (activeSiteId === null) return
    setBusyAction(mode)
    try {
      const res = await seoApi.startRun(mode, activeSiteId)
      toast.success(
        mode === 'SYNC_ONLY'
          ? `Đã khởi chạy đồng bộ GSC (Run #${res.data.runId})`
          : `Đã khởi chạy phân tích & tối ưu (Run #${res.data.runId} · ${res.data.dryRun ? 'Dry-Run' : 'Live'})`,
      )
      if (selectedSiteIdRef.current === activeSiteId) {
        await loadAll(days, res.data.runId, activeSiteId)
      }
    } catch (err) {
      toast.error(extractApiError(err, 'Không thể khởi chạy đợt SEO'))
    } finally {
      setBusyAction(null)
    }
  }

  async function selectRun(id: number) {
    const activeSiteId = selectedSiteIdRef.current
    const seqSnapshot = requestSeqRef.current
    setSelectedRunId(id)
    try {
      const detail = await seoApi.getRun(id)
      if (!mountedRef.current || requestSeqRef.current !== seqSnapshot || selectedSiteIdRef.current !== activeSiteId) {
        return
      }
      setRunDetail(detail.data)
    } catch (err) {
      if (mountedRef.current && requestSeqRef.current === seqSnapshot && selectedSiteIdRef.current === activeSiteId) {
        toast.error(extractApiError(err, 'Không thể tải chi tiết đợt chạy'))
      }
    }
  }

  async function openLogsDrawer(task: SeoUrlTask) {
    const seqSnapshot = requestSeqRef.current
    setLogDrawerTask(task)
    setLoadingLogs(true)
    setTaskLogs([])
    try {
      const res = await seoApi.getTaskLogs(task.id)
      if (!mountedRef.current || requestSeqRef.current !== seqSnapshot) return
      setTaskLogs(res.data)
    } catch (err) {
      if (mountedRef.current && requestSeqRef.current === seqSnapshot) {
        toast.error(extractApiError(err, 'Không thể tải log chi tiết'))
      }
    } finally {
      if (mountedRef.current && requestSeqRef.current === seqSnapshot) {
        setLoadingLogs(false)
      }
    }
  }

  async function handleApprove(overrides: {
    seoTitle: string
    seoDescription: string
    applyFaq: boolean
    replaceExistingFaq: boolean
    faqHtml: string
  }) {
    if (!selectedTask) return
    const activeSiteId = selectedSiteIdRef.current
    setBusyAction('approve')
    setModalError('')
    try {
      await seoApi.approveTask(selectedTask.id, overrides)
      toast.success(`Đã áp dụng tối ưu cho ${selectedTask.url} và xóa LiteSpeed Cache`)
      if (selectedSiteIdRef.current === activeSiteId) {
        setSelectedTask(null)
        await loadAll(days, selectedRunId, activeSiteId)
      }
    } catch (err) {
      if (!mountedRef.current || selectedSiteIdRef.current !== activeSiteId) return
      const msg = extractApiError(err, 'Không thể áp dụng lên WordPress')
      setModalError(msg)
      toast.error(msg)
    } finally {
      if (mountedRef.current) {
        setBusyAction(null)
      }
    }
  }

  async function handleReject() {
    if (!selectedTask) return
    const activeSiteId = selectedSiteIdRef.current
    setBusyAction('reject')
    setModalError('')
    try {
      await seoApi.rejectTask(selectedTask.id)
      toast.success(`Đã bỏ qua đề xuất cho ${selectedTask.url}`)
      if (selectedSiteIdRef.current === activeSiteId) {
        setSelectedTask(null)
        await loadAll(days, selectedRunId, activeSiteId)
      }
    } catch (err) {
      if (!mountedRef.current || selectedSiteIdRef.current !== activeSiteId) return
      const msg = extractApiError(err, 'Không thể bỏ qua đề xuất')
      setModalError(msg)
      toast.error(msg)
    } finally {
      if (mountedRef.current) {
        setBusyAction(null)
      }
    }
  }

  async function handleRetry(task: SeoUrlTask) {
    const activeSiteId = selectedSiteIdRef.current
    setBusyAction(`retry-${task.id}`)
    try {
      await seoApi.retryTask(task.id)
      toast.success(`Đã đưa ${task.url} vào hàng chạy lại`)
      if (selectedSiteIdRef.current === activeSiteId) {
        await loadAll(days, selectedRunId, activeSiteId)
      }
    } catch (err) {
      toast.error(extractApiError(err, 'Không thể chạy lại URL này'))
    } finally {
      setBusyAction(null)
    }
  }

  async function confirmRollback() {
    if (!rollbackTarget) return
    const activeSiteId = selectedSiteIdRef.current
    setBusyAction(`rollback-${rollbackTarget.id}`)
    try {
      await seoApi.rollbackHistory(rollbackTarget.id)
      toast.success(`Đã Rollback #${rollbackTarget.wpPostId} về nguyên bản và xóa LiteSpeed Cache`)
      if (selectedSiteIdRef.current === activeSiteId) {
        setRollbackTarget(null)
        await loadAll(days, selectedRunId, activeSiteId)
      }
    } catch (err) {
      toast.error(extractApiError(err, 'Rollback thất bại'))
    } finally {
      setBusyAction(null)
    }
  }

  return {
    sites,
    selectedSiteId,
    selectedSite,
    selectSite,
    reloadSites,
    days,
    loading,
    configRes,
    overview,
    runs,
    selectedRunId,
    runDetail,
    history,
    articles,
    zaloGroups,
    settingsOpen,
    setSettingsOpen,
    draftAutoApply,
    setDraftAutoApply,
    draftMaxUrls,
    setDraftMaxUrls,
    draftMinConf,
    setDraftMinConf,
    draftZaloIds,
    setDraftZaloIds,
    draftSkillOverride,
    setDraftSkillOverride,
    selectedTask,
    setSelectedTask,
    selectedHistoryItem,
    setSelectedHistoryItem,
    rollbackTarget,
    setRollbackTarget,
    cancelTargetRun,
    setCancelTargetRun,
    logDrawerTask,
    setLogDrawerTask,
    taskLogs,
    loadingLogs,
    busyAction,
    refreshingRun,
    activeTab,
    setActiveTab,
    modalError,
    setModalError,
    monitorSectionRef,
    isRunning,
    activeBannerRun,
    openSettingsDrawer,
    handleChangeDays,
    refreshRunMonitor,
    jumpToMonitor,
    confirmCancelRun,
    toggleDryRun,
    saveQuickSettings,
    triggerRun,
    selectRun,
    openLogsDrawer,
    handleApprove,
    handleReject,
    handleRetry,
    confirmRollback,
  }
}
