import {
  AlertCircle,
  ArrowDownRight,
  ArrowUpRight,
  CheckCircle2,
  Eye,
  FileText,
  History,
  Loader2,
  MousePointerClick,
  Percent,
  Play,
  RefreshCw,
  RotateCcw,
  ScrollText,
  Settings2,
  SlidersHorizontal,
  Sparkles,
  Target,
} from 'lucide-react'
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
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  ConfirmDialog,
  EmptyState,
  Input,
  Label,
  PageHeader,
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  Skeleton,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '../../components/ui'
import { cn, extractApiError, formatDateVi, formatNumber } from '../../lib/utils'
import { SeoDiffModal } from './SeoDiffModal'
import { SeoHistoryDiffModal } from './SeoHistoryDiffModal'
import { SeoLiveRunBanner, SeoRunMonitor } from './SeoRunMonitor'
import { SeoTrendChart } from './SeoTrendChart'
import { parseSeoQuickSettings } from './seo-validation'

function taskStatusBadge(status: SeoUrlTask['status']) {
  if (status === 'APPLIED') return <Badge variant="success">APPLIED</Badge>
  if (status === 'FAILED') return <Badge variant="destructive">FAILED</Badge>
  if (status === 'PENDING_APPROVAL' || status === 'DRY_RUN_READY' || status === 'NEEDS_REVIEW') {
    return <Badge variant="warning">{status}</Badge>
  }
  if (status === 'RUNNING') return <Badge variant="info">RUNNING</Badge>
  return <Badge variant="secondary">{status}</Badge>
}

