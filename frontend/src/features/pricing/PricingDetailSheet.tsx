import { ExternalLink, Link2, RefreshCw, Search, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import type { PriceScanMode, TrackedProductDetail } from '../../api'
import {
  Badge,
  Button,
  ConfirmDialog,
  Input,
  Label,
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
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
import { cn } from '../../lib/utils'
import { formatVnd, parseVndInput } from '../products/product-helpers'
import { PricingHistoryChart } from './PricingHistoryChart'
import {
  formatCoverageStatusMeta,
  formatExtractionSourceLabel,
  formatVariantLabel,
} from './pricing-helpers'

interface PricingDetailSheetProps {
  open: boolean
  loading: boolean
  detail: TrackedProductDetail | null
  scanningId: number | null
  applyingPrice: boolean
  onClose: () => void
  onScan: (productId: number, scanMode: PriceScanMode) => Promise<TrackedProductDetail | null>
  onSaveLink: (trackedProductId: number, domain: string, url: string) => Promise<boolean>
  onDeleteLink: (trackedProductId: number, domain: string) => Promise<void>
  onApplyPrice: (
    trackedProductId: number,
    regularPrice: number,
    salePrice: number | null,
  ) => Promise<boolean>
}

function PricingDetailBody({
  detail,
  scanningId,
  applyingPrice,
  onScan,
  onSaveLink,
  onDeleteLink,
  onApplyPrice,
}: Omit<PricingDetailSheetProps, 'open' | 'loading' | 'onClose'> & {
  detail: TrackedProductDetail
}) {
  const { product, competitorDomains, competitorLinks, latestSnapshot, history } = detail
  const [regularInput, setRegularInput] = useState(
    product.currentRegularPrice ? String(product.currentRegularPrice) : '',
  )
  const [saleInput, setSaleInput] = useState(
    product.currentSalePrice ? String(product.currentSalePrice) : '',
  )
  const [confirmOpen, setConfirmOpen] = useState(false)

  const [hideMarketplaces, setHideMarketplaces] = useState(product.excludeMarketplaces)
  const [showExcluded, setShowExcluded] = useState(false)

  const [editingDomain, setEditingDomain] = useState<string | null>(null)
  const [editingUrl, setEditingUrl] = useState('')
  const [savingLink, setSavingLink] = useState(false)

  const isScanning = scanningId === product.id
  const parsedRegular = parseVndInput(regularInput)
  const parsedSale = saleInput.trim() ? parseVndInput(saleInput) : null
  const canUpdateSimple = product.wcType === 'simple'

  const linkMap = new Map(competitorLinks.map((l) => [l.competitorDomain, l]))
  const statusMap = new Map(
    (latestSnapshot?.competitorStatuses ?? []).map((s) => [s.domain, s]),
  )
  const allDomains = Array.from(
    new Set([
      ...competitorDomains,
      ...competitorLinks.map((l) => l.competitorDomain),
      ...(latestSnapshot?.competitorStatuses ?? []).map((s) => s.domain),
    ]),
  )

  const filteredItems = (latestSnapshot?.items ?? []).filter((item) => {
    if (hideMarketplaces && item.isMarketplace) return false
    if (!showExcluded && !item.included) return false
    return true
  })

  function handleApplySuggested() {
    if (latestSnapshot?.marketMaxPrice && latestSnapshot.marketMaxPrice > 0) {
      setRegularInput(String(latestSnapshot.marketMaxPrice))
    }
    if (latestSnapshot?.marketMinPrice && latestSnapshot.marketMinPrice > 0) {
      setSaleInput(String(latestSnapshot.marketMinPrice))
    }
  }

  function handleOpenConfirmPrice() {
    if (!parsedRegular || parsedRegular <= 0) {
      toast.error('Vui lòng nhập Giá gốc hợp lệ (> 0).')
      return
    }
    if (parsedSale !== null && (parsedSale <= 0 || parsedSale >= parsedRegular)) {
      toast.error('Giá bán khuyến mãi phải lớn hơn 0 và nhỏ hơn Giá gốc.')
      return
    }
    setConfirmOpen(true)
  }

  async function handleConfirmApplyPrice() {
    if (!parsedRegular) return
    const ok = await onApplyPrice(product.id, parsedRegular, parsedSale)
    if (ok) setConfirmOpen(false)
  }

  async function handleSaveInlineLink(domain: string) {
    if (!editingUrl.trim()) {
      toast.error('Vui lòng nhập URL sản phẩm.')
      return
    }
    setSavingLink(true)
    try {
      const ok = await onSaveLink(product.id, domain, editingUrl.trim())
      if (ok) {
        setEditingDomain(null)
        setEditingUrl('')
      }
    } finally {
      setSavingLink(false)
    }
  }

  return (
    <div className="space-y-4">
      {/* Scan Actions */}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          loading={isScanning}
          disabled={scanningId !== null}
          onClick={() => void onScan(product.id, 'SHOPPING_ONLY')}
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Quét nhanh (Shopping + Link đã lưu)
        </Button>
        <Button
          type="button"
          size="sm"
          loading={isScanning}
          disabled={scanningId !== null}
          onClick={() => void onScan(product.id, 'DEEP')}
        >
          <Search className="h-3.5 w-3.5" />
          Quét sâu (Đủ đối thủ + Browser)
        </Button>
      </div>

      {/* Price Update Card */}
      <section className="space-y-3 rounded-lg border border-border bg-muted/20 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-xs font-semibold uppercase tracking-wide text-foreground">
              Cập nhật giá trực tiếp lên WooCommerce
            </h4>
            <p className="text-[11px] text-muted-foreground">
              Chỉ cập nhật <code className="font-mono">regular_price</code> &amp;{' '}
              <code className="font-mono">sale_price</code> — giữ nguyên mô tả, ảnh và Rank Math SEO.
            </p>
          </div>
          {latestSnapshot?.marketMinPrice != null && (
            <Button type="button" size="sm" variant="secondary" onClick={handleApplySuggested} className="h-7 px-2.5 text-xs">
              Dùng gợi ý min–max
            </Button>
          )}
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <div className="space-y-1">
            <Label htmlFor="pricing-detail-regular" className="text-xs">Giá gốc (VNĐ)</Label>
            <Input
              id="pricing-detail-regular"
              inputMode="numeric"
              value={regularInput}
              disabled={!canUpdateSimple || applyingPrice}
              onChange={(e) => setRegularInput(e.target.value)}
              className="font-mono text-xs"
            />
            <p className="font-mono text-[10px] text-muted-foreground">
              Hiện tại: {formatVnd(product.currentRegularPrice)}
            </p>
          </div>
          <div className="space-y-1">
            <Label htmlFor="pricing-detail-sale" className="text-xs">Giá bán / Khuyến mãi (VNĐ)</Label>
            <Input
              id="pricing-detail-sale"
              inputMode="numeric"
              value={saleInput}
              disabled={!canUpdateSimple || applyingPrice}
              onChange={(e) => setSaleInput(e.target.value)}
              placeholder="Để trống nếu xóa giá KM"
              className="font-mono text-xs"
            />
            <p className="font-mono text-[10px] text-primary">
              Hiện tại: {formatVnd(product.currentSalePrice)}
            </p>
          </div>
        </div>

        {canUpdateSimple ? (
          <Button
            type="button"
            size="sm"
            loading={applyingPrice}
            onClick={handleOpenConfirmPrice}
          >
            Áp dụng giá mới lên WooCommerce
          </Button>
        ) : (
          <p className="text-[11px] text-amber-700 dark:text-amber-300">
            Sản phẩm dạng <strong>{product.wcType}</strong> (nhiều biến thể) cần cập nhật giá trực tiếp trên trang quản trị WooCommerce.
          </p>
        )}
      </section>

      {/* Tabs */}
      <Tabs defaultValue="competitors" className="space-y-3">
        <TabsList>
          <TabsTrigger value="competitors">
            Đối thủ cấu hình ({allDomains.length})
          </TabsTrigger>
          <TabsTrigger value="shopping">
            Thị trường ({latestSnapshot?.items.length ?? 0})
          </TabsTrigger>
          <TabsTrigger value="history">
            Lịch sử giá ({history.length})
          </TabsTrigger>
        </TabsList>

        <TabsContent value="competitors" className="space-y-2">
          {allDomains.length === 0 ? (
            <p className="py-6 text-center text-xs text-muted-foreground">
              Website chưa cấu hình danh sách domain đối thủ trong trang Tích hợp.
            </p>
          ) : (
            <div className="overflow-x-auto rounded-md border border-border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Đối thủ</TableHead>
                    <TableHead>Trạng thái</TableHead>
                    <TableHead className="text-right">Giá</TableHead>
                    <TableHead className="text-right">Link sản phẩm</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {allDomains.map((domain) => {
                    const saved = linkMap.get(domain)
                    const st = statusMap.get(domain)
                    const meta = formatCoverageStatusMeta(st?.status ?? saved?.lastStatus ?? 'NOT_FOUND')
                    const displayUrl = saved?.productUrl || st?.productUrl || null
                    const displayPrice = st?.price ?? saved?.lastPrice ?? null
                    const isEditing = editingDomain === domain

                    return (
                      <TableRow key={domain}>
                        <TableCell className="space-y-0.5 text-xs">
                          <div className="font-medium">{domain}</div>
                          {saved && (
                            <Badge variant="outline" className="px-1 py-0 text-[9px]">
                              {saved.source === 'MANUAL' ? 'URL thủ công' : 'Tự động lưu'}
                            </Badge>
                          )}
                        </TableCell>
                        <TableCell className="space-y-0.5 text-xs">
                          <Badge variant={meta.variant} className="text-[10px]">
                            {meta.label}
                          </Badge>
                          {st?.detail && (
                            <p className="max-w-[160px] truncate text-[10px] text-muted-foreground" title={st.detail}>
                              {st.detail}
                            </p>
                          )}
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-right font-mono text-xs">
                          {displayPrice != null ? formatVnd(displayPrice) : '—'}
                        </TableCell>
                        <TableCell className="text-right text-xs">
                          {isEditing ? (
                            <div className="flex items-center justify-end gap-1">
                              <Input
                                value={editingUrl}
                                onChange={(e) => setEditingUrl(e.target.value)}
                                placeholder={`https://${domain}/...`}
                                className="h-7 w-44 font-mono text-[11px]"
                              />
                              <Button
                                type="button"
                                size="sm"
                                loading={savingLink}
                                onClick={() => void handleSaveInlineLink(domain)}
                                className="h-7 px-2 text-[11px]"
                              >
                                Lưu
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                onClick={() => {
                                  setEditingDomain(null)
                                  setEditingUrl('')
                                }}
                                className="h-7 px-2 text-[11px]"
                              >
                                Hủy
                              </Button>
                            </div>
                          ) : (
                            <div className="inline-flex items-center gap-1">
                              {displayUrl && (
                                <a
                                  href={displayUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-border hover:text-primary"
                                  title="Mở link đối thủ"
                                >
                                  <ExternalLink className="h-3.5 w-3.5" />
                                </a>
                              )}
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() => {
                                  setEditingDomain(domain)
                                  setEditingUrl(displayUrl ?? `https://${domain}/`)
                                }}
                                className="h-7 px-2 text-[11px]"
                              >
                                <Link2 className="h-3 w-3" />
                                {displayUrl ? 'Sửa URL' : 'Gắn URL'}
                              </Button>
                              {saved && (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => void onDeleteLink(product.id, domain)}
                                  aria-label={`Xóa URL ${domain}`}
                                  className="h-7 w-7 p-0 text-muted-foreground hover:text-destructive"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </Button>
                              )}
                            </div>
                          )}
                        </TableCell>
                      </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </TabsContent>

        <TabsContent value="shopping" className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <label className="flex items-center gap-1.5 text-muted-foreground cursor-pointer">
              <Switch
                checked={hideMarketplaces}
                onCheckedChange={setHideMarketplaces}
                aria-label="Ẩn sàn TMĐT"
              />
              <span>Ẩn Shopee / Lazada / Tiki</span>
            </label>
            <label className="flex items-center gap-1.5 text-muted-foreground cursor-pointer">
              <Switch
                checked={showExcluded}
                onCheckedChange={setShowExcluded}
                aria-label="Hiện mục đã loại"
              />
              <span>Hiện mục AI đã loại</span>
            </label>
          </div>

          {filteredItems.length === 0 ? (
            <p className="py-6 text-center text-xs text-muted-foreground">
              Không có kết quả nào khớp bộ lọc hiện tại.
            </p>
          ) : (
            <div className="max-h-72 overflow-auto rounded-md border border-border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Cửa hàng</TableHead>
                    <TableHead>Sản phẩm</TableHead>
                    <TableHead className="text-right">Giá</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredItems.map((item) => {
                    const srcLabel = formatExtractionSourceLabel(item.extractionSource)
                    const varLabel = formatVariantLabel(item.variantClassification)
                    return (
                      <TableRow key={item.id} className={cn(!item.included && 'opacity-60')}>
                        <TableCell className="space-y-1 text-xs">
                          <div className="font-medium">{item.source}</div>
                          <div className="flex flex-wrap gap-1">
                            {srcLabel && (
                              <Badge variant="outline" className="px-1 py-0 text-[9px]">
                                {srcLabel}
                              </Badge>
                            )}
                            {item.isMarketplace && (
                              <Badge variant="secondary" className="px-1 py-0 text-[9px]">
                                Sàn
                              </Badge>
                            )}
                            {item.excludedReason ? (
                              <Badge variant="warning" className="px-1 py-0 text-[9px]">
                                {item.excludedReason}
                              </Badge>
                            ) : varLabel ? (
                              <Badge variant="success" className="px-1 py-0 text-[9px]">
                                {varLabel}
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
                              className="inline-flex items-start gap-1 hover:text-primary"
                            >
                              <span className="line-clamp-2">{item.title}</span>
                              <ExternalLink className="mt-0.5 h-3 w-3 shrink-0" />
                            </a>
                          ) : (
                            <span className="line-clamp-2">{item.title}</span>
                          )}
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-right font-mono text-xs font-semibold">
                          {formatVnd(item.price)}
                        </TableCell>
                      </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </TabsContent>

        <TabsContent value="history">
          <PricingHistoryChart history={history} />
        </TabsContent>
      </Tabs>

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="Xác nhận cập nhật giá lên WooCommerce?"
        description={`Sản phẩm "${product.name}": Giá gốc ${formatVnd(product.currentRegularPrice)} → ${formatVnd(parsedRegular)}, Giá bán ${formatVnd(product.currentSalePrice)} → ${parsedSale != null ? formatVnd(parsedSale) : 'Xóa giá KM'}.`}
        confirmLabel="Cập nhật ngay"
        loading={applyingPrice}
        onConfirm={() => void handleConfirmApplyPrice()}
      />
    </div>
  )
}

export function PricingDetailSheet({
  open,
  loading,
  detail,
  scanningId,
  applyingPrice,
  onClose,
  onScan,
  onSaveLink,
  onDeleteLink,
  onApplyPrice,
}: PricingDetailSheetProps) {
  return (
    <Sheet open={open} onOpenChange={(next) => { if (!next) onClose() }}>
      <SheetContent className="w-full sm:max-w-[680px]">
        <SheetHeader>
          <SheetTitle className="pr-6">
            {detail?.product.name ?? 'Chi tiết giá thị trường'}
          </SheetTitle>
          <SheetDescription>
            Đối chiếu từng đại lý đã cấu hình, gắn URL thủ công và cập nhật giá WooCommerce.
          </SheetDescription>
        </SheetHeader>
        <SheetBody>
          {loading || !detail ? (
            <p className="py-10 text-center text-xs text-muted-foreground">Đang tải chi tiết…</p>
          ) : (
            <PricingDetailBody
              key={`${detail.product.id}-${detail.product.updatedAt}`}
              detail={detail}
              scanningId={scanningId}
              applyingPrice={applyingPrice}
              onScan={onScan}
              onSaveLink={onSaveLink}
              onDeleteLink={onDeleteLink}
              onApplyPrice={onApplyPrice}
            />
          )}
        </SheetBody>
      </SheetContent>
    </Sheet>
  )
}
