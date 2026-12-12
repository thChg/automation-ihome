import {
  AlertTriangle,
  CheckCircle2,
  Code2,
  Cpu,
  ExternalLink,
  Eye,
  FileEdit,
  Globe,
  Layers,
  Loader2,
  PenSquare,
  RefreshCw,
  Save,
  Send,
  Sparkles,
  Trash2,
  WifiOff,
  XCircle,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import type {
  SeoDraftDetail,
  SeoSite,
  UpdateDraftPayload,
  WriterPublicationMode,
} from '../../api'
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  ConfirmDialog,
  EmptyState,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
} from '../../components/ui'
import { cn, formatDateVi, formatNumber } from '../../lib/utils'
import { DRAFT_STATUS_META, isDraftInProgress } from './useWriterPage'
import {
  evaluateRankMathPreflight,
  sanitizePreviewHtml,
  WRITER_META_DESC_MAX,
  WRITER_META_DESC_MIN,
  WRITER_SEO_TITLE_MAX,
  WRITER_SEO_TITLE_MIN,
} from './writer-helpers'

interface WriterPreviewPaneProps {
  draft: SeoDraftDetail | null
  draftRevision: number
  site: SeoSite | null
  loading: boolean
  saving: boolean
  publishing: boolean
  deleting: boolean
  onSave: (
    draftId: number,
    payload: UpdateDraftPayload,
    options?: { silentToast?: boolean },
  ) => Promise<SeoDraftDetail | null>
  onPublish: (draftId: number, mode: WriterPublicationMode) => Promise<SeoDraftDetail | null>
  onOpenRegenerate: () => void
  onDelete: (draftId: number) => Promise<boolean>
  onDirtyChange: (dirty: boolean) => void
}

function parseCommaKeywords(raw: string): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const part of raw.split(',')) {
    const trimmed = part.normalize('NFC').trim()
    if (!trimmed) continue
    const key = trimmed.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    result.push(trimmed)
  }
  return result
}

function serializeCommaKeywords(keywords: string[]): string {
  return keywords.join(', ')
}

function countRoughWords(html: string): number {
  const text = html
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!text) return 0
  return text.split(' ').length
}

interface DraftMetaStripProps {
  draft: SeoDraftDetail
  site: SeoSite | null
}

function DraftMetaStrip({ draft, site }: DraftMetaStripProps) {
  const siteLabel = draft.siteName || site?.name || `Site #${draft.siteId}`
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-xs">
      <Badge variant="outline" className="gap-1 text-[11px]">
        <Globe className="h-3 w-3" />
        {siteLabel}
      </Badge>

      {draft.appliedSkills.length === 0 ? (
        <Badge variant="secondary" className="gap-1 text-[11px]">
          <Sparkles className="h-3 w-3 opacity-75" />
          Luật mặc định hệ thống
        </Badge>
      ) : (
        draft.appliedSkills.map((skill) => (
          <Badge
            key={skill.id}
            variant={skill.scope === 'SITE' ? 'default' : 'secondary'}
            className="gap-1 text-[11px]"
          >
            {skill.scope === 'GLOBAL' ? (
              <Globe className="h-3 w-3 opacity-75" />
            ) : (
              <Layers className="h-3 w-3 opacity-75" />
            )}
            {skill.name}
          </Badge>
        ))
      )}

      {draft.tokenUsage && (
        <Badge
          variant="outline"
          className="gap-1 font-mono text-[11px]"
          title={`Prompt: ${formatNumber(draft.tokenUsage.promptTokens)} · Completion: ${formatNumber(draft.tokenUsage.completionTokens)}`}
        >
          <Cpu className="h-3 w-3" />
          {formatNumber(draft.tokenUsage.totalTokens)} token
        </Badge>
      )}
    </div>
  )
}

interface WriterPreviewEditorProps {
  draft: SeoDraftDetail
  site: SeoSite | null
  saving: boolean
  publishing: boolean
  deleting: boolean
  onSave: WriterPreviewPaneProps['onSave']
  onPublish: WriterPreviewPaneProps['onPublish']
  onOpenRegenerate: () => void
  onRequestDelete: () => void
  onDirtyChange: (dirty: boolean) => void
}

