import { CalendarClock, Play } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import type { PriceMonitorSchedule } from '../../api'
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
} from '../../components/ui'
import { formatDateVi } from '../../lib/utils'
import { buildScheduleCronFromPreset, type SchedulePreset } from './pricing-helpers'

interface PricingSchedulePanelProps {
  schedule: PriceMonitorSchedule
  saving: boolean
  running: boolean
  onSave: (payload: {
    enabled: boolean
    cronExpression: string
    defaultThresholdPct: number
    defaultThresholdVnd: number
    excludeMarketplaces: boolean
    maxProductsPerRun: number
  }) => Promise<void>
  onRunNow: () => Promise<void>
}

export function PricingSchedulePanel({
  schedule,
  saving,
  running,
  onSave,
  onRunNow,
}: PricingSchedulePanelProps) {
  const [enabled, setEnabled] = useState(schedule.enabled)
  const [cronExpression, setCronExpression] = useState(schedule.cronExpression)
  const [thresholdPct, setThresholdPct] = useState(String(schedule.defaultThresholdPct))
  const [thresholdVnd, setThresholdVnd] = useState(String(schedule.defaultThresholdVnd))
  const [excludeMarketplaces, setExcludeMarketplaces] = useState(schedule.excludeMarketplaces)
  const [maxProducts, setMaxProducts] = useState(String(schedule.maxProductsPerRun))

  function handlePreset(preset: SchedulePreset) {
    setCronExpression(buildScheduleCronFromPreset(preset))
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    await onSave({
      enabled,
      cronExpression: cronExpression.trim() || '0 8 * * *',
      defaultThresholdPct: Math.max(0, Number(thresholdPct) || 5),
      defaultThresholdVnd: Math.max(0, Math.round(Number(thresholdVnd) || 300_000)),
      excludeMarketplaces,
      maxProductsPerRun: Math.max(1, Math.min(100, Math.round(Number(maxProducts) || 30))),
    })
  }

  return (
    <Card>
      <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <CardTitle className="flex items-center gap-2 text-base">
            <CalendarClock className="h-4 w-4 text-primary" />
            Lịch quét giá định kỳ &amp; Cảnh báo hệ thống
          </CardTitle>
          <CardDescription>
            Tự động quét các sản phẩm đã bật theo dõi bằng Google Shopping + URL đối thủ đã lưu và tạo thông báo trong hệ thống khi giá lệch quá ngưỡng.
          </CardDescription>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          loading={running}
          onClick={() => void onRunNow()}
        >
          <Play className="h-3.5 w-3.5" />
          Chạy quét ngay
        </Button>
      </CardHeader>

      <CardContent className="space-y-5">
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          <div className="flex items-center justify-between rounded-lg border border-border bg-muted/30 p-3">
            <div>
              <p className="text-sm font-medium text-foreground">Bật quét định kỳ tự động</p>
              <p className="text-xs text-muted-foreground">
                Lần chạy tiếp theo:{' '}
                {schedule.nextRunAt ? formatDateVi(schedule.nextRunAt) : 'Chưa lên lịch'}
              </p>
            </div>
            <Switch
              checked={enabled}
              onCheckedChange={setEnabled}
              aria-label="Bật quét định kỳ tự động"
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label className="text-xs">Tần suất gợi ý</Label>
              <Select onValueChange={(v) => handlePreset(v as SchedulePreset)}>
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue placeholder="Chọn tần suất nhanh..." />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="DAILY">Hằng ngày (08:00)</SelectItem>
                  <SelectItem value="EVERY_2_DAYS">2 ngày / lần (08:00)</SelectItem>
                  <SelectItem value="WEEKLY">Hằng tuần (Thứ 2, 08:00)</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pm-cron" className="text-xs">Biểu thức Cron (Asia/Ho_Chi_Minh)</Label>
              <Input
                id="pm-cron"
                value={cronExpression}
                onChange={(e) => setCronExpression(e.target.value)}
                className="font-mono text-xs"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pm-pct" className="text-xs">Ngưỡng cảnh báo (%)</Label>
              <Input
                id="pm-pct"
                type="number"
                min={0}
                step={0.5}
                value={thresholdPct}
                onChange={(e) => setThresholdPct(e.target.value)}
                className="font-mono text-xs"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pm-vnd" className="text-xs">Ngưỡng cảnh báo (VNĐ)</Label>
              <Input
                id="pm-vnd"
                type="number"
                min={0}
                step={50000}
                value={thresholdVnd}
                onChange={(e) => setThresholdVnd(e.target.value)}
                className="font-mono text-xs"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pm-max" className="text-xs">Số sản phẩm tối đa / lần chạy</Label>
              <Input
                id="pm-max"
                type="number"
                min={1}
                max={100}
                value={maxProducts}
                onChange={(e) => setMaxProducts(e.target.value)}
                className="font-mono text-xs"
              />
            </div>
            <div className="flex items-end pb-1">
              <label className="flex items-center gap-2 text-xs text-foreground cursor-pointer">
                <Switch
                  checked={excludeMarketplaces}
                  onCheckedChange={setExcludeMarketplaces}
                  aria-label="Loại trừ sàn TMĐT khi quét định kỳ"
                />
                <span>Loại trừ Shopee / Lazada / Tiki</span>
              </label>
            </div>
          </div>

          <Button type="submit" loading={saving}>
            Lưu cấu hình lịch quét
          </Button>
        </form>

        {schedule.lastRunAt && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/20 px-3 py-2.5 text-xs">
            <div className="space-y-0.5">
              <span className="text-muted-foreground">Lần chạy gần nhất: </span>
              <span className="font-medium text-foreground">{formatDateVi(schedule.lastRunAt)}</span>
            </div>
            <div className="flex items-center gap-2">
              <Badge
                variant={
                  schedule.lastRunStatus === 'SUCCESS'
                    ? 'success'
                    : schedule.lastRunStatus === 'PARTIAL'
                      ? 'warning'
                      : 'destructive'
                }
              >
                {schedule.lastRunStatus ?? '—'}
              </Badge>
              {schedule.lastRunSummary && (
                <span className="font-mono text-[11px] text-muted-foreground">
                  {String(schedule.lastRunSummary.scanned ?? 0)} OK ·{' '}
                  {String(schedule.lastRunSummary.failed ?? 0)} lỗi ·{' '}
                  {String(schedule.lastRunSummary.alertsCreated ?? 0)} cảnh báo
                </span>
              )}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
