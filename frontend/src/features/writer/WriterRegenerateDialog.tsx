import { RefreshCw } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import type {
  AiSkillRecord,
  RegenerateDraftPayload,
  SeoDraftDetail,
  SkillOverride,
} from '../../api'
import {
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
} from '../../components/ui'
import { SkillOverrideSelector } from '../skills'
import { ARTICLE_LENGTH_OPTIONS, WRITING_STYLE_OPTIONS } from './useWriterPage'

interface WriterRegenerateDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  draft: SeoDraftDetail | null
  skills: AiSkillRecord[]
  submitting: boolean
  onSubmit: (draftId: number, payload: RegenerateDraftPayload) => Promise<unknown>
}

interface RegenerateFormBodyProps {
  draft: SeoDraftDetail
  skills: AiSkillRecord[]
  submitting: boolean
  onCancel: () => void
  onSubmit: (draftId: number, payload: RegenerateDraftPayload) => Promise<unknown>
}

function RegenerateFormBody({
  draft,
  skills,
  submitting,
  onCancel,
  onSubmit,
}: RegenerateFormBodyProps) {
  const [brief, setBrief] = useState(draft.brief)
  const [articleLength, setArticleLength] = useState(draft.articleLength || '1500-2500 words')
  const [writingStyle, setWritingStyle] = useState(draft.writingStyle || 'professional')
  const [skillOverride, setSkillOverride] = useState<SkillOverride>(draft.skillOverride)

  const lengthOptions = ARTICLE_LENGTH_OPTIONS.some((item) => item.value === articleLength)
    ? ARTICLE_LENGTH_OPTIONS
    : [...ARTICLE_LENGTH_OPTIONS, { value: articleLength, label: articleLength }]

  const styleOptions = WRITING_STYLE_OPTIONS.some((item) => item.value === writingStyle)
    ? WRITING_STYLE_OPTIONS
    : [...WRITING_STYLE_OPTIONS, { value: writingStyle, label: writingStyle }]

  async function handleFormSubmit(event: FormEvent) {
    event.preventDefault()
    await onSubmit(draft.id, {
      brief: brief.trim(),
      articleLength,
      writingStyle,
      skillOverride,
    })
  }

  return (
    <form onSubmit={(event) => void handleFormSubmit(event)} className="flex flex-1 flex-col overflow-hidden">
      <DialogBody className="space-y-4">
        <div className="rounded-lg border border-border bg-muted/30 px-3 py-2 text-xs">
          <span className="text-muted-foreground">Từ khóa: </span>
          <span className="font-semibold text-foreground">{draft.keyword}</span>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="regen-brief" className="text-xs font-medium">
            Ghi chú / Góc nhìn viết lại (Brief)
          </Label>
          <Textarea
            id="regen-brief"
            rows={4}
            value={brief}
            disabled={submitting}
            onChange={(event) => setBrief(event.target.value)}
            placeholder="Nhập thêm yêu cầu, góc nhìn hoặc cấu trúc bạn muốn AI cải thiện so với bản trước..."
          />
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="regen-length" className="text-xs font-medium">
              Độ dài bài viết
            </Label>
            <Select value={articleLength} onValueChange={setArticleLength} disabled={submitting}>
              <SelectTrigger id="regen-length">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {lengthOptions.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="regen-style" className="text-xs font-medium">
              Văn phong
            </Label>
            <Select value={writingStyle} onValueChange={setWritingStyle} disabled={submitting}>
              <SelectTrigger id="regen-style">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {styleOptions.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        <SkillOverrideSelector
          taskType="SEO_ARTICLE_WRITING"
          siteId={draft.siteId}
          value={skillOverride}
          onChange={setSkillOverride}
          skills={skills}
          disabled={submitting}
          compact
        />
      </DialogBody>

      <DialogFooter>
        <Button type="button" variant="outline" disabled={submitting} onClick={onCancel}>
          Hủy
        </Button>
        <Button type="submit" loading={submitting}>
          <RefreshCw className="h-3.5 w-3.5" />
          Bắt đầu viết lại
        </Button>
      </DialogFooter>
    </form>
  )
}

export function WriterRegenerateDialog({
  open,
  onOpenChange,
  draft,
  skills,
  submitting,
  onSubmit,
}: WriterRegenerateDialogProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!submitting) onOpenChange(next)
      }}
    >
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>Viết lại bài viết bằng AI</DialogTitle>
          <DialogDescription>
            Điều chỉnh ghi chú (brief), văn phong hoặc Bộ Skill áp dụng rồi đưa bản nháp vào hàng
            chờ tạo lại nội dung mới.
          </DialogDescription>
        </DialogHeader>
        {draft && (
          <RegenerateFormBody
            key={`${draft.id}:${draft.updatedAt}:${open ? 'open' : 'closed'}`}
            draft={draft}
            skills={skills}
            submitting={submitting}
            onCancel={() => onOpenChange(false)}
            onSubmit={onSubmit}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}
