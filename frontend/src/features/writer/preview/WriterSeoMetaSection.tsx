import { Image as ImageIcon } from 'lucide-react'
import type { SeoDraftDetail } from '../../../api'
import { Badge, Button, Input, Label, Textarea } from '../../../components/ui'
import { cn } from '../../../lib/utils'
import {
  WRITER_META_DESC_MAX,
  WRITER_META_DESC_MIN,
  WRITER_SEO_TITLE_MAX,
  WRITER_SEO_TITLE_MIN,
} from '../writer-helpers'

export interface WriterSeoMetaSectionProps {
  draft: SeoDraftDetail
  seoTitle: string
  seoTitleLen: number
  h1: string
  focusKeyword: string
  slug: string
  secondaryKeywordsText: string
  metaDescription: string
  metaDescLen: number
  featuredMediaId: number | null
  featuredMediaUrl: string | null
  wpConnected: boolean
  isBusy: boolean
  onSeoTitleChange: (value: string) => void
  onH1Change: (value: string) => void
  onFocusKeywordChange: (value: string) => void
  onSlugChange: (value: string) => void
  onSecondaryKeywordsChange: (value: string) => void
  onMetaDescriptionChange: (value: string) => void
  onOpenMediaPicker: () => void
  onClearFeaturedMedia: () => void
}

export function WriterSeoMetaSection({
  draft,
  seoTitle,
  seoTitleLen,
  h1,
  focusKeyword,
  slug,
  secondaryKeywordsText,
  metaDescription,
  metaDescLen,
  featuredMediaId,
  featuredMediaUrl,
  wpConnected,
  isBusy,
  onSeoTitleChange,
  onH1Change,
  onFocusKeywordChange,
  onSlugChange,
  onSecondaryKeywordsChange,
  onMetaDescriptionChange,
  onOpenMediaPicker,
  onClearFeaturedMedia,
}: WriterSeoMetaSectionProps) {
  return (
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
            onChange={(event) => onSeoTitleChange(event.target.value)}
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
            onChange={(event) => onH1Change(event.target.value)}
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
            onChange={(event) => onFocusKeywordChange(event.target.value)}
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
            onChange={(event) => onSlugChange(event.target.value)}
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
          onChange={(event) => onSecondaryKeywordsChange(event.target.value)}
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
          onChange={(event) => onMetaDescriptionChange(event.target.value)}
          placeholder="Mô tả ngắn hấp dẫn 130–155 ký tự, không chứa ký tự &"
        />
      </div>

      {/* Featured Image (WordPress Media) */}
      <div className="space-y-2 rounded-lg border border-border bg-muted/20 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ImageIcon className="h-3.5 w-3.5 text-primary" />
            <span className="text-xs font-medium text-foreground">
              Ảnh đại diện (WordPress Media)
            </span>
            {featuredMediaId && (
              <Badge variant="outline" className="font-mono text-[10px]">
                ID #{featuredMediaId}
              </Badge>
            )}
            {draft.mediaItems.length > 0 && (
              <Badge variant="secondary" className="text-[10px]">
                +{draft.mediaItems.length} ảnh trong bài
              </Badge>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isBusy || !wpConnected}
              onClick={onOpenMediaPicker}
              className="h-7 text-xs"
            >
              <ImageIcon className="h-3 w-3" />
              {featuredMediaUrl ? 'Đổi ảnh' : 'Chọn ảnh'}
            </Button>
            {featuredMediaUrl && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={isBusy}
                onClick={onClearFeaturedMedia}
                className="h-7 text-xs text-destructive hover:text-destructive"
              >
                Gỡ ảnh
              </Button>
            )}
          </div>
        </div>

        {featuredMediaUrl ? (
          <div className="flex items-center gap-3">
            <img
              src={featuredMediaUrl}
              alt={h1 || draft.keyword}
              className="h-16 w-24 shrink-0 rounded-md border border-border object-cover bg-muted"
            />
            <p className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted-foreground">
              {featuredMediaUrl}
            </p>
          </div>
        ) : (
          <p className="text-[11px] text-muted-foreground">
            Chưa gán ảnh đại diện. AI sẽ tự chọn từ WordPress Media khi tạo bài mới, hoặc bạn có
            thể bấm <strong>Chọn ảnh</strong> để chọn thủ công.
          </p>
        )}
      </div>
    </section>
  )
}
