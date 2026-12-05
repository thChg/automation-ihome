import { BarChart3 } from 'lucide-react'
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import type { SeoDailyPoint } from '../../api'
import { Card, CardContent, CardDescription, CardHeader, CardTitle, EmptyState } from '../../components/ui'
import { cn, formatNumber } from '../../lib/utils'

interface SeoTrendChartProps {
  series: SeoDailyPoint[]
  days: number
  onChangeDays: (days: number) => void
}

interface CustomTooltipProps {
  active?: boolean
  payload?: Array<{ payload: SeoDailyPoint }>
}

function ChartTooltip({ active, payload }: CustomTooltipProps) {
  if (!active || !payload || payload.length === 0) return null
  const pt = payload[0].payload
  return (
    <div className="rounded-lg border border-border bg-popover px-3.5 py-2.5 text-xs shadow-lg">
      <p className="mb-1.5 font-mono font-semibold text-foreground">{pt.date}</p>
      <div className="grid grid-cols-2 gap-x-4 gap-y-1 tabular-nums">
        <span className="text-muted-foreground">Clicks:</span>
        <span className="text-right font-semibold text-primary">{formatNumber(pt.clicks)}</span>
        <span className="text-muted-foreground">Impressions:</span>
        <span className="text-right font-medium text-foreground">{formatNumber(pt.impressions)}</span>
        <span className="text-muted-foreground">CTR:</span>
        <span className="text-right font-medium text-foreground">{(pt.ctr * 100).toFixed(2)}%</span>
        <span className="text-muted-foreground">Vị trí TB:</span>
        <span className="text-right font-medium text-foreground">{pt.position.toFixed(1)}</span>
      </div>
    </div>
  )
}

export function SeoTrendChart({ series, days, onChangeDays }: SeoTrendChartProps) {
  const currentPoints = series.filter((pt) => pt.period === 'current')
  const displayPoints = currentPoints.length > 0 ? currentPoints : series

  return (
    <Card>
      <CardHeader className="flex flex-col gap-3 border-b border-border pb-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <CardTitle>Xu hướng Traffic &amp; Impressions ({days} ngày gần nhất)</CardTitle>
          <CardDescription className="mt-1 flex flex-wrap items-center gap-4">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-primary" />
              Clicks (trục trái)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-slate-400" />
              Impressions (trục phải)
            </span>
          </CardDescription>
        </div>

        <div className="inline-flex rounded-lg border border-border bg-muted p-0.5 self-start sm:self-auto">
          {[28, 56].map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => onChangeDays(d)}
              className={cn(
                'rounded-md px-3 py-1 text-xs font-medium transition-colors cursor-pointer',
                days === d
                  ? 'bg-card text-foreground shadow-2xs'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {d} ngày
            </button>
          ))}
        </div>
      </CardHeader>

      <CardContent className="pt-5">
        {displayPoints.length === 0 ? (
          <EmptyState
            icon={<BarChart3 className="h-5 w-5" />}
            title="Chưa có dữ liệu biểu đồ Google Search Console"
            description='Hãy chọn Search Console Property trong mục Tích hợp, sau đó bấm "Đồng bộ GSC" để kéo chuỗi số liệu.'
          />
        ) : (
          <div className="h-[260px] w-full min-w-0">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={displayPoints} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="seoClicksFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#72a440" stopOpacity={0.28} />
                    <stop offset="95%" stopColor="#72a440" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
                <XAxis
                  dataKey="date"
                  tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
                  tickLine={false}
                  axisLine={false}
                  minTickGap={24}
                />
                <YAxis
                  yAxisId="left"
                  tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
                  tickLine={false}
                  axisLine={false}
                  width={42}
                />
                <YAxis
                  yAxisId="right"
                  orientation="right"
                  tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
                  tickLine={false}
                  axisLine={false}
                  width={48}
                />
                <Tooltip content={<ChartTooltip />} />
                <Area
                  yAxisId="left"
                  type="monotone"
                  dataKey="clicks"
                  stroke="#72a440"
                  strokeWidth={2.5}
                  fill="url(#seoClicksFill)"
                  activeDot={{ r: 5, fill: '#72a440', stroke: '#fff', strokeWidth: 2 }}
                />
                <Line
                  yAxisId="right"
                  type="monotone"
                  dataKey="impressions"
                  stroke="#94a3b8"
                  strokeWidth={1.75}
                  strokeDasharray="4 3"
                  dot={false}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
