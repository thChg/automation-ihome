import { AlertTriangle, FileText, Upload } from 'lucide-react'
import { useRef, useState, type DragEvent, type FormEvent } from 'react'
import { toast } from 'sonner'
import type {
  AiSkillRecord,
  AiSkillScope,
  AiSkillTaskType,
  CreateSkillPayload,
  SeoSite,
  UpdateSkillPayload,
} from '../../api'
import {
  Badge,
  Button,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  Switch,
  Textarea,
} from '../../components/ui'
import { cn, formatNumber } from '../../lib/utils'
import { estimateClientSkillTokens, parseClientMarkdownPreview } from './skill-helpers'
import {
  MAX_SKILL_FILE_BYTES,
  SKILL_HARD_CHAR_LIMIT,
  SKILL_SOFT_TOKEN_WARNING,
  SKILL_TASK_OPTIONS,
} from './useSkillsPage'

interface SkillEditorSheetProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  skill: AiSkillRecord | null
  sites: SeoSite[]
  defaultScope?: AiSkillScope
  defaultTaskType?: AiSkillTaskType
  defaultSiteId: number | null
  saving: boolean
  onSave: (payload: CreateSkillPayload | UpdateSkillPayload, skillId?: number) => Promise<boolean>
}

interface SkillEditorFormProps {
  skill: AiSkillRecord | null
  sites: SeoSite[]
  defaultScope?: AiSkillScope
  defaultTaskType?: AiSkillTaskType
  defaultSiteId: number | null
  saving: boolean
  onSave: (payload: CreateSkillPayload | UpdateSkillPayload, skillId?: number) => Promise<boolean>
  onClose: () => void
}

function isMarkdownFile(file: File): boolean {
  const lower = file.name.toLowerCase()
  return lower.endsWith('.md') || lower.endsWith('.markdown') || file.type === 'text/markdown'
}

