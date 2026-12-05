import { Activity, AlertTriangle, CheckCircle2, Layers } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { automationApi, type DashboardSummary } from '../../api'
import { Card, CardContent, PageHeader, Skeleton } from '../../components/ui'
import { extractApiError, formatNumber } from '../../lib/utils'
import { AutomationJobsPage } from './AutomationJobsPage'

export function AutomationPage() {
  const [summary, setSummary] = useState<DashboardSummary | null>(null)
  const [loading, setLoading] = useState(true)

  const refreshSummary = useCallback(async () => {
    try {
      const response = await automationApi.summary()
      setSummary(response.data)
    } catch (err) {
      toast.error(extractApiError(err, 'Không thể tải dữ liệu tổng quan'))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    let active = true
    async function loadInitial() {
      try {
        const response = await automationApi.summary()
        if (active) setSummary(response.data)
      } catch (err) {
        if (active) toast.error(extractApiError(err, 'Không thể tải dữ liệu tổng quan'))
      } finally {
        if (active) setLoading(false)
      }
    }
    void loadInitial()
    return () => {
      active = false
    }
  }, [])

  const kpis = [
    {
      label: 'Tổng công việc',
      value: summary?.totalJobs ?? 0,
      sub: `${summary?.disabledJobs ?? 0} đang tạm tắt`,
      icon: <Layers className="h-4 w-4 text-primary" />,
    },
    {
      label: 'Đang hoạt động',
      value: summary?.activeJobs ?? 0,
      sub: `${summary?.successfulExecutions ?? 0} lượt chạy thành công`,
      icon: <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />,
    },
    {
      label: 'Đang thực thi',
      value: summary?.runningExecutions ?? 0,
      sub: 'Tiến trình đang chạy nền',
      icon: <Activity className="h-4 w-4 text-sky-600 dark:text-sky-400" />,
    },
    {
      label: 'Job lỗi gần nhất',
      value: summary?.failedJobs ?? 0,
      sub: `${summary?.failedExecutions ?? 0} tổng lượt thất bại`,
      icon: <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400" />,
    },
  ]

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="iHome Automation"
        title="Tổng quan & Công việc tự động"
        description="Theo dõi tiến trình vận hành và quản lý lịch chạy tự động hóa"
      />

      {loading ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {[1, 2, 3, 4].map((item) => (
            <Skeleton key={item} className="h-28 rounded-xl" />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {kpis.map((kpi) => (
            <Card key={kpi.label}>
              <CardContent className="flex flex-col justify-between gap-3 p-5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-muted-foreground">{kpi.label}</span>
                  <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-muted">
                    {kpi.icon}
                  </span>
                </div>
                <div className="space-y-0.5">
                  <p className="text-2xl font-bold tracking-tight text-foreground tabular-nums">
                    {formatNumber(kpi.value)}
                  </p>
                  <p className="text-xs text-muted-foreground">{kpi.sub}</p>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <AutomationJobsPage onMutated={() => void refreshSummary()} />
    </div>
  )
}
