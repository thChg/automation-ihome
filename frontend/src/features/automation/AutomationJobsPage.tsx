import {
  ArrowUpRight,
  Clock,
  Eye,
  MoreHorizontal,
  Play,
  Plus,
  Search,
  Settings2,
  Trash2,
} from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { automationApi, seoApi, type AutomationJob, type JobType, type SeoSite } from '../../api'
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  ConfirmDialog,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  EmptyState,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  Skeleton,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../../components/ui'
import { extractApiError, formatDateVi } from '../../lib/utils'
import { JobDraftForm } from './JobDraftForm'
import {
  emptyJobDraft,
  parseJobSkillOverride,
  serializeJobSkillOverride,
  type JobDraft,
} from './jobDraft'

function toJobDraft(job: AutomationJob): JobDraft {
  const scheduleConfig = job.scheduleConfig as { hour?: number; minute?: number }
  const jobConfig = job.jobConfig
  return {
    siteId: job.siteId ? String(job.siteId) : jobConfig.siteId ? String(jobConfig.siteId) : '',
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
    skillOverride: parseJobSkillOverride(jobConfig.skillOverride),
    recipientGroupIds: Array.isArray(jobConfig.recipientGroupIds) ? jobConfig.recipientGroupIds.map(String).join(', ') : '',
    messageText: String(jobConfig.messageText ?? ''),
  }
}

function jobTypeBadge(type: JobType) {
  if (type === 'SEO_GSC_OPTIMIZATION') return <Badge variant="default">SEO &amp; GSC</Badge>
  if (type === 'SEO_ARTICLE_GENERATION') return <Badge variant="info">Bài viết SEO</Badge>
  return <Badge variant="secondary">Zalo OA</Badge>
}

