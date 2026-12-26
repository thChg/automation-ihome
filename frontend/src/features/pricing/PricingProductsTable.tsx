import { ExternalLink, Eye, RefreshCw } from 'lucide-react'
import type { TrackedProduct } from '../../api'
import {
  Badge,
  Button,
  EmptyState,
  Skeleton,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../../components/ui'
import { formatVnd } from '../products/product-helpers'
import { computePriceDiff } from './pricing-helpers'

interface PricingProductsTableProps {
  products: TrackedProduct[]
  loading: boolean
  scanningId: number | null
  onToggleMonitor: (product: TrackedProduct, enabled: boolean) => void
  onQuickScan: (productId: number) => void
  onOpenDetail: (productId: number) => void
}

export function PricingProductsTable({
  products,
  loading,
  scanningId,
  onToggleMonitor,
  onQuickScan,
  onOpenDetail,
}: PricingProductsTableProps) {
  if (loading) {
    return (
      <div className="space-y-2">
        {[1, 2, 3, 4].map((n) => (
          <Skeleton key={n} className="h-14 w-full rounded-lg" />
        ))}
      </div>
    )
  }

  if (products.length === 0) {
    return (
      <EmptyState
        title="Chưa có sản phẩm nào"
        description='Nhấn "Đồng bộ từ WooCommerce" để tải danh sách sản phẩm đang bán về theo dõi và nghiên cứu giá.'
      />
    )
  }

  return (
    <div className="overflow-x-auto rounded-lg border border-border bg-card">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="min-w-[240px]">Sản phẩm</TableHead>
            <TableHead className="text-right">Giá của bạn</TableHead>
            <TableHead className="text-right">Thị trường (Min – Median)</TableHead>
            <TableHead className="text-right">Chênh lệch</TableHead>
            <TableHead className="text-center">Theo dõi</TableHead>
            <TableHead className="min-w-[175px] text-right">Thao tác</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {products.map((product) => {
            const ownEffective = product.currentSalePrice ?? product.currentRegularPrice
            const diff = computePriceDiff(ownEffective, product.lastMarketMinPrice)
            const isScanning = scanningId === product.id

            return (
              <TableRow key={product.id}>
                <TableCell>
                  <div className="flex items-center gap-3">
                    {product.imageUrl ? (
                      <img
                        src={product.imageUrl}
                        alt={product.name}
                        className="h-10 w-10 shrink-0 rounded-md border border-border object-cover"
                      />
                    ) : (
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-border bg-muted text-[10px] font-medium text-muted-foreground">
                        SP
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="line-clamp-1 text-sm font-medium text-foreground">
                          {product.name}
                        </span>
                        {product.permalink && (
                          <a
                            href={product.permalink}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="shrink-0 text-muted-foreground hover:text-primary"
                            title="Mở sản phẩm trên website"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                          </a>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                        {product.sku && <span className="font-mono">SKU: {product.sku}</span>}
                        {product.wcType !== 'simple' && (
                          <Badge variant="outline" className="px-1.5 py-0 text-[10px]">
                            {product.wcType}
                          </Badge>
                        )}
                      </div>
                    </div>
                  </div>
                </TableCell>
                <TableCell className="whitespace-nowrap text-right font-mono text-xs">
                  <div className="font-semibold text-foreground">{formatVnd(ownEffective)}</div>
                  {product.currentSalePrice != null &&
                    product.currentRegularPrice != null &&
                    product.currentRegularPrice > product.currentSalePrice && (
                      <div className="text-[10px] text-muted-foreground line-through">
                        {formatVnd(product.currentRegularPrice)}
                      </div>
                    )}
                </TableCell>
                <TableCell className="whitespace-nowrap text-right font-mono text-xs">
                  {product.lastMarketMinPrice != null ? (
                    <>
                      <div className="font-semibold text-primary">
                        {formatVnd(product.lastMarketMinPrice)}
                      </div>
                      <div className="text-[10px] text-muted-foreground">
                        TB: {formatVnd(product.lastMarketMedianPrice)}
                      </div>
                    </>
                  ) : (
                    <span className="text-muted-foreground">Chưa quét</span>
                  )}
                </TableCell>
                <TableCell className="whitespace-nowrap text-right">
                  {diff ? (
                    <Badge
                      variant={
                        diff.direction === 'HIGHER'
                          ? diff.diffPct >= 15
                            ? 'destructive'
                            : 'warning'
                          : diff.direction === 'LOWER'
                            ? 'success'
                            : 'secondary'
                      }
                      className="font-mono text-[11px]"
                    >
                      {diff.diffPct > 0 ? `+${diff.diffPct}%` : `${diff.diffPct}%`}
                    </Badge>
                  ) : (
                    <span className="text-xs text-muted-foreground">—</span>
                  )}
                </TableCell>
                <TableCell className="text-center">
                  <Switch
                    checked={product.monitorEnabled}
                    onCheckedChange={(checked) => onToggleMonitor(product, checked)}
                    aria-label={`Theo dõi giá định kỳ cho ${product.name}`}
                  />
                </TableCell>
                <TableCell className="whitespace-nowrap text-right">
                  <div className="inline-flex items-center gap-1.5">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      loading={isScanning}
                      disabled={scanningId !== null}
                      onClick={() => onQuickScan(product.id)}
                      className="h-7 px-2.5 text-xs"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      Quét nhanh
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => onOpenDetail(product.id)}
                      className="h-7 px-2.5 text-xs"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      Chi tiết
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
    </div>
  )
}
