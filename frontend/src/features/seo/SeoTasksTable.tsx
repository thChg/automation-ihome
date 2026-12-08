import { AlertCircle, CheckCircle2, Loader2, RotateCcw, ScrollText, Sparkles } from 'lucide-react'
import type { SeoRunDetailResponse, SeoUrlTask } from '../../api'
import {
  Badge,
  Button,
  EmptyState,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../../components/ui'

function taskStatusBadge(status: SeoUrlTask['status']) {
  if (status === 'APPLIED') return <Badge variant="success">APPLIED</Badge>
  if (status === 'FAILED') return <Badge variant="destructive">FAILED</Badge>
  if (status === 'PENDING_APPROVAL' || status === 'DRY_RUN_READY' || status === 'NEEDS_REVIEW') {
    return <Badge variant="warning">{status}</Badge>
  }
  if (status === 'RUNNING') return <Badge variant="info">RUNNING</Badge>
  return <Badge variant="secondary">{status}</Badge>
}

interface SeoTasksTableProps {
  runDetail: SeoRunDetailResponse | null
  busyAction: string | null
  onOpenDiff: (task: SeoUrlTask) => void
  onRetry: (task: SeoUrlTask) => void
  onOpenLogs: (task: SeoUrlTask) => void
}

export function SeoTasksTable({
  runDetail,
  busyAction,
  onOpenDiff,
  onRetry,
  onOpenLogs,
}: SeoTasksTableProps) {
  if (!runDetail) {
    return (
      <EmptyState
        icon={<Sparkles className="h-5 w-5" />}
        title="Chưa có đợt chạy SEO nào"
        description='Bấm "Đồng bộ & Chạy" để hệ thống phân tích Google Search Console và tạo danh sách đề xuất tối ưu.'
      />
    )
  }

  if (runDetail.tasks.length === 0) {
    if (runDetail.status === 'RUNNING') {
      return (
        <EmptyState
          icon={<Loader2 className="h-5 w-5 animate-spin text-primary" />}
          title={`Đợt chạy #${runDetail.id} đang thực thi (${runDetail.currentStepLabel || 'Đang xử lý'})`}
          description="Danh sách URL cần tối ưu sẽ tự động hiển thị ngay sau khi hoàn tất bước đồng bộ Google Search Console (tự cập nhật mỗi 3 giây)."
        />
      )
    }
    if (runDetail.status === 'CANCELLED') {
      return (
        <EmptyState
          icon={<AlertCircle className="h-5 w-5 text-muted-foreground" />}
          title={`Đợt chạy #${runDetail.id} đã được dừng`}
          description="Bạn có thể bấm Đồng bộ GSC hoặc Đồng bộ & Chạy bất kỳ lúc nào để bắt đầu đợt mới."
        />
      )
    }
    if (runDetail.status === 'FAILED') {
      return (
        <EmptyState
          icon={<AlertCircle className="h-5 w-5 text-destructive" />}
          title={`Đợt chạy #${runDetail.id} dừng do lỗi trước khi tạo danh sách URL`}
          description={runDetail.errorDetails || 'Kiểm tra chi tiết lỗi ở thanh tiến độ phía trên và thử chạy lại.'}
        />
      )
    }
    return (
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
  }

  return (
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
                      onClick={() => onOpenDiff(task)}
                    >
                      {task.status === 'APPLIED' ? 'Xem Diff' : 'Xem / Duyệt'}
                    </Button>
                  )}
                  {task.status === 'FAILED' && (
                    <Button
                      size="sm"
                      variant="outline"
                      loading={busyAction === `retry-${task.id}`}
                      onClick={() => onRetry(task)}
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
                    onClick={() => onOpenLogs(task)}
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
  )
}
