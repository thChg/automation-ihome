import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  FileEdit,
  Loader2,
  PenSquare,
  RefreshCw,
  Save,
  Send,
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
  WpCategoryItem,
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
} from '../../components/ui'
import {
  countRoughWords,
  parseCommaKeywords,
  serializeCommaKeywords,
} from '../../lib/content-helpers'
import { cn, formatDateVi } from '../../lib/utils'
import { DraftMetaStrip } from './preview/DraftMetaStrip'
import { WriterContentEditorSection } from './preview/WriterContentEditorSection'
import { WriterSeoMetaSection } from './preview/WriterSeoMetaSection'
import { DRAFT_STATUS_META, isDraftInProgress } from './writer-constants'
import {
  evaluateRankMathPreflight,
  getCategoryPublishWarning,
  sanitizePreviewHtml,
} from './writer-helpers'
import { WriterMediaPickerDialog } from './WriterMediaPickerDialog'

interface WriterPreviewPaneProps {
  draft: SeoDraftDetail | null
  draftRevision: number
  site: SeoSite | null
  wpCategories: WpCategoryItem[]
  loading: boolean
  saving: boolean
  publishing: boolean
  deleting: boolean
  onSave: (
    draftId: number,
    payload: UpdateDraftPayload,
    options?: { silentToast?: boolean },
  ) => Promise<SeoDraftDetail | null>
  onPublish: (
    draftId: number,
    mode: WriterPublicationMode,
    scheduledAt?: string,
  ) => Promise<SeoDraftDetail | null>
  onOpenRegenerate: () => void
  onDelete: (draftId: number) => Promise<boolean>
  onDirtyChange: (dirty: boolean) => void
}

interface WriterPreviewEditorProps {
  draft: SeoDraftDetail
  site: SeoSite | null
  wpCategories: WpCategoryItem[]
  saving: boolean
  publishing: boolean
  deleting: boolean
  onSave: WriterPreviewPaneProps['onSave']
  onPublish: WriterPreviewPaneProps['onPublish']
  onOpenRegenerate: () => void
  onRequestDelete: () => void
  onDirtyChange: (dirty: boolean) => void
}

