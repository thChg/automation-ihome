import {
  CalendarClock,
  CheckCircle2,
  Clock,
  FileText,
  Loader2,
  RotateCcw,
  XCircle,
} from 'lucide-react'
import type { SeoDraftListItem, SeoDraftStatus, SeoSite } from '../../api'
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
} from '../../components/ui'
import { cn, formatDateVi } from '../../lib/utils'
import {
  DRAFT_STATUS_FILTER_OPTIONS,
  DRAFT_STATUS_META,
  type DraftStatusFilter,
} from './useWriterPage'

interface WriterDraftListProps {
  drafts: SeoDraftListItem[]
  activeSites: SeoSite[]
  siteMap: Map<number, SeoSite>
  loading: boolean
  isPolling: boolean
  selectedDraftId: number | null
  filterSiteId: string
  filterStatus: DraftStatusFilter
  hasActiveFilters: boolean
  onSelectDraft: (draftId: number) => void
  onFilterSiteChange: (siteId: string) => void
  onFilterStatusChange: (status: DraftStatusFilter) => void
  onResetFilters: () => void
}

function renderStatusIcon(status: SeoDraftStatus) {
  switch (status) {
    case 'QUEUED':
      return <Clock className="h-3 w-3 shrink-0" />
    case 'GENERATING':
    case 'PUBLISHING':
      return <Loader2 className="h-3 w-3 shrink-0 animate-spin" />
    case 'PUBLISHED':
      return <CheckCircle2 className="h-3 w-3 shrink-0" />
    case 'FAILED':
      return <XCircle className="h-3 w-3 shrink-0" />
    default:
      return null
  }
}

export function WriterDraftList({
  drafts,
  activeSites,
  siteMap,
  loading,
  isPolling,
  selectedDraftId,
  filterSiteId,
  filterStatus,
  hasActiveFilters,
  onSelectDraft,
  onFilterSiteChange,
  onFilterStatusChange,
  onResetFilters,
}: WriterDraftListProps) {
  return (
    <Card className="overflow-hidden">
      <CardHeader className="space-y-3 pb-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CardTitle className="text-sm font-semibold">Bản nháp gần đây</CardTitle>
            <Badge variant="secondary" className="text-[11px]">
              {drafts.length}
            </Badge>
          </div>
          {isPolling && (
            <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-sky-600 dark:text-sky-400">
              <Loader2 className="h-3 w-3 animate-spin" />
              Tự cập nhật 3s
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-1 2xl:grid-cols-2">
          <Select value={filterSiteId} onValueChange={onFilterSiteChange}>
            <SelectTrigger className="h-8 text-xs" aria-label="Lọc theo website">
              <SelectValue placeholder="Tất cả website" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">Tất cả website</SelectItem>
              {activeSites.map((site) => (
                <SelectItem key={site.id} value={String(site.id)}>
                  {site.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select
            value={filterStatus}
            onValueChange={(value) => onFilterStatusChange(value as DraftStatusFilter)}
          >
            <SelectTrigger className="h-8 text-xs" aria-label="Lọc theo trạng thái">
              <SelectValue placeholder="Tất cả trạng thái" />
            </SelectTrigger>
            <SelectContent>
              {DRAFT_STATUS_FILTER_OPTIONS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </CardHeader>

      <CardContent className="p-0">
        {loading ? (
          <div className="space-y-2.5 border-t border-border p-4">
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-14 w-full" />
          </div>
        ) : drafts.length === 0 ? (
          <div className="border-t border-border p-4">
            <EmptyState
              icon={<FileText className="h-5 w-5" />}
              title={hasActiveFilters ? 'Không tìm thấy bản nháp khớp bộ lọc' : 'Chưa có bản nháp nào'}
              description={
                hasActiveFilters
                  ? 'Thử đặt lại bộ lọc website hoặc trạng thái để xem toàn bộ danh sách.'
                  : 'Nhập từ khóa ở khung phía trên để AI bắt đầu viết bài SEO đầu tiên.'
              }
              action={
                hasActiveFilters ? (
                  <Button type="button" variant="outline" size="sm" onClick={onResetFilters}>
                    <RotateCcw className="h-3.5 w-3.5" />
                    Xóa bộ lọc
                  </Button>
                ) : undefined
              }
            />
          </div>
        ) : (
          <div className="max-h-[calc(100vh-270px)] min-h-[320px] divide-y divide-border overflow-y-auto border-t border-border">
            {drafts.map((draft) => {
              const isSelected = draft.id === selectedDraftId
              const statusMeta = DRAFT_STATUS_META[draft.status]
              const siteLabel = draft.siteName || siteMap.get(draft.siteId)?.name || `Site #${draft.siteId}`

              return (
                <button
                  key={draft.id}
                  type="button"
                  onClick={() => onSelectDraft(draft.id)}
                  className={cn(
                    'flex w-full flex-col gap-1.5 px-4 py-3 text-left transition-colors cursor-pointer',
                    isSelected
                      ? 'bg-primary/10 border-l-2 border-l-primary'
                      : 'hover:bg-muted/50 border-l-2 border-l-transparent',
                  )}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="line-clamp-2 text-sm font-medium text-foreground">
                      {draft.keyword}
                    </span>
                    <Badge
                      variant={statusMeta.badgeVariant}
                      className="shrink-0 text-[10px] px-2 py-0.5"
                    >
                      {renderStatusIcon(draft.status)}
                      {statusMeta.label}
                    </Badge>
                  </div>

                  {draft.seoTitle && draft.seoTitle !== draft.keyword && (
                    <p className="line-clamp-1 text-xs text-muted-foreground">{draft.seoTitle}</p>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-muted-foreground">
                    <span className="truncate">{siteLabel}</span>
                    <span className="shrink-0 font-mono text-[10px]">
                      {formatDateVi(draft.createdAt, true)}
                    </span>
                  </div>

                  {draft.scheduledAt && (
                    <div className="flex items-center gap-1 text-[10px] font-medium text-sky-700 dark:text-sky-400">
                      <CalendarClock className="h-3 w-3 shrink-0" />
                      <span>
                        Lịch đăng: {formatDateVi(draft.scheduledAt, true)}
                        {draft.autoPublishScheduled && draft.status !== 'PUBLISHED' ? ' · Tự động' : ''}
                      </span>
                    </div>
                  )}
                </button>
              )
            })}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