export function AutomationJobsPage({ onMutated }: { onMutated?: () => void }) {
  const navigate = useNavigate()
  const [jobs, setJobs] = useState<AutomationJob[]>([])
  const [sites, setSites] = useState<SeoSite[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIVE' | 'DISABLED'>('ALL')
  const [typeFilter, setTypeFilter] = useState<'ALL' | JobType>('ALL')

  const [creating, setCreating] = useState(false)
  const [editingJob, setEditingJob] = useState<AutomationJob | null>(null)
  const [selectedJob, setSelectedJob] = useState<AutomationJob | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<AutomationJob | null>(null)
  const [jobDraft, setJobDraft] = useState<JobDraft>(emptyJobDraft)

  const [submitting, setSubmitting] = useState(false)
  const [busyJobId, setBusyJobId] = useState<number | null>(null)

  async function loadJobs() {
    try {
      const response = await automationApi.listJobs()
      setJobs(response.data)
      onMutated?.()
    } catch (err) {
      toast.error(extractApiError(err, 'Không thể tải danh sách công việc'))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    let active = true
    async function loadInitial() {
      try {
        const [jobsRes, sitesRes] = await Promise.all([
          automationApi.listJobs(),
          seoApi.listSites().catch(() => null),
        ])
        if (!active) return
        setJobs(jobsRes.data)
        if (sitesRes) setSites(sitesRes.data)
      } catch (err) {
        if (active) toast.error(extractApiError(err, 'Không thể tải danh sách công việc'))
      } finally {
        if (active) setLoading(false)
      }
    }
    void loadInitial()
    return () => {
      active = false
    }
  }, [])

  function openCreateModal() {
    setJobDraft(emptyJobDraft())
    setCreating(true)
  }

  function openJobEditor(job: AutomationJob) {
    if (job.jobType === 'SEO_GSC_OPTIMIZATION') {
      void navigate(job.siteId ? `/seo?siteId=${job.siteId}` : '/seo')
      return
    }
    setJobDraft(toJobDraft(job))
    setEditingJob(job)
  }

  function openJobDetails(job: AutomationJob) {
    if (job.jobType === 'SEO_GSC_OPTIMIZATION') {
      void navigate(job.siteId ? `/seo?siteId=${job.siteId}` : '/seo')
      return
    }
    setJobDraft(toJobDraft(job))
    setSelectedJob(job)
  }

  async function toggleStatus(job: AutomationJob) {
    const nextStatus = job.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE'
    setBusyJobId(job.id)
    try {
      await automationApi.setJobStatus(job.id, nextStatus)
      toast.success(nextStatus === 'ACTIVE' ? `Đã bật công việc "${job.name}"` : `Đã tạm tắt "${job.name}"`)
      await loadJobs()
    } catch (err) {
      toast.error(extractApiError(err, 'Không thể thay đổi trạng thái công việc'))
    } finally {
      setBusyJobId(null)
    }
  }

  async function runNow(job: AutomationJob) {
    setBusyJobId(job.id)
    try {
      await automationApi.runJob(job.id)
      toast.success(`Đã kích hoạt chạy "${job.name}"`)
      await loadJobs()
    } catch (err) {
      toast.error(extractApiError(err, 'Không thể chạy công việc lúc này'))
    } finally {
      setBusyJobId(null)
    }
  }

  async function confirmDeleteJob() {
    if (!deleteTarget) return
    setBusyJobId(deleteTarget.id)
    try {
      await automationApi.deleteJob(deleteTarget.id)
      toast.success(`Đã xóa công việc "${deleteTarget.name}"`)
      setDeleteTarget(null)
      await loadJobs()
    } catch (err) {
      toast.error(extractApiError(err, 'Không thể xóa công việc'))
    } finally {
      setBusyJobId(null)
    }
  }

  function buildPayloadFromDraft() {
    const seo = jobDraft.jobType === 'SEO_ARTICLE_GENERATION'
    const parsedSiteId = seo && jobDraft.siteId ? Number(jobDraft.siteId) : null
    return {
      siteId: parsedSiteId,
      name: jobDraft.name.trim(),
      jobType: jobDraft.jobType,
      scheduleType: jobDraft.scheduleType,
      cronExpression: jobDraft.scheduleType === 'CRON' ? jobDraft.cronExpression.trim() : undefined,
      scheduleConfig: { hour: Number(jobDraft.hour), minute: Number(jobDraft.minute) },
      jobConfig: seo
        ? {
          ...(parsedSiteId !== null ? { siteId: parsedSiteId } : {}),
          spreadsheetId: jobDraft.spreadsheetId.trim(),
          sheetName: jobDraft.sheetName.trim(),
          keywordColumn: jobDraft.keywordColumn.trim(),
          statusColumn: jobDraft.statusColumn.trim(),
          titleColumn: jobDraft.titleColumn.trim(),
          urlColumn: jobDraft.urlColumn.trim(),
          batchSize: 5,
          publicationMode: jobDraft.publicationMode,
          skillOverride: serializeJobSkillOverride(jobDraft.skillOverride),
        }
        : {
          recipientGroupIds: jobDraft.recipientGroupIds
            .split(',')
            .map((value) => value.trim())
            .filter(Boolean),
          messageType: 'TEXT',
          messageText: jobDraft.messageText.trim(),
        },
    }
  }

  async function handleCreateJob(event: FormEvent) {
    event.preventDefault()
    setSubmitting(true)
    try {
      await automationApi.createJob(buildPayloadFromDraft())
      toast.success(`Đã tạo công việc "${jobDraft.name.trim()}"`)
      setCreating(false)
      await loadJobs()
    } catch (err) {
      toast.error(extractApiError(err, 'Không thể tạo công việc. Kiểm tra lại cấu hình bắt buộc.'))
    } finally {
      setSubmitting(false)
    }
  }

  async function handleUpdateJob(event: FormEvent) {
    event.preventDefault()
    if (!editingJob) return
    setSubmitting(true)
    try {
      await automationApi.updateJob(editingJob.id, buildPayloadFromDraft())
      toast.success(`Đã lưu cấu hình "${jobDraft.name.trim()}"`)
      setEditingJob(null)
      await loadJobs()
    } catch (err) {
      toast.error(extractApiError(err, 'Không thể cập nhật công việc'))
    } finally {
      setSubmitting(false)
    }
  }

  const siteNameById = new Map(sites.map((site) => [site.id, site.name]))

  const filteredJobs = jobs.filter((job) => {
    const matchesName = job.name.toLowerCase().includes(search.trim().toLowerCase())
    const matchesStatus = statusFilter === 'ALL' || job.status === statusFilter
    const matchesType = typeFilter === 'ALL' || job.jobType === typeFilter
    return matchesName && matchesStatus && matchesType
  })

  return (
    <>
      <Card>
        <CardHeader className="gap-4 border-b border-border pb-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <CardTitle>Danh sách công việc ({filteredJobs.length})</CardTitle>
            <Button onClick={openCreateModal}>
              <Plus className="h-4 w-4" />
              Tạo công việc mới
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative flex-1 min-w-[200px] max-w-sm">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                type="search"
                placeholder="Tìm theo tên công việc…"
                className="pl-9"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </div>

            <div className="w-40">
              <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as typeof statusFilter)}>
                <SelectTrigger aria-label="Lọc trạng thái">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">Mọi trạng thái</SelectItem>
                  <SelectItem value="ACTIVE">Đang hoạt động</SelectItem>
                  <SelectItem value="DISABLED">Đang tạm tắt</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="w-44">
              <Select value={typeFilter} onValueChange={(v) => setTypeFilter(v as typeof typeFilter)}>
                <SelectTrigger aria-label="Lọc loại công việc">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">Mọi loại</SelectItem>
                  <SelectItem value="SEO_GSC_OPTIMIZATION">SEO &amp; GSC</SelectItem>
                  <SelectItem value="SEO_ARTICLE_GENERATION">Bài viết SEO</SelectItem>
                  <SelectItem value="ZALO_MESSAGING">Zalo OA</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        </CardHeader>

        <CardContent className="p-0">
          {loading ? (
            <div className="space-y-3 p-5">
              {[1, 2, 3].map((row) => (
                <Skeleton key={row} className="h-12 w-full" />
              ))}
            </div>
          ) : filteredJobs.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={<Clock className="h-5 w-5" />}
                title="Chưa có công việc nào phù hợp"
                description="Thử đổi bộ lọc hoặc tạo một công việc tự động hóa mới."
                action={
                  <Button variant="outline" size="sm" onClick={openCreateModal}>
                    <Plus className="h-3.5 w-3.5" />
                    Tạo công việc mới
                  </Button>
                }
              />
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Công việc</TableHead>
                  <TableHead>Loại</TableHead>
                  <TableHead>Lịch kế tiếp</TableHead>
                  <TableHead>Hoạt động</TableHead>
                  <TableHead className="text-right">Thao tác</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredJobs.map((job) => {
                  const isBusy = busyJobId === job.id
                  const isGsc = job.jobType === 'SEO_GSC_OPTIMIZATION'
                  const resolvedSiteId = job.siteId ?? (typeof job.jobConfig.siteId === 'number' ? job.jobConfig.siteId : null)
                  const siteLabel = resolvedSiteId ? siteNameById.get(resolvedSiteId) : null
                  return (
                    <TableRow key={job.id}>
                      <TableCell>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="font-medium text-foreground">{job.name}</p>
                            {job.jobType !== 'ZALO_MESSAGING' && siteLabel && (
                              <Badge variant="outline">{siteLabel}</Badge>
                            )}
                          </div>
                          <p className="text-xs text-muted-foreground">
                            Chu kỳ: {job.scheduleType} · Lần chạy cuối: {formatDateVi(job.lastExecutionAt, true)}
                          </p>
                        </div>
                      </TableCell>
                      <TableCell>{jobTypeBadge(job.jobType)}</TableCell>
                      <TableCell className="text-xs text-muted-foreground tabular-nums">
                        {formatDateVi(job.nextExecutionAt, true)}
                      </TableCell>
                      <TableCell>
                        <Switch
                          checked={job.status === 'ACTIVE'}
                          disabled={isBusy}
                          aria-label={`Bật/tắt ${job.name}`}
                          onCheckedChange={() => void toggleStatus(job)}
                        />
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {isGsc ? (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => void navigate(job.siteId ? `/seo?siteId=${job.siteId}` : '/seo')}
                            >
                              Mở SEO
                              <ArrowUpRight className="h-3.5 w-3.5" />
                            </Button>
                          ) : (
                            <>
                              <Button
                                size="sm"
                                variant="outline"
                                loading={isBusy}
                                onClick={() => void runNow(job)}
                              >
                                <Play className="h-3.5 w-3.5" />
                                Chạy ngay
                              </Button>
                              <DropdownMenu>
                                <DropdownMenuTrigger asChild>
                                  <Button
                                    size="icon-sm"
                                    variant="ghost"
                                    disabled={isBusy}
                                    aria-label={`Tùy chọn cho ${job.name}`}
                                  >
                                    <MoreHorizontal className="h-4 w-4" />
                                  </Button>
                                </DropdownMenuTrigger>
                                <DropdownMenuContent>
                                  <DropdownMenuItem onSelect={() => openJobDetails(job)}>
                                    <Eye />
                                    Xem chi tiết
                                  </DropdownMenuItem>
                                  <DropdownMenuItem onSelect={() => openJobEditor(job)}>
                                    <Settings2 />
                                    Chỉnh sửa cấu hình
                                  </DropdownMenuItem>
                                  <DropdownMenuSeparator />
                                  <DropdownMenuItem destructive onSelect={() => setDeleteTarget(job)}>
                                    <Trash2 />
                                    Xóa công việc
                                  </DropdownMenuItem>
                                </DropdownMenuContent>
                              </DropdownMenu>
                            </>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* Create Dialog */}
      <Dialog open={creating} onOpenChange={setCreating}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Tạo công việc tự động mới</DialogTitle>
            <DialogDescription>Thiết lập lịch chạy và kết nối nguồn dữ liệu cho công việc mới</DialogDescription>
          </DialogHeader>
          <DialogBody>
            <JobDraftForm
              formId="create-job-form"
              draft={jobDraft}
              setDraft={setJobDraft}
              onSubmit={handleCreateJob}
              onCancel={() => setCreating(false)}
              submitLabel="Tạo công việc"
              submitting={submitting}
              hideActions
            />
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" disabled={submitting} onClick={() => setCreating(false)}>
              Hủy
            </Button>
            <Button type="submit" form="create-job-form" loading={submitting}>
              Tạo công việc
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit Dialog */}
      <Dialog
        open={Boolean(editingJob)}
        onOpenChange={(open) => {
          if (!open) setEditingJob(null)
        }}
      >
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Chỉnh sửa: {editingJob?.name}</DialogTitle>
            <DialogDescription>Cập nhật lịch chạy và thông số thực thi</DialogDescription>
          </DialogHeader>
          <DialogBody>
            <JobDraftForm
              formId="edit-job-form"
              draft={jobDraft}
              setDraft={setJobDraft}
              onSubmit={handleUpdateJob}
              onCancel={() => setEditingJob(null)}
              submitLabel="Lưu thay đổi"
              submitting={submitting}
              hideActions
            />
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" disabled={submitting} onClick={() => setEditingJob(null)}>
              Hủy
            </Button>
            <Button type="submit" form="edit-job-form" loading={submitting}>
              Lưu thay đổi
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Detail Slide-over Sheet */}
      <Sheet
        open={Boolean(selectedJob)}
        onOpenChange={(open) => {
          if (!open) setSelectedJob(null)
        }}
      >
        <SheetContent>
          <SheetHeader>
            <SheetTitle>{selectedJob?.name}</SheetTitle>
            <SheetDescription>Thông tin chi tiết và cấu hình hiện tại (chỉ xem)</SheetDescription>
          </SheetHeader>
          <SheetBody className="space-y-5">
            {selectedJob && (
              <>
                <div className="grid grid-cols-2 gap-3 rounded-lg border border-border bg-muted/30 p-3.5 text-xs">
                  <div>
                    <p className="text-muted-foreground">Trạng thái</p>
                    <p className="mt-0.5 font-medium text-foreground">{selectedJob.status}</p>
                  </div>
                  <div>
                    <p className="text-muted-foreground">Múi giờ</p>
                    <p className="mt-0.5 font-mono text-foreground">{selectedJob.timezone}</p>
                  </div>
                  <div>
                    <p className="text-muted-foreground">Số lần thử lại</p>
                    <p className="mt-0.5 font-medium tabular-nums text-foreground">{selectedJob.retryLimit}</p>
                  </div>
                  <div>
                    <p className="text-muted-foreground">Timeout tối đa</p>
                    <p className="mt-0.5 font-medium tabular-nums text-foreground">{selectedJob.timeoutSeconds}s</p>
                  </div>
                </div>
                <JobDraftForm
                  draft={jobDraft}
                  setDraft={setJobDraft}
                  onSubmit={(e) => e.preventDefault()}
                  onCancel={() => setSelectedJob(null)}
                  submitLabel=""
                  readOnly
                  hideActions
                />
              </>
            )}
          </SheetBody>
        </SheetContent>
      </Sheet>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null)
        }}
        title="Xác nhận xóa công việc"
        description={`Bạn chắc chắn muốn xóa công việc "${deleteTarget?.name ?? ''}"? Lịch chạy tự động và lịch sử thực thi liên quan sẽ bị xóa.`}
        confirmLabel="Xóa công việc"
        variant="destructive"
        loading={deleteTarget !== null && busyJobId === deleteTarget.id}
        onConfirm={confirmDeleteJob}
      />
    </>
  )
}
