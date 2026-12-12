import { FileText, Globe, History, Play, Plus, RefreshCw, Settings2, SlidersHorizontal, Sparkles } from 'lucide-react'
import { useState } from 'react'
import type { SeoSite } from '../../api'
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  ConfirmDialog,
  EmptyState,
  PageHeader,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '../../components/ui'
import { cn, formatDateVi } from '../../lib/utils'
import { SeoDiffModal } from './SeoDiffModal'
import { SeoHistoryDiffModal } from './SeoHistoryDiffModal'
import { SeoHistoryTable } from './SeoHistoryTable'
import { SeoKpiCards } from './SeoKpiCards'
import { SeoQuickSettingsSheet } from './SeoQuickSettingsSheet'
import { SeoLiveRunBanner, SeoRunMonitor } from './SeoRunMonitor'
import { SeoSiteManagerSheet } from './SeoSiteManagerSheet'
import { SeoTaskLogsSheet } from './SeoTaskLogsSheet'
import { SeoTasksTable } from './SeoTasksTable'
import { SeoTrackedArticlesTable } from './SeoTrackedArticlesTable'
import { SeoTrendChart } from './SeoTrendChart'
import { useSeoDashboard } from './useSeoDashboard'

export function SeoDashboardPage() {
  const {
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
  } = useSeoDashboard()
  const [siteSheetOpen, setSiteSheetOpen] = useState(false)
  const [editingSite, setEditingSite] = useState<SeoSite | null>(null)
  const cfg = configRes?.config
  const impact = overview?.impactSummary

  function openCreateSiteSheet() {
    setEditingSite(null)
    setSiteSheetOpen(true)
  }

  function openEditSiteSheet(targetSite: SeoSite) {
    setEditingSite(targetSite)
    setSiteSheetOpen(true)
  }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={selectedSite?.gscSiteUrl || overview?.siteUrl || cfg?.siteUrl || 'Chưa chọn Search Console Property'}
        title="SEO Performance & Auto-Optimization"
        description="Phân tích Google Search Console, tối ưu Rank Math an toàn và đo hiệu quả sau 28 ngày"
        actions={
          <>
            <Button
              variant="outline"
              loading={busyAction === 'SYNC_ONLY'}
              disabled={!selectedSiteId || isRunning || busyAction !== null}
              onClick={() => void triggerRun('SYNC_ONLY')}
            >
              <RefreshCw className="h-4 w-4" />
              Đồng bộ GSC
            </Button>

            <Button
              loading={busyAction === 'SYNC_AND_OPTIMIZE' || isRunning}
              disabled={!selectedSiteId || (busyAction !== null && busyAction !== 'SYNC_AND_OPTIMIZE')}
              onClick={() => void triggerRun('SYNC_AND_OPTIMIZE')}
            >
              <Play className="h-4 w-4" />
              {isRunning ? 'Đang chạy…' : 'Đồng bộ & Chạy'}
            </Button>
          </>
        }
      />

      {/* Site Selector & Run Mode Toolbar */}
      <div className="flex flex-col gap-3 rounded-xl border border-border bg-card px-4 py-3 md:flex-row md:items-center md:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          {sites.length > 0 && (
            <Select
              value={selectedSiteId !== null ? String(selectedSiteId) : undefined}
              onValueChange={(value) => void selectSite(Number(value))}
            >
              <SelectTrigger className="w-full sm:w-[230px]" aria-label="Chọn website SEO">
                <SelectValue placeholder="Chọn website SEO" />
              </SelectTrigger>
              <SelectContent>
                {sites.map((site) => (
                  <SelectItem key={site.id} value={String(site.id)}>
                    {site.name}
                    {site.isDefault ? ' (Mặc định)' : ''}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}

          {selectedSite && (
            <Button size="sm" variant="outline" onClick={() => openEditSiteSheet(selectedSite)}>
              <Globe className="h-3.5 w-3.5" />
              Quản lý site
            </Button>
          )}

          <Button size="sm" variant="outline" onClick={openCreateSiteSheet}>
            <Plus className="h-3.5 w-3.5" />
            Thêm site
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {cfg && (
            <div
              className={cn(
                'inline-flex h-8 items-center gap-2 rounded-lg border px-2.5 text-xs font-medium',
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
            size="sm"
            variant="outline"
            disabled={!selectedSiteId}
            onClick={openSettingsDrawer}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            Cài đặt Job
          </Button>
        </div>
      </div>

      {!loading && sites.length === 0 ? (
        <EmptyState
          icon={<Globe className="h-5 w-5" />}
          title="Chưa có website SEO nào"
          description="Thêm website đầu tiên, gắn Search Console Property và kết nối WordPress để bắt đầu theo dõi hiệu suất và tối ưu SEO tự động."
          action={
            <Button onClick={openCreateSiteSheet}>
              <Plus className="h-4 w-4" />
              Thêm website
            </Button>
          }
        />
      ) : (
        <>
          {activeBannerRun && (
            <SeoLiveRunBanner
              run={activeBannerRun}
              cancelling={busyAction === `cancel-${activeBannerRun.id}`}
              onCancel={() => setCancelTargetRun(activeBannerRun)}
              onJumpToMonitor={jumpToMonitor}
            />
          )}

          <SeoKpiCards loading={loading} days={days} kpis={overview?.kpis} />

          <SeoTrendChart
            series={overview?.dailySeries || []}
            days={days}
            onChangeDays={(next) => void handleChangeDays(next)}
          />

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

                <SeoTasksTable
                  runDetail={runDetail}
                  busyAction={busyAction}
                  onOpenDiff={(task) => {
                    setModalError('')
                    setSelectedTask(task)
                  }}
                  onRetry={(task) => void handleRetry(task)}
                  onOpenLogs={(task) => void openLogsDrawer(task)}
                />
              </TabsContent>

              <TabsContent value="history">
                <SeoHistoryTable
                  history={history}
                  onViewDiff={(item) => setSelectedHistoryItem(item)}
                  onRequestRollback={(item) => setRollbackTarget(item)}
                />
              </TabsContent>

              <TabsContent value="articles">
                <SeoTrackedArticlesTable articles={articles} />
              </TabsContent>
            </Tabs>
          </CardContent>
        </Card>
          </div>
        </>
      )}

      <SeoSiteManagerSheet
        open={siteSheetOpen}
        onOpenChange={setSiteSheetOpen}
        site={editingSite}
        canDelete={sites.length > 1}
        onSaved={async (saved) => {
          setSiteSheetOpen(false)
          await reloadSites(saved.id)
        }}
        onWpSaved={async (saved) => {
          setEditingSite((prev) => (prev && prev.id === saved.id ? saved : prev))
          await reloadSites(saved.id)
        }}
        onDeleted={async () => {
          setSiteSheetOpen(false)
          await reloadSites()
        }}
      />

      <SeoQuickSettingsSheet
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        siteId={selectedSiteId}
        configRes={configRes}
        zaloGroups={zaloGroups}
        draftAutoApply={draftAutoApply}
        setDraftAutoApply={setDraftAutoApply}
        draftMaxUrls={draftMaxUrls}
        setDraftMaxUrls={setDraftMaxUrls}
        draftMinConf={draftMinConf}
        setDraftMinConf={setDraftMinConf}
        draftZaloIds={draftZaloIds}
        setDraftZaloIds={setDraftZaloIds}
        draftSkillOverride={draftSkillOverride}
        setDraftSkillOverride={setDraftSkillOverride}
        saving={busyAction === 'save-settings'}
        onSubmit={(e) => void saveQuickSettings(e)}
      />

      <SeoTaskLogsSheet
        task={logDrawerTask}
        logs={taskLogs}
        loading={loadingLogs}
        onClose={() => setLogDrawerTask(null)}
      />

      {selectedTask && (
        <SeoDiffModal
          task={selectedTask}
          siteWpUrl={selectedSite?.wpSiteUrl}
          busy={busyAction === 'approve' || busyAction === 'reject'}
          error={modalError}
          onClose={() => {
            setModalError('')
            setSelectedTask(null)
          }}
          onApprove={(overrides) => void handleApprove(overrides)}
          onReject={() => void handleReject()}
        />
      )}

      {selectedHistoryItem && (
        <SeoHistoryDiffModal item={selectedHistoryItem} onClose={() => setSelectedHistoryItem(null)} />
      )}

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
