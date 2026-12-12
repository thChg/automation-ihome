import { AlertTriangle, FileText, Trash2, Upload, X } from 'lucide-react'
import { useRef, useState, type DragEvent, type FormEvent } from 'react'
import { toast } from 'sonner'
import type {
  AiSkillScope,
  AiSkillTaskType,
  BulkImportSkillsPayload,
  BulkImportSkillsResponse,
  SeoSite,
  SkillConflictStrategy,
} from '../../api'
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
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../components/ui'
import { cn, formatNumber } from '../../lib/utils'
import { parseClientMarkdownPreview, type ParsedClientMarkdownPreview } from './skill-helpers'
import { MAX_IMPORT_FILES, MAX_SKILL_FILE_BYTES, SKILL_TASK_OPTIONS } from './useSkillsPage'

interface StagedMarkdownFile {
  localId: string
  filename: string
  rawContent: string
  sizeBytes: number
  preview: ParsedClientMarkdownPreview
}

interface SkillBulkImportDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  sites: SeoSite[]
  defaultSiteId: number | null
  importing: boolean
  onImport: (payload: BulkImportSkillsPayload) => Promise<BulkImportSkillsResponse | null>
}

interface SkillBulkImportFormProps {
  sites: SeoSite[]
  defaultSiteId: number | null
  importing: boolean
  onImport: (payload: BulkImportSkillsPayload) => Promise<BulkImportSkillsResponse | null>
  onClose: () => void
}

const CONFLICT_OPTIONS: ReadonlyArray<{
  value: SkillConflictStrategy
  label: string
  description: string
}> = [
  {
    value: 'RENAME',
    label: 'Tạo bản riêng (Khuyên dùng)',
    description: 'Nếu trùng slug trong cùng phạm vi, tự động thêm hậu tố -2, -3 và giữ nguyên Skill cũ.',
  },
  {
    value: 'OVERWRITE',
    label: 'Cập nhật đè nội dung mới',
    description: 'Ghi đè tên, mô tả và nội dung Markdown vào Skill trùng slug hiện có (tiện khi tải lại file đã sửa).',
  },
  {
    value: 'SKIP',
    label: 'Bỏ qua file trùng',
    description: 'Giữ nguyên Skill hiện có và bỏ qua các file trùng slug.',
  },
]

function isMarkdownFilename(file: File): boolean {
  const lower = file.name.toLowerCase()
  return lower.endsWith('.md') || lower.endsWith('.markdown') || file.type === 'text/markdown'
}