function defaultScheduledLocalValue(): string {
  const date = new Date(Date.now() + 24 * 60 * 60 * 1000)
  date.setHours(9, 0, 0, 0)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function toLocalDatetimeInputValue(isoString: string | null | undefined): string {
  if (!isoString) return defaultScheduledLocalValue()
  const date = new Date(isoString)
  if (Number.isNaN(date.getTime())) return defaultScheduledLocalValue()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function WriterPreviewEditor({
  draft,
  site,
  wpCategories,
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
  const [featuredMediaId, setFeaturedMediaId] = useState<number | null>(draft.featuredMediaId)
  const [featuredMediaUrl, setFeaturedMediaUrl] = useState<string | null>(draft.featuredMediaUrl)
  const [categoryIds, setCategoryIds] = useState<number[]>(draft.categoryIds ?? [])
  const [mediaPickerOpen, setMediaPickerOpen] = useState(false)
  const [contentTab, setContentTab] = useState<'preview' | 'html'>('preview')
  const [publicationMode, setPublicationMode] = useState<WriterPublicationMode>(() =>
    draft.wpStatus === 'publish'
      ? 'PUBLISH'
      : draft.wpStatus === 'future' || Boolean(draft.scheduledAt)
        ? 'FUTURE'
        : 'DRAFT',
  )
  const [scheduledLocal, setScheduledLocal] = useState<string>(() =>
    toLocalDatetimeInputValue(draft.scheduledAt),
  )
  const [scheduleError, setScheduleError] = useState('')
  const [publishConfirmOpen, setPublishConfirmOpen] = useState(false)

  const initialSecondaryText = useMemo(
    () => serializeCommaKeywords(draft.seoKeywords),
    [draft.seoKeywords],
  )

  const initialCategoryKey = useMemo(
    () => [...(draft.categoryIds ?? [])].sort((a, b) => a - b).join(','),
    [draft.categoryIds],
  )
  const currentCategoryKey = useMemo(
    () => [...categoryIds].sort((a, b) => a - b).join(','),
    [categoryIds],
  )

  const isDirty = useMemo(() => {
    return (
      seoTitle !== draft.seoTitle ||
      h1 !== draft.h1 ||
      focusKeyword !== (draft.focusKeyword || draft.keyword) ||
      secondaryKeywordsText !== initialSecondaryText ||
      slug !== draft.slug ||
      metaDescription !== draft.metaDescription ||
      renderedHtml !== draft.renderedHtml ||
      featuredMediaId !== draft.featuredMediaId ||
      featuredMediaUrl !== draft.featuredMediaUrl ||
      currentCategoryKey !== initialCategoryKey
    )
  }, [
    currentCategoryKey,
    draft.featuredMediaId,
    draft.featuredMediaUrl,
    draft.focusKeyword,
    draft.h1,
    draft.keyword,
    draft.metaDescription,
    draft.renderedHtml,
    draft.seoTitle,
    draft.slug,
    featuredMediaId,
    featuredMediaUrl,
    focusKeyword,
    h1,
    initialCategoryKey,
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
      featuredMediaId,
      featuredMediaUrl,
      categoryIds,
    }
  }

  function toggleCategory(categoryId: number) {
    setCategoryIds((prev) =>
      prev.includes(categoryId)
        ? prev.filter((id) => id !== categoryId)
        : [...prev, categoryId],
    )
  }

  const categoryWarning = useMemo(
    () => getCategoryPublishWarning(categoryIds, wpCategories),
    [categoryIds, wpCategories],
  )
  const auditWarnings = draft.articleJson?.warnings ?? []

  async function handleSaveClick() {
    await onSave(draft.id, buildUpdatePayload())
  }

  async function executePublish(mode: WriterPublicationMode, scheduledAt?: string) {
    if (isDirty) {
      const saved = await onSave(draft.id, buildUpdatePayload(), { silentToast: true })
      if (!saved) return
    }
    await onPublish(draft.id, mode, scheduledAt)
  }

  function handlePublishClick() {
    setScheduleError('')
    if (publicationMode === 'PUBLISH') {
      setPublishConfirmOpen(true)
      return
    }
    if (publicationMode === 'FUTURE') {
      if (!scheduledLocal.trim()) {
        setScheduleError('Vui lòng chọn ngày giờ hẹn đăng bài.')
        return
      }
      const parsed = new Date(scheduledLocal)
      if (Number.isNaN(parsed.getTime()) || parsed.getTime() <= Date.now() + 30_000) {
        setScheduleError('Thời gian hẹn đăng bài phải ở trong tương lai.')
        return
      }
      void executePublish('FUTURE', parsed.toISOString())
      return
    }
    void executePublish('DRAFT')
  }

  const seoTitleLen = seoTitle.normalize('NFC').trim().length
  const metaDescLen = metaDescription.normalize('NFC').trim().length

  return (
    <Card className="overflow-hidden">
      {/* Header + Top Action Bar */}
      <CardHeader className="space-y-3 border-b border-border bg-muted/20 pb-3.5">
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

          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={isBusy}
              onClick={onRequestDelete}
              className="h-8 px-2.5 text-destructive hover:bg-destructive/10 hover:text-destructive"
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
              className="h-8 px-2.5"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Viết lại
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              loading={saving}
              disabled={!isDirty || isBusy}
              onClick={() => void handleSaveClick()}
              className="h-8 px-2.5"
            >
              <Save className="h-3.5 w-3.5" />
              Lưu
            </Button>
          </div>
        </div>

        {/* Always-visible Publish & Schedule toolbar */}
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border/80 bg-card/80 p-2">
          <Select
            value={publicationMode}
            onValueChange={(next) => {
              setPublicationMode(next as WriterPublicationMode)
              setScheduleError('')
            }}
            disabled={isBusy || !wpConnected}
          >
            <SelectTrigger className="h-8 w-[195px] text-xs" aria-label="Chế độ đẩy WordPress">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="DRAFT">Bản nháp — Khuyên dùng</SelectItem>
              <SelectItem value="FUTURE">Hẹn giờ đăng (Scheduled)</SelectItem>
              <SelectItem value="PUBLISH">Xuất bản ngay (Công khai)</SelectItem>
            </SelectContent>
          </Select>

          {publicationMode === 'FUTURE' && (
            <div className="flex flex-col gap-0.5">
              <Input
                type="datetime-local"
                value={scheduledLocal}
                disabled={isBusy || !wpConnected}
                onChange={(event) => {
                  setScheduledLocal(event.target.value)
                  if (scheduleError) setScheduleError('')
                }}
                aria-label="Ngày giờ hẹn đăng bài"
                className="h-8 w-[190px] text-xs"
              />
              {scheduleError && (
                <span className="text-[11px] text-destructive">{scheduleError}</span>
              )}
            </div>
          )}

          <Button
            type="button"
            size="sm"
            loading={publishing}
            disabled={isBusy || !wpConnected}
            onClick={handlePublishClick}
            className="h-8"
          >
            <Send className="h-3.5 w-3.5" />
            {draft.wpPostId != null
              ? 'Cập nhật WordPress'
              : publicationMode === 'FUTURE'
                ? 'Hẹn giờ đăng'
                : 'Đẩy lên WordPress'}
          </Button>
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
                  : draft.wpStatus === 'future'
                    ? 'Bài viết đã được lên lịch đăng (Scheduled) trên WordPress'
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

      <CardContent className="space-y-4 pt-4">
        {/* Critical banners always visible above tabs */}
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

        {/* Two clean tabs to keep the right pane compact & scannable */}
        <Tabs defaultValue="content" className="space-y-4">
          <TabsList className="grid w-full grid-cols-2 sm:w-auto sm:inline-flex">
            <TabsTrigger value="content" className="gap-1.5 text-xs">
              Nội dung bài viết
              <Badge variant="secondary" className="px-1.5 py-0 text-[10px] font-mono">
                {wordCount} từ
              </Badge>
            </TabsTrigger>
            <TabsTrigger value="seo" className="gap-1.5 text-xs">
              SEO &amp; Chuyên mục
              <Badge
                variant={allChecksPassed && !categoryWarning && auditWarnings.length === 0 ? 'success' : 'warning'}
                className="px-1.5 py-0 text-[10px]"
              >
                {passedCount}/{preflightChecks.length}
                {categoryWarning || auditWarnings.length > 0 ? ' · !' : ''}
              </Badge>
            </TabsTrigger>
          </TabsList>

          <TabsContent value="content" className="mt-0 space-y-4">
            <WriterContentEditorSection
              contentTab={contentTab}
              h1={h1}
              renderedHtml={renderedHtml}
              sanitizedPreviewHtml={sanitizedPreviewHtml}
              wordCount={wordCount}
              isBusy={isBusy}
              onContentTabChange={setContentTab}
              onRenderedHtmlChange={setRenderedHtml}
            />
          </TabsContent>

          <TabsContent value="seo" className="mt-0 space-y-4">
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

            {/* WordPress Category Selector */}
            {wpCategories.length > 0 && (
              <div className="space-y-1.5 rounded-lg border border-border bg-muted/20 p-3">
                <p className="text-xs font-medium text-foreground">
                  Chuyên mục WordPress ({categoryIds.length} đã chọn)
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {wpCategories.map((cat) => {
                    const selected = categoryIds.includes(cat.id)
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        disabled={isBusy}
                        onClick={() => toggleCategory(cat.id)}
                        className={cn(
                          'rounded-md border px-2 py-1 text-[11px] font-medium transition-colors',
                          selected
                            ? 'border-primary bg-primary text-primary-foreground'
                            : 'border-border bg-background text-muted-foreground hover:border-primary/50 hover:text-foreground',
                        )}
                      >
                        {cat.name}
                        {cat.id === 1 ? ' (mặc định)' : ''}
                      </button>
                    )
                  })}
                </div>
              </div>
            )}

            {/* Missing / Default Category Warning */}
            {categoryWarning && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50/85 px-3 py-2 text-xs text-amber-900 dark:border-amber-800/80 dark:bg-amber-950/45 dark:text-amber-200"
              >
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                <span>{categoryWarning}</span>
              </div>
            )}

            {/* SEO Audit Warnings from Workflow */}
            {auditWarnings.length > 0 && (
              <div className="space-y-1 rounded-lg border border-amber-300/80 bg-amber-50/70 px-3 py-2.5 text-xs text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/35 dark:text-amber-200">
                <div className="flex items-center gap-1.5 font-semibold">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                  <span>Cảnh báo kiểm tra SEO tự động ({auditWarnings.length})</span>
                </div>
                <ul className="list-disc space-y-0.5 pl-5 text-[11px]">
                  {auditWarnings.map((warning, idx) => (
                    <li key={idx}>{warning}</li>
                  ))}
                </ul>
              </div>
            )}

            {/* Editable SEO Metadata Fields */}
            <WriterSeoMetaSection
              draft={draft}
              seoTitle={seoTitle}
              seoTitleLen={seoTitleLen}
              h1={h1}
              focusKeyword={focusKeyword}
              slug={slug}
              secondaryKeywordsText={secondaryKeywordsText}
              metaDescription={metaDescription}
              metaDescLen={metaDescLen}
              featuredMediaId={featuredMediaId}
              featuredMediaUrl={featuredMediaUrl}
              wpConnected={wpConnected}
              isBusy={isBusy}
              onSeoTitleChange={setSeoTitle}
              onH1Change={setH1}
              onFocusKeywordChange={setFocusKeyword}
              onSlugChange={setSlug}
              onSecondaryKeywordsChange={setSecondaryKeywordsText}
              onMetaDescriptionChange={setMetaDescription}
              onOpenMediaPicker={() => setMediaPickerOpen(true)}
              onClearFeaturedMedia={() => {
                setFeaturedMediaId(null)
                setFeaturedMediaUrl(null)
              }}
            />
          </TabsContent>
        </Tabs>
      </CardContent>

      <WriterMediaPickerDialog
        open={mediaPickerOpen}
        onOpenChange={setMediaPickerOpen}
        siteId={draft.siteId}
        initialQuery={draft.focusKeyword || draft.keyword}
        selectedMediaId={featuredMediaId}
        onSelect={(media) => {
          setFeaturedMediaId(media.id)
          setFeaturedMediaUrl(media.url)
        }}
      />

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
  wpCategories,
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
          wpCategories={wpCategories}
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
