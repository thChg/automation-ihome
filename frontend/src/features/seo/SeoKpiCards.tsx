import { ArrowDownRight, ArrowUpRight, Eye, MousePointerClick, Percent, Target } from 'lucide-react'
import type { SeoOverviewResponse } from '../../api'
import { Card, CardContent, Skeleton } from '../../components/ui'
import { cn, formatNumber } from '../../lib/utils'

interface SeoKpiCardsProps {
  loading: boolean
  days: number
  kpis: SeoOverviewResponse['kpis'] | undefined
}

export function SeoKpiCards({ loading, days, kpis }: SeoKpiCardsProps) {
  if (loading) {
    return (
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[1, 2, 3, 4].map((i) => (
          <Skeleton key={i} className="h-28 rounded-xl" />
        ))}
      </div>
    )
  }

  const kpiCards = kpis
    ? [
      {
        label: `Clicks (${days} ngày)`,
        value: formatNumber(kpis.clicks),
        deltaText: `${kpis.clicksDeltaPct >= 0 ? '+' : ''}${kpis.clicksDeltaPct}% vs kỳ trước`,
        positive: kpis.clicksDeltaPct > 0,
        negative: kpis.clicksDeltaPct < 0,
        icon: <MousePointerClick className="h-4 w-4 text-primary" />,
      },
      {
        label: `Impressions (${days} ngày)`,
        value: formatNumber(kpis.impressions),
        deltaText: `${kpis.impressionsDeltaPct >= 0 ? '+' : ''}${kpis.impressionsDeltaPct}% vs kỳ trước`,
        positive: kpis.impressionsDeltaPct > 0,
        negative: kpis.impressionsDeltaPct < 0,
        icon: <Eye className="h-4 w-4 text-sky-600 dark:text-sky-400" />,
      },
      {
        label: 'CTR trung bình',
        value: `${(kpis.ctr * 100).toFixed(2)}%`,
        deltaText: `${kpis.ctrDeltaPct >= 0 ? '+' : ''}${kpis.ctrDeltaPct.toFixed(2)} điểm %`,
        positive: kpis.ctrDeltaPct > 0,
        negative: kpis.ctrDeltaPct < 0,
        icon: <Percent className="h-4 w-4 text-violet-600 dark:text-violet-400" />,
      },
      {
        label: 'Vị trí trung bình',
        value: kpis.position > 0 ? kpis.position.toFixed(1) : '—',
        deltaText: `${kpis.positionDelta > 0 ? `+${kpis.positionDelta}` : kpis.positionDelta} bậc`,
        positive: kpis.positionDelta < 0,
        negative: kpis.positionDelta > 0,
        icon: <Target className="h-4 w-4 text-amber-600 dark:text-amber-400" />,
      },
    ]
    : []

  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
      {kpiCards.map((kpi) => (
        <Card key={kpi.label}>
          <CardContent className="flex flex-col justify-between gap-3 p-5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-muted-foreground">{kpi.label}</span>
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-muted">{kpi.icon}</span>
            </div>
            <div className="space-y-1">
              <p className="text-2xl font-bold tracking-tight text-foreground tabular-nums">{kpi.value}</p>
              <p
                className={cn(
                  'inline-flex items-center gap-0.5 text-xs font-medium tabular-nums',
                  kpi.positive
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : kpi.negative
                      ? 'text-destructive'
                      : 'text-muted-foreground',
                )}
              >
                {kpi.positive && <ArrowUpRight className="h-3.5 w-3.5" />}
                {kpi.negative && <ArrowDownRight className="h-3.5 w-3.5" />}
                {kpi.deltaText}
              </p>
            </div>
          </CardContent>
        </Card>
      ))}
    </div>
  )
}
