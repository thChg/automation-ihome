import {
  ChevronDown,
  ChevronUp,
  Globe,
  Lightbulb,
  Link2,
  List,
  Plus,
  Sparkles,
  Trash2,
  Type,
  Wifi,
  WifiOff,
} from 'lucide-react'
import { useMemo, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import type {
  AiSkillRecord,
  CreateDraftItemPayload,
  CreateDraftsPayload,
  CreateDraftsResponse,
  InternalLinkItem,
  SeoSite,
  SkillOverride,
} from '../../api'
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
} from '../../components/ui'
import { cn } from '../../lib/utils'
import { SkillOverrideSelector } from '../skills'
import {
  ARTICLE_LENGTH_OPTIONS,
  LANGUAGE_OPTIONS,
  WRITING_STYLE_OPTIONS,
} from './useWriterPage'
import { DEFAULT_MAX_KEYWORDS, parseKeywordLines } from './writer-helpers'
import { WriterTopicSuggestionsDialog } from './WriterTopicSuggestionsDialog'

interface WriterCreateCardProps {
  activeSites: SeoSite[]
  defaultSiteId: number | null
  skills: AiSkillRecord[]
  creating: boolean
  onCreateDrafts: (payload: CreateDraftsPayload) => Promise<CreateDraftsResponse | null>
}

interface InternalLinkRow {
  id: string
  label: string
  url: string
}

