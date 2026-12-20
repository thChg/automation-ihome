import {
  CheckCircle2,
  Clock,
  Loader2,
  Package,
  RotateCcw,
  Store,
  Trash2,
  XCircle,
} from 'lucide-react'
import { useState } from 'react'
import type { ProductDraftStatus, ProductDraftSummary, SeoSite } from '../../api'
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  ConfirmDialog,
  EmptyState,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
} from '../../components/ui'
import { cn, formatDateVi } from '../../lib/utils'
import { formatVnd } from './product-helpers'
import {
  PRODUCT_STATUS_FILTER_OPTIONS,
  PRODUCT_STATUS_META,
  type ProductStatusFilter,
} from './useProductsPage'

export interface ProductDraftListProps {
  drafts: ProductDraftSummary[]
  activeSites: SeoSite[]
  siteMap: Map<number, SeoSite>
  loading: boolean
  isPolling: boolean
  deleting: boolean
  selectedDraftId: number | null
  filterSiteId: string
  filterStatus: ProductStatusFilter
  hasActiveFilters: boolean
  onSelectDraft: (draftId: number) => void
  onDeleteDraft: (draftId: number) => Promise<boolean>
  onFilterSiteChange: (siteId: string) => void
  onFilterStatusChange: (status: ProductStatusFilter) => void
  onResetFilters: () => void
}

function renderStatusIcon(status: ProductDraftStatus) {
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

function isDeleteDisabled(status: ProductDraftStatus): boolean {
  return status === 'GENERATING' || status === 'PUBLISHING'
}

export function ProductDraftList({
  drafts,
  activeSites,
  siteMap,
  loading,
  isPolling,
  deleting,
  selectedDraftId,
  filterSiteId,
  filterStatus,
  hasActiveFilters,
  onSelectDraft,
  onDeleteDraft,
  onFilterSiteChange,
  onFilterStatusChange,
  onResetFilters,
}: ProductDraftListProps) {
  const [pendingDelete, setPendingDelete] = useState<ProductDraftSummary | null>(null)

  async function handleConfirmDelete() {
    if (!pendingDelete) return
    const ok = await onDeleteDraft(pendingDelete.id)
    if (ok) {
      setPendingDelete(null)
    }
  }

  return (
    <>
      <Card className="overflow-hidden">
        <CardHeader className="space-y-3 pb-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <CardTitle className="text-sm font-semibold">Danh sách bản nháp sản phẩm</CardTitle>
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
              onValueChange={(value) => onFilterStatusChange(value as ProductStatusFilter)}
            >
              <SelectTrigger className="h-8 text-xs" aria-label="Lọc theo trạng thái">
                <SelectValue placeholder="Tất cả trạng thái" />
              </SelectTrigger>
              <SelectContent>
                {PRODUCT_STATUS_FILTER_OPTIONS.map((option) => (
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
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-16 w-full" />
            </div>
          ) : drafts.length === 0 ? (
            <div className="border-t border-border p-4">
              <EmptyState
                icon={<Package className="h-5 w-5" />}
                title={
                  hasActiveFilters
                    ? 'Không tìm thấy sản phẩm khớp bộ lọc'
                    : 'Chưa có bản nháp sản phẩm nào'
                }
                description={
                  hasActiveFilters
                    ? 'Thử đặt lại bộ lọc website hoặc trạng thái để xem toàn bộ danh sách.'
                    : 'Lấy nguồn từ URL hãng hoặc nhập thông tin sản phẩm ở khung phía trên để AI tạo bản nháp đầu tiên.'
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
            <div className="max-h-[540px] divide-y divide-border overflow-y-auto border-t border-border">
              {drafts.map((draft) => {
                const isSelected = draft.id === selectedDraftId
                const statusMeta = PRODUCT_STATUS_META[draft.status]
                const siteLabel =
                  draft.siteName || siteMap.get(draft.siteId)?.name || `Site #${draft.siteId}`
                const disableDelete = deleting || isDeleteDisabled(draft.status)
                const hasSaleAndRegular =
                  draft.salePrice != null &&
                  draft.regularPrice != null &&
                  draft.salePrice < draft.regularPrice

                return (
                  <div
                    key={draft.id}
                    className={cn(
                      'flex items-start gap-2 px-3 py-3 transition-colors',
                      isSelected
                        ? 'border-l-2 border-l-primary bg-primary/10'
                        : 'border-l-2 border-l-transparent hover:bg-muted/50',
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => onSelectDraft(draft.id)}
                      className="flex min-w-0 flex-1 flex-col gap-1.5 text-left cursor-pointer"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="line-clamp-2 text-sm font-medium text-foreground">
                          {draft.name}
                        </span>
                        <Badge
                          variant={statusMeta.badgeVariant}
                          className="shrink-0 gap-1 px-2 py-0.5 text-[10px]"
                        >
                          {renderStatusIcon(draft.status)}
                          {statusMeta.label}
                        </Badge>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                        {draft.salePrice != null ? (
                          <span className="font-mono font-semibold text-primary">
                            {formatVnd(draft.salePrice)}
                          </span>
                        ) : draft.regularPrice != null ? (
                          <span className="font-mono font-semibold text-foreground">
                            {formatVnd(draft.regularPrice)}
                          </span>
                        ) : (
                          <span className="text-[11px] text-muted-foreground">Chưa định giá</span>
                        )}

                        {hasSaleAndRegular && (
                          <span className="font-mono text-[11px] text-muted-foreground line-through">
                            {formatVnd(draft.regularPrice)}
                          </span>
                        )}

                        {draft.wcProductId != null && (
                          <Badge variant="outline" className="gap-1 px-1.5 py-0 text-[10px]">
                            <Store className="h-2.5 w-2.5" />
                            WC #{draft.wcProductId}
                            {draft.wcStatus === 'draft' ? ' (Nháp)' : ''}
                          </Badge>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-muted-foreground">
                        <span className="truncate">{siteLabel}</span>
                        <span className="shrink-0 font-mono text-[10px]">
                          {formatDateVi(draft.updatedAt, true)}
                        </span>
                      </div>
                    </button>

                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      disabled={disableDelete}
                      aria-label={`Xóa bản nháp ${draft.name}`}
                      title={
                        isDeleteDisabled(draft.status)
                          ? 'Không thể xóa khi bản nháp đang xử lý'
                          : 'Xóa bản nháp'
                      }
                      onClick={() => setPendingDelete(draft)}
                      className="mt-0.5 shrink-0 text-muted-foreground hover:text-destructive"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                )
              })}
            </div>
          )}
        </CardContent>
      </Card>

      <ConfirmDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null)
        }}
        title="Xóa bản nháp sản phẩm?"
        description={
          pendingDelete
            ? `Bạn có chắc chắn muốn xóa bản nháp "${pendingDelete.name}"? Thao tác này không xóa sản phẩm đã đăng trên WooCommerce.`
            : ''
        }
        confirmLabel="Xóa bản nháp"
        variant="destructive"
        loading={deleting}
        onConfirm={handleConfirmDelete}
      />
    </>
  )
}
