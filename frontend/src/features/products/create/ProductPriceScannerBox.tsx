import { AlertTriangle, ChevronDown, ChevronUp, ExternalLink, Search } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import type { CompetitorDomainStatus, CompetitorPriceItem, SeoSite } from '../../../api'
import {
  Badge,
  Button,
  Input,
  Label,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../../../components/ui'
import { cn } from '../../../lib/utils'
import {
  formatCoverageStatusMeta,
  formatExtractionSourceLabel,
  formatVariantLabel,
} from '../../pricing/pricing-helpers'
import { formatVnd } from '../product-helpers'

interface CompetitorSummary {
  lowestValidPrice: number | null
  highestValidPrice: number | null
  suggestedSalePrice: number | null
  includedCount: number
}

export interface ProductPriceScannerBoxProps {
  selectedSite: SeoSite | null
  productName: string
  busy: boolean
  creating: boolean
  scanningPrices: boolean
  excludeMarketplaces: boolean
  onExcludeMarketplacesChange: (next: boolean) => void
  scanMeta: {
    query: string
    ownDomainExcluded: string | null
    warnings: string[]
    competitorStatuses?: CompetitorDomainStatus[]
  } | null
  competitorItems: CompetitorPriceItem[]
  competitorSummary: CompetitorSummary
  regularPriceText: string
  salePriceText: string
  parsedRegularPrice: number | null
  parsedSalePrice: number | null
  pricingError: string | null
  onScanPrices: () => void
  onApplySuggestedPrices: () => void
  onToggleCompetitor: (itemId: string) => void
  onPickCompetitorPrice: (item: CompetitorPriceItem, target: 'sale' | 'regular') => void
  onRegularPriceChange: (value: string) => void
  onSalePriceChange: (value: string) => void
}

export function ProductPriceScannerBox({
  selectedSite,
  productName,
  busy,
  creating,
  scanningPrices,
  excludeMarketplaces,
  onExcludeMarketplacesChange,
  scanMeta,
  competitorItems,
  competitorSummary,
  regularPriceText,
  salePriceText,
  parsedRegularPrice,
  parsedSalePrice,
  pricingError,
  onScanPrices,
  onApplySuggestedPrices,
  onToggleCompetitor,
  onPickCompetitorPrice,
  onRegularPriceChange,
  onSalePriceChange,
}: ProductPriceScannerBoxProps) {
  const [coverageOpen, setCoverageOpen] = useState(false)
  const statuses = scanMeta?.competitorStatuses ?? []
  const foundCount = statuses.filter(
    (s) =>
      s.status === 'FOUND_SHOPPING' ||
      s.status === 'FOUND_DIRECT' ||
      s.status === 'FOUND_BROWSER',
  ).length
  const blockedCount = statuses.filter((s) => s.status === 'BLOCKED').length
  const missingCount = statuses.filter((s) => s.status === 'NOT_FOUND').length

  return (
    <section className="space-y-3 rounded-lg border border-border bg-card p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-0.5">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-foreground">
            Bước 2 · Quét giá thị trường &amp; Định giá
          </h3>
          <p className="text-[11px] text-muted-foreground">
            Quét Google Shopping + đối chiếu trực tiếp các đại lý đối thủ và lọc biến thể bằng AI.{' '}
            {selectedSite?.brandProfile.competitorDomains &&
            selectedSite.brandProfile.competitorDomains.length > 0 ? (
              <span className="font-medium text-foreground">
                Đang ưu tiên {selectedSite.brandProfile.competitorDomains.length} đại lý đối thủ của {selectedSite.name}.
              </span>
            ) : (
              <span>
                (Đang dùng danh sách mặc định —{' '}
                <Link to="/configuration" className="text-primary underline-offset-2 hover:underline">
                  cấu hình đại lý riêng
                </Link>
                )
              </span>
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground cursor-pointer">
            <Switch
              checked={excludeMarketplaces}
              disabled={busy}
              onCheckedChange={onExcludeMarketplacesChange}
              aria-label="Ẩn sàn TMĐT (Shopee/Lazada)"
            />
            <span>Ẩn Shopee/Lazada</span>
          </label>
          <Button
            type="button"
            variant="outline"
            size="sm"
            loading={scanningPrices}
            disabled={busy || !productName.trim()}
            onClick={onScanPrices}
            className="h-7 px-2.5 text-xs"
          >
            <Search className="h-3.5 w-3.5" />
            Quét giá thị trường
          </Button>
        </div>
      </div>

      {statuses.length > 0 && (
        <div className="rounded-md border border-border bg-muted/30 px-3 py-2 text-[11px]">
          <button
            type="button"
            onClick={() => setCoverageOpen((prev) => !prev)}
            className="flex w-full items-center justify-between gap-2 text-left font-medium text-foreground cursor-pointer"
          >
            <span>
              Đối thủ cấu hình: <strong className="text-primary">{foundCount}/{statuses.length}</strong> có giá
              {blockedCount > 0 ? ` · ${blockedCount} bị chặn` : ''}
              {missingCount > 0 ? ` · ${missingCount} chưa thấy` : ''}
            </span>
            {coverageOpen ? (
              <ChevronUp className="h-3.5 w-3.5 text-muted-foreground" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
            )}
          </button>
          {coverageOpen && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {statuses.map((entry) => {
                const meta = formatCoverageStatusMeta(entry.status)
                return (
                  <Badge key={entry.domain} variant={meta.variant} className="text-[10px] font-normal">
                    <span className="font-medium">{entry.domain}</span>: {meta.label}
                    {entry.price != null ? ` (${formatVnd(entry.price)})` : ''}
                  </Badge>
                )
              })}
            </div>
          )}
        </div>
      )}

      {scanMeta && scanMeta.warnings.length > 0 && (
        <div className="space-y-1 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-200">
          {scanMeta.warnings.map((warning, idx) => (
            <p key={idx} className="flex items-start gap-1.5">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{warning}</span>
            </p>
          ))}
        </div>
      )}

      {competitorItems.length > 0 && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted/40 px-3 py-2 text-xs">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span>
                Thấp nhất:{' '}
                <strong className="font-mono text-primary">
                  {formatVnd(competitorSummary.lowestValidPrice)}
                </strong>
              </span>
              <span>·</span>
              <span>
                Cao nhất:{' '}
                <strong className="font-mono">
                  {formatVnd(competitorSummary.highestValidPrice)}
                </strong>
              </span>
              <span>·</span>
              <span>
                Đã chọn{' '}
                <strong>
                  {competitorSummary.includedCount}/{competitorItems.length}
                </strong>{' '}
                trang bán
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {scanMeta?.ownDomainExcluded && (
                <Badge variant="secondary" className="text-[10px]">
                  Đã tự loại: {scanMeta.ownDomainExcluded}
                </Badge>
              )}
              {competitorSummary.suggestedSalePrice != null && (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={creating}
                  onClick={onApplySuggestedPrices}
                  className="h-6 px-2 text-[11px]"
                >
                  Áp dụng gợi ý min–max
                </Button>
              )}
            </div>
          </div>

          <div className="max-h-72 overflow-auto rounded-md border border-border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-9 text-center">Lọc</TableHead>
                  <TableHead className="min-w-[115px]">Trang bán</TableHead>
                  <TableHead className="min-w-[160px]">Sản phẩm &amp; Link</TableHead>
                  <TableHead className="text-right">Giá</TableHead>
                  <TableHead className="min-w-[140px] text-right">Chọn giá</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {competitorItems.map((item) => {
                  const sourceBadgeLabel = formatExtractionSourceLabel(item.extractionSource)
                  const variantLabel = formatVariantLabel(item.variantClassification)
                  return (
                    <TableRow
                      key={item.id}
                      className={cn(!item.included && 'opacity-65')}
                    >
                      <TableCell className="text-center">
                        <input
                          type="checkbox"
                          checked={item.included}
                          disabled={creating}
                          aria-label={`Tính giá từ ${item.source}`}
                          onChange={() => onToggleCompetitor(item.id)}
                          className="h-4 w-4 accent-primary cursor-pointer"
                        />
                      </TableCell>
                      <TableCell className="space-y-1 text-xs">
                        <div className="font-medium leading-tight">{item.source}</div>
                        <div className="flex flex-wrap gap-1">
                          {sourceBadgeLabel && (
                            <Badge variant="outline" className="px-1.5 py-0 text-[10px]">
                              {sourceBadgeLabel}
                            </Badge>
                          )}
                          {item.isMarketplace && (
                            <Badge variant="secondary" className="px-1.5 py-0 text-[10px]">
                              Sàn TMĐT
                            </Badge>
                          )}
                          {item.excludedReason ? (
                            <Badge variant="warning" className="px-1.5 py-0 text-[10px]">
                              {item.excludedReason}
                            </Badge>
                          ) : variantLabel ? (
                            <Badge variant="success" className="px-1.5 py-0 text-[10px]">
                              {variantLabel}
                            </Badge>
                          ) : null}
                        </div>
                      </TableCell>
                      <TableCell className="text-xs">
                        {item.link ? (
                          <a
                            href={item.link}
                            target="_blank"
                            rel="noopener noreferrer"
                            title="Mở trang bán để kiểm tra giá thực tế"
                            className="group inline-flex items-start gap-1 hover:text-primary"
                          >
                            <span className="line-clamp-2 underline-offset-2 group-hover:underline">
                              {item.title}
                            </span>
                            <ExternalLink className="mt-0.5 h-3 w-3 shrink-0 text-muted-foreground group-hover:text-primary" />
                          </a>
                        ) : (
                          <span className="line-clamp-2">{item.title}</span>
                        )}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-right font-mono text-xs">
                        <div className="font-semibold text-foreground">
                          {formatVnd(item.price)}
                        </div>
                        {item.regularPrice != null && item.regularPrice > item.price && (
                          <div className="text-[10px] text-muted-foreground line-through">
                            {formatVnd(item.regularPrice)}
                          </div>
                        )}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-right">
                        <div className="inline-flex items-center gap-1">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={creating}
                            onClick={() => onPickCompetitorPrice(item, 'regular')}
                            className="h-6 px-2 text-[10px]"
                            title="Dùng mức giá này làm Giá gốc"
                          >
                            Giá gốc
                          </Button>
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            disabled={creating}
                            onClick={() => onPickCompetitorPrice(item, 'sale')}
                            className="h-6 px-2 text-[10px]"
                            title="Dùng mức giá này làm Giá bán"
                          >
                            Giá bán
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor="product-regular-price" className="text-xs">
            Giá gốc / Niêm yết (VNĐ)
          </Label>
          <Input
            id="product-regular-price"
            inputMode="numeric"
            value={regularPriceText}
            disabled={creating}
            onChange={(event) => onRegularPriceChange(event.target.value)}
            placeholder="VD: 19.990.000"
            className="font-mono text-xs"
          />
          {parsedRegularPrice != null && (
            <p className="font-mono text-[11px] text-muted-foreground">
              {formatVnd(parsedRegularPrice)}
            </p>
          )}
        </div>

        <div className="space-y-1">
          <Label htmlFor="product-sale-price" className="text-xs">
            Giá bán / Khuyến mãi (VNĐ)
          </Label>
          <Input
            id="product-sale-price"
            inputMode="numeric"
            value={salePriceText}
            disabled={creating}
            onChange={(event) => onSalePriceChange(event.target.value)}
            placeholder="VD: 16.490.000"
            className="font-mono text-xs"
          />
          {parsedSalePrice != null && (
            <p className="font-mono text-[11px] text-primary">
              {formatVnd(parsedSalePrice)}
            </p>
          )}
        </div>
      </div>

      {pricingError && (
        <p className="text-xs text-destructive">{pricingError}</p>
      )}
    </section>
  )
}
