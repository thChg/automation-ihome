import { useEffect, useState, type Dispatch, type FormEvent, type SetStateAction } from 'react'
import type { JobDraft } from './jobDraft'
import { automationApi } from '../../api'

export type { JobDraft } from './jobDraft'

export function JobDraftForm({
  draft,
  setDraft,
  onSubmit,
  onCancel,
  submitLabel,
  readOnly = false,
}: {
  draft: JobDraft
  setDraft: Dispatch<SetStateAction<JobDraft>>
  onSubmit: (event: FormEvent) => void
  onCancel: () => void
  submitLabel: string
  readOnly?: boolean
}) {
  const [zaloGroups, setZaloGroups] = useState<Array<{ groupId: string; name: string }>>([])
  const [zaloGroupsError, setZaloGroupsError] = useState('')

  useEffect(() => {
    if (readOnly || draft.jobType !== 'ZALO_MESSAGING') return

    let active = true
    async function loadZaloGroups() {
      try {
        const response = await automationApi.listZaloGroups()
        if (active) setZaloGroups(response.data.groups)
      } catch {
        if (active) setZaloGroupsError('Không thể tải danh sách nhóm Zalo')
      }
    }

    void loadZaloGroups()
    return () => { active = false }
  }, [draft.jobType, readOnly])

  function toggleZaloGroup(groupId: string) {
    const selected = draft.recipientGroupIds.split(',').map((value) => value.trim()).filter(Boolean)
    const next = selected.includes(groupId)
      ? selected.filter((value) => value !== groupId)
      : [...selected, groupId]
    setDraft((current) => ({ ...current, recipientGroupIds: next.join(', ') }))
  }

  return (
    <form className="job-draft-form" onSubmit={onSubmit}>
      <fieldset className="job-form-section" disabled={readOnly}>
        <legend>Thông tin job</legend>
        <div className="job-form-grid">
          <label>Tên job<input required value={draft.name} onChange={(event) => setDraft((current) => ({ ...current, name: event.target.value }))} /></label>
          <label>Loại job<select value={draft.jobType} onChange={(event) => setDraft((current) => ({ ...current, jobType: event.target.value as JobDraft['jobType'] }))}><option value="SEO_ARTICLE_GENERATION">Tạo bài viết SEO</option><option value="ZALO_MESSAGING">Gửi tin nhắn Zalo</option></select></label>
        </div>
      </fieldset>

      <fieldset className="job-form-section" disabled={readOnly}>
        <legend>Lịch chạy</legend>
        <div className="job-form-grid">
          <label>Chu kỳ<select value={draft.scheduleType} onChange={(event) => setDraft((current) => ({ ...current, scheduleType: event.target.value as JobDraft['scheduleType'] }))}><option value="DAILY">Hàng ngày</option><option value="WEEKLY">Hàng tuần</option><option value="MONTHLY">Hàng tháng</option><option value="CRON">Cron expression</option></select></label>
          {draft.scheduleType === 'CRON' ? (
            <label>Biểu thức Cron<input required placeholder="0 9 * * *" value={draft.cronExpression} onChange={(event) => setDraft((current) => ({ ...current, cronExpression: event.target.value }))} /></label>
          ) : (
            <>
              <label>Giờ chạy<input type="number" min="0" max="23" value={draft.hour} onChange={(event) => setDraft((current) => ({ ...current, hour: event.target.value }))} /></label>
              <label>Phút chạy<input type="number" min="0" max="59" value={draft.minute} onChange={(event) => setDraft((current) => ({ ...current, minute: event.target.value }))} /></label>
            </>
          )}
        </div>
      </fieldset>

      {draft.jobType === 'SEO_ARTICLE_GENERATION' ? (
        <fieldset className="job-form-section" disabled={readOnly}>
          <legend>Cấu hình SEO</legend>
          <div className="job-form-grid">
            <label>Google Spreadsheet ID<input required placeholder="1AbCdEf..." value={draft.spreadsheetId} onChange={(event) => setDraft((current) => ({ ...current, spreadsheetId: event.target.value }))} /></label>
            <label>Tên sheet/tab<input required placeholder="Keywords" value={draft.sheetName} onChange={(event) => setDraft((current) => ({ ...current, sheetName: event.target.value }))} /></label>
            <label>Chế độ xuất bản<select value={draft.publicationMode} onChange={(event) => setDraft((current) => ({ ...current, publicationMode: event.target.value as JobDraft['publicationMode'] }))}><option value="DRAFT">Bản nháp</option><option value="PUBLISH">Xuất bản ngay</option></select></label>
          </div>
          <h3 className="job-form-subheading">Ánh xạ cột Google Sheets</h3>
          <div className="job-form-grid job-column-grid">
            <label>Cột từ khóa<input required value={draft.keywordColumn} onChange={(event) => setDraft((current) => ({ ...current, keywordColumn: event.target.value }))} /></label>
            <label>Cột trạng thái<input required value={draft.statusColumn} onChange={(event) => setDraft((current) => ({ ...current, statusColumn: event.target.value }))} /></label>
            <label>Cột tiêu đề bài viết<input required value={draft.titleColumn} onChange={(event) => setDraft((current) => ({ ...current, titleColumn: event.target.value }))} /></label>
            <label>Cột URL bài viết<input required value={draft.urlColumn} onChange={(event) => setDraft((current) => ({ ...current, urlColumn: event.target.value }))} /></label>
          </div>
        </fieldset>
      ) : (
        <fieldset className="job-form-section" disabled={readOnly}>
          <legend>Cấu hình Zalo</legend>
          <div className="zalo-group-selector">
            {!readOnly && <div className="zalo-group-header"><strong>Chọn nhóm Zalo GMF</strong><button type="button" className="job-action job-action-secondary" onClick={() => {
              void automationApi.listZaloGroups().then((response) => setZaloGroups(response.data.groups)).catch(() => setZaloGroupsError('Không thể tải danh sách nhóm Zalo'))
            }}>Tải lại</button></div>}
            {!readOnly && zaloGroupsError && <p className="automation-error">{zaloGroupsError}</p>}
            {!readOnly && zaloGroups.length === 0 && !zaloGroupsError && <p>Không tìm thấy nhóm hoặc đang tải danh sách.</p>}
            {!readOnly && zaloGroups.length > 0 && (
              <div className="zalo-group-list">
                {zaloGroups.map((group) => {
                  const selected = draft.recipientGroupIds.split(',').map((value) => value.trim()).includes(group.groupId)
                  return <label className="zalo-group-option" key={group.groupId}><input type="checkbox" checked={selected} onChange={() => toggleZaloGroup(group.groupId)} /><span><strong>{group.name}</strong><small>{group.groupId}</small></span></label>
                })}
              </div>
            )}
            <label>GMF group_id đã chọn<input required readOnly value={draft.recipientGroupIds} placeholder="Chọn ít nhất một nhóm Zalo ở trên" /></label>
          </div>
          <div className="job-form-grid">
            <label>Nội dung tin nhắn<textarea required placeholder="Nội dung gửi đến các nhóm Zalo" value={draft.messageText} onChange={(event) => setDraft((current) => ({ ...current, messageText: event.target.value }))} /></label>
          </div>
        </fieldset>
      )}

      {!readOnly && <div className="job-modal-actions"><button type="button" className="job-action job-action-secondary" onClick={onCancel}>Hủy</button><button type="submit" className="job-action job-action-primary">{submitLabel}</button></div>}
    </form>
  )
}
