import {
  AlertCircle,
  Ban,
  Calendar,
  CheckCircle2,
  Circle,
  Clock,
  Globe,
  Layers,
  Loader2,
  MinusCircle,
  RefreshCw,
  Sparkles,
  Square,
  XCircle,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import type { SeoOptimizationRun, SeoRunDetailResponse, SeoRunStepItem } from '../../api'
import {
  Badge,
  Button,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../components/ui'
import { cn, formatDateVi, formatNumber } from '../../lib/utils'

function formatDuration(startedAt: string, finishedAt: string | null, nowMs: number): string {
  const startMs = Date.parse(startedAt)
  if (Number.isNaN(startMs)) return '—'
  const endMs = finishedAt ? Date.parse(finishedAt) : nowMs
  const sec = Math.max(0, Math.floor((endMs - startMs) / 1000))
  if (sec < 60) return `${sec}s`
  const min = Math.floor(sec / 60)
  const remSec = sec % 60
  return `${min}p ${remSec}s`
}

function runStatusBadge(status: SeoOptimizationRun['status']) {
  if (status === 'RUNNING') {
    return (
      <Badge variant="default" className="gap-1.5">
        <Loader2 className="h-3 w-3 animate-spin" />
        Đang chạy
      </Badge>
    )
  }
  if (status === 'COMPLETED') {
    return (
      <Badge variant="success" className="gap-1">
        <CheckCircle2 className="h-3 w-3" />
        Hoàn thành
      </Badge>
    )
  }
  if (status === 'PARTIAL_FAILED') {
    return (
      <Badge variant="warning" className="gap-1">
        <AlertCircle className="h-3 w-3" />
        Hoàn thành một phần
      </Badge>
    )
  }
  if (status === 'CANCELLED') {
    return (
      <Badge variant="outline" className="gap-1">
        <Ban className="h-3 w-3" />
        Đã dừng
      </Badge>
    )
  }
  return (
    <Badge variant="destructive" className="gap-1">
      <XCircle className="h-3 w-3" />
      Thất bại
    </Badge>
  )
}

function StepIcon({ status }: { status: SeoRunStepItem['status'] }) {
  if (status === 'RUNNING') {
    return <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-primary" />
  }
  if (status === 'COMPLETED') {
    return <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
  }
  if (status === 'FAILED') {
    return <XCircle className="h-3.5 w-3.5 shrink-0 text-destructive" />
  }
  if (status === 'SKIPPED') {
    return <MinusCircle className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
  }
  return <Circle className="h-3.5 w-3.5 shrink-0 text-muted-foreground/45" />
}

export interface SeoLiveRunBannerProps {
  run: SeoOptimizationRun
  cancelling: boolean
  onCancel: () => void
  onJumpToMonitor: () => void
}

export function SeoLiveRunBanner({
  run,
  cancelling,
  onCancel,
  onJumpToMonitor,
}: SeoLiveRunBannerProps) {
  const [nowMs, setNowMs] = useState(() => Date.now())

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  const steps = run.steps ?? []
  const activeIdx = steps.findIndex((s) => s.status === 'RUNNING')
  const activeStep = activeIdx >= 0 ? steps[activeIdx] : steps.find((s) => s.key === run.currentStep)
  const stepText = activeIdx >= 0
    ? `Bước ${activeIdx + 1}/${steps.length}: ${activeStep?.label ?? run.currentStepLabel ?? 'Đang xử lý'}`
    : (run.currentStepLabel || 'Đang xử lý')

  return (
    <div
      role="status"
      aria-live="polite"
      className="flex flex-col gap-3 rounded-xl border border-primary/35 bg-primary/5 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex min-w-0 items-center gap-3">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary">
          <Loader2 className="h-4 w-4 animate-spin" />
        </span>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-sm font-semibold text-foreground">Run #{run.id} đang chạy</span>
            <span className="text-xs font-medium text-primary">{stepText}</span>
            <span className="inline-flex items-center gap-1 text-xs text-muted-foreground tabular-nums">
              · <Clock className="h-3 w-3" />
              {formatDuration(run.startedAt, null, nowMs)}
            </span>
          </div>
          <p className="truncate text-xs text-muted-foreground" title={activeStep?.summary || undefined}>
            {activeStep?.summary || 'Đang đồng bộ và xử lý dữ liệu trong nền · Tự động cập nhật mỗi 3 giây'}
          </p>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        <Button size="sm" variant="outline" onClick={onJumpToMonitor}>
          Xem chi tiết
        </Button>
        <Button size="sm" variant="destructive-outline" loading={cancelling} onClick={onCancel}>
          <Square className="h-3.5 w-3.5 fill-current" />
          Ngừng chạy
        </Button>
      </div>
    </div>
  )
}

export interface SeoRunMonitorProps {
  runs: SeoOptimizationRun[]
  selectedRunId: number | null
  runDetail: SeoRunDetailResponse | null
  refreshing: boolean
  cancelling: boolean
  onSelectRun: (runId: number) => void
  onRefresh: () => void
  onCancel: (run: SeoOptimizationRun) => void
}

export function SeoRunMonitor({
  runs,
  selectedRunId,
  runDetail,
  refreshing,
  cancelling,
  onSelectRun,
  onRefresh,
  onCancel,
}: SeoRunMonitorProps) {
  const [nowMs, setNowMs] = useState(() => Date.now())
  const isRunning = runDetail?.status === 'RUNNING'

  useEffect(() => {
    if (!isRunning) return
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [isRunning])

  const progressPct =
    runDetail && runDetail.totalUrls > 0
      ? Math.min(100, Math.round((runDetail.processedUrls / runDetail.totalUrls) * 100))
      : runDetail?.status === 'COMPLETED'
        ? 100
        : 0

  const steps = runDetail?.steps ?? []

  return (
    <div className="rounded-xl border border-border bg-muted/20">
      {/* Row 1: Clean toolbar — Selector + Status on left, Actions only on right */}
      <div className="flex flex-col gap-3 border-b border-border/70 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 flex-wrap items-center gap-2.5">
          <div className="w-full sm:w-72">
            <Select
              value={selectedRunId ? String(selectedRunId) : undefined}
              onValueChange={(val) => onSelectRun(Number(val))}
            >
              <SelectTrigger aria-label="Chọn đợt chạy SEO">
                <SelectValue placeholder="Chọn đợt chạy" />
              </SelectTrigger>
              <SelectContent>
                {runs.map((r) => (
                  <SelectItem key={r.id} value={String(r.id)}>
                    Run #{r.id} · {r.mode === 'SYNC_ONLY' ? 'Sync GSC' : 'Tối ưu'} · {r.dryRun ? 'Dry-Run' : 'Live'} · {r.status}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {runDetail && runStatusBadge(runDetail.status)}
        </div>

        {runDetail && (
          <div className="flex shrink-0 items-center gap-2">
            {runDetail.status === 'RUNNING' && (
              <Button
                size="sm"
                variant="destructive-outline"
                loading={cancelling}
                onClick={() => onCancel(runDetail)}
              >
                <Square className="h-3.5 w-3.5 fill-current" />
                Ngừng chạy
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              loading={refreshing}
              onClick={onRefresh}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Làm mới
            </Button>
          </div>
        )}
      </div>

      {/* Row 2: Structured metadata bar + aligned URL progress */}
      {runDetail && (
        <div className="flex flex-col gap-2.5 border-b border-border/70 bg-card/50 px-4 py-2.5 text-xs text-muted-foreground lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 tabular-nums">
            <span className="inline-flex items-center gap-1.5 text-foreground">
              <Clock className="h-3.5 w-3.5 text-muted-foreground" />
              {formatDateVi(runDetail.startedAt, true)}
              <span className="text-muted-foreground">
                ({formatDuration(runDetail.startedAt, runDetail.finishedAt, nowMs)})
              </span>
            </span>

            <span className="text-border">•</span>
            <span>
              Chế độ:{' '}
              <strong className="font-medium text-foreground">
                {runDetail.mode === 'SYNC_ONLY' ? 'Chỉ đồng bộ GSC' : runDetail.dryRun ? 'Dry-Run' : 'Live'}
              </strong>
            </span>

            {runDetail.gscPeriod && (
              <>
                <span className="text-border">•</span>
                <span className="inline-flex items-center gap-1 font-mono text-[11px] text-foreground">
                  <Calendar className="h-3 w-3 text-primary" />
                  {runDetail.gscPeriod.currentStart} → {runDetail.gscPeriod.currentEnd}
                </span>
              </>
            )}

            <span className="text-border">•</span>
            <span>{formatNumber(runDetail.totalTokens)} tokens</span>

            <span className="text-border">•</span>
            <span>
              Zalo:{' '}
              <strong className={cn('font-medium', runDetail.notifiedAt ? 'text-emerald-600 dark:text-emerald-400' : 'text-foreground')}>
                {runDetail.notifiedAt ? 'Đã gửi' : 'Chưa gửi'}
              </strong>
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-2.5 tabular-nums">
            <div className="h-1.5 w-28 overflow-hidden rounded-full bg-border">
              <div
                className={cn(
                  'h-full transition-all',
                  runDetail.status === 'FAILED'
                    ? 'bg-destructive'
                    : runDetail.status === 'CANCELLED'
                      ? 'bg-muted-foreground'
                      : 'bg-primary',
                )}
                style={{ width: `${progressPct}%` }}
              />
            </div>
            <span className="font-medium text-foreground">
              {runDetail.processedUrls}/{runDetail.totalUrls} URL
            </span>
          </div>
        </div>
      )}

      {runDetail && runDetail.appliedSkills && runDetail.appliedSkills.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 border-b border-border/70 bg-card/30 px-4 py-2 text-xs">
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
            <Sparkles className="h-3 w-3 text-primary" />
            Bộ Skill áp dụng:
          </span>
          {runDetail.appliedSkills.map((skill) => (
            <Badge
              key={skill.id}
              variant={skill.scope === 'SITE' ? 'default' : 'secondary'}
              className="gap-1 text-[11px]"
            >
              {skill.scope === 'GLOBAL' ? (
                <Globe className="h-3 w-3 opacity-75" />
              ) : (
                <Layers className="h-3 w-3 opacity-75" />
              )}
              {skill.name}
            </Badge>
          ))}
        </div>
      )}

      {/* Row 3 & 4: Error banner (if any) + Compact 5-step progress track */}
      <div className="space-y-3 p-4">
        {runDetail?.errorDetails && (
          <div className="flex items-start gap-2.5 rounded-lg border border-destructive/40 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <div className="min-w-0 space-y-0.5">
              <p className="font-semibold">Chi tiết lỗi đợt chạy #{runDetail.id}</p>
              <p className="break-words text-destructive/90">{runDetail.errorDetails}</p>
            </div>
          </div>
        )}

        {steps.length > 0 && (
          <ol className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-5">
            {steps.map((step, index) => (
              <li
                key={step.key}
                className={cn(
                  'flex min-w-0 flex-col gap-1 rounded-lg border bg-card px-3 py-2.5 transition-colors',
                  step.status === 'RUNNING' && 'border-primary/60 bg-primary/5 ring-1 ring-primary/15',
                  step.status === 'FAILED' && 'border-destructive/50 bg-destructive/5',
                  step.status === 'COMPLETED' && 'border-border',
                  (step.status === 'PENDING' || step.status === 'SKIPPED') && 'border-border/60 opacity-70',
                )}
              >
                <div className="flex items-center gap-1.5">
                  <StepIcon status={step.status} />
                  <span className="text-[11px] font-medium text-muted-foreground tabular-nums">
                    Bước {index + 1}
                  </span>
                </div>
                <p className="truncate text-xs font-semibold text-foreground" title={step.label}>
                  {step.label}
                </p>
                <p
                  className={cn(
                    'line-clamp-2 text-[11px] leading-snug',
                    step.status === 'FAILED' ? 'text-destructive' : 'text-muted-foreground',
                  )}
                  title={step.summary || undefined}
                >
                  {step.summary || (step.status === 'PENDING' ? 'Đang chờ…' : step.status === 'SKIPPED' ? 'Đã bỏ qua' : 'Hoàn tất')}
                </p>
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  )
}
