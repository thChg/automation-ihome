import { CheckSquare, Lightbulb, Loader2, Square, Sparkles } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import {
  writerApi,
  type CreateDraftItemPayload,
  type SuggestedTopicItem,
} from '../../api'
import { extractApiError } from '../../lib/utils'
import {
  Badge,
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
} from '../../components/ui'
import { cn } from '../../lib/utils'

interface WriterTopicSuggestionsDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  siteId: number | null
  siteName: string
  language: string
  initialKeyword: string
  creating: boolean
  onSubmitSelected: (items: CreateDraftItemPayload[]) => Promise<void>
}

const INTENT_LABELS: Record<string, string> = {
  informational: 'Thông tin',
  commercial: 'Thương mại',
  comparison: 'So sánh',
  howto: 'Hướng dẫn',
}

export function WriterTopicSuggestionsDialog({
  open,
  onOpenChange,
  siteId,
  siteName,
  language,
  initialKeyword,
  creating,
  onSubmitSelected,
}: WriterTopicSuggestionsDialogProps) {
  const [seedKeyword, setSeedKeyword] = useState(initialKeyword)
  const [loading, setLoading] = useState(false)
  const [topics, setTopics] = useState<SuggestedTopicItem[]>([])
  const [selectedIndexes, setSelectedIndexes] = useState<number[]>([])
  const [checkedExistingCount, setCheckedExistingCount] = useState<number | null>(null)
  const [warnings, setWarnings] = useState<string[]>([])
  const [errorMessage, setErrorMessage] = useState('')

  function handleOpenChange(nextOpen: boolean) {
    if (nextOpen) {
      setSeedKeyword(initialKeyword)
      setErrorMessage('')
    }
    onOpenChange(nextOpen)
  }

  async function handleSuggest() {
    if (!siteId) {
      setErrorMessage('Vui lòng chọn website đích trước khi gợi ý chủ đề.')
      return
    }
    const trimmed = seedKeyword.normalize('NFC').trim()
    if (!trimmed) {
      setErrorMessage('Vui lòng nhập từ khóa gốc để AI đề xuất chủ đề mới.')
      return
    }

    setLoading(true)
    setErrorMessage('')
    try {
      const res = await writerApi.suggestTopics({
        siteId,
        keyword: trimmed,
        count: 8,
        language,
      })
      const payload = res.data
      setTopics(payload.topics)
      setSelectedIndexes(payload.topics.map((_, idx) => idx))
      setCheckedExistingCount(payload.checkedExistingCount)
      setWarnings(payload.warnings)
      if (payload.topics.length === 0) {
        setErrorMessage('Không tìm thấy chủ đề mới nào đủ khác biệt so với bài cũ. Hãy thử từ khóa khác rộng hơn.')
      }
    } catch (error) {
      const msg = extractApiError(error, 'Không thể gợi ý chủ đề bài viết mới.')
      setErrorMessage(msg)
      toast.error(msg)
    } finally {
      setLoading(false)
    }
  }

  function toggleIndex(index: number) {
    setSelectedIndexes((current) =>
      current.includes(index) ? current.filter((item) => item !== index) : [...current, index],
    )
  }

  async function handleCreateSelected() {
    const items: CreateDraftItemPayload[] = selectedIndexes
      .sort((a, b) => a - b)
      .map((idx) => topics[idx])
      .filter(Boolean)
      .slice(0, 10)
      .map((topic) => ({
        keyword: topic.keyword,
        brief: [topic.title, topic.brief].filter(Boolean).join('\n'),
      }))

    if (items.length === 0) return
    await onSubmitSelected(items)
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-w-2xl max-h-[85vh] flex flex-col">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Lightbulb className="h-4 w-4 text-primary" />
            Gợi ý chủ đề bài viết mới (không trùng lặp)
          </DialogTitle>
          <DialogDescription>
            AI đối chiếu với bài viết đã có trên WordPress và bản nháp trong hệ thống của{' '}
            <span className="font-medium text-foreground">{siteName || 'website đích'}</span> để
            đề xuất 5–10 góc viết mới.
          </DialogDescription>
        </DialogHeader>

        <DialogBody className="space-y-4">
        <div className="space-y-3">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <div className="flex-1 space-y-1.5">
              <Label htmlFor="suggest-seed-keyword" className="text-xs font-medium">
                Từ khóa gốc
              </Label>
              <Input
                id="suggest-seed-keyword"
                value={seedKeyword}
                disabled={loading || creating}
                onChange={(event) => {
                  setSeedKeyword(event.target.value)
                  if (errorMessage) setErrorMessage('')
                }}
                placeholder="Ví dụ: robot hút bụi lau nhà"
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    void handleSuggest()
                  }
                }}
              />
            </div>
            <Button
              type="button"
              onClick={() => void handleSuggest()}
              loading={loading}
              disabled={creating || !siteId}
              className="shrink-0"
            >
              <Sparkles className="h-4 w-4" />
              {topics.length > 0 ? 'Gợi ý lại' : 'Tìm chủ đề mới'}
            </Button>
          </div>

          {checkedExistingCount !== null && (
            <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
              <span>Đã đối chiếu {checkedExistingCount} bài viết / bản nháp hiện có.</span>
              {warnings.map((warn, idx) => (
                <Badge key={idx} variant="warning" className="text-[10px]">
                  {warn}
                </Badge>
              ))}
            </div>
          )}

          {errorMessage && (
            <p className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {errorMessage}
            </p>
          )}
        </div>

        <div className="space-y-2 min-h-[120px]">
          {loading ? (
            <div className="flex flex-col items-center justify-center gap-2 py-10 text-xs text-muted-foreground">
              <Loader2 className="h-5 w-5 animate-spin text-primary" />
              Đang quét bài viết cũ và tạo đề xuất chủ đề mới…
            </div>
          ) : topics.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border bg-muted/20 px-4 py-8 text-center text-xs text-muted-foreground">
              Nhập từ khóa gốc rồi bấm <strong>Tìm chủ đề mới</strong> để nhận 5–10 đề xuất bài viết
              không trùng lặp.
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between text-[11px] text-muted-foreground px-0.5">
                <span>
                  Đã chọn {selectedIndexes.length}/{topics.length} chủ đề
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    className="font-medium text-primary hover:underline cursor-pointer"
                    onClick={() => setSelectedIndexes(topics.map((_, idx) => idx))}
                  >
                    Chọn tất cả
                  </button>
                  <button
                    type="button"
                    className="hover:underline cursor-pointer"
                    onClick={() => setSelectedIndexes([])}
                  >
                    Bỏ chọn
                  </button>
                </div>
              </div>

              {topics.map((topic, idx) => {
                const checked = selectedIndexes.includes(idx)
                return (
                  <button
                    key={`${topic.keyword}-${idx}`}
                    type="button"
                    onClick={() => toggleIndex(idx)}
                    className={cn(
                      'w-full rounded-lg border p-3 text-left transition-colors cursor-pointer space-y-1.5',
                      checked
                        ? 'border-primary bg-primary/5'
                        : 'border-border bg-card hover:bg-muted/40',
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-2 min-w-0">
                        {checked ? (
                          <CheckSquare className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                        ) : (
                          <Square className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                        )}
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-foreground leading-snug">
                            {topic.title}
                          </p>
                          <p className="text-[11px] font-mono text-primary mt-0.5">
                            {topic.keyword}
                          </p>
                        </div>
                      </div>
                      <Badge variant="outline" className="shrink-0 text-[10px]">
                        {INTENT_LABELS[topic.intent] || topic.intent}
                      </Badge>
                    </div>
                    {topic.brief && (
                      <p className="pl-6 text-xs text-muted-foreground leading-relaxed">
                        {topic.brief}
                      </p>
                    )}
                    {topic.reasonNotDuplicate && (
                      <p className="pl-6 text-[11px] text-emerald-700 dark:text-emerald-400">
                        Khác bài cũ: {topic.reasonNotDuplicate}
                      </p>
                    )}
                  </button>
                )
              })}
            </>
          )}
        </div>
        </DialogBody>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={creating}>
            Đóng
          </Button>
          <Button
            type="button"
            loading={creating}
            disabled={loading || selectedIndexes.length === 0}
            onClick={() => void handleCreateSelected()}
          >
            <Sparkles className="h-4 w-4" />
            Tạo {selectedIndexes.length} bản nháp đã chọn
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