export function WriterCreateCard({
  activeSites,
  defaultSiteId,
  skills,
  creating,
  onCreateDrafts,
}: WriterCreateCardProps) {
  const [chosenSiteId, setChosenSiteId] = useState<number | null>(null)
  const [batchMode, setBatchMode] = useState(false)
  const [singleKeyword, setSingleKeyword] = useState('')
  const [batchKeywords, setBatchKeywords] = useState('')

  const [optionsOpen, setOptionsOpen] = useState(false)
  const [brief, setBrief] = useState('')
  const [articleLength, setArticleLength] = useState('1500-2500 words')
  const [writingStyle, setWritingStyle] = useState('professional')
  const [chosenLanguage, setChosenLanguage] = useState<string | null>(null)
  const [internalLinks, setInternalLinks] = useState<InternalLinkRow[]>([])

  const [skillOverride, setSkillOverride] = useState<SkillOverride>({ mode: 'DEFAULT' })
  const [formError, setFormError] = useState('')
  const [suggestDialogOpen, setSuggestDialogOpen] = useState(false)

  const effectiveSiteId = useMemo(() => {
    if (chosenSiteId !== null && activeSites.some((site) => site.id === chosenSiteId)) {
      return chosenSiteId
    }
    return defaultSiteId
  }, [activeSites, chosenSiteId, defaultSiteId])

  const selectedSite = useMemo(
    () => activeSites.find((site) => site.id === effectiveSiteId) ?? null,
    [activeSites, effectiveSiteId],
  )

  const effectiveLanguage =
    chosenLanguage ?? (selectedSite?.brandProfile.language === 'en' ? 'en' : 'vi')

  const parsedBatchKeywords = useMemo(
    () => parseKeywordLines(batchKeywords, DEFAULT_MAX_KEYWORDS),
    [batchKeywords],
  )

  const rawBatchNonEmptyCount = useMemo(() => {
    const unique = new Set(
      batchKeywords
        .split(/\r?\n/)
        .map((line) => line.normalize('NFC').trim().toLowerCase())
        .filter(Boolean),
    )
    return unique.size
  }, [batchKeywords])

  const activeKeywords = useMemo(() => {
    if (batchMode) return parsedBatchKeywords
    const trimmed = singleKeyword.normalize('NFC').trim()
    return trimmed ? [trimmed] : []
  }, [batchMode, parsedBatchKeywords, singleKeyword])

  function handleSiteChange(nextValue: string) {
    const parsed = Number(nextValue)
    if (Number.isInteger(parsed) && parsed > 0) {
      setChosenSiteId(parsed)
      setSkillOverride({ mode: 'DEFAULT' })
      setFormError('')
    }
  }

  function handleAddInternalLink() {
    setInternalLinks((current) => [
      ...current,
      { id: `${Date.now()}-${current.length}`, label: '', url: '' },
    ])
  }

  function handleUpdateInternalLink(id: string, field: 'label' | 'url', value: string) {
    setInternalLinks((current) =>
      current.map((item) => (item.id === id ? { ...item, [field]: value } : item)),
    )
  }

  function handleRemoveInternalLink(id: string) {
    setInternalLinks((current) => current.filter((item) => item.id !== id))
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    setFormError('')

    if (!effectiveSiteId) {
      setFormError('Vui lòng cấu hình ít nhất một website SEO trước khi tạo bài.')
      return
    }
    if (activeKeywords.length === 0) {
      setFormError(
        batchMode
          ? 'Vui lòng nhập ít nhất 1 từ khóa (mỗi dòng 1 từ khóa).'
          : 'Vui lòng nhập từ khóa cần viết bài SEO.',
      )
      return
    }

    const cleanedLinks: InternalLinkItem[] = []
    for (const row of internalLinks) {
      const label = row.label.trim()
      const url = row.url.trim()
      if (!label && !url) continue
      if (!url) {
        setFormError('Mỗi link nội bộ gợi ý cần có đường dẫn URL hợp lệ.')
        return
      }
      cleanedLinks.push({ label: label || url, url })
    }

    const res = await onCreateDrafts({
      siteId: effectiveSiteId,
      keywords: activeKeywords,
      brief: brief.trim() || undefined,
      language: effectiveLanguage,
      writingStyle,
      articleLength,
      internalLinks: cleanedLinks.length > 0 ? cleanedLinks : undefined,
      skillOverride,
    })

    if (res) {
      setSingleKeyword('')
      setBatchKeywords('')
      setFormError('')
    }
  }

  async function handleSubmitSuggestedTopics(items: CreateDraftItemPayload[]) {
    if (!effectiveSiteId || items.length === 0) return
    const cleanedLinks: InternalLinkItem[] = internalLinks
      .map((row) => ({ label: row.label.trim() || row.url.trim(), url: row.url.trim() }))
      .filter((row) => row.url.length > 0)

    const res = await onCreateDrafts({
      siteId: effectiveSiteId,
      items,
      brief: brief.trim() || undefined,
      language: effectiveLanguage,
      writingStyle,
      articleLength,
      internalLinks: cleanedLinks.length > 0 ? cleanedLinks : undefined,
      skillOverride,
    })

    if (res) {
      setSingleKeyword('')
      setBatchKeywords('')
      setFormError('')
    }
  }

  const canSubmit = effectiveSiteId !== null && activeKeywords.length > 0 && !creating

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-sm font-semibold">
          <Sparkles className="h-4 w-4 text-primary" />
          Tạo bài SEO mới
        </CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={(event) => void handleSubmit(event)} className="space-y-3.5">
          {/* Site selector */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="writer-site-select" className="text-xs font-medium">
                Website đích
              </Label>
              {selectedSite && (
                <Badge
                  variant={selectedSite.wpStatus === 'CONNECTED' ? 'success' : 'outline'}
                  className="gap-1 text-[10px] px-2 py-0"
                >
                  {selectedSite.wpStatus === 'CONNECTED' ? (
                    <>
                      <Wifi className="h-2.5 w-2.5" />
                      WP đã kết nối
                    </>
                  ) : (
                    <>
                      <WifiOff className="h-2.5 w-2.5" />
                      Chưa kết nối WP
                    </>
                  )}
                </Badge>
              )}
            </div>

            {activeSites.length === 0 ? (
              <div className="rounded-lg border border-dashed border-border bg-muted/30 p-3 text-xs text-muted-foreground">
                Chưa có website SEO đang hoạt động.{' '}
                <Link to="/seo" className="font-medium text-primary hover:underline">
                  Thêm website tại SEO &amp; GSC
                </Link>
              </div>
            ) : (
              <Select
                value={effectiveSiteId ? String(effectiveSiteId) : undefined}
                onValueChange={handleSiteChange}
                disabled={creating}
              >
                <SelectTrigger id="writer-site-select" className="w-full">
                  <SelectValue placeholder="Chọn website đích" />
                </SelectTrigger>
                <SelectContent>
                  {activeSites.map((site) => (
                    <SelectItem key={site.id} value={String(site.id)}>
                      <span className="inline-flex items-center gap-1.5">
                        <Globe className="h-3.5 w-3.5 text-muted-foreground" />
                        <span>{site.name}</span>
                        {site.isDefault ? ' (Mặc định)' : ''}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>

          {/* Keyword input + single / batch toggle */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="writer-keyword-input" className="text-xs font-medium">
                {batchMode ? 'Danh sách từ khóa' : 'Từ khóa chính'}
              </Label>
              <div className="inline-flex rounded-md border border-border bg-muted/50 p-0.5 text-[11px]">
                <button
                  type="button"
                  disabled={creating}
                  onClick={() => {
                    setBatchMode(false)
                    setFormError('')
                  }}
                  className={cn(
                    'inline-flex items-center gap-1 rounded px-2 py-0.5 font-medium transition-colors cursor-pointer',
                    !batchMode
                      ? 'bg-card text-foreground shadow-2xs'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  <Type className="h-3 w-3" />
                  1 từ khóa
                </button>
                <button
                  type="button"
                  disabled={creating}
                  onClick={() => {
                    setBatchMode(true)
                    setFormError('')
                  }}
                  className={cn(
                    'inline-flex items-center gap-1 rounded px-2 py-0.5 font-medium transition-colors cursor-pointer',
                    batchMode
                      ? 'bg-card text-foreground shadow-2xs'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  <List className="h-3 w-3" />
                  Nhiều dòng
                </button>
              </div>
            </div>

            {!batchMode ? (
              <div className="space-y-2">
                <Input
                  id="writer-keyword-input"
                  value={singleKeyword}
                  disabled={creating}
                  onChange={(event) => {
                    setSingleKeyword(event.target.value)
                    if (formError) setFormError('')
                  }}
                  placeholder="Ví dụ: robot hút bụi lau nhà tốt nhất cho chung cư"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={creating || !effectiveSiteId}
                  onClick={() => setSuggestDialogOpen(true)}
                  className="w-full text-xs"
                >
                  <Lightbulb className="h-3.5 w-3.5 text-primary" />
                  Gợi ý 5–10 chủ đề mới (không trùng bài cũ)
                </Button>
              </div>
            ) : (
              <div className="space-y-1">
                <Textarea
                  id="writer-keyword-input"
                  rows={4}
                  value={batchKeywords}
                  disabled={creating}
                  onChange={(event) => {
                    setBatchKeywords(event.target.value)
                    if (formError) setFormError('')
                  }}
                  placeholder={'Mỗi dòng 1 từ khóa (tối đa 10 từ khóa/lần):\nrobot hút bụi lau nhà dưới 10 triệu\ncách vệ sinh cảm biến robot hút bụi'}
                  className="text-xs"
                />
                <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                  <span>
                    {parsedBatchKeywords.length}/{DEFAULT_MAX_KEYWORDS} từ khóa hợp lệ
                  </span>
                  {rawBatchNonEmptyCount > DEFAULT_MAX_KEYWORDS && (
                    <span className="font-medium text-amber-600 dark:text-amber-400">
                      Chỉ lấy 10 từ khóa đầu (đã bỏ trùng)
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Collapsible Brief & Options */}
          <div className="rounded-lg border border-border bg-card">
            <button
              type="button"
              onClick={() => setOptionsOpen((open) => !open)}
              className="flex w-full items-center justify-between px-3 py-2 text-xs font-medium text-foreground hover:bg-muted/40 transition-colors cursor-pointer rounded-lg"
            >
              <span>Ghi chú &amp; Tùy chọn bài viết</span>
              <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                {brief.trim() || internalLinks.length > 0 ? 'Đã tùy chỉnh' : 'Mặc định'}
                {optionsOpen ? (
                  <ChevronUp className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" />
                )}
              </span>
            </button>

            {optionsOpen && (
              <div className="space-y-3 border-t border-border px-3 py-3">
                <div className="space-y-1.5">
                  <Label htmlFor="writer-brief-input" className="text-xs">
                    Ghi chú / Góc nhìn bài viết
                  </Label>
                  <Textarea
                    id="writer-brief-input"
                    rows={3}
                    value={brief}
                    disabled={creating}
                    onChange={(event) => setBrief(event.target.value)}
                    placeholder="Ví dụ: Nhấn mạnh bảo hành 24 tháng, so sánh lực hút thực tế, thêm bảng so sánh 3 mẫu nổi bật..."
                    className="text-xs"
                  />
                </div>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div className="space-y-1">
                    <Label htmlFor="writer-length-select" className="text-xs">
                      Độ dài bài
                    </Label>
                    <Select
                      value={articleLength}
                      onValueChange={setArticleLength}
                      disabled={creating}
                    >
                      <SelectTrigger id="writer-length-select" className="h-8 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {ARTICLE_LENGTH_OPTIONS.map((option) => (
                          <SelectItem key={option.value} value={option.value}>
                            {option.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1">
                    <Label htmlFor="writer-style-select" className="text-xs">
                      Văn phong
                    </Label>
                    <Select
                      value={writingStyle}
                      onValueChange={setWritingStyle}
                      disabled={creating}
                    >
                      <SelectTrigger id="writer-style-select" className="h-8 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {WRITING_STYLE_OPTIONS.map((option) => (
                          <SelectItem key={option.value} value={option.value}>
                            {option.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <div className="space-y-1">
                  <Label htmlFor="writer-language-select" className="text-xs">
                    Ngôn ngữ
                  </Label>
                  <Select
                    value={effectiveLanguage}
                    onValueChange={setChosenLanguage}
                    disabled={creating}
                  >
                    <SelectTrigger id="writer-language-select" className="h-8 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {LANGUAGE_OPTIONS.map((option) => (
                        <SelectItem key={option.value} value={option.value}>
                          {option.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                {/* Internal links */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <Label className="inline-flex items-center gap-1 text-xs">
                      <Link2 className="h-3 w-3 text-muted-foreground" />
                      Link nội bộ gợi ý
                    </Label>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={creating || internalLinks.length >= 10}
                      onClick={handleAddInternalLink}
                      className="h-6 px-2 text-[11px]"
                    >
                      <Plus className="h-3 w-3" />
                      Thêm link
                    </Button>
                  </div>

                  {internalLinks.length > 0 && (
                    <div className="space-y-1.5">
                      {internalLinks.map((row) => (
                        <div key={row.id} className="flex items-center gap-1.5">
                          <Input
                            value={row.label}
                            disabled={creating}
                            onChange={(event) =>
                              handleUpdateInternalLink(row.id, 'label', event.target.value)
                            }
                            placeholder="Anchor text"
                            className="h-8 text-xs"
                          />
                          <Input
                            value={row.url}
                            disabled={creating}
                            onChange={(event) =>
                              handleUpdateInternalLink(row.id, 'url', event.target.value)
                            }
                            placeholder="https://..."
                            className="h-8 font-mono text-xs"
                          />
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            disabled={creating}
                            aria-label="Xóa link nội bộ"
                            onClick={() => handleRemoveInternalLink(row.id)}
                            className="shrink-0 text-muted-foreground hover:text-destructive"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Reusable Skill override selector */}
          <SkillOverrideSelector
            taskType="SEO_ARTICLE_WRITING"
            siteId={effectiveSiteId}
            value={skillOverride}
            onChange={setSkillOverride}
            skills={skills}
            disabled={creating}
            compact
          />

          {formError && (
            <p className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {formError}
            </p>
          )}

          <Button type="submit" className="w-full" loading={creating} disabled={!canSubmit}>
            <Sparkles className="h-4 w-4" />
            {activeKeywords.length > 1
              ? `Tạo ${activeKeywords.length} bài bằng AI`
              : 'Tạo bài bằng AI'}
          </Button>
        </form>
      </CardContent>

      <WriterTopicSuggestionsDialog
        open={suggestDialogOpen}
        onOpenChange={setSuggestDialogOpen}
        siteId={effectiveSiteId}
        siteName={selectedSite?.name || ''}
        language={effectiveLanguage}
        initialKeyword={singleKeyword.trim()}
        creating={creating}
        onSubmitSelected={handleSubmitSuggestedTopics}
      />
    </Card>
  )
}
