import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import {
  automationApi,
  seoApi,
  type SeoConfigResponse,
  type SeoHistoryItem,
  type SeoOptimizationRun,
  type SeoOverviewResponse,
  type SeoRunDetailResponse,
  type SeoTaskLog,
  type SeoTrackedArticle,
  type SeoUrlTask,
} from '../../api'
import { extractApiError } from '../../lib/utils'
import { parseSeoQuickSettings } from './seo-validation'

export function useSeoDashboard() {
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

  const loadAll = useCallback(async (targetDays: number, preferredRunId?: number | null) => {
    try {
      const [cfg, ov, runList, histList, artList] = await Promise.all([
        seoApi.getConfig(),
        seoApi.getOverview(targetDays),
        seoApi.listRuns(),
        seoApi.listHistory(),
        seoApi.listTrackedArticles(),
      ])
      setConfigRes(cfg.data)
      setOverview(ov.data)
      setRuns(runList.data)
      setHistory(histList.data)
      setArticles(artList.data)

      const hasPreferred = preferredRunId != null && runList.data.some((r) => r.id === preferredRunId)
      const nextRunId = hasPreferred ? preferredRunId : (runList.data[0]?.id ?? null)
      setSelectedRunId(nextRunId)
      if (nextRunId) {
        const detail = await seoApi.getRun(nextRunId)
        setRunDetail(detail.data)
      } else {
        setRunDetail(null)
      }
    } catch (err) {
      toast.error(extractApiError(err, 'Không thể tải dữ liệu SEO Analytics'))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    let active = true
    async function loadInitial() {
      try {
        const [cfg, ov, runList, histList, artList] = await Promise.all([
          seoApi.getConfig(),
          seoApi.getOverview(28),
          seoApi.listRuns(),
          seoApi.listHistory(),
          seoApi.listTrackedArticles(),
        ])
        if (!active) return
        setConfigRes(cfg.data)
        setOverview(ov.data)
        setRuns(runList.data)
        setHistory(histList.data)
        setArticles(artList.data)
        const nextRunId = runList.data[0]?.id ?? null
        setSelectedRunId(nextRunId)
        if (nextRunId) {
          const detail = await seoApi.getRun(nextRunId)
          if (active) setRunDetail(detail.data)
        } else {
          setRunDetail(null)
        }
      } catch (err) {
        if (active) toast.error(extractApiError(err, 'Không thể tải dữ liệu SEO Analytics'))
      } finally {
        if (active) setLoading(false)
      }
    }
    void loadInitial()
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    automationApi
      .listZaloGroups()
      .then((res) => setZaloGroups(res.data.groups))
      .catch(() => {
        // Zalo OA optional
      })
  }, [])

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
    if (!isRunning) return
    const timer = window.setInterval(() => {
      void loadAll(days, selectedRunId)
    }, 3000)
    return () => window.clearInterval(timer)
  }, [isRunning, days, selectedRunId, loadAll])

  const openSettingsDrawer = useCallback(() => {
    if (configRes) {
      setDraftAutoApply(configRes.config.autoApplyMeta)
      setDraftMaxUrls(String(configRes.config.maxUrlsPerRun))
      setDraftMinConf(String(configRes.config.minConfidenceScore))
      setDraftZaloIds(configRes.config.notifyZaloGroupIds)
    }
    setSettingsOpen(true)
  }, [configRes])

  async function handleChangeDays(nextDays: number) {
    setDays(nextDays)
    try {
      const ov = await seoApi.getOverview(nextDays)
      setOverview(ov.data)
    } catch (err) {
      toast.error(extractApiError(err, 'Không thể tải biểu đồ xu hướng SEO'))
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
    setBusyAction(`cancel-${targetId}`)
    try {
      await seoApi.cancelRun(targetId)
      prevWatchedRunRef.current = { id: targetId, status: 'CANCELLED' }
      setCancelTargetRun(null)
      toast.success(`Đã dừng đợt chạy SEO #${targetId}`)
      await loadAll(days, targetId)
    } catch (err) {
      toast.error(extractApiError(err, `Không thể dừng đợt chạy #${targetId}`))
    } finally {
      setBusyAction(null)
    }
  }

  async function toggleDryRun(checked: boolean) {
    setBusyAction('dry-run')
    try {
      const updated = await seoApi.updateConfig({ dryRun: checked })
      setConfigRes(updated.data)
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
    const parsed = parseSeoQuickSettings(draftMaxUrls, draftMinConf)
    if (!parsed.ok) {
      toast.error(parsed.error)
      return
    }
    setBusyAction('save-settings')
    try {
      const updated = await seoApi.updateConfig({
        autoApplyMeta: draftAutoApply,
        maxUrlsPerRun: parsed.maxUrlsPerRun,
        minConfidenceScore: parsed.minConfidenceScore,
        notifyZaloGroupIds: draftZaloIds,
      })
      setConfigRes(updated.data)
      setSettingsOpen(false)
      toast.success('Đã lưu cấu hình Job SEO chính')
    } catch (err) {
      toast.error(extractApiError(err, 'Không thể lưu cấu hình SEO'))
    } finally {
      setBusyAction(null)
    }
  }

  async function triggerRun(mode: 'SYNC_ONLY' | 'SYNC_AND_OPTIMIZE') {
    setBusyAction(mode)
    try {
      const res = await seoApi.startRun(mode)
      toast.success(
        mode === 'SYNC_ONLY'
          ? `Đã khởi chạy đồng bộ GSC (Run #${res.data.runId})`
          : `Đã khởi chạy phân tích & tối ưu (Run #${res.data.runId} · ${res.data.dryRun ? 'Dry-Run' : 'Live'})`,
      )
      await loadAll(days, res.data.runId)
    } catch (err) {
      toast.error(extractApiError(err, 'Không thể khởi chạy đợt SEO'))
    } finally {
      setBusyAction(null)
    }
  }

  async function selectRun(id: number) {
    setSelectedRunId(id)
    try {
      const detail = await seoApi.getRun(id)
      setRunDetail(detail.data)
    } catch (err) {
      toast.error(extractApiError(err, 'Không thể tải chi tiết đợt chạy'))
    }
  }

  async function openLogsDrawer(task: SeoUrlTask) {
    setLogDrawerTask(task)
    setLoadingLogs(true)
    setTaskLogs([])
    try {
      const res = await seoApi.getTaskLogs(task.id)
      setTaskLogs(res.data)
    } catch (err) {
      toast.error(extractApiError(err, 'Không thể tải log chi tiết'))
    } finally {
      setLoadingLogs(false)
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
    setBusyAction('approve')
    setModalError('')
    try {
      await seoApi.approveTask(selectedTask.id, overrides)
      toast.success(`Đã áp dụng tối ưu cho ${selectedTask.url} và xóa LiteSpeed Cache`)
      setSelectedTask(null)
      await loadAll(days, selectedRunId)
    } catch (err) {
      const msg = extractApiError(err, 'Không thể áp dụng lên WordPress')
      setModalError(msg)
      toast.error(msg)
    } finally {
      setBusyAction(null)
    }
  }

  async function handleReject() {
    if (!selectedTask) return
    setBusyAction('reject')
    try {
      await seoApi.rejectTask(selectedTask.id)
      toast.success(`Đã bỏ qua đề xuất cho ${selectedTask.url}`)
      setSelectedTask(null)
      await loadAll(days, selectedRunId)
    } catch (err) {
      const msg = extractApiError(err, 'Không thể bỏ qua đề xuất')
      setModalError(msg)
      toast.error(msg)
    } finally {
      setBusyAction(null)
    }
  }

  async function handleRetry(task: SeoUrlTask) {
    setBusyAction(`retry-${task.id}`)
    try {
      await seoApi.retryTask(task.id)
      toast.success(`Đã đưa ${task.url} vào hàng chạy lại`)
      await loadAll(days, selectedRunId)
    } catch (err) {
      toast.error(extractApiError(err, 'Không thể chạy lại URL này'))
    } finally {
      setBusyAction(null)
    }
  }

  async function confirmRollback() {
    if (!rollbackTarget) return
    setBusyAction(`rollback-${rollbackTarget.id}`)
    try {
      await seoApi.rollbackHistory(rollbackTarget.id)
      toast.success(`Đã Rollback #${rollbackTarget.wpPostId} về nguyên bản và xóa LiteSpeed Cache`)
      setRollbackTarget(null)
      await loadAll(days, selectedRunId)
    } catch (err) {
      toast.error(extractApiError(err, 'Rollback thất bại'))
    } finally {
      setBusyAction(null)
    }
  }

  return {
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
