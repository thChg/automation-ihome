import { RefreshCw } from 'lucide-react'
import { useEffect, useState, type Dispatch, type FormEvent, type SetStateAction } from 'react'
import { automationApi, seoApi, type SeoSite } from '../../api'
import {
  Button,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
} from '../../components/ui'
import { resolveDefaultJobSiteId, type JobDraft } from './jobDraft'
import { SkillOverrideSelector } from '../skills'

export type { JobDraft } from './jobDraft'

export function JobDraftForm({
  draft,
  setDraft,
  onSubmit,
  onCancel,
  submitLabel,
  submitting = false,
  readOnly = false,
  formId = 'job-draft-form',
  hideActions = false,
}: {
  draft: JobDraft
  setDraft: Dispatch<SetStateAction<JobDraft>>
  onSubmit: (event: FormEvent) => void
  onCancel: () => void
  submitLabel: string
  submitting?: boolean
  readOnly?: boolean
  formId?: string
  hideActions?: boolean
}) {
  const [zaloGroups, setZaloGroups] = useState<Array<{ groupId: string; name: string }>>([])
  const [zaloGroupsError, setZaloGroupsError] = useState('')
  const [loadingGroups, setLoadingGroups] = useState(false)
  const [sites, setSites] = useState<SeoSite[]>([])
  const [sitesError, setSitesError] = useState('')
  const [loadingSites, setLoadingSites] = useState(false)

  useEffect(() => {
    if (draft.jobType !== 'SEO_ARTICLE_GENERATION') return

    let active = true
    async function loadSeoSites() {
      setLoadingSites(true)
      try {
        const response = await seoApi.listSites()
        if (active) {
          setSites(response.data)
          setSitesError('')
          if (!readOnly && response.data.length > 0) {
            setDraft((current) => {
              const resolved = resolveDefaultJobSiteId(current.siteId, response.data)
              return resolved === current.siteId ? current : { ...current, siteId: resolved }
            })
          }
        }
      } catch {
        if (active) setSitesError('Không thể tải danh sách website SEO')
      } finally {
        if (active) setLoadingSites(false)
      }
    }

    void loadSeoSites()
    return () => {
      active = false
    }
  }, [draft.jobType, readOnly, setDraft])

  useEffect(() => {
    if (readOnly || draft.jobType !== 'ZALO_MESSAGING') return

    let active = true
    async function loadZaloGroups() {
      setLoadingGroups(true)
      try {
        const response = await automationApi.listZaloGroups()
        if (active) {
          setZaloGroups(response.data.groups)
          setZaloGroupsError('')
        }
      } catch {
        if (active) setZaloGroupsError('Không thể tải danh sách nhóm Zalo OA')
      } finally {
        if (active) setLoadingGroups(false)
      }
    }

    void loadZaloGroups()
    return () => {
      active = false
    }
  }, [draft.jobType, readOnly])

  function reloadZaloGroups() {
    setLoadingGroups(true)
    void automationApi
      .listZaloGroups()
      .then((response) => {
        setZaloGroups(response.data.groups)
        setZaloGroupsError('')
      })
      .catch(() => setZaloGroupsError('Không thể tải danh sách nhóm Zalo OA'))
      .finally(() => setLoadingGroups(false))
  }

  function toggleZaloGroup(groupId: string) {
    const selected = draft.recipientGroupIds
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean)
    const next = selected.includes(groupId)
      ? selected.filter((value) => value !== groupId)
      : [...selected, groupId]
    setDraft((current) => ({ ...current, recipientGroupIds: next.join(', ') }))
  }

  const selectedSiteId = /^\d+$/.test(draft.siteId.trim()) ? Number(draft.siteId.trim()) : null

  return (
    <form id={formId} className="space-y-5" onSubmit={onSubmit}>
      <section className="space-y-3 rounded-lg border border-border bg-muted/20 p-4">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Thông tin cơ bản</h3>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="job-name">Tên công việc</Label>
            <Input
              id="job-name"
              required
              disabled={readOnly}
              placeholder="VD: Tạo bài SEO hàng ngày"
              value={draft.name}
              onChange={(event) => setDraft((current) => ({ ...current, name: event.target.value }))}
            />
          </div>
          <div className="space-y-1.5">
            <Label>Loại công việc</Label>
            <Select
              disabled={readOnly}
              value={draft.jobType}
              onValueChange={(value) => setDraft((current) => ({ ...current, jobType: value as JobDraft['jobType'] }))}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="SEO_ARTICLE_GENERATION">Tạo bài viết SEO (Google Sheets)</SelectItem>
                <SelectItem value="ZALO_MESSAGING">Gửi tin nhắn Zalo OA</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
      </section>

      <section className="space-y-3 rounded-lg border border-border bg-muted/20 p-4">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Lịch chạy tự động</h3>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="space-y-1.5">
            <Label>Chu kỳ</Label>
            <Select
              disabled={readOnly}
              value={draft.scheduleType}
              onValueChange={(value) =>
                setDraft((current) => ({ ...current, scheduleType: value as JobDraft['scheduleType'] }))
              }
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="DAILY">Hàng ngày</SelectItem>
                <SelectItem value="WEEKLY">Hàng tuần</SelectItem>
                <SelectItem value="MONTHLY">Hàng tháng</SelectItem>
                <SelectItem value="CRON">Cron expression</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {draft.scheduleType === 'CRON' ? (
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="job-cron">Biểu thức Cron</Label>
              <Input
                id="job-cron"
                required
                disabled={readOnly}
                className="font-mono"
                placeholder="0 9 * * *"
                value={draft.cronExpression}
                onChange={(event) => setDraft((current) => ({ ...current, cronExpression: event.target.value }))}
              />
            </div>
          ) : (
            <>
              <div className="space-y-1.5">
                <Label htmlFor="job-hour">Giờ chạy (0–23)</Label>
                <Input
                  id="job-hour"
                  type="number"
                  min={0}
                  max={23}
                  disabled={readOnly}
                  value={draft.hour}
                  onChange={(event) => setDraft((current) => ({ ...current, hour: event.target.value }))}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="job-minute">Phút chạy (0–59)</Label>
                <Input
                  id="job-minute"
                  type="number"
                  min={0}
                  max={59}
                  disabled={readOnly}
                  value={draft.minute}
                  onChange={(event) => setDraft((current) => ({ ...current, minute: event.target.value }))}
                />
              </div>
            </>
          )}
        </div>
      </section>

      {draft.jobType === 'SEO_ARTICLE_GENERATION' ? (
        <section className="space-y-4 rounded-lg border border-border bg-muted/20 p-4">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Cấu hình Google Sheets &amp; Xuất bản</h3>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5 sm:col-span-2">
              <Label>Website đích</Label>
              <Select
                disabled={readOnly || loadingSites}
                value={draft.siteId || undefined}
                onValueChange={(value) =>
                  setDraft((current) => ({
                    ...current,
                    siteId: value,
                    skillOverride:
                      current.siteId && current.siteId !== value
                        ? { mode: 'DEFAULT' }
                        : current.skillOverride,
                  }))
                }
              >
                <SelectTrigger aria-label="Website đích">
                  <SelectValue
                    placeholder={
                      loadingSites
                        ? 'Đang tải danh sách website...'
                        : 'Chọn website đích (mặc định nếu bỏ trống)'
                    }
                  />
                </SelectTrigger>
                <SelectContent>
                  {sites.map((site) => (
                    <SelectItem key={site.id} value={String(site.id)}>
                      {site.name}
                      {site.isDefault ? ' (Mặc định)' : ''}
                      {site.wpSiteUrl ? ` · ${site.wpSiteUrl}` : ''}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {sitesError && <p className="text-xs text-destructive">{sitesError}</p>}
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="job-sheet-id">Google Spreadsheet ID</Label>
              <Input
                id="job-sheet-id"
                required
                disabled={readOnly}
                className="font-mono"
                placeholder="1AbCdEf..."
                value={draft.spreadsheetId}
                onChange={(event) => setDraft((current) => ({ ...current, spreadsheetId: event.target.value }))}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="job-sheet-name">Tên sheet / tab</Label>
              <Input
                id="job-sheet-name"
                required
                disabled={readOnly}
                placeholder="Keywords"
                value={draft.sheetName}
                onChange={(event) => setDraft((current) => ({ ...current, sheetName: event.target.value }))}
              />
            </div>
            <div className="space-y-1.5">
              <Label>Chế độ xuất bản</Label>
              <Select
                disabled={readOnly}
                value={draft.publicationMode}
                onValueChange={(value) =>
                  setDraft((current) => ({ ...current, publicationMode: value as JobDraft['publicationMode'] }))
                }
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="DRAFT">Bản nháp (Khuyên dùng)</SelectItem>
                  <SelectItem value="PUBLISH">Xuất bản ngay</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="space-y-2 border-t border-border pt-3">
            <p className="text-xs font-medium text-muted-foreground">Ánh xạ tên cột trên Sheet</p>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="space-y-1">
                <Label htmlFor="col-kw">Từ khóa</Label>
                <Input
                  id="col-kw"
                  required
                  disabled={readOnly}
                  value={draft.keywordColumn}
                  onChange={(event) => setDraft((current) => ({ ...current, keywordColumn: event.target.value }))}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="col-status">Trạng thái</Label>
                <Input
                  id="col-status"
                  required
                  disabled={readOnly}
                  value={draft.statusColumn}
                  onChange={(event) => setDraft((current) => ({ ...current, statusColumn: event.target.value }))}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="col-title">Tiêu đề</Label>
                <Input
                  id="col-title"
                  required
                  disabled={readOnly}
                  value={draft.titleColumn}
                  onChange={(event) => setDraft((current) => ({ ...current, titleColumn: event.target.value }))}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="col-url">URL bài viết</Label>
                <Input
                  id="col-url"
                  required
                  disabled={readOnly}
                  value={draft.urlColumn}
                  onChange={(event) => setDraft((current) => ({ ...current, urlColumn: event.target.value }))}
                />
              </div>
            </div>
          </div>

          <div className="space-y-2 border-t border-border pt-3">
            <Label>Bộ Skill AI viết bài SEO</Label>
            <SkillOverrideSelector
              taskType="SEO_ARTICLE_WRITING"
              siteId={selectedSiteId}
              value={draft.skillOverride}
              onChange={(skillOverride) => setDraft((current) => ({ ...current, skillOverride }))}
              disabled={readOnly}
              compact
            />
          </div>
        </section>
      ) : (
        <section className="space-y-4 rounded-lg border border-border bg-muted/20 p-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Cấu hình Zalo OA</h3>
            {!readOnly && (
              <Button type="button" size="sm" variant="outline" loading={loadingGroups} onClick={reloadZaloGroups}>
                <RefreshCw className="h-3.5 w-3.5" />
                Tải lại nhóm
              </Button>
            )}
          </div>

          {!readOnly && zaloGroupsError && (
            <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300">
              {zaloGroupsError}
            </p>
          )}

          {!readOnly && zaloGroups.length > 0 && (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {zaloGroups.map((group) => {
                const selected = draft.recipientGroupIds
                  .split(',')
                  .map((value) => value.trim())
                  .includes(group.groupId)
                return (
                  <label
                    key={group.groupId}
                    className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-border bg-card p-2.5 text-xs hover:bg-muted/50"
                  >
                    <input
                      type="checkbox"
                      checked={selected}
                      onChange={() => toggleZaloGroup(group.groupId)}
                      className="h-4 w-4 accent-[#72a440]"
                    />
                    <div className="min-w-0">
                      <p className="truncate font-medium text-foreground">{group.name}</p>
                      <p className="truncate font-mono text-[11px] text-muted-foreground">{group.groupId}</p>
                    </div>
                  </label>
                )
              })}
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="job-zalo-ids">GMF Group IDs đã chọn</Label>
            <Input
              id="job-zalo-ids"
              required
              readOnly
              className="font-mono"
              placeholder="Chọn ít nhất một nhóm Zalo ở trên"
              value={draft.recipientGroupIds}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="job-zalo-msg">Nội dung tin nhắn</Label>
            <Textarea
              id="job-zalo-msg"
              required
              disabled={readOnly}
              rows={3}
              placeholder="Nội dung gửi đến các nhóm Zalo"
              value={draft.messageText}
              onChange={(event) => setDraft((current) => ({ ...current, messageText: event.target.value }))}
            />
          </div>
        </section>
      )}

      {!readOnly && !hideActions && (
        <div className="flex items-center justify-end gap-2 pt-2">
          <Button type="button" variant="outline" disabled={submitting} onClick={onCancel}>
            Hủy
          </Button>
          <Button type="submit" loading={submitting}>
            {submitLabel}
          </Button>
        </div>
      )}
    </form>
  )
}