function SkillBulkImportForm({
  sites,
  defaultSiteId,
  importing,
  onImport,
  onClose,
}: SkillBulkImportFormProps) {
  const [stagedFiles, setStagedFiles] = useState<StagedMarkdownFile[]>([])
  const [scope, setScope] = useState<AiSkillScope>('GLOBAL')
  const [siteIdValue, setSiteIdValue] = useState<string>(() => {
    if (defaultSiteId != null) return String(defaultSiteId)
    return sites[0] ? String(sites[0].id) : ''
  })
  const [taskTypes, setTaskTypes] = useState<AiSkillTaskType[]>(['SEO_ARTICLE_WRITING'])
  const [conflictStrategy, setConflictStrategy] = useState<SkillConflictStrategy>('RENAME')
  const [dragging, setDragging] = useState(false)
  const [readingFiles, setReadingFiles] = useState(false)
  const [formError, setFormError] = useState('')
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  const totalTokens = stagedFiles.reduce((sum, item) => sum + item.preview.estimatedTokens, 0)
  const totalChars = stagedFiles.reduce((sum, item) => sum + item.preview.contentChars, 0)

  async function appendFiles(fileList: FileList | File[]) {
    const incoming = Array.from(fileList)
    if (incoming.length === 0) return

    setReadingFiles(true)
    setFormError('')
    const rejected: string[] = []
    const accepted: StagedMarkdownFile[] = []

    const remainingSlots = Math.max(0, MAX_IMPORT_FILES - stagedFiles.length)
    const slice = incoming.slice(0, remainingSlots)
    if (incoming.length > remainingSlots) {
      rejected.push(`Chỉ giữ tối đa ${MAX_IMPORT_FILES} file trong một lần nhập.`)
    }

    for (const file of slice) {
      if (!isMarkdownFilename(file)) {
        rejected.push(`"${file.name}": không phải file .md/.markdown`)
        continue
      }
      if (file.size > MAX_SKILL_FILE_BYTES) {
        rejected.push(`"${file.name}": vượt quá 100 KB`)
        continue
      }
      try {
        const rawContent = await file.text()
        const preview = parseClientMarkdownPreview(rawContent, file.name)
        if (!preview.contentMd.trim()) {
          rejected.push(`"${file.name}": không có nội dung Markdown`)
          continue
        }
        accepted.push({
          localId: `${file.name}-${file.size}-${file.lastModified}-${Math.random().toString(36).slice(2, 8)}`,
          filename: file.name,
          rawContent,
          sizeBytes: file.size,
          preview,
        })
      } catch {
        rejected.push(`"${file.name}": không thể đọc file`)
      }
    }

    if (accepted.length > 0) {
      setStagedFiles((current) => [...current, ...accepted])
    }
    if (rejected.length > 0) {
      toast.error(rejected.slice(0, 3).join(' · '))
    }
    setReadingFiles(false)
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault()
    setDragging(false)
    if (event.dataTransfer.files?.length) {
      void appendFiles(event.dataTransfer.files)
    }
  }

  function removeFile(localId: string) {
    setStagedFiles((current) => current.filter((item) => item.localId !== localId))
  }

  function toggleTaskType(taskType: AiSkillTaskType) {
    setTaskTypes((current) =>
      current.includes(taskType)
        ? current.filter((item) => item !== taskType)
        : [...current, taskType],
    )
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    setFormError('')

    if (stagedFiles.length === 0) {
      setFormError('Vui lòng chọn ít nhất 1 file Markdown (.md) để nạp.')
      return
    }
    if (scope === 'SITE' && !siteIdValue) {
      setFormError('Vui lòng chọn Website cho các Skill phạm vi Website.')
      return
    }

    await onImport({
      files: stagedFiles.map((item) => ({
        filename: item.filename,
        content: item.rawContent,
      })),
      scope,
      siteId: scope === 'SITE' ? Number(siteIdValue) : null,
      taskTypes,
      conflictStrategy,
    })
  }

  return (
    <form onSubmit={(event) => void handleSubmit(event)} className="flex min-h-0 flex-1 flex-col">
      <DialogHeader>
        <DialogTitle>Upload file Markdown (.md)</DialogTitle>
        <DialogDescription>
          Chọn một hoặc nhiều file .md (tối đa {MAX_IMPORT_FILES} file, mỗi file ≤ 100 KB). Hệ thống tự trích xuất tên và mô tả từ YAML frontmatter.
        </DialogDescription>
      </DialogHeader>

      <DialogBody className="space-y-5">
        {formError && (
          <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 dark:border-red-900/70 dark:bg-red-950/50 dark:text-red-300">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{formError}</span>
          </div>
        )}

        {/* Dropzone */}
        <div
          onDragOver={(event) => {
            event.preventDefault()
            setDragging(true)
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={handleDrop}
          className={cn(
            'flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-5 py-6 text-center transition-colors',
            dragging
              ? 'border-primary bg-primary/8'
              : 'border-border bg-muted/25 hover:border-primary/60 hover:bg-muted/45',
          )}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".md,.markdown,text/markdown,text/plain"
            multiple
            className="hidden"
            onChange={(event) => {
              if (event.target.files?.length) {
                void appendFiles(event.target.files)
              }
              event.target.value = ''
            }}
          />
          <div className="flex h-10 w-10 items-center justify-center rounded-full bg-primary/12 text-primary">
            <Upload className="h-5 w-5" />
          </div>
          <div className="space-y-0.5">
            <p className="text-sm font-medium text-foreground">
              Kéo thả một hoặc nhiều file .md vào đây
            </p>
            <p className="text-xs text-muted-foreground">
              Hỗ trợ chuẩn SKILL.md có YAML frontmatter (`name`, `description`) hoặc file Markdown thường.
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            loading={readingFiles}
            onClick={() => fileInputRef.current?.click()}
          >
            <FileText className="h-3.5 w-3.5" />
            Chọn file từ máy tính
          </Button>
        </div>

        {/* Staged files preview */}
        {stagedFiles.length > 0 && (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-foreground">
                  Danh sách file xem trước ({stagedFiles.length})
                </span>
                <Badge variant="secondary" className="font-mono text-[11px]">
                  {formatNumber(totalChars)} ký tự · ~{formatNumber(totalTokens)} token
                </Badge>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-xs text-muted-foreground hover:text-destructive"
                onClick={() => setStagedFiles([])}
              >
                <Trash2 className="h-3.5 w-3.5" />
                Xóa tất cả
              </Button>
            </div>

            <div className="max-h-52 space-y-2 overflow-y-auto rounded-lg border border-border bg-muted/20 p-2.5">
              {stagedFiles.map((item) => (
                <div
                  key={item.localId}
                  className="flex items-start justify-between gap-3 rounded-lg border border-border bg-card px-3 py-2.5"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-sm font-medium text-foreground">
                        {item.preview.name}
                      </span>
                      <span className="truncate rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                        {item.filename}
                      </span>
                    </div>
                    <p className="line-clamp-2 text-xs text-muted-foreground">
                      {item.preview.description || 'Không có mô tả trong frontmatter'}
                    </p>
                    <p className="font-mono text-[11px] text-muted-foreground">
                      {formatNumber(item.preview.contentChars)} ký tự · ~{formatNumber(item.preview.estimatedTokens)} token
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Bỏ file ${item.filename}`}
                    onClick={() => removeFile(item.localId)}
                  >
                    <X className="h-3.5 w-3.5" />
                  </Button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Scope & Site */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="import-scope">Phạm vi áp dụng chung</Label>
            <Select value={scope} onValueChange={(value) => setScope(value as AiSkillScope)}>
              <SelectTrigger id="import-scope">
                <SelectValue placeholder="Chọn phạm vi" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="GLOBAL">Toàn hệ thống (mọi website)</SelectItem>
                <SelectItem value="SITE">Riêng một Website</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {scope === 'SITE' && (
            <div className="space-y-1.5">
              <Label htmlFor="import-site">Website đích</Label>
              {sites.length > 0 ? (
                <Select value={siteIdValue} onValueChange={setSiteIdValue}>
                  <SelectTrigger id="import-site">
                    <SelectValue placeholder="Chọn website" />
                  </SelectTrigger>
                  <SelectContent>
                    {sites.map((site) => (
                      <SelectItem key={site.id} value={String(site.id)}>
                        {site.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300">
                  Chưa có website nào đang hoạt động.
                </p>
              )}
            </div>
          )}
        </div>

        {/* Task types */}
        <div className="space-y-2">
          <Label>Gắn mặc định vào các tác vụ</Label>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {SKILL_TASK_OPTIONS.map((task) => {
              const checked = taskTypes.includes(task.value)
              return (
                <label
                  key={task.value}
                  className={cn(
                    'flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium transition-colors',
                    checked
                      ? 'border-primary/50 bg-primary/8 text-foreground'
                      : 'border-border bg-card text-muted-foreground hover:bg-muted/40',
                  )}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleTaskType(task.value)}
                    className="h-3.5 w-3.5 rounded border-input accent-primary"
                  />
                  <span className="truncate">{task.tabLabel}</span>
                </label>
              )
            })}
          </div>
        </div>

        {/* Conflict strategy */}
        <div className="space-y-2">
          <Label>Xử lý khi trùng tên / slug trong cùng phạm vi</Label>
          <div className="space-y-2">
            {CONFLICT_OPTIONS.map((option) => {
              const selected = conflictStrategy === option.value
              return (
                <label
                  key={option.value}
                  className={cn(
                    'flex cursor-pointer items-start gap-3 rounded-lg border px-3.5 py-2.5 transition-colors',
                    selected
                      ? 'border-primary/50 bg-primary/6'
                      : 'border-border bg-card hover:bg-muted/40',
                  )}
                >
                  <input
                    type="radio"
                    name="conflictStrategy"
                    value={option.value}
                    checked={selected}
                    onChange={() => setConflictStrategy(option.value)}
                    className="mt-0.5 h-4 w-4 accent-primary"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-foreground">{option.label}</p>
                    <p className="text-xs text-muted-foreground">{option.description}</p>
                  </div>
                </label>
              )
            })}
          </div>
        </div>
      </DialogBody>

      <DialogFooter>
        <Button type="button" variant="outline" disabled={importing} onClick={onClose}>
          Hủy
        </Button>
        <Button
          type="submit"
          loading={importing}
          disabled={stagedFiles.length === 0 || (scope === 'SITE' && sites.length === 0)}
        >
          {stagedFiles.length > 0 ? `Nạp tất cả (${stagedFiles.length} file)` : 'Nạp tất cả'}
        </Button>
      </DialogFooter>
    </form>
  )
}

export function SkillBulkImportDialog({
  open,
  onOpenChange,
  sites,
  defaultSiteId,
  importing,
  onImport,
}: SkillBulkImportDialogProps) {
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!importing) onOpenChange(next) }}>
      <DialogContent className="max-w-3xl">
        {open ? (
          <SkillBulkImportForm
            sites={sites}
            defaultSiteId={defaultSiteId}
            importing={importing}
            onImport={onImport}
            onClose={() => onOpenChange(false)}
          />
        ) : (
          <DialogHeader>
            <DialogTitle>Upload file Markdown (.md)</DialogTitle>
            <DialogDescription className="sr-only">
              Hộp thoại nhập một hoặc nhiều file Markdown vào Thư viện Skill.
            </DialogDescription>
          </DialogHeader>
        )}
      </DialogContent>
    </Dialog>
  )
}