export function SeoDashboardPage() {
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

  // Pop-ups / Drawers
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

  const openSettingsDrawer = useCallback(() => {
    if (configRes) {
      setDraftAutoApply(configRes.config.autoApplyMeta)
      setDraftMaxUrls(String(configRes.config.maxUrlsPerRun))
      setDraftMinConf(String(configRes.config.minConfidenceScore))
      setDraftZaloIds(configRes.config.notifyZaloGroupIds)
    }
    setSettingsOpen(true)
  }, [configRes])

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

  async function handleChangeDays(nextDays: number) {
    setDays(nextDays)
    try {
      const ov = await seoApi.getOverview(nextDays)
      setOverview(ov.data)
    } catch (err) {
      toast.error(extractApiError(err, 'Không thể tải biểu đồ xu hướng SEO'))
    }
  }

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

  const cfg = configRes?.config
  const kpis = overview?.kpis
  const impact = overview?.impactSummary

  const kpiCards = kpis
    ? [
      {
        label: `Clicks (${days} ngày)`,
        value: formatNumber(kpis.clicks),
        deltaText: `${kpis.clicksDeltaPct >= 0 ? '+' : ''}${kpis.clicksDeltaPct}% vs kỳ trước`,
        positive: kpis.clicksDeltaPct > 0,
        negative: kpis.clicksDeltaPct < 0,
        icon: <MousePointerClick className="h-4 w-4 text-primary" />,
      },
      {
        label: `Impressions (${days} ngày)`,
        value: formatNumber(kpis.impressions),
        deltaText: `${kpis.impressionsDeltaPct >= 0 ? '+' : ''}${kpis.impressionsDeltaPct}% vs kỳ trước`,
        positive: kpis.impressionsDeltaPct > 0,
        negative: kpis.impressionsDeltaPct < 0,
        icon: <Eye className="h-4 w-4 text-sky-600 dark:text-sky-400" />,
      },
      {
        label: 'CTR trung bình',
        value: `${(kpis.ctr * 100).toFixed(2)}%`,
        deltaText: `${kpis.ctrDeltaPct >= 0 ? '+' : ''}${kpis.ctrDeltaPct.toFixed(2)} điểm %`,
        positive: kpis.ctrDeltaPct > 0,
        negative: kpis.ctrDeltaPct < 0,
        icon: <Percent className="h-4 w-4 text-violet-600 dark:text-violet-400" />,
      },
      {
        label: 'Vị trí trung bình',
        value: kpis.position > 0 ? kpis.position.toFixed(1) : '—',
        deltaText: `${kpis.positionDelta > 0 ? `+${kpis.positionDelta}` : kpis.positionDelta} bậc`,
        positive: kpis.positionDelta < 0,
        negative: kpis.positionDelta > 0,
        icon: <Target className="h-4 w-4 text-amber-600 dark:text-amber-400" />,
      },
    ]
    : []

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={overview?.siteUrl || cfg?.siteUrl || 'Chưa chọn Search Console Property'}
        title="SEO Performance & Auto-Optimization"
        description="Phân tích Google Search Console, tối ưu Rank Math an toàn và đo hiệu quả sau 28 ngày"
        actions={
          <>
            {cfg && (
              <div
                className={cn(
                  'inline-flex h-9 items-center gap-2 rounded-lg border px-3 text-xs font-medium',
                  cfg.dryRun
                    ? 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200'
                    : 'border-primary/40 bg-primary/10 text-primary',
                )}
                title="Đồng bộ trực tiếp vào job SEO chính (áp dụng cả bấm tay và lịch Cron)"
              >
                <span>Dry-Run: {cfg.dryRun ? 'BẬT' : 'TẮT'}</span>
                <Switch
                  checked={cfg.dryRun}
                  disabled={busyAction === 'dry-run'}
                  aria-label="Bật/tắt chế độ Dry-Run"
                  onCheckedChange={(checked) => void toggleDryRun(checked)}
                />
              </div>
            )}

            <Button
              variant="outline"
              size="icon"
              aria-label="Cài đặt Job SEO"
              title="Cài đặt nhanh Job SEO"
              onClick={openSettingsDrawer}
            >
              <SlidersHorizontal className="h-4 w-4" />
            </Button>

            <Button
              variant="outline"
              loading={busyAction === 'SYNC_ONLY'}
              disabled={isRunning || busyAction !== null}
              onClick={() => void triggerRun('SYNC_ONLY')}
            >
              <RefreshCw className="h-4 w-4" />
              Đồng bộ GSC
            </Button>

            <Button
              loading={busyAction === 'SYNC_AND_OPTIMIZE' || isRunning}
              disabled={busyAction !== null && busyAction !== 'SYNC_AND_OPTIMIZE'}
              onClick={() => void triggerRun('SYNC_AND_OPTIMIZE')}
            >
              <Play className="h-4 w-4" />
              {isRunning ? 'Đang chạy…' : 'Đồng bộ & Chạy'}
            </Button>
          </>
        }
      />

      {activeBannerRun && (
        <SeoLiveRunBanner
          run={activeBannerRun}
          refreshing={refreshingRun}
          cancelling={busyAction === `cancel-${activeBannerRun.id}`}
          onRefresh={() => void refreshRunMonitor()}
          onCancel={() => setCancelTargetRun(activeBannerRun)}
          onJumpToMonitor={jumpToMonitor}
        />
      )}

      {/* 4 Balanced KPI Cards */}
      {loading ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {[1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-28 rounded-xl" />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {kpiCards.map((kpi) => (
            <Card key={kpi.label}>
              <CardContent className="flex flex-col justify-between gap-3 p-5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-muted-foreground">{kpi.label}</span>
                  <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-muted">{kpi.icon}</span>
                </div>
                <div className="space-y-1">
                  <p className="text-2xl font-bold tracking-tight text-foreground tabular-nums">{kpi.value}</p>
                  <p
                    className={cn(
                      'inline-flex items-center gap-0.5 text-xs font-medium tabular-nums',
                      kpi.positive
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : kpi.negative
                          ? 'text-destructive'
                          : 'text-muted-foreground',
                    )}
                  >
                    {kpi.positive && <ArrowUpRight className="h-3.5 w-3.5" />}
                    {kpi.negative && <ArrowDownRight className="h-3.5 w-3.5" />}
                    {kpi.deltaText}
                  </p>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* Recharts Trend Chart */}
      <SeoTrendChart series={overview?.dailySeries || []} days={days} onChangeDays={(next) => void handleChangeDays(next)} />

      {/* Main Operations Card with Compact Impact Strip + 3 Tabs */}
      <div ref={monitorSectionRef}>
      <Card>
        <CardHeader className="gap-4 border-b border-border pb-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <Badge variant="default">
                <Sparkles className="h-3 w-3" />
                Hiệu quả 28 ngày: {impact ? `${impact.improved}/${impact.evaluated} cải thiện` : '0/0'}
              </Badge>
              {(overview?.pendingReviewCount ?? 0) > 0 && (
                <Badge variant="warning">{overview?.pendingReviewCount} URL chờ duyệt</Badge>
              )}
              {impact && impact.declined > 0 && (
                <Badge variant="destructive">{impact.declined} URL giảm cần xem xét Rollback</Badge>
              )}
            </div>
            {configRes?.nextExecutionAt && (
              <span className="text-xs text-muted-foreground tabular-nums">
                Lịch tự động kế tiếp: {formatDateVi(configRes.nextExecutionAt, true)}
              </span>
            )}
          </div>
        </CardHeader>

        <CardContent className="pt-5">
          <Tabs value={activeTab} onValueChange={setActiveTab}>
            <TabsList className="w-full justify-start overflow-x-auto sm:w-auto">
              <TabsTrigger value="runs">
                <Settings2 className="h-3.5 w-3.5" />
                Đợt chạy &amp; Chờ duyệt ({overview?.pendingReviewCount ?? 0})
              </TabsTrigger>
              <TabsTrigger value="history">
                <History className="h-3.5 w-3.5" />
                Lịch sử &amp; Impact 28d ({history.length})
              </TabsTrigger>
              <TabsTrigger value="articles">
                <FileText className="h-3.5 w-3.5" />
                Bài mới AI ({articles.length})
              </TabsTrigger>
            </TabsList>

            {/* Tab 1: Runs & Tasks */}
            <TabsContent value="runs" className="space-y-4">
              {runs.length > 0 && (
                <SeoRunMonitor
                  runs={runs}
                  selectedRunId={selectedRunId}
                  runDetail={runDetail}
                  refreshing={refreshingRun}
                  cancelling={runDetail !== null && busyAction === `cancel-${runDetail.id}`}
                  onSelectRun={(id) => void selectRun(id)}
                  onRefresh={() => void refreshRunMonitor()}
                  onCancel={(run) => setCancelTargetRun(run)}
                />
              )}

              {!runDetail ? (
                <EmptyState
                  icon={<Sparkles className="h-5 w-5" />}
                  title="Chưa có đợt chạy SEO nào"
                  description='Bấm "Đồng bộ & Chạy" để hệ thống phân tích Google Search Console và tạo danh sách đề xuất tối ưu.'
                />
              ) : runDetail.tasks.length === 0 ? (
                runDetail.status === 'RUNNING' ? (
                  <EmptyState
                    icon={<Loader2 className="h-5 w-5 animate-spin text-primary" />}
                    title={`Đợt chạy #${runDetail.id} đang thực thi (${runDetail.currentStepLabel || 'Đang xử lý'})`}
                    description="Danh sách URL cần tối ưu sẽ tự động hiển thị ngay sau khi hoàn tất bước đồng bộ Google Search Console (tự cập nhật mỗi 3 giây)."
                  />
                ) : runDetail.status === 'CANCELLED' ? (
                  <EmptyState
                    icon={<AlertCircle className="h-5 w-5 text-muted-foreground" />}
                    title={`Đợt chạy #${runDetail.id} đã được dừng`}
                    description="Bạn có thể bấm Đồng bộ GSC hoặc Đồng bộ & Chạy bất kỳ lúc nào để bắt đầu đợt mới."
                  />
                ) : runDetail.status === 'FAILED' ? (
                  <EmptyState
                    icon={<AlertCircle className="h-5 w-5 text-destructive" />}
                    title={`Đợt chạy #${runDetail.id} dừng do lỗi trước khi tạo danh sách URL`}
                    description={runDetail.errorDetails || 'Kiểm tra chi tiết lỗi ở thanh tiến độ phía trên và thử chạy lại.'}
                  />
                ) : (
                  <EmptyState
                    icon={<CheckCircle2 className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />}
                    title={
                      runDetail.mode === 'SYNC_ONLY'
                        ? `Đợt chạy #${runDetail.id} đã đồng bộ xong Google Search Console`
                        : `Đợt chạy #${runDetail.id} đã hoàn thành (0 URL cần tối ưu)`
                    }
                    description={
                      runDetail.mode === 'SYNC_ONLY'
                        ? 'Chế độ "Đồng bộ GSC" chỉ cập nhật biểu đồ và KPI mà không tạo tác vụ tối ưu URL. Bấm "Đồng bộ & Chạy" để AI phân tích đề xuất.'
                        : 'Không có URL nào đạt ngưỡng cơ hội SEO trong kỳ này hoặc các URL đã nằm trong thời gian chờ cooldown.'
                    }
                  />
                )
              ) : (
                <div className="overflow-hidden rounded-lg border border-border">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>URL</TableHead>
                        <TableHead>Loại / Vấn đề</TableHead>
                        <TableHead>Trạng thái</TableHead>
                        <TableHead className="text-right">Tự tin</TableHead>
                        <TableHead className="text-right">Thao tác</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {runDetail.tasks.map((task) => (
                        <TableRow key={task.id}>
                          <TableCell className="max-w-[320px]">
                            <a
                              href={task.url}
                              target="_blank"
                              rel="noreferrer"
                              title={task.url}
                              className="block truncate font-mono text-xs text-foreground hover:text-primary hover:underline"
                            >
                              {task.url}
                            </a>
                            {task.errorMessage && (
                              <p className="mt-0.5 truncate text-xs text-destructive" title={task.errorMessage}>
                                {task.errorMessage}
                              </p>
                            )}
                          </TableCell>
                          <TableCell>
                            <div className="flex flex-wrap items-center gap-1">
                              <Badge variant="secondary">{task.postType || '—'}</Badge>
                              <Badge variant="outline">{task.issueType}</Badge>
                            </div>
                          </TableCell>
                          <TableCell>
                            <div className="space-y-0.5">
                              {taskStatusBadge(task.status)}
                              <p className="font-mono text-[11px] text-muted-foreground">{task.currentStep}</p>
                            </div>
                          </TableCell>
                          <TableCell className="text-right text-xs font-medium tabular-nums">
                            {task.confidenceScore !== null ? `${task.confidenceScore}%` : '—'}
                          </TableCell>
                          <TableCell className="text-right">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              {task.proposalJson && (
                                <Button
                                  size="sm"
                                  variant={task.status === 'APPLIED' ? 'outline' : 'default'}
                                  onClick={() => {
                                    setModalError('')
                                    setSelectedTask(task)
                                  }}
                                >
                                  {task.status === 'APPLIED' ? 'Xem Diff' : 'Xem / Duyệt'}
                                </Button>
                              )}
                              {task.status === 'FAILED' && (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  loading={busyAction === `retry-${task.id}`}
                                  onClick={() => void handleRetry(task)}
                                >
                                  <RotateCcw className="h-3.5 w-3.5" />
                                  Retry
                                </Button>
                              )}
                              <Button
                                size="icon-sm"
                                variant="ghost"
                                aria-label={`Xem log Task #${task.id}`}
                                title="Xem Log chi tiết"
                                onClick={() => void openLogsDrawer(task)}
                              >
                                <ScrollText className="h-4 w-4" />
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </TabsContent>

            {/* Tab 2: History & 28d Impact */}
            <TabsContent value="history">
              {history.length === 0 ? (
                <EmptyState
                  icon={<History className="h-5 w-5" />}
                  title="Chưa có lịch sử áp dụng nào"
                  description="Các thay đổi được tự động áp dụng hoặc duyệt qua Approve & Apply sẽ lưu backup tại đây để hỗ trợ 1-Click Rollback."
                />
              ) : (
                <div className="overflow-hidden rounded-lg border border-border">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>URL &amp; Tiêu đề mới</TableHead>
                        <TableHead>Phạm vi</TableHead>
                        <TableHead>Ngày áp dụng</TableHead>
                        <TableHead className="text-right">Clicks (Trước → 28d)</TableHead>
                        <TableHead>Impact 28d</TableHead>
                        <TableHead className="text-right">Thao tác</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {history.map((item) => (
                        <TableRow key={item.id}>
                          <TableCell className="max-w-[300px]">
                            <a
                              href={item.url}
                              target="_blank"
                              rel="noreferrer"
                              title={item.url}
                              className="block truncate font-mono text-xs text-foreground hover:text-primary hover:underline"
                            >
                              {item.url}
                            </a>
                            <p className="mt-0.5 truncate text-xs text-muted-foreground">
                              {item.afterJson?.rankMath?.seoTitle || '—'}
                            </p>
                          </TableCell>
                          <TableCell>
                            <div className="flex flex-wrap gap-1">
                              <Badge variant="secondary">{item.postType}</Badge>
                              <Badge variant="outline">{item.actionScope}</Badge>
                            </div>
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground tabular-nums">
                            <p>{formatDateVi(item.appliedAt)}</p>
                            <p className="text-[11px]">by {item.appliedBy}</p>
                          </TableCell>
                          <TableCell className="text-right text-xs tabular-nums">
                            <p className="font-medium text-foreground">
                              {formatNumber(item.baselineClicks)} →{' '}
                              {item.post28dClicks !== null ? formatNumber(item.post28dClicks) : '…'}
                            </p>
                            <p className="text-[11px] text-muted-foreground">
                              CTR {(item.baselineCtr * 100).toFixed(2)}% →{' '}
                              {item.post28dCtr !== null ? `${(item.post28dCtr * 100).toFixed(2)}%` : '…'}
                            </p>
                          </TableCell>
                          <TableCell>
                            {item.isRolledBack ? (
                              <Badge variant="outline">Đã Rollback</Badge>
                            ) : item.impactStatus ? (
                              <Badge
                                variant={
                                  item.impactStatus === 'IMPROVED'
                                    ? 'success'
                                    : item.impactStatus === 'DECLINED'
                                      ? 'destructive'
                                      : 'secondary'
                                }
                              >
                                {item.impactStatus}
                              </Badge>
                            ) : (
                              <span className="text-xs text-muted-foreground">Chờ đủ 28 ngày</span>
                            )}
                          </TableCell>
                          <TableCell className="text-right">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => setSelectedHistoryItem(item)}
                              >
                                Xem Diff
                              </Button>
                              {!item.isRolledBack && (
                                <Button
                                  size="sm"
                                  variant="destructive-outline"
                                  onClick={() => setRollbackTarget(item)}
                                >
                                  <RotateCcw className="h-3.5 w-3.5" />
                                  Rollback
                                </Button>
                              )}
                            </div>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </TabsContent>

            {/* Tab 3: AI Tracked Articles */}
            <TabsContent value="articles">
              {articles.length === 0 ? (
                <EmptyState
                  icon={<FileText className="h-5 w-5" />}
                  title="Chưa có bài viết nào được ghi nhận"
                  description="Các bài viết tạo tự động từ SeoArticleWorkflow sẽ tự động hiển thị tại đây và cập nhật permalink thật khi xuất bản."
                />
              ) : (
                <div className="overflow-hidden rounded-lg border border-border">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Bài viết</TableHead>
                        <TableHead>Trạng thái WP</TableHead>
                        <TableHead>Từ khóa chính</TableHead>
                        <TableHead className="text-right">Clicks</TableHead>
                        <TableHead className="text-right">Impressions</TableHead>
                        <TableHead className="text-right">CTR</TableHead>
                        <TableHead className="text-right">Vị trí</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {articles.map((art) => (
                        <TableRow key={art.id}>
                          <TableCell className="max-w-[300px]">
                            <a
                              href={art.url}
                              target="_blank"
                              rel="noreferrer"
                              title={art.title}
                              className="block truncate font-medium text-foreground hover:text-primary hover:underline"
                            >
                              {art.title}
                            </a>
                            <p className="truncate font-mono text-[11px] text-muted-foreground">{art.url}</p>
                          </TableCell>
                          <TableCell>
                            <Badge variant={art.wpStatus === 'publish' ? 'success' : 'warning'}>{art.wpStatus}</Badge>
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground">{art.focusKeyword || '—'}</TableCell>
                          <TableCell className="text-right text-xs font-medium tabular-nums">
                            {formatNumber(art.clicks)}
                          </TableCell>
                          <TableCell className="text-right text-xs tabular-nums">
                            {formatNumber(art.impressions)}
                          </TableCell>
                          <TableCell className="text-right text-xs tabular-nums">
                            {art.ctr !== null ? `${(art.ctr * 100).toFixed(2)}%` : '—'}
                          </TableCell>
                          <TableCell className="text-right text-xs tabular-nums">
                            {art.position !== null ? art.position.toFixed(1) : '—'}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </TabsContent>
          </Tabs>
        </CardContent>
      </Card>
      </div>

      {/* Quick Settings Slide-over Sheet */}
      <Sheet open={settingsOpen} onOpenChange={setSettingsOpen}>
        <SheetContent>
          <SheetHeader>
            <SheetTitle>Cài đặt Job SEO chính</SheetTitle>
            <SheetDescription>
              Lịch kế tiếp: {formatDateVi(configRes?.nextExecutionAt, true)} ({configRes?.timezone || 'Asia/Ho_Chi_Minh'})
            </SheetDescription>
          </SheetHeader>
          <SheetBody>
            <form id="seo-settings-form" className="space-y-5" onSubmit={saveQuickSettings}>
              <div className="flex items-center justify-between gap-4 rounded-lg border border-border bg-muted/30 p-3.5">
                <div>
                  <p className="text-sm font-medium text-foreground">Tự động áp dụng SEO Meta</p>
                  <p className="text-xs text-muted-foreground">
                    Chỉ có hiệu lực khi tắt Dry-Run và đề xuất đạt 100% Guardrail
                  </p>
                </div>
                <Switch checked={draftAutoApply} onCheckedChange={setDraftAutoApply} />
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="seo-max-urls">Số URL tối đa / đợt (1–20)</Label>
                  <Input
                    id="seo-max-urls"
                    type="number"
                    required
                    min={1}
                    max={20}
                    step={1}
                    value={draftMaxUrls}
                    onChange={(e) => setDraftMaxUrls(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="seo-min-conf">Ngưỡng tự tin AI (0–100)</Label>
                  <Input
                    id="seo-min-conf"
                    type="number"
                    required
                    min={0}
                    max={100}
                    step={1}
                    value={draftMinConf}
                    onChange={(e) => setDraftMinConf(e.target.value)}
                  />
                </div>
              </div>

              <div className="space-y-2.5">
                <Label>Nhóm Zalo OA nhận báo cáo tóm tắt</Label>
                {zaloGroups.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-border p-3 text-xs text-muted-foreground">
                    Chưa kết nối Zalo OA hoặc chưa tải được danh sách nhóm GMF.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {zaloGroups.map((group) => {
                      const checked = draftZaloIds.includes(group.groupId)
                      return (
                        <label
                          key={group.groupId}
                          className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-border bg-card p-2.5 text-xs hover:bg-muted/40"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) =>
                              setDraftZaloIds((prev) =>
                                e.target.checked
                                  ? [...prev, group.groupId]
                                  : prev.filter((id) => id !== group.groupId),
                              )
                            }
                            className="h-4 w-4 accent-[#72a440]"
                          />
                          <div className="min-w-0">
                            <p className="truncate font-medium text-foreground">{group.name}</p>
                            <p className="truncate font-mono text-[11px] text-muted-foreground">{group.groupId}</p>
                          </div>
                        </label>
                      )
                    })}
                  </div>
                )}
              </div>
            </form>
          </SheetBody>
          <SheetFooter>
            <Button variant="outline" onClick={() => setSettingsOpen(false)}>Hủy</Button>
            <Button type="submit" form="seo-settings-form" loading={busyAction === 'save-settings'}>
              Lưu cài đặt
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      {/* Task Logs Slide-over Sheet */}
      <Sheet
        open={Boolean(logDrawerTask)}
        onOpenChange={(open) => {
          if (!open) setLogDrawerTask(null)
        }}
      >
        <SheetContent>
          <SheetHeader>
            <SheetTitle>Nhật ký xử lý Task #{logDrawerTask?.id}</SheetTitle>
            <SheetDescription className="break-all font-mono">{logDrawerTask?.url}</SheetDescription>
          </SheetHeader>
          <SheetBody>
            {loadingLogs ? (
              <div className="space-y-3">
                {[1, 2, 3].map((i) => (
                  <Skeleton key={i} className="h-14 w-full" />
                ))}
              </div>
            ) : taskLogs.length === 0 ? (
              <EmptyState icon={<ScrollText className="h-5 w-5" />} title="Chưa có log cho URL này" />
            ) : (
              <div className="space-y-3">
                {taskLogs.map((log) => (
                  <div key={log.id} className="rounded-lg border border-border bg-muted/20 p-3 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <Badge
                          variant={
                            log.level === 'ERROR' ? 'destructive' : log.level === 'WARN' ? 'warning' : 'info'
                          }
                        >
                          {log.level}
                        </Badge>
                        <code className="font-mono text-[11px] text-foreground">{log.stepName}</code>
                      </div>
                      <span className="text-[11px] text-muted-foreground tabular-nums">
                        {formatDateVi(log.createdAt, true)}
                      </span>
                    </div>
                    <p className="mt-2 leading-relaxed text-foreground">{log.message}</p>
                  </div>
                ))}
              </div>
            )}
          </SheetBody>
        </SheetContent>
      </Sheet>

      {/* Approve / Diff Dialog */}
      {selectedTask && (
        <SeoDiffModal
          task={selectedTask}
          busy={busyAction === 'approve' || busyAction === 'reject'}
          error={modalError}
          onClose={() => setSelectedTask(null)}
          onApprove={(overrides) => void handleApprove(overrides)}
          onReject={() => void handleReject()}
        />
      )}

      {/* History Read-Only Diff Dialog */}
      {selectedHistoryItem && (
        <SeoHistoryDiffModal item={selectedHistoryItem} onClose={() => setSelectedHistoryItem(null)} />
      )}

      {/* Cancel Running Workflow Confirmation AlertDialog */}
      <ConfirmDialog
        open={Boolean(cancelTargetRun)}
        onOpenChange={(open) => {
          if (!open) setCancelTargetRun(null)
        }}
        title={`Ngừng đợt chạy SEO #${cancelTargetRun?.id ?? ''}?`}
        description="Hệ thống sẽ dừng workflow đang chạy và đánh dấu các URL chưa xử lý là bỏ qua. Dữ liệu GSC đã đồng bộ vẫn được giữ nguyên."
        confirmLabel="Ngừng chạy ngay"
        variant="destructive"
        loading={cancelTargetRun !== null && busyAction === `cancel-${cancelTargetRun.id}`}
        onConfirm={confirmCancelRun}
      />

      {/* Rollback Confirmation AlertDialog */}
      <ConfirmDialog
        open={Boolean(rollbackTarget)}
        onOpenChange={(open) => {
          if (!open) setRollbackTarget(null)
        }}
        title="Xác nhận 1-Click Rollback"
        description={`Khôi phục WordPress #${rollbackTarget?.wpPostId ?? ''} (${rollbackTarget?.url ?? ''}) về nguyên bản trước khi tối ưu${rollbackTarget?.actionScope === 'META_AND_FAQ' ? ' (bao gồm cả nội dung bài viết)' : ''} và xóa LiteSpeed Cache?`}
        confirmLabel="Khôi phục nguyên bản"
        variant="destructive"
        loading={rollbackTarget !== null && busyAction === `rollback-${rollbackTarget.id}`}
        onConfirm={confirmRollback}
      />
    </div>
  )
}