function WriterPreviewEditor({
  draft,
  site,
  saving,
  publishing,
  deleting,
  onSave,
  onPublish,
  onOpenRegenerate,
  onRequestDelete,
  onDirtyChange,
}: WriterPreviewEditorProps) {
  const [seoTitle, setSeoTitle] = useState(draft.seoTitle)
  const [h1, setH1] = useState(draft.h1)
  const [focusKeyword, setFocusKeyword] = useState(draft.focusKeyword || draft.keyword)
  const [secondaryKeywordsText, setSecondaryKeywordsText] = useState(() =>
    serializeCommaKeywords(draft.seoKeywords),
  )
  const [slug, setSlug] = useState(draft.slug)
  const [metaDescription, setMetaDescription] = useState(draft.metaDescription)
  const [renderedHtml, setRenderedHtml] = useState(draft.renderedHtml)
  const [contentTab, setContentTab] = useState<'preview' | 'html'>('preview')
  const [publicationMode, setPublicationMode] = useState<WriterPublicationMode>(() =>
    draft.wpStatus === 'publish' ? 'PUBLISH' : 'DRAFT',
  )
  const [publishConfirmOpen, setPublishConfirmOpen] = useState(false)

  const initialSecondaryText = useMemo(
    () => serializeCommaKeywords(draft.seoKeywords),
    [draft.seoKeywords],
  )

  const isDirty = useMemo(() => {
    return (
      seoTitle !== draft.seoTitle ||
      h1 !== draft.h1 ||
      focusKeyword !== (draft.focusKeyword || draft.keyword) ||
      secondaryKeywordsText !== initialSecondaryText ||
      slug !== draft.slug ||
      metaDescription !== draft.metaDescription ||
      renderedHtml !== draft.renderedHtml
    )
  }, [
    draft.focusKeyword,
    draft.h1,
    draft.keyword,
    draft.metaDescription,
    draft.renderedHtml,
    draft.seoTitle,
    draft.slug,
    focusKeyword,
    h1,
    initialSecondaryText,
    metaDescription,
    renderedHtml,
    secondaryKeywordsText,
    seoTitle,
    slug,
  ])

  useEffect(() => {
    onDirtyChange(isDirty)
  }, [isDirty, onDirtyChange])

  const preflightChecks = useMemo(
    () =>
      evaluateRankMathPreflight({
        h1,
        seoTitle,
        metaDescription,
        focusKeyword,
        slug,
      }),
    [focusKeyword, h1, metaDescription, seoTitle, slug],
  )

  const passedCount = preflightChecks.filter((check) => check.ok).length
  const allChecksPassed = passedCount === preflightChecks.length

  const sanitizedPreviewHtml = useMemo(() => sanitizePreviewHtml(renderedHtml), [renderedHtml])
  const wordCount = useMemo(() => countRoughWords(renderedHtml), [renderedHtml])

  const statusMeta = DRAFT_STATUS_META[draft.status]
  const wpConnected = site ? site.wpStatus === 'CONNECTED' : true
  const isBusy = saving || publishing || deleting || draft.status === 'PUBLISHING'
  const canRegenerate = draft.status === 'READY' || draft.status === 'FAILED'
  const isAlreadyPublishedLive = draft.wpStatus === 'publish'
  const isRevertingLiveToDraft = isAlreadyPublishedLive && publicationMode === 'DRAFT'

  function buildUpdatePayload(): UpdateDraftPayload {
    return {
      seoTitle: seoTitle.trim(),
      h1: h1.trim(),
      focusKeyword: focusKeyword.trim(),
      seoKeywords: parseCommaKeywords(secondaryKeywordsText),
      slug: slug.trim(),
      metaDescription: metaDescription.trim(),
      renderedHtml,
    }
  }

  async function handleSaveClick() {
    await onSave(draft.id, buildUpdatePayload())
  }

  async function executePublish(mode: WriterPublicationMode) {
    if (isDirty) {
      const saved = await onSave(draft.id, buildUpdatePayload(), { silentToast: true })
      if (!saved) return
    }
    await onPublish(draft.id, mode)
  }

  function handlePublishClick() {
    if (publicationMode === 'PUBLISH') {
      setPublishConfirmOpen(true)
      return
    }
    void executePublish('DRAFT')
  }

  const seoTitleLen = seoTitle.normalize('NFC').trim().length
  const metaDescLen = metaDescription.normalize('NFC').trim().length

  return (
    <Card className="overflow-hidden">
      {/* Header */}
      <CardHeader className="space-y-3 border-b border-border bg-muted/20 pb-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={statusMeta.badgeVariant}>{statusMeta.label}</Badge>
              {isDirty && (
                <Badge variant="warning" className="gap-1">
                  <FileEdit className="h-3 w-3" />
                  Có thay đổi chưa lưu
                </Badge>
              )}
              <span className="font-mono text-[11px] text-muted-foreground">
                #{draft.id} · Cập nhật {formatDateVi(draft.updatedAt, true)}
              </span>
            </div>
            <h2 className="text-base font-semibold text-foreground leading-snug">
              {draft.keyword}
            </h2>
          </div>
        </div>

        <DraftMetaStrip draft={draft} site={site} />

        {/* WordPress published banner */}
        {draft.wpUrl && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50/80 px-3 py-2 text-xs text-emerald-800 dark:border-emerald-900/70 dark:bg-emerald-950/40 dark:text-emerald-200">
            <div className="flex items-center gap-2 min-w-0">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <span className="truncate">
                {draft.wpStatus === 'publish'
                  ? 'Bài viết đã xuất bản công khai trên WordPress'
                  : 'Bài viết đã lưu dưới dạng Bản nháp trên WordPress'}
                {draft.wpPostId ? ` (Post #${draft.wpPostId})` : ''}
              </span>
            </div>
            <a
              href={draft.wpUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex shrink-0 items-center gap-1 font-semibold underline underline-offset-2 hover:opacity-80"
            >
              Mở bài trên WordPress
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </div>
        )}
      </CardHeader>

      <CardContent className="space-y-5 pt-5">
        {/* Live Rank Math Pre-Flight Bar */}
        <section
          aria-label="Kiểm tra chuẩn Rank Math"
          className={cn(
            'rounded-lg border p-3.5 space-y-2.5',
            allChecksPassed
              ? 'border-emerald-200 bg-emerald-50/50 dark:border-emerald-900/60 dark:bg-emerald-950/25'
              : 'border-amber-200 bg-amber-50/50 dark:border-amber-900/60 dark:bg-amber-950/25',
          )}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {allChecksPassed ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400" />
              )}
              <span className="text-xs font-semibold text-foreground">
                Kiểm tra chuẩn Rank Math trực tiếp
              </span>
            </div>
            <Badge variant={allChecksPassed ? 'success' : 'warning'}>
              {passedCount}/{preflightChecks.length} tiêu chí đạt chuẩn
            </Badge>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {preflightChecks.map((item) => (
              <div
                key={item.key}
                className="flex items-start gap-2 rounded-md border border-border/70 bg-card/85 px-2.5 py-2 text-xs"
              >
                {item.ok ? (
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                ) : (
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                )}
                <div className="min-w-0">
                  <p className="font-medium text-foreground leading-tight">{item.label}</p>
                  <p className="mt-0.5 text-[11px] text-muted-foreground leading-snug">
                    {item.detail}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Editable SEO Metadata Fields */}
        <section className="space-y-3" aria-label="Thông tin SEO và tiêu đề">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="draft-seo-title" className="text-xs font-medium">
                  SEO Title (Rank Math)
                </Label>
                <span
                  className={cn(
                    'font-mono text-[11px]',
                    seoTitleLen >= WRITER_SEO_TITLE_MIN &&
                      seoTitleLen <= WRITER_SEO_TITLE_MAX &&
                      !seoTitle.includes('&')
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-amber-600 dark:text-amber-400',
                  )}
                >
                  {seoTitleLen}/{WRITER_SEO_TITLE_MIN}–{WRITER_SEO_TITLE_MAX}
                </span>
              </div>
              <Input
                id="draft-seo-title"
                value={seoTitle}
                disabled={isBusy}
                onChange={(event) => setSeoTitle(event.target.value)}
                placeholder="Tiêu đề SEO hiển thị trên Google (45–60 ký tự)"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="draft-h1" className="text-xs font-medium">
                H1 / Tiêu đề bài viết (WordPress Title)
              </Label>
              <Input
                id="draft-h1"
                value={h1}
                disabled={isBusy}
                onChange={(event) => setH1(event.target.value)}
                placeholder="Tiêu đề H1 chính của bài viết"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="draft-focus-keyword" className="text-xs font-medium">
                Focus Keyword chính
              </Label>
              <Input
                id="draft-focus-keyword"
                value={focusKeyword}
                disabled={isBusy}
                onChange={(event) => setFocusKeyword(event.target.value)}
                placeholder="Từ khóa trọng tâm Rank Math"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="draft-slug" className="text-xs font-medium">
                URL Slug (evergreen)
              </Label>
              <Input
                id="draft-slug"
                value={slug}
                disabled={isBusy}
                onChange={(event) => setSlug(event.target.value)}
                placeholder="vi-du-duong-dan-bai-viet"
                className="font-mono text-xs"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="draft-secondary-keywords" className="text-xs font-medium">
                Từ khóa phụ
              </Label>
              <span className="text-[11px] text-muted-foreground">Phân cách bằng dấu phẩy</span>
            </div>
            <Input
              id="draft-secondary-keywords"
              value={secondaryKeywordsText}
              disabled={isBusy}
              onChange={(event) => setSecondaryKeywordsText(event.target.value)}
              placeholder="từ khóa phụ 1, từ khóa phụ 2, từ khóa phụ 3"
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="draft-meta-desc" className="text-xs font-medium">
                Meta Description
              </Label>
              <span
                className={cn(
                  'font-mono text-[11px]',
                  metaDescLen >= WRITER_META_DESC_MIN &&
                    metaDescLen <= WRITER_META_DESC_MAX &&
                    !metaDescription.includes('&')
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-amber-600 dark:text-amber-400',
                )}
              >
                {metaDescLen}/{WRITER_META_DESC_MIN}–{WRITER_META_DESC_MAX}
              </span>
            </div>
            <Textarea
              id="draft-meta-desc"
              rows={2}
              value={metaDescription}
              disabled={isBusy}
              onChange={(event) => setMetaDescription(event.target.value)}
              placeholder="Mô tả ngắn hấp dẫn 130–155 ký tự, không chứa ký tự &"
            />
          </div>
        </section>

        {/* Content Tabs: Preview (sanitized HTML) & Edit HTML */}
        <section className="space-y-2" aria-label="Nội dung bài viết">
          <Tabs
            value={contentTab}
            onValueChange={(next) => setContentTab(next as 'preview' | 'html')}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <TabsList>
                <TabsTrigger value="preview" className="gap-1.5">
                  <Eye className="h-3.5 w-3.5" />
                  Xem trước
                </TabsTrigger>
                <TabsTrigger value="html" className="gap-1.5">
                  <Code2 className="h-3.5 w-3.5" />
                  Chỉnh sửa HTML
                </TabsTrigger>
              </TabsList>

              <span className="font-mono text-[11px] text-muted-foreground">
                ~{formatNumber(wordCount)} từ · {formatNumber(renderedHtml.length)} ký tự HTML
              </span>
            </div>

            <TabsContent value="preview" className="mt-3">
              <div className="rounded-lg border border-border bg-background/60 p-5 sm:p-6">
                {h1.trim() && (
                  <h1 className="mb-4 border-b border-border pb-3 text-xl font-bold leading-tight text-foreground sm:text-2xl">
                    {h1.trim()}
                  </h1>
                )}

                {sanitizedPreviewHtml.trim() ? (
                  <article
                    className={cn(
                      'text-sm leading-relaxed text-foreground/95',
                      '[&_h2]:mt-6 [&_h2]:mb-2.5 [&_h2]:text-lg [&_h2]:font-bold [&_h2]:text-foreground',
                      '[&_h3]:mt-4 [&_h3]:mb-2 [&_h3]:text-base [&_h3]:font-semibold [&_h3]:text-foreground',
                      '[&_h4]:mt-3 [&_h4]:mb-1.5 [&_h4]:text-sm [&_h4]:font-semibold [&_h4]:text-foreground',
                      '[&_p]:my-2.5',
                      '[&_ul]:my-3 [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:space-y-1',
                      '[&_ol]:my-3 [&_ol]:list-decimal [&_ol]:pl-5 [&_ol]:space-y-1',
                      '[&_li]:leading-relaxed',
                      '[&_a]:text-primary [&_a]:underline [&_a]:underline-offset-2 hover:[&_a]:opacity-80',
                      '[&_blockquote]:my-3 [&_blockquote]:border-l-2 [&_blockquote]:border-primary/60 [&_blockquote]:bg-muted/40 [&_blockquote]:px-3.5 [&_blockquote]:py-2 [&_blockquote]:italic [&_blockquote]:text-muted-foreground',
                      '[&_table]:my-4 [&_table]:w-full [&_table]:border-collapse [&_table]:text-xs [&_table]:overflow-x-auto',
                      '[&_th]:border [&_th]:border-border [&_th]:bg-muted/60 [&_th]:px-3 [&_th]:py-2 [&_th]:text-left [&_th]:font-semibold',
                      '[&_td]:border [&_td]:border-border [&_td]:px-3 [&_td]:py-2 [&_td]:align-top',
                      '[&_hr]:my-4 [&_hr]:border-border',
                      '[&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-xs',
                      '[&_pre]:my-3 [&_pre]:overflow-x-auto [&_pre]:rounded-md [&_pre]:bg-muted [&_pre]:p-3 [&_pre]:font-mono [&_pre]:text-xs',
                    )}
                    dangerouslySetInnerHTML={{ __html: sanitizedPreviewHtml }}
                  />
                ) : (
                  <p className="text-sm text-muted-foreground">Chưa có nội dung HTML để xem trước.</p>
                )}
              </div>
            </TabsContent>

            <TabsContent value="html" className="mt-3">
              <Textarea
                value={renderedHtml}
                disabled={isBusy}
                onChange={(event) => setRenderedHtml(event.target.value)}
                rows={20}
                aria-label="Nội dung HTML bài viết"
                className="min-h-[420px] font-mono text-xs leading-relaxed"
                placeholder="<h2>Tiêu đề mục</h2><p>Nội dung bài viết...</p>"
              />
            </TabsContent>
          </Tabs>
        </section>

        {/* WordPress disconnected warning */}
        {!wpConnected && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs text-amber-800 dark:border-amber-900/70 dark:bg-amber-950/35 dark:text-amber-300">
            <span className="inline-flex items-center gap-1.5">
              <WifiOff className="h-3.5 w-3.5 shrink-0" />
              Website này chưa kết nối WordPress nên tạm thời chưa thể đẩy bài trực tiếp.
            </span>
            <Link to="/seo" className="font-semibold underline underline-offset-2">
              Cấu hình tại SEO &amp; GSC
            </Link>
          </div>
        )}

        {/* Warning when switching an already-published WordPress post back to DRAFT */}
        {isRevertingLiveToDraft && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50/85 px-3 py-2 text-xs text-amber-900 dark:border-amber-800/80 dark:bg-amber-950/45 dark:text-amber-200"
          >
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
            <span>
              <strong>Cảnh báo gỡ xuất bản:</strong> Bài viết này hiện đang{' '}
              <strong>công khai (Publish)</strong> trên WordPress
              {draft.wpPostId ? ` (Post #${draft.wpPostId})` : ''}. Nếu bạn tiếp tục cập nhật ở chế
              độ <strong>Bản nháp</strong>, bài viết trên WordPress sẽ bị chuyển ngược về Bản nháp
              và ngừng hiển thị công khai.
            </span>
          </div>
        )}

        {/* Footer Action Bar */}
        <div className="flex flex-col gap-3 border-t border-border pt-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={isBusy}
              onClick={onRequestDelete}
              className="text-destructive hover:bg-destructive/10 hover:text-destructive"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Xóa
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isBusy || !canRegenerate}
              title={
                !canRegenerate
                  ? 'Bản nháp đã đẩy lên WordPress. Hãy tạo bản nháp mới nếu muốn viết bài khác.'
                  : 'Chỉnh ghi chú hoặc Bộ Skill rồi viết lại bài'
              }
              onClick={onOpenRegenerate}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Viết lại
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              loading={saving}
              disabled={!isDirty || isBusy}
              onClick={() => void handleSaveClick()}
            >
              <Save className="h-3.5 w-3.5" />
              Lưu thay đổi
            </Button>

            <div className="flex flex-wrap items-center gap-2">
              <Select
                value={publicationMode}
                onValueChange={(next) => setPublicationMode(next as WriterPublicationMode)}
                disabled={isBusy || !wpConnected}
              >
                <SelectTrigger className="h-9 w-[205px] text-xs" aria-label="Chế độ đẩy WordPress">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="DRAFT">Bản nháp — Khuyên dùng</SelectItem>
                  <SelectItem value="PUBLISH">Xuất bản ngay (Công khai)</SelectItem>
                </SelectContent>
              </Select>

              <Button
                type="button"
                size="sm"
                loading={publishing}
                disabled={isBusy || !wpConnected}
                onClick={handlePublishClick}
              >
                <Send className="h-3.5 w-3.5" />
                {draft.wpPostId != null ? 'Cập nhật WordPress' : 'Đẩy lên WordPress'}
              </Button>
            </div>
          </div>
        </div>
      </CardContent>

      {/* ConfirmDialog for PUBLISH mode */}
      <ConfirmDialog
        open={publishConfirmOpen}
        onOpenChange={setPublishConfirmOpen}
        title={
          isAlreadyPublishedLive
            ? 'Xác nhận cập nhật bài viết đang công khai trên WordPress?'
            : 'Xác nhận xuất bản công khai lên WordPress?'
        }
        description={
          isAlreadyPublishedLive
            ? `Bài viết "${h1.trim() || draft.keyword}"${draft.wpPostId ? ` (Post #${draft.wpPostId})` : ''} hiện đang hiển thị công khai trên website ${site?.name || draft.siteName || ''}. Thay đổi sẽ được cập nhật trực tiếp ở chế độ Công khai (Publish)${isDirty ? ' (các chỉnh sửa chưa lưu cũng sẽ được tự động lưu trước khi đẩy)' : ''}.`
            : `Bài viết "${h1.trim() || draft.keyword}" sẽ được đăng ở chế độ Công khai (Publish) ngay trên website ${site?.name || draft.siteName || ''}${isDirty ? ' (các chỉnh sửa chưa lưu cũng sẽ được tự động lưu trước khi đẩy)' : ''}.`
        }
        confirmLabel={isAlreadyPublishedLive ? 'Cập nhật công khai' : 'Xuất bản ngay'}
        variant="default"
        loading={publishing || saving}
        onConfirm={async () => {
          await executePublish('PUBLISH')
          setPublishConfirmOpen(false)
        }}
      />
    </Card>
  )
}

