import { History, RotateCcw } from 'lucide-react'
import type { SeoHistoryItem } from '../../api'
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
import { formatDateVi, formatNumber } from '../../lib/utils'

interface SeoHistoryTableProps {
  history: SeoHistoryItem[]
  onViewDiff: (item: SeoHistoryItem) => void
  onRequestRollback: (item: SeoHistoryItem) => void
}

export function SeoHistoryTable({ history, onViewDiff, onRequestRollback }: SeoHistoryTableProps) {
  if (history.length === 0) {
    return (
      <EmptyState
        icon={<History className="h-5 w-5" />}
        title="Chưa có lịch sử áp dụng nào"
        description="Các thay đổi được tự động áp dụng hoặc duyệt qua Approve & Apply sẽ lưu backup tại đây để hỗ trợ 1-Click Rollback."
      />
    )
  }

  return (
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
                  <Button size="sm" variant="outline" onClick={() => onViewDiff(item)}>
                    Xem Diff
                  </Button>
                  {!item.isRolledBack && (
                    <Button size="sm" variant="destructive-outline" onClick={() => onRequestRollback(item)}>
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
  )
}
