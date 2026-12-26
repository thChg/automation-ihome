import { RefreshCw, Search } from 'lucide-react'
import type { TrackedProductFilter } from '../../api'
import {
  Button,
  Card,
  CardContent,
  Input,
  PageHeader,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '../../components/ui'
import { PricingDetailSheet } from './PricingDetailSheet'
import { PricingProductsTable } from './PricingProductsTable'
import { PricingSchedulePanel } from './PricingSchedulePanel'
import { usePricingPage } from './usePricingPage'

const FILTER_OPTIONS: Array<{ value: TrackedProductFilter; label: string }> = [
  { value: 'all', label: 'Tất cả' },
  { value: 'overpriced', label: 'Cao hơn thị trường' },
  { value: 'monitored', label: 'Đang theo dõi' },
  { value: 'never_scanned', label: 'Chưa quét' },
]

export function PricingPage() {
  const vm = usePricingPage()
  const overpricedCount = vm.products.filter(
    (p) => p.lastOwnDiffPct !== null && p.lastOwnDiffPct > 0,
  ).length
  const monitoredCount = vm.products.filter((p) => p.monitorEnabled).length

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Nghiên cứu thị trường"
        title="Quản lý &amp; So sánh giá"
        description="Đồng bộ sản phẩm đang bán từ WooCommerce, theo dõi giá đối thủ qua Google Shopping + Browser Rendering và cảnh báo chênh lệch định kỳ."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {vm.sites.length > 0 && (
              <Select
                value={vm.selectedSiteId ? String(vm.selectedSiteId) : undefined}
                onValueChange={(v) => void vm.handleSiteChange(Number(v))}
              >
                <SelectTrigger className="h-9 w-[200px] text-xs">
                  <SelectValue placeholder="Chọn website" />
                </SelectTrigger>
                <SelectContent>
                  {vm.sites.map((site) => (
                    <SelectItem key={site.id} value={String(site.id)}>
                      {site.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            <Button
              type="button"
              loading={vm.syncing}
              disabled={!vm.selectedSiteId}
              onClick={() => void vm.handleSyncCatalog()}
            >
              <RefreshCw className="h-4 w-4" />
              Đồng bộ từ WooCommerce
            </Button>
          </div>
        }
      />

      {/* KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Sản phẩm đã đồng bộ</p>
            <p className="mt-1 font-mono text-2xl font-bold text-foreground">
              {vm.products.length}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Đang cao hơn thị trường</p>
            <p className="mt-1 font-mono text-2xl font-bold text-destructive">
              {overpricedCount}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Đang bật theo dõi định kỳ</p>
            <p className="mt-1 font-mono text-2xl font-bold text-primary">
              {monitoredCount}
            </p>
          </CardContent>
        </Card>
      </div>

      <Tabs defaultValue="catalog" className="space-y-4">
        <TabsList>
          <TabsTrigger value="catalog">Danh mục sản phẩm</TabsTrigger>
          <TabsTrigger value="schedule">Lịch quét định kỳ</TabsTrigger>
        </TabsList>

        <TabsContent value="catalog" className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-1.5">
              {FILTER_OPTIONS.map((opt) => (
                <Button
                  key={opt.value}
                  type="button"
                  size="sm"
                  variant={vm.filter === opt.value ? 'default' : 'outline'}
                  onClick={() => void vm.handleFilterChange(opt.value)}
                  className="h-8 text-xs"
                >
                  {opt.label}
                </Button>
              ))}
            </div>
            <form
              className="flex items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault()
                void vm.handleSearchSubmit()
              }}
            >
              <Input
                value={vm.search}
                onChange={(e) => vm.setSearch(e.target.value)}
                placeholder="Tìm tên sản phẩm / SKU…"
                className="h-8 w-56 text-xs"
              />
              <Button type="submit" size="sm" variant="outline" className="h-8 px-2.5">
                <Search className="h-3.5 w-3.5" />
              </Button>
            </form>
          </div>

          <PricingProductsTable
            products={vm.products}
            loading={vm.loading || vm.loadingProducts}
            scanningId={vm.scanningId}
            onToggleMonitor={(p, enabled) => void vm.handleToggleMonitor(p, enabled)}
            onQuickScan={(id) => void vm.handleScanProduct(id, 'SHOPPING_ONLY')}
            onOpenDetail={(id) => void vm.openProductDetail(id)}
          />
        </TabsContent>

        <TabsContent value="schedule">
          {vm.schedule ? (
            <PricingSchedulePanel
              key={`${vm.schedule.siteId}-${vm.schedule.updatedAt ?? 'new'}`}
              schedule={vm.schedule}
              saving={vm.savingSchedule}
              running={vm.runningSchedule}
              onSave={vm.handleSaveSchedule}
              onRunNow={vm.handleRunScheduleNow}
            />
          ) : (
            <p className="py-10 text-center text-xs text-muted-foreground">
              Chọn website để cấu hình lịch quét giá định kỳ.
            </p>
          )}
        </TabsContent>
      </Tabs>

      <PricingDetailSheet
        open={vm.detailOpen}
        loading={vm.loadingDetail}
        detail={vm.detail}
        scanningId={vm.scanningId}
        applyingPrice={vm.applyingPrice}
        onClose={vm.closeDetail}
        onScan={vm.handleScanProduct}
        onSaveLink={vm.handleSaveCompetitorLink}
        onDeleteLink={vm.handleDeleteCompetitorLink}
        onApplyPrice={vm.handleApplyPrice}
      />
    </div>
  )
}
