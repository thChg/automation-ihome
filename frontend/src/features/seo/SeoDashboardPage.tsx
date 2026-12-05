import { useCallback, useEffect, useState } from 'react'
import {
  automationApi,
  seoApi,
  type SeoConfigResponse,
  type SeoHistoryItem,
  type SeoOptimizationRun,
  type SeoOverviewResponse,
  type SeoRunDetailResponse,
  type SeoTaskLog,
  type SeoTrackedArticle,
  type SeoUrlTask,
} from '../../api'
import { SeoDiffModal } from './SeoDiffModal'
import { SeoTrendChart } from './SeoTrendChart'
import './SeoDashboard.css'

type ActiveTab = 'runs' | 'history' | 'articles'

export function SeoDashboardPage() {
  const [days, setDays] = useState(28)
  const [tab, setTab] = useState<ActiveTab>('runs')
  const [configRes, setConfigRes] = useState<SeoConfigResponse | null>(null)
  const [overview, setOverview] = useState<SeoOverviewResponse | null>(null)
  const [runs, setRuns] = useState<SeoOptimizationRun[]>([])
  const [selectedRunId, setSelectedRunId] = useState<number | null>(null)
  const [runDetail, setRunDetail] = useState<SeoRunDetailResponse | null>(null)
  const [history, setHistory] = useState<SeoHistoryItem[]>([])
  const [articles, setArticles] = useState<SeoTrackedArticle[]>([])
  const [zaloGroups, setZaloGroups] = useState<Array<{ groupId: string; name: string }>>([])

  const [showSettings, setShowSettings] = useState(false)
  const [selectedTask, setSelectedTask] = useState<SeoUrlTask | null>(null)
  const [expandedLogTaskId, setExpandedLogTaskId] = useState<number | null>(null)
  const [taskLogs, setTaskLogs] = useState<SeoTaskLog[]>([])

  const [busy, setBusy] = useState(false)
  const [modalError, setModalError] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const loadAll = useCallback(async (targetDays: number, preferredRunId?: number | null) => {
    try {
      const [cfg, ov, runList, histList, artList] = await Promise.all([
        seoApi.getConfig(),
        seoApi.getOverview(targetDays),
        seoApi.listRuns(),
        seoApi.listHistory(),
        seoApi.listTrackedArticles(),
      ])
      setConfigRes(cfg.data)
      setOverview(ov.data)
      setRuns(runList.data)
      setHistory(histList.data)
      setArticles(artList.data)

      const nextRunId = preferredRunId ?? runList.data[0]?.id ?? null
      setSelectedRunId(nextRunId)
      if (nextRunId) {
        const detail = await seoApi.getRun(nextRunId)
        setRunDetail(detail.data)
      } else {
        setRunDetail(null)
      }
      setError('')
    } catch {
      setError('Không thể tải dữ liệu SEO Analytics')
    }
  }, [])

  useEffect(() => {
    let active = true
    async function loadInitial() {
      try {
        const [cfg, ov, runList, histList, artList] = await Promise.all([
          seoApi.getConfig(),
          seoApi.getOverview(days),
          seoApi.listRuns(),
          seoApi.listHistory(),
          seoApi.listTrackedArticles(),
        ])
        if (!active) return
        setConfigRes(cfg.data)
        setOverview(ov.data)
        setRuns(runList.data)
        setHistory(histList.data)
        setArticles(artList.data)
        const nextRunId = runList.data[0]?.id ?? null
        setSelectedRunId(nextRunId)
        if (nextRunId) {
          const detail = await seoApi.getRun(nextRunId)
          if (active) setRunDetail(detail.data)
        } else {
          setRunDetail(null)
        }
        setError('')
      } catch {
        if (active) setError('Không thể tải dữ liệu SEO Analytics')
      }
    }
    void loadInitial()
    return () => {
      active = false
    }
  }, [days])

  useEffect(() => {
    automationApi
      .listZaloGroups()
      .then((res) => setZaloGroups(res.data.groups))
      .catch(() => {
        // Zalo OA optional if not connected yet
      })
  }, [])

  const isRunning = runDetail?.status === 'RUNNING' || overview?.latestRun?.status === 'RUNNING'

  useEffect(() => {
    if (!isRunning) return
    const timer = window.setInterval(() => {
      void loadAll(days, selectedRunId)
    }, 5000)
    return () => window.clearInterval(timer)
  }, [isRunning, days, selectedRunId, loadAll])

  async function toggleDryRun() {
    if (!configRes) return
    setBusy(true)
    try {
      const nextDryRun = !configRes.config.dryRun
      const updated = await seoApi.updateConfig({ dryRun: nextDryRun })
      setConfigRes(updated.data)
      setNotice(nextDryRun ? 'Đã BẬT Dry-Run (cả chạy tay và lịch Cron đều chỉ chạy thử)' : 'Đã TẮT Dry-Run (chế độ Live)')
      setError('')
    } catch {
      setError('Không thể cập nhật trạng thái Dry-Run')
    } finally {
      setBusy(false)
    }
  }

  async function saveQuickSettings(patch: Partial<SeoConfigResponse['config']>) {
    setBusy(true)
    try {
      const updated = await seoApi.updateConfig(patch)
      setConfigRes(updated.data)
      setNotice('Đã lưu cấu hình SEO')
      setError('')
    } catch {
      setError('Không thể lưu cấu hình SEO')
    } finally {
      setBusy(false)
    }
  }

  async function triggerRun(mode: 'SYNC_ONLY' | 'SYNC_AND_OPTIMIZE') {
    setBusy(true)
    setError('')
    try {
      const res = await seoApi.startRun(mode)
      setNotice(
        mode === 'SYNC_ONLY'
          ? `Đã khởi chạy đồng bộ GSC (Run #${res.data.runId})`
          : `Đã khởi chạy phân tích & tối ưu SEO (Run #${res.data.runId} · ${res.data.dryRun ? 'Dry-Run' : 'Live'})`,
      )
      await loadAll(days, res.data.runId)
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data?.message
      setError(msg || 'Không thể khởi chạy đợt SEO')
    } finally {
      setBusy(false)
    }
  }

  async function selectRun(id: number) {
    setSelectedRunId(id)
    try {
      const detail = await seoApi.getRun(id)
      setRunDetail(detail.data)
    } catch {
      setError('Không thể tải chi tiết đợt chạy')
    }
  }

  async function toggleLogs(taskId: number) {
    if (expandedLogTaskId === taskId) {
      setExpandedLogTaskId(null)
      return
    }
    try {
      const res = await seoApi.getTaskLogs(taskId)
      setTaskLogs(res.data)
      setExpandedLogTaskId(taskId)
    } catch {
      setError('Không thể tải log chi tiết của URL')
    }
  }

  async function handleApprove(overrides: {
    seoTitle: string
    seoDescription: string
    applyFaq: boolean
    replaceExistingFaq: boolean
    faqHtml: string
  }) {
    if (!selectedTask) return
    setBusy(true)
    setModalError('')
    try {
      await seoApi.approveTask(selectedTask.id, overrides)
      setSelectedTask(null)
      setNotice(`Đã áp dụng tối ưu cho ${selectedTask.url} lên WordPress và xóa cache`)
      await loadAll(days, selectedRunId)
    } catch (err: unknown) {
      const data = (err as { response?: { data?: { message?: string; guardrailIssues?: string[] } } })?.response?.data
      setModalError(data?.guardrailIssues?.join(' · ') || data?.message || 'Không thể áp dụng lên WordPress')
    } finally {
      setBusy(false)
    }
  }

  async function handleReject() {
    if (!selectedTask) return
    setBusy(true)
    try {
      await seoApi.rejectTask(selectedTask.id)
      setSelectedTask(null)
      setNotice(`Đã bỏ qua đề xuất cho ${selectedTask.url}`)
      await loadAll(days, selectedRunId)
    } catch {
      setModalError('Không thể bỏ qua task')
    } finally {
      setBusy(false)
    }
  }

  async function handleRetry(taskId: number) {
    setBusy(true)
    try {
      await seoApi.retryTask(taskId)
      setNotice(`Đã đưa URL task #${taskId} vào hàng chạy lại`)
      await loadAll(days, selectedRunId)
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data?.message
      setError(msg || 'Không thể chạy lại URL này')
    } finally {
      setBusy(false)
    }
  }

  async function handleRollback(item: SeoHistoryItem) {
    const confirmed = window.confirm(`Khôi phục WordPress #${item.wpPostId} (${item.url}) về nguyên bản trước khi tối ưu?`)
    if (!confirmed) return
    setBusy(true)
    try {
      await seoApi.rollbackHistory(item.id)
      setNotice(`Đã Rollback thành công #${item.wpPostId} về bản gốc và xóa LiteSpeed Cache`)
      await loadAll(days, selectedRunId)
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data?.message
      setError(msg || 'Rollback thất bại')
    } finally {
      setBusy(false)
    }
  }

  const cfg = configRes?.config
  const kpis = overview?.kpis
  const impact = overview?.impactSummary
  const progressPct =
    runDetail && runDetail.totalUrls > 0
      ? Math.min(100, Math.round((runDetail.processedUrls / runDetail.totalUrls) * 100))
      : runDetail?.status === 'COMPLETED'
        ? 100
        : 0

  return (
    <section className="seo-page">
      <header className="seo-header">
        <div>
          <p className="eyebrow">iHome SEO Command Center · {overview?.siteUrl || cfg?.siteUrl || 'Chưa chọn GSC Property'}</p>
          <h1>SEO Performance &amp; Auto-Optimization</h1>
        </div>
        <div className="seo-header-actions">
          {cfg && (
            <button
              type="button"
              className={`seo-dryrun-toggle ${cfg.dryRun ? 'is-on' : 'is-off'}`}
              disabled={busy}
              onClick={() => void toggleDryRun()}
              title="Lưu trực tiếp vào job SEO chính (áp dụng cho cả bấm tay và lịch Cron)"
            >
              Dry-Run: {cfg.dryRun ? 'BẬT (An toàn)' : 'TẮT (Live)'}
            </button>
          )}
          <button type="button" className="seo-btn-secondary" onClick={() => setShowSettings((v) => !v)}>
            Cài đặt nhanh
          </button>
          <button
            type="button"
            className="seo-btn-secondary"
            disabled={busy || isRunning}
            onClick={() => void triggerRun('SYNC_ONLY')}
          >
            Chỉ đồng bộ GSC
          </button>
          <button
            type="button"
            className="seo-btn-primary"
            disabled={busy || isRunning}
            onClick={() => void triggerRun('SYNC_AND_OPTIMIZE')}
          >
            {isRunning ? 'Đang chạy...' : 'Đồng bộ & Chạy'}
          </button>
        </div>
      </header>

      {error && <p className="automation-error" role="alert">{error}</p>}
      {notice && <p className="automation-success" role="status">{notice}</p>}

      {showSettings && cfg && (
        <section className="seo-card">
          <div className="seo-card-header">
            <h2>Cài đặt Job SEO chính</h2>
            <span className="seo-muted">Lịch kế tiếp: {configRes?.nextExecutionAt ? new Date(configRes.nextExecutionAt).toLocaleString('vi-VN') : '—'}</span>
          </div>
          <div className="seo-settings-drawer">
            <label>
              <span>Tự động áp dụng Meta (khi tắt Dry-Run)</span>
              <input
                type="checkbox"
                checked={cfg.autoApplyMeta}
                onChange={(e) => void saveQuickSettings({ autoApplyMeta: e.target.checked })}
              />
            </label>
            <label>
              <span>Số URL tối đa mỗi đợt (1–20)</span>
              <input
                type="number"
                min={1}
                max={20}
                defaultValue={cfg.maxUrlsPerRun}
                onBlur={(e) => void saveQuickSettings({ maxUrlsPerRun: Number(e.target.value) })}
              />
            </label>
            <label>
              <span>Ngưỡng tự tin AI tối thiểu (0–100)</span>
              <input
                type="number"
                min={0}
                max={100}
                defaultValue={cfg.minConfidenceScore}
                onBlur={(e) => void saveQuickSettings({ minConfidenceScore: Number(e.target.value) })}
              />
            </label>

            <div className="seo-zalo-groups">
              <strong>Nhóm Zalo OA nhận báo cáo:</strong>
              {zaloGroups.length === 0 ? (
                <span className="seo-muted">Chưa kết nối Zalo OA hoặc chưa có nhóm GMF</span>
              ) : (
                zaloGroups.map((group) => {
                  const checked = cfg.notifyZaloGroupIds.includes(group.groupId)
                  return (
                    <label key={group.groupId} className="seo-checkbox-row">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          const next = e.target.checked
                            ? [...cfg.notifyZaloGroupIds, group.groupId]
                            : cfg.notifyZaloGroupIds.filter((id) => id !== group.groupId)
                          void saveQuickSettings({ notifyZaloGroupIds: next })
                        }}
                      />
                      <span>{group.name}</span>
                    </label>
                  )
                })
              )}
            </div>
          </div>
        </section>
      )}

      {kpis && (
        <div className="seo-kpi-grid">
          <article className="seo-kpi-card">
            <span className="seo-kpi-label">Clicks ({days} ngày)</span>
            <span className="seo-kpi-value">{kpis.clicks.toLocaleString('en-US')}</span>
            <span className={`seo-kpi-delta ${kpis.clicksDeltaPct > 0 ? 'up' : kpis.clicksDeltaPct < 0 ? 'down' : 'flat'}`}>
              {kpis.clicksDeltaPct >= 0 ? '+' : ''}{kpis.clicksDeltaPct}% vs kỳ trước
            </span>
          </article>
          <article className="seo-kpi-card">
            <span className="seo-kpi-label">Impressions ({days} ngày)</span>
            <span className="seo-kpi-value">{kpis.impressions.toLocaleString('en-US')}</span>
            <span className={`seo-kpi-delta ${kpis.impressionsDeltaPct > 0 ? 'up' : kpis.impressionsDeltaPct < 0 ? 'down' : 'flat'}`}>
              {kpis.impressionsDeltaPct >= 0 ? '+' : ''}{kpis.impressionsDeltaPct}% vs kỳ trước
            </span>
          </article>
          <article className="seo-kpi-card">
            <span className="seo-kpi-label">CTR trung bình</span>
            <span className="seo-kpi-value">{(kpis.ctr * 100).toFixed(2)}%</span>
            <span className={`seo-kpi-delta ${kpis.ctrDeltaPct > 0 ? 'up' : kpis.ctrDeltaPct < 0 ? 'down' : 'flat'}`}>
              {kpis.ctrDeltaPct >= 0 ? '+' : ''}{kpis.ctrDeltaPct.toFixed(2)} đ%
            </span>
          </article>
          <article className="seo-kpi-card">
            <span className="seo-kpi-label">Vị trí trung bình</span>
            <span className="seo-kpi-value">{kpis.position > 0 ? kpis.position.toFixed(1) : '—'}</span>
            <span className={`seo-kpi-delta ${kpis.positionDelta < 0 ? 'up' : kpis.positionDelta > 0 ? 'down' : 'flat'}`}>
              {kpis.positionDelta > 0 ? `+${kpis.positionDelta}` : kpis.positionDelta} bậc
            </span>
          </article>
          <article className="seo-kpi-card">
            <span className="seo-kpi-label">Hiệu quả sau 28 ngày</span>
            <span className="seo-kpi-value">
              {impact ? `${impact.improved}/${impact.evaluated}` : '0/0'}
            </span>
            <span className="seo-kpi-delta flat">
              {overview?.pendingReviewCount ?? 0} URL đang chờ duyệt
            </span>
          </article>
        </div>
      )}

      <SeoTrendChart series={overview?.dailySeries || []} days={days} onChangeDays={setDays} />

      <div className="seo-card">
        <div className="seo-tabs">
          <button type="button" className={tab === 'runs' ? 'active' : ''} onClick={() => setTab('runs')}>
            Đợt chạy &amp; Chờ duyệt ({overview?.pendingReviewCount ?? 0})
          </button>
          <button type="button" className={tab === 'history' ? 'active' : ''} onClick={() => setTab('history')}>
            Lịch sử &amp; Impact 28d ({history.length})
          </button>
          <button type="button" className={tab === 'articles' ? 'active' : ''} onClick={() => setTab('articles')}>
            Bài mới AI ({articles.length})
          </button>
        </div>

        {tab === 'runs' && (
          <div>
            {runs.length > 0 && (
              <div className="seo-run-progress">
                <div>
                  <label>
                    Đợt chạy:{' '}
                    <select value={selectedRunId ?? ''} onChange={(e) => void selectRun(Number(e.target.value))}>
                      {runs.map((r) => (
                        <option key={r.id} value={r.id}>
                          Run #{r.id} · {r.mode} · {r.dryRun ? 'Dry-Run' : 'Live'} · {r.status}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                {runDetail && (
                  <>
                    <div className="seo-progress-bar" aria-label="Tiến độ xử lý URL">
                      <div className="seo-progress-fill" style={{ width: `${progressPct}%` }} />
                    </div>
                    <span>
                      {runDetail.processedUrls}/{runDetail.totalUrls} URL · {runDetail.totalTokens.toLocaleString('en-US')} tokens · Zalo:{' '}
                      {runDetail.notifiedAt ? 'Đã gửi' : 'Chưa gửi'}
                    </span>
                  </>
                )}
              </div>
            )}

            {!runDetail || runDetail.tasks.length === 0 ? (
              <p className="seo-muted">Chưa có URL nào trong đợt chạy này.</p>
            ) : (
              <div className="seo-table-wrap">
                <table className="seo-table">
                  <thead>
                    <tr>
                      <th>URL</th>
                      <th>Loại</th>
                      <th>Vấn đề</th>
                      <th>Trạng thái / Bước</th>
                      <th>Tự tin</th>
                      <th>Thao tác</th>
                    </tr>
                  </thead>
                  <tbody>
                    {runDetail.tasks.map((task) => (
                      <tr key={task.id}>
                        <td className="seo-url-cell">
                          <a href={task.url} target="_blank" rel="noreferrer">{task.url}</a>
                          {task.errorMessage && <div className="seo-muted">{task.errorMessage}</div>}
                        </td>
                        <td><span className="seo-badge">{task.postType || '—'}</span></td>
                        <td><span className="seo-badge">{task.issueType}</span></td>
                        <td>
                          <span className={`seo-badge ${task.status}`}>{task.status}</span>
                          <div className="seo-muted">{task.currentStep}</div>
                        </td>
                        <td>{task.confidenceScore !== null ? `${task.confidenceScore}%` : '—'}</td>
                        <td>
                          <div className="seo-row-actions">
                            {task.proposalJson && (
                              <button
                                type="button"
                                className="seo-btn-sm"
                                onClick={() => {
                                  setModalError('')
                                  setSelectedTask(task)
                                }}
                              >
                                {task.status === 'APPLIED' ? 'Xem Diff' : 'Xem / Duyệt'}
                              </button>
                            )}
                            {task.status === 'FAILED' && (
                              <button type="button" className="seo-btn-sm" disabled={busy} onClick={() => void handleRetry(task.id)}>
                                Retry
                              </button>
                            )}
                            <button type="button" className="seo-btn-sm" onClick={() => void toggleLogs(task.id)}>
                              Log
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {expandedLogTaskId !== null && (
              <div className="seo-logs-panel">
                <strong>Logs chi tiết Task #{expandedLogTaskId}</strong>
                {taskLogs.length === 0 ? (
                  <p className="seo-muted">Chưa có log.</p>
                ) : (
                  <ul>
                    {taskLogs.map((log) => (
                      <li key={log.id}>
                        <code>[{log.level}] {log.stepName}</code> — {log.message} ({new Date(log.createdAt).toLocaleString('vi-VN')})
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        )}

        {tab === 'history' && (
          <div className="seo-table-wrap">
            {history.length === 0 ? (
              <p className="seo-muted">Chưa có thay đổi nào được áp dụng lên WordPress.</p>
            ) : (
              <table className="seo-table">
                <thead>
                  <tr>
                    <th>URL</th>
                    <th>Phạm vi</th>
                    <th>Ngày áp dụng</th>
                    <th>Baseline → 28 ngày sau</th>
                    <th>Impact 28d</th>
                    <th>Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {history.map((item) => (
                    <tr key={item.id}>
                      <td className="seo-url-cell">
                        <a href={item.url} target="_blank" rel="noreferrer">{item.url}</a>
                        <div className="seo-muted">
                          Mới: {item.afterJson?.rankMath?.seoTitle || '—'}
                        </div>
                      </td>
                      <td>
                        <span className="seo-badge">{item.postType}</span>{' '}
                        <span className="seo-badge">{item.actionScope}</span>
                      </td>
                      <td>
                        {new Date(item.appliedAt).toLocaleDateString('vi-VN')}
                        <div className="seo-muted">by {item.appliedBy}</div>
                      </td>
                      <td>
                        Clicks: {item.baselineClicks} → {item.post28dClicks ?? '…'}
                        <div className="seo-muted">
                          CTR: {(item.baselineCtr * 100).toFixed(2)}% →{' '}
                          {item.post28dCtr !== null ? `${(item.post28dCtr * 100).toFixed(2)}%` : '…'}
                        </div>
                      </td>
                      <td>
                        {item.isRolledBack ? (
                          <span className="seo-badge">Đã Rollback</span>
                        ) : item.impactStatus ? (
                          <span className={`seo-badge ${item.impactStatus}`}>{item.impactStatus}</span>
                        ) : (
                          <span className="seo-muted">Chờ đủ 28 ngày</span>
                        )}
                      </td>
                      <td>
                        {!item.isRolledBack && (
                          <button
                            type="button"
                            className="seo-btn-danger"
                            disabled={busy}
                            onClick={() => void handleRollback(item)}
                          >
                            1-Click Rollback
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {tab === 'articles' && (
          <div className="seo-table-wrap">
            {articles.length === 0 ? (
              <p className="seo-muted">Chưa có bài viết nào được ghi nhận từ SeoArticleWorkflow.</p>
            ) : (
              <table className="seo-table">
                <thead>
                  <tr>
                    <th>Bài viết</th>
                    <th>Trạng thái WP</th>
                    <th>Từ khóa chính</th>
                    <th>Clicks (28d)</th>
                    <th>Impressions</th>
                    <th>CTR</th>
                    <th>Vị trí</th>
                  </tr>
                </thead>
                <tbody>
                  {articles.map((art) => (
                    <tr key={art.id}>
                      <td className="seo-url-cell">
                        <a href={art.url} target="_blank" rel="noreferrer">{art.title}</a>
                        <div className="seo-muted">{art.url}</div>
                      </td>
                      <td><span className={`seo-badge ${art.wpStatus}`}>{art.wpStatus}</span></td>
                      <td>{art.focusKeyword || '—'}</td>
                      <td>{art.clicks ?? '—'}</td>
                      <td>{art.impressions ?? '—'}</td>
                      <td>{art.ctr !== null ? `${(art.ctr * 100).toFixed(2)}%` : '—'}</td>
                      <td>{art.position !== null ? art.position.toFixed(1) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
      </div>

      {selectedTask && (
        <SeoDiffModal
          task={selectedTask}
          busy={busy}
          error={modalError}
          onClose={() => setSelectedTask(null)}
          onApprove={(overrides) => void handleApprove(overrides)}
          onReject={() => void handleReject()}
        />
      )}
    </section>
  )
}
