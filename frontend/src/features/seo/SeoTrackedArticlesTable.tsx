import { FileText } from 'lucide-react'
import type { SeoTrackedArticle } from '../../api'
import {
  Badge,
  EmptyState,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../../components/ui'
import { formatNumber } from '../../lib/utils'

interface SeoTrackedArticlesTableProps {
  articles: SeoTrackedArticle[]
}

function trackedArticleStatusBadge(wpStatus: SeoTrackedArticle['wpStatus']): {
  label: string
  variant: 'success' | 'info' | 'warning' | 'destructive'
} {
  switch (wpStatus) {
    case 'publish':
      return { label: 'Đã đăng', variant: 'success' }
    case 'future':
      return { label: 'Hẹn lịch', variant: 'info' }
    case 'trash':
      return { label: 'Đã xóa', variant: 'destructive' }
    default:
      return { label: 'Bản nháp', variant: 'warning' }
  }
}

export function SeoTrackedArticlesTable({ articles }: SeoTrackedArticlesTableProps) {
  if (articles.length === 0) {
    return (
      <EmptyState
        icon={<FileText className="h-5 w-5" />}
        title="Chưa có bài viết nào được ghi nhận"
        description="Các bài viết tạo tự động từ SeoArticleWorkflow sẽ tự động hiển thị tại đây và cập nhật permalink thật khi xuất bản."
      />
    )
  }

  return (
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
                {(() => {
                  const statusBadge = trackedArticleStatusBadge(art.wpStatus)
                  return (
                    <Badge variant={statusBadge.variant} title={art.wpStatus}>
                      {statusBadge.label}
                    </Badge>
                  )
                })()}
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
  )
}