function SkillEditorForm({
  skill,
  sites,
  defaultScope,
  defaultTaskType,
  defaultSiteId,
  saving,
  onSave,
  onClose,
}: SkillEditorFormProps) {
  const isEdit = skill !== null
  const [name, setName] = useState(() => skill?.name ?? '')
  const [slug, setSlug] = useState(() => skill?.slug ?? '')
  const [description, setDescription] = useState(() => skill?.description ?? '')
  const [scope, setScope] = useState<AiSkillScope>(() => skill?.scope ?? defaultScope ?? 'GLOBAL')
  const [siteIdValue, setSiteIdValue] = useState<string>(() => {
    if (skill?.siteId != null) return String(skill.siteId)
    if (defaultSiteId != null) return String(defaultSiteId)
    return sites[0] ? String(sites[0].id) : ''
  })
  const [taskTypes, setTaskTypes] = useState<AiSkillTaskType[]>(() =>
    skill ? skill.taskBindings.map((binding) => binding.taskType) : [defaultTaskType ?? 'SEO_ARTICLE_WRITING'],
  )
  const [isActive, setIsActive] = useState(() => (skill ? skill.isActive : true))
  const [contentMd, setContentMd] = useState(() => skill?.contentMd ?? '')
  const [sourceFilename, setSourceFilename] = useState<string | null>(() => skill?.sourceFilename ?? null)
  const [dragging, setDragging] = useState(false)
  const [formError, setFormError] = useState('')
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  const contentChars = contentMd.trim().length
  const contentBytes = new TextEncoder().encode(contentMd).length
  const estimatedTokens = estimateClientSkillTokens(contentChars)
  const exceedsSoft = estimatedTokens > SKILL_SOFT_TOKEN_WARNING
  const exceedsHard = contentChars > SKILL_HARD_CHAR_LIMIT
  const exceedsFileBytes = contentBytes > MAX_SKILL_FILE_BYTES

  async function handleFileLoaded(file: File) {
    if (!isMarkdownFile(file)) {
      toast.error('Chỉ hỗ trợ định dạng file Markdown (.md hoặc .markdown).')
      return
    }
    if (file.size > MAX_SKILL_FILE_BYTES) {
      toast.error(`File "${file.name}" vượt quá giới hạn 100 KB.`)
      return
    }
    try {
      const raw = await file.text()
      const parsed = parseClientMarkdownPreview(raw, file.name)
      if (!parsed.contentMd.trim()) {
        toast.error(`File "${file.name}" không có nội dung Markdown sau frontmatter.`)
        return
      }
      setName(parsed.name)
      if (parsed.description) {
        setDescription(parsed.description)
      }
      setContentMd(parsed.contentMd)
      setSourceFilename(file.name)
      setFormError('')
      toast.success(`Đã đọc file "${file.name}" và điền tự động`)
    } catch {
      toast.error(`Không thể đọc nội dung file "${file.name}".`)
    }
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault()
    setDragging(false)
    const dropped = event.dataTransfer.files?.[0]
    if (dropped) {
      void handleFileLoaded(dropped)
    }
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

    const trimmedContent = contentMd.trim()
    if (!trimmedContent) {
      setFormError('Vui lòng nhập nội dung hướng dẫn Markdown cho Skill.')
      return
    }
    if (exceedsFileBytes) {
      setFormError('Nội dung Skill vượt quá giới hạn tối đa 100 KB cho một file.')
      return
    }
    if (scope === 'SITE' && !siteIdValue) {
      setFormError('Vui lòng chọn Website áp dụng cho Skill phạm vi Website.')
      return
    }

    const payload: CreateSkillPayload | UpdateSkillPayload = {
      name: name.trim() || undefined,
      description: !isEdit && !description.trim() ? undefined : description.trim(),
      slug: slug.trim() || undefined,
      contentMd: trimmedContent,
      sourceFilename,
      scope,
      siteId: scope === 'SITE' ? Number(siteIdValue) : null,
      isActive,
      taskTypes,
    }

    await onSave(payload, skill?.id)
  }

  return (
    <form onSubmit={(event) => void handleSubmit(event)} className="flex min-h-0 flex-1 flex-col">
      <SheetHeader>
        <SheetTitle>{isEdit ? `Chỉnh sửa Skill: ${skill.name}` : 'Tạo Skill mới'}</SheetTitle>
        <SheetDescription>
          Nạp hướng dẫn AI dạng Markdown (hỗ trợ kéo thả file .md có YAML frontmatter) và chọn tác vụ áp dụng.
        </SheetDescription>
      </SheetHeader>

      <SheetBody className="space-y-5">
        {formError && (
          <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 dark:border-red-900/70 dark:bg-red-950/50 dark:text-red-300">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{formError}</span>
          </div>
        )}

        {/* Quick .md file dropzone */}
        <div
          onDragOver={(event) => {
            event.preventDefault()
            setDragging(true)
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={handleDrop}
          className={cn(
            'flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed px-4 py-4 text-center transition-colors',
            dragging
              ? 'border-primary bg-primary/8'
              : 'border-border bg-muted/30 hover:border-primary/60 hover:bg-muted/50',
          )}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".md,.markdown,text/markdown,text/plain"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0]
              if (file) {
                void handleFileLoaded(file)
              }
              event.target.value = ''
            }}
          />
          <div className="flex items-center gap-2 text-xs font-medium text-foreground">
            <Upload className="h-4 w-4 text-primary" />
            <span>Kéo thả file .md vào đây để điền tự động Tên, Mô tả &amp; Nội dung</span>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => fileInputRef.current?.click()}
            >
              <FileText className="h-3.5 w-3.5" />
              Chọn file .md
            </Button>
            {sourceFilename && (
              <Badge variant="secondary" className="font-mono text-[11px]">
                Nguồn: {sourceFilename}
              </Badge>
            )}
          </div>
        </div>

        {/* Name & Slug */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="skill-name">Tên Skill</Label>
            <Input
              id="skill-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="VD: Chuẩn viết bài SEO Rank Math"
            />
            <p className="text-[11px] text-muted-foreground">
              Để trống sẽ tự lấy tiêu đề # H1 đầu tiên hoặc tên file.
            </p>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="skill-slug">Slug định danh (tùy chọn)</Label>
            <Input
              id="skill-slug"
              value={slug}
              onChange={(event) => setSlug(event.target.value)}
              placeholder="vd: rankmath-seo-guide"
              className="font-mono text-xs"
            />
            <p className="text-[11px] text-muted-foreground">
              Duy nhất trong phạm vi (Toàn hệ thống hoặc từng Website).
            </p>
          </div>
        </div>

        {/* Description */}
        <div className="space-y-1.5">
          <Label htmlFor="skill-description">Mô tả ngắn</Label>
          <Input
            id="skill-description"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="Tóm tắt vai trò, văn phong hoặc quy tắc chính của Skill này..."
          />
        </div>

        {/* Scope & Site */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="skill-scope">Phạm vi áp dụng</Label>
            <Select
              value={scope}
              onValueChange={(value) => setScope(value as AiSkillScope)}
            >
              <SelectTrigger id="skill-scope">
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
              <Label htmlFor="skill-site">Website áp dụng</Label>
              {sites.length > 0 ? (
                <Select value={siteIdValue} onValueChange={setSiteIdValue}>
                  <SelectTrigger id="skill-site">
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
                  Chưa có website SEO nào đang hoạt động. Hãy tạo website ở mục SEO &amp; GSC trước.
                </p>
              )}
            </div>
          )}
        </div>

        {/* Task types */}
        <div className="space-y-2">
          <Label>Gắn vào các Tác vụ AI</Label>
          <div className="grid grid-cols-1 gap-2">
            {SKILL_TASK_OPTIONS.map((task) => {
              const checked = taskTypes.includes(task.value)
              return (
                <label
                  key={task.value}
                  className={cn(
                    'flex cursor-pointer items-start gap-3 rounded-lg border px-3.5 py-2.5 transition-colors',
                    checked
                      ? 'border-primary/50 bg-primary/6'
                      : 'border-border bg-card hover:bg-muted/40',
                  )}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleTaskType(task.value)}
                    className="mt-0.5 h-4 w-4 rounded border-input accent-primary"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium text-foreground">{task.tabLabel}</span>
                      {task.comingSoon && (
                        <Badge variant="outline" className="px-1.5 py-0 text-[10px]">
                          Sắp ra mắt
                        </Badge>
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground">{task.description}</p>
                  </div>
                </label>
              )
            })}
          </div>
        </div>

        {/* Active toggle */}
        <div className="flex items-center justify-between gap-4 rounded-lg border border-border bg-muted/25 px-3.5 py-3">
          <div className="min-w-0">
            <p className="text-sm font-medium text-foreground">Kích hoạt Skill</p>
            <p className="text-xs text-muted-foreground">
              Chỉ những Skill đang bật mới được tự động nạp vào Prompt khi chạy AI.
            </p>
          </div>
          <Switch
            checked={isActive}
            onCheckedChange={setIsActive}
            aria-label="Kích hoạt Skill"
          />
        </div>

        {/* Markdown content editor */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Label htmlFor="skill-content-md">Nội dung hướng dẫn (Markdown)</Label>
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono">
              <span className="text-muted-foreground">
                {formatNumber(contentChars)} ký tự · ~{formatNumber(estimatedTokens)} token
              </span>
              {exceedsFileBytes && (
                <Badge variant="destructive">Vượt 100 KB</Badge>
              )}
              {!exceedsFileBytes && exceedsHard && (
                <Badge variant="destructive">Vượt mốc cứng 80.000 ký tự</Badge>
              )}
              {!exceedsFileBytes && !exceedsHard && exceedsSoft && (
                <Badge variant="warning">Vượt cảnh báo 6.000 token</Badge>
              )}
            </div>
          </div>

          <Textarea
            id="skill-content-md"
            value={contentMd}
            onChange={(event) => setContentMd(event.target.value)}
            placeholder={'# Quy tắc biên tập\n\n- Giọng văn tự nhiên, rõ ràng, đúng đối tượng khách hàng.\n- Luôn lồng ghép từ khóa chính ở mở bài và ít nhất 1 thẻ H2.'}
            className="min-h-[260px] font-mono text-xs leading-relaxed"
          />

          <p className="text-[11px] text-muted-foreground">
            Nếu dán file có YAML frontmatter (`---`), hệ thống sẽ tự tách metadata khi lưu. Tối đa 100 KB/file.
          </p>
        </div>
      </SheetBody>

      <SheetFooter>
        <Button type="button" variant="outline" disabled={saving} onClick={onClose}>
          Hủy
        </Button>
        <Button type="submit" loading={saving} disabled={exceedsFileBytes || (scope === 'SITE' && sites.length === 0)}>
          {isEdit ? 'Lưu thay đổi' : 'Tạo Skill'}
        </Button>
      </SheetFooter>
    </form>
  )
}

export function SkillEditorSheet({
  open,
  onOpenChange,
  skill,
  sites,
  defaultScope,
  defaultTaskType,
  defaultSiteId,
  saving,
  onSave,
}: SkillEditorSheetProps) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="sm:max-w-2xl">
        {open ? (
          <SkillEditorForm
            key={
              skill
                ? `edit-${skill.id}-${skill.updatedAt}`
                : `create-${defaultScope ?? 'GLOBAL'}-${defaultTaskType ?? 'SEO_ARTICLE_WRITING'}-${defaultSiteId ?? 'none'}`
            }
            skill={skill}
            sites={sites}
            defaultScope={defaultScope}
            defaultTaskType={defaultTaskType}
            defaultSiteId={defaultSiteId}
            saving={saving}
            onSave={onSave}
            onClose={() => onOpenChange(false)}
          />
        ) : (
          <SheetHeader>
            <SheetTitle>Trình chỉnh sửa Skill</SheetTitle>
            <SheetDescription className="sr-only">
              Biểu mẫu tạo mới hoặc chỉnh sửa nội dung AI Skill.
            </SheetDescription>
          </SheetHeader>
        )}
      </SheetContent>
    </Sheet>
  )
}