export function WriterPreviewPane({
  draft,
  draftRevision,
  site,
  loading,
  saving,
  publishing,
  deleting,
  onSave,
  onPublish,
  onOpenRegenerate,
  onDelete,
  onDirtyChange,
}: WriterPreviewPaneProps) {
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false)

  if (loading && !draft) {
    return (
      <Card>
        <CardContent className="space-y-4 pt-6">
          <Skeleton className="h-7 w-2/3" />
          <Skeleton className="h-24 w-full" />
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
          <Skeleton className="h-64 w-full" />
        </CardContent>
      </Card>
    )
  }

  if (!draft) {
    return (
      <Card>
        <CardContent className="py-12">
          <EmptyState
            icon={<PenSquare className="h-6 w-6" />}
            title="Chọn một bản nháp để xem trước & kiểm tra Rank Math"
            description="Nhập từ khóa ở cột bên trái để AI viết bài SEO theo Bộ Skill của website, hoặc chọn bản nháp sẵn có để chỉnh sửa và đẩy lên WordPress."
          />
        </CardContent>
      </Card>
    )
  }

  const statusMeta = DRAFT_STATUS_META[draft.status]

  return (
    <>
      {isDraftInProgress(draft.status) ? (
        <Card>
          <CardHeader className="space-y-3 border-b border-border bg-muted/20 pb-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Badge variant={statusMeta.badgeVariant}>
                  <Loader2 className="h-3 w-3 animate-spin" />
                  {statusMeta.label}
                </Badge>
                <span className="font-mono text-[11px] text-muted-foreground">#{draft.id}</span>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={deleting}
                onClick={() => setDeleteConfirmOpen(true)}
                className="text-destructive hover:bg-destructive/10 hover:text-destructive"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Xóa
              </Button>
            </div>
            <h2 className="text-base font-semibold text-foreground">{draft.keyword}</h2>
            <DraftMetaStrip draft={draft} site={site} />
          </CardHeader>

          <CardContent className="flex flex-col items-center justify-center gap-3 py-16 text-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-primary/15 text-primary">
              <Loader2 className="h-6 w-6 animate-spin" />
            </span>
            <div className="space-y-1 max-w-md">
              <p className="text-sm font-semibold text-foreground">
                {draft.status === 'QUEUED'
                  ? 'Bản nháp đang chờ trong hàng đợi AI…'
                  : 'AI đang biên tập bài viết SEO theo Bộ Skill của website…'}
              </p>
              <p className="text-xs text-muted-foreground">
                Quá trình thường mất 20–60 giây. Trang sẽ tự động cập nhật mỗi 3 giây ngay khi bài
                viết sẵn sàng.
              </p>
            </div>
          </CardContent>
        </Card>
      ) : draft.status === 'FAILED' ? (
        <Card>
          <CardHeader className="space-y-3 border-b border-border bg-muted/20 pb-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Badge variant="destructive">
                  <XCircle className="h-3 w-3" />
                  Lỗi sinh bài
                </Badge>
                <span className="font-mono text-[11px] text-muted-foreground">#{draft.id}</span>
              </div>
            </div>
            <h2 className="text-base font-semibold text-foreground">{draft.keyword}</h2>
            <DraftMetaStrip draft={draft} site={site} />
          </CardHeader>

          <CardContent className="space-y-4 pt-5">
            <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive">
              <p className="font-semibold">Không thể tạo nội dung bài viết</p>
              <p className="mt-1 text-xs leading-relaxed">
                {draft.errorMessage || 'Đã xảy ra lỗi không xác định khi gọi AI.'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" size="sm" onClick={onOpenRegenerate}>
                <RefreshCw className="h-3.5 w-3.5" />
                Chỉnh tùy chọn &amp; Viết lại
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={deleting}
                onClick={() => setDeleteConfirmOpen(true)}
                className="text-destructive hover:text-destructive"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Xóa bản nháp
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : (
        <WriterPreviewEditor
          key={`${draft.id}:${draftRevision}`}
          draft={draft}
          site={site}
          saving={saving}
          publishing={publishing}
          deleting={deleting}
          onSave={onSave}
          onPublish={onPublish}
          onOpenRegenerate={onOpenRegenerate}
          onRequestDelete={() => setDeleteConfirmOpen(true)}
          onDirtyChange={onDirtyChange}
        />
      )}

      {/* ConfirmDialog for deleting draft */}
      <ConfirmDialog
        open={deleteConfirmOpen}
        onOpenChange={setDeleteConfirmOpen}
        title="Xác nhận xóa bản nháp?"
        description={`Bản nháp cho từ khóa "${draft.keyword}" sẽ bị xóa khỏi hệ thống.${draft.wpPostId ? ' Bài viết đã đăng trên WordPress sẽ không bị xóa.' : ''}`}
        confirmLabel="Xóa bản nháp"
        variant="destructive"
        loading={deleting}
        onConfirm={async () => {
          const ok = await onDelete(draft.id)
          if (ok) {
            setDeleteConfirmOpen(false)
          }
        }}
      />
    </>
  )
}
