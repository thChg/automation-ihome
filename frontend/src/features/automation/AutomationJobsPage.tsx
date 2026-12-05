import { useEffect, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { automationApi } from '../../api'
import type { AutomationJob } from '../../api'
import { JobDraftForm } from './JobDraftForm'
import { emptyJobDraft, type JobDraft } from './jobDraft'
import './Automation.css'

function toJobDraft(job: AutomationJob): JobDraft {
  const scheduleConfig = job.scheduleConfig as { hour?: number; minute?: number }
  const jobConfig = job.jobConfig
  return {
    name: job.name,
    jobType: job.jobType === 'ZALO_MESSAGING' ? 'ZALO_MESSAGING' : 'SEO_ARTICLE_GENERATION',
    scheduleType: job.scheduleType,
    cronExpression: job.cronExpression || '',
    hour: String(scheduleConfig.hour ?? 9),
    minute: String(scheduleConfig.minute ?? 0),
    spreadsheetId: String(jobConfig.spreadsheetId ?? ''),
    sheetName: String(jobConfig.sheetName ?? ''),
    keywordColumn: String(jobConfig.keywordColumn ?? 'Keyword'),
    statusColumn: String(jobConfig.statusColumn ?? 'Status'),
    titleColumn: String(jobConfig.titleColumn ?? 'Title'),
    urlColumn: String(jobConfig.urlColumn ?? 'URL'),
    publicationMode: jobConfig.publicationMode === 'PUBLISH' ? 'PUBLISH' : 'DRAFT',
    recipientGroupIds: Array.isArray(jobConfig.recipientGroupIds) ? jobConfig.recipientGroupIds.map(String).join(', ') : '',
    messageText: String(jobConfig.messageText ?? ''),
  }
}

export function AutomationJobsPage() {
  const navigate = useNavigate()
  const [jobs, setJobs] = useState<AutomationJob[]>([])
  const [error, setError] = useState('')
  const [creating, setCreating] = useState(false)
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIVE' | 'DISABLED'>('ALL')
  const [typeFilter, setTypeFilter] = useState<'ALL' | 'SEO_ARTICLE_GENERATION' | 'ZALO_MESSAGING' | 'SEO_GSC_OPTIMIZATION'>('ALL')
  const [selectedJob, setSelectedJob] = useState<AutomationJob | null>(null)
  const [editingJob, setEditingJob] = useState<AutomationJob | null>(null)
  const [deletingJobId, setDeletingJobId] = useState<number | null>(null)
  const [jobDraft, setJobDraft] = useState<JobDraft>(emptyJobDraft)

  async function load() {
    try {
      const response = await automationApi.listJobs()
      setJobs(response.data)
    } catch {
      setError('Không thể tải danh sách job')
    }
  }

  useEffect(() => {
    let active = true

    async function loadInitialJobs() {
      try {
        const response = await automationApi.listJobs()
        if (active) setJobs(response.data)
      } catch {
        if (active) setError('Không thể tải danh sách job')
      }
    }

    void loadInitialJobs()
    return () => { active = false }
  }, [])

  async function toggle(job: AutomationJob) {
    await automationApi.setJobStatus(job.id, job.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE')
    await load()
  }

  async function deleteJob(job: AutomationJob) {
    const confirmed = window.confirm(
      `Bạn có chắc muốn xóa job "${job.name}"? Các lượt chạy và log liên quan cũng sẽ bị xóa.`,
    )
    if (!confirmed) return

    setDeletingJobId(job.id)
    setError('')
    try {
      await automationApi.deleteJob(job.id)
      await load()
    } catch {
      setError(`Không thể xóa job "${job.name}". Vui lòng thử lại.`)
    } finally {
      setDeletingJobId(null)
    }
  }

  function openCreateModal() {
    setJobDraft(emptyJobDraft())
    setSelectedJob(null)
    setEditingJob(null)
    setCreating(true)
  }

  async function createJob(event: FormEvent) {
    event.preventDefault()
    try {
      const seo = jobDraft.jobType === 'SEO_ARTICLE_GENERATION'
      await automationApi.createJob({
        name: jobDraft.name,
        jobType: jobDraft.jobType,
        status: 'ACTIVE',
        scheduleType: jobDraft.scheduleType,
        cronExpression: jobDraft.scheduleType === 'CRON' ? jobDraft.cronExpression : undefined,
        timezone: 'Asia/Ho_Chi_Minh',
        scheduleConfig: { hour: Number(jobDraft.hour), minute: Number(jobDraft.minute) },
        jobConfig: seo ? {
          spreadsheetId: jobDraft.spreadsheetId,
          sheetName: jobDraft.sheetName,
          keywordColumn: jobDraft.keywordColumn,
          statusColumn: jobDraft.statusColumn,
          titleColumn: jobDraft.titleColumn,
          urlColumn: jobDraft.urlColumn,
          batchSize: 5,
          publicationMode: jobDraft.publicationMode,
        } : {
          recipientGroupIds: jobDraft.recipientGroupIds.split(',').map((value) => value.trim()).filter(Boolean),
          messageType: 'TEXT',
          messageText: jobDraft.messageText,
        },
      })
      setCreating(false)
      await load()
    } catch {
      setError('Không thể tạo job. Kiểm tra cấu hình bắt buộc.')
    }
  }

  function openJobDetails(job: AutomationJob) {
    setJobDraft(toJobDraft(job))
    setEditingJob(null)
    setSelectedJob(job)
  }

  function openJobEditor(job: AutomationJob) {
    setJobDraft(toJobDraft(job))
    setSelectedJob(null)
    setEditingJob(job)
  }

  async function updateJob(event: FormEvent) {
    event.preventDefault()
    if (!editingJob) return

    try {
      const seo = jobDraft.jobType === 'SEO_ARTICLE_GENERATION'
      await automationApi.updateJob(editingJob.id, {
        name: jobDraft.name,
        jobType: jobDraft.jobType,
        scheduleType: jobDraft.scheduleType,
        cronExpression: jobDraft.scheduleType === 'CRON' ? jobDraft.cronExpression : undefined,
        timezone: 'Asia/Ho_Chi_Minh',
        scheduleConfig: { hour: Number(jobDraft.hour), minute: Number(jobDraft.minute) },
        jobConfig: seo ? {
          spreadsheetId: jobDraft.spreadsheetId,
          sheetName: jobDraft.sheetName,
          keywordColumn: jobDraft.keywordColumn,
          statusColumn: jobDraft.statusColumn,
          titleColumn: jobDraft.titleColumn,
          urlColumn: jobDraft.urlColumn,
          batchSize: 5,
          publicationMode: jobDraft.publicationMode,
        } : {
          recipientGroupIds: jobDraft.recipientGroupIds.split(',').map((value) => value.trim()).filter(Boolean),
          messageType: 'TEXT',
          messageText: jobDraft.messageText,
        },
      })
      setEditingJob(null)
      await load()
    } catch {
      setError('Không thể cập nhật job. Kiểm tra cấu hình bắt buộc.')
    }
  }

  const filteredJobs = jobs.filter((job) => {
    const matchesName = job.name.toLowerCase().includes(search.trim().toLowerCase())
    const matchesStatus = statusFilter === 'ALL' || job.status === statusFilter
    const matchesType = typeFilter === 'ALL' || job.jobType === typeFilter
    return matchesName && matchesStatus && matchesType
  })

  return (
    <section className="automation-jobs-component">
      <header className="automation-heading"><div><p className="eyebrow">Automation Platform</p><h2>Jobs</h2></div><button type="button" className="job-create-button" onClick={openCreateModal}>Tạo job mới</button></header>
      {error && <p className="automation-error">{error}</p>}
      <div className="job-toolbar">
        <input className="job-search" type="search" placeholder="Tìm theo tên job" value={search} onChange={(event) => setSearch(event.target.value)} />
        <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as typeof statusFilter)} aria-label="Lọc trạng thái">
          <option value="ALL">Tất cả trạng thái</option><option value="ACTIVE">Active</option><option value="DISABLED">Disabled</option>
        </select>
        <select value={typeFilter} onChange={(event) => setTypeFilter(event.target.value as typeof typeFilter)} aria-label="Lọc loại job">
          <option value="ALL">Tất cả loại</option><option value="SEO_ARTICLE_GENERATION">SEO article</option><option value="SEO_GSC_OPTIMIZATION">SEO GSC Optimization</option><option value="ZALO_MESSAGING">Zalo messaging</option>
        </select>
      </div>
      {creating && (
        <div className="job-modal-backdrop" role="presentation" onMouseDown={() => setCreating(false)}>
          <section className="job-modal job-create-modal" role="dialog" aria-modal="true" aria-label="Tạo job mới" onMouseDown={(event) => event.stopPropagation()}>
            <header>
              <div><p className="eyebrow">Automation Platform</p><h2>Tạo job mới</h2></div>
              <button type="button" className="job-modal-close" onClick={() => setCreating(false)} aria-label="Đóng">×</button>
            </header>
            <JobDraftForm draft={jobDraft} setDraft={setJobDraft} onSubmit={createJob} onCancel={() => setCreating(false)} submitLabel="Tạo job" />
          </section>
        </div>
      )}
      <div className="automation-panel">
        {filteredJobs.map((job) => (
          <article
            className="automation-list-row job-list-item"
            key={job.id}
            onClick={() => (job.jobType === 'SEO_GSC_OPTIMIZATION' ? void navigate('/seo') : openJobDetails(job))}
          >
            <div><strong>{job.name}</strong><p>{job.jobType} · {job.status}</p></div>
            <div className="job-actions">
              <button type="button" className="job-action job-action-status" onClick={(event) => { event.stopPropagation(); void toggle(job) }}>{job.status === 'ACTIVE' ? 'Tắt' : 'Bật'}</button>
              <button
                type="button"
                className="job-action job-action-secondary"
                onClick={(event) => {
                  event.stopPropagation()
                  if (job.jobType === 'SEO_GSC_OPTIMIZATION') {
                    void navigate('/seo')
                  } else {
                    openJobEditor(job)
                  }
                }}
              >
                {job.jobType === 'SEO_GSC_OPTIMIZATION' ? 'Mở SEO' : 'Cấu hình'}
              </button>
              <button type="button" className="job-action job-action-danger" disabled={deletingJobId === job.id} onClick={(event) => { event.stopPropagation(); void deleteJob(job) }}>{deletingJobId === job.id ? 'Đang xóa…' : 'Xóa'}</button>
            </div>
          </article>
        ))}
        {filteredJobs.length === 0 && <p>Không tìm thấy job phù hợp.</p>}
      </div>
      {editingJob && (
        <div className="job-modal-backdrop" role="presentation" onMouseDown={() => setEditingJob(null)}>
          <section className="job-modal job-create-modal" role="dialog" aria-modal="true" aria-label={`Cấu hình job ${editingJob.name}`} onMouseDown={(event) => event.stopPropagation()}>
            <header>
              <div><p className="eyebrow">Chỉnh sửa job</p><h2>{editingJob.name}</h2></div>
              <button type="button" className="job-modal-close" onClick={() => setEditingJob(null)} aria-label="Đóng">×</button>
            </header>
            <JobDraftForm draft={jobDraft} setDraft={setJobDraft} onSubmit={updateJob} onCancel={() => setEditingJob(null)} submitLabel="Lưu thay đổi" />
          </section>
        </div>
      )}
      {selectedJob && (
        <div className="job-modal-backdrop" role="presentation" onMouseDown={() => setSelectedJob(null)}>
          <section className="job-modal job-create-modal" role="dialog" aria-modal="true" aria-label={`Chi tiết job ${selectedJob.name}`} onMouseDown={(event) => event.stopPropagation()}>
            <header>
              <div><p className="eyebrow">Chi tiết job · Chỉ xem</p><h2>{selectedJob.name}</h2></div>
              <button type="button" onClick={() => setSelectedJob(null)} aria-label="Đóng">×</button>
            </header>
            <JobDraftForm draft={jobDraft} setDraft={setJobDraft} onSubmit={(event) => event.preventDefault()} onCancel={() => setSelectedJob(null)} submitLabel="" readOnly />
            <dl>
              <div><dt>Loại job</dt><dd>{selectedJob.jobType}</dd></div>
              <div><dt>Trạng thái</dt><dd>{selectedJob.status}</dd></div>
              <div><dt>Lịch chạy</dt><dd>{selectedJob.scheduleType}</dd></div>
              <div><dt>Múi giờ</dt><dd>{selectedJob.timezone}</dd></div>
              {selectedJob.cronExpression && <div><dt>Biểu thức Cron</dt><dd>{selectedJob.cronExpression}</dd></div>}
              <div><dt>Số lần thử lại</dt><dd>{selectedJob.retryLimit}</dd></div>
              <div><dt>Thời gian chờ tối đa</dt><dd>{selectedJob.timeoutSeconds}s</dd></div>
            </dl>
          </section>
        </div>
      )}
    </section>
  )
}
