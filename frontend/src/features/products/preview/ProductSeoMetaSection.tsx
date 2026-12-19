import { Input, Label, Textarea } from '../../../components/ui'
import { cn } from '../../../lib/utils'
import {
  WRITER_META_DESC_MAX,
  WRITER_META_DESC_MIN,
  WRITER_SEO_TITLE_MAX,
  WRITER_SEO_TITLE_MIN,
} from '../../writer/writer-helpers'

export interface ProductSeoMetaSectionProps {
  focusKeyword: string
  slug: string
  seoTitle: string
  secondaryKeywordsText: string
  metaDescription: string
  isBusy: boolean
  onFocusKeywordChange: (value: string) => void
  onSlugChange: (value: string) => void
  onSeoTitleChange: (value: string) => void
  onSecondaryKeywordsChange: (value: string) => void
  onMetaDescriptionChange: (value: string) => void
}

export function ProductSeoMetaSection({
  focusKeyword,
  slug,
  seoTitle,
  secondaryKeywordsText,
  metaDescription,
  isBusy,
  onFocusKeywordChange,
  onSlugChange,
  onSeoTitleChange,
  onSecondaryKeywordsChange,
  onMetaDescriptionChange,
}: ProductSeoMetaSectionProps) {
  const seoTitleLen = seoTitle.normalize('NFC').trim().length
  const metaDescLen = metaDescription.normalize('NFC').trim().length

  return (
    <section className="space-y-3" aria-label="Thông tin SEO Rank Math">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        Cấu hình SEO Rank Math
      </h3>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="preview-focus-keyword" className="text-xs font-medium">
            Focus Keyword chính
          </Label>
          <Input
            id="preview-focus-keyword"
            value={focusKeyword}
            disabled={isBusy}
            onChange={(event) => onFocusKeywordChange(event.target.value)}
            placeholder="Từ khóa trọng tâm Rank Math"
          />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="preview-slug" className="text-xs font-medium">
            URL Slug (evergreen)
          </Label>
          <Input
            id="preview-slug"
            value={slug}
            disabled={isBusy}
            onChange={(event) => onSlugChange(event.target.value)}
            placeholder="vi-du-ten-san-pham"
            className="font-mono text-xs"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor="preview-seo-title" className="text-xs font-medium">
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
            id="preview-seo-title"
            value={seoTitle}
            disabled={isBusy}
            onChange={(event) => onSeoTitleChange(event.target.value)}
            placeholder="Tiêu đề SEO hiển thị trên Google (45–60 ký tự)"
          />
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor="preview-secondary-keywords" className="text-xs font-medium">
              Từ khóa phụ
            </Label>
            <span className="text-[11px] text-muted-foreground">Phân cách bằng dấu phẩy</span>
          </div>
          <Input
            id="preview-secondary-keywords"
            value={secondaryKeywordsText}
            disabled={isBusy}
            onChange={(event) => onSecondaryKeywordsChange(event.target.value)}
            placeholder="từ khóa phụ 1, từ khóa phụ 2"
          />
        </div>
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <Label htmlFor="preview-meta-desc" className="text-xs font-medium">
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
          id="preview-meta-desc"
          rows={2}
          value={metaDescription}
          disabled={isBusy}
          onChange={(event) => onMetaDescriptionChange(event.target.value)}
          placeholder="Mô tả ngắn hấp dẫn 130–155 ký tự, không chứa ký tự &"
        />
      </div>
    </section>
  )
}
