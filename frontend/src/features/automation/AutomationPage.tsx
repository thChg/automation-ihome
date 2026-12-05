import { useEffect, useState } from 'react'
import { automationApi } from '../../api'
import type { DashboardSummary } from '../../api'
import { AutomationJobsPage } from './AutomationJobsPage'
import './Automation.css'

export function AutomationPage() {
  const [summary, setSummary] = useState<DashboardSummary | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true

    async function load() {
      try {
        const response = await automationApi.summary()
        if (active) setSummary(response.data)
      } catch {
        if (active) setError('Không thể tải dữ liệu automation')
      }
    }

    void load()
    return () => { active = false }
  }, [])

  return (
    <section className="automation-page">
      <header className="automation-heading">
        <div>
          <p className="eyebrow">iHome Automation</p>
          <h1>Dashboard</h1>
        </div>
      </header>

      {error && <p className="automation-error" role="alert">{error}</p>}

      {summary && (
        <>
          <div className="metrics-grid">
            <Metric label="Tổng số công việc" value={summary.totalJobs} />
            <Metric label="Đang hoạt động" value={summary.activeJobs} />
            <Metric label="Đã tắt" value={summary.disabledJobs} />
            <Metric label="Đang chạy" value={summary.runningExecutions} />
            <Metric label="Job có lần chạy gần nhất lỗi" value={summary.failedJobs} />
          </div>

        </>
      )}

      <AutomationJobsPage />
    </section>
  )
}

function Metric({ label, value }: { label: string; value: number }) {
  return (
    <article className="metric-card">
      <span>{label}</span>
      <strong>{value}</strong>
    </article>
  )
}
