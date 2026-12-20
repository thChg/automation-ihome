import { Image as ImageIcon, Star } from 'lucide-react'
import type { ProductDraftDetail, ProductSourceImage } from '../../../api'
import { Badge, Input, Switch } from '../../../components/ui'

export interface ProductPreviewImagesSectionProps {
  draft: ProductDraftDetail
  productName: string
  selectedImages: ProductSourceImage[]
  uploadedMediaByUrl: Map<string, number>
  insertInlineImages: boolean
  isBusy: boolean
  onInsertInlineImagesChange: (checked: boolean) => void
  onUpdateImageAlt: (index: number, nextAlt: string) => void
}

export function ProductPreviewImagesSection({
  draft,
  productName,
  selectedImages,
  uploadedMediaByUrl,
  insertInlineImages,
  isBusy,
  onInsertInlineImagesChange,
  onUpdateImageAlt,
}: ProductPreviewImagesSectionProps) {
  return (
    <section className="space-y-3" aria-label="Hình ảnh sản phẩm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          <ImageIcon className="h-3.5 w-3.5" />
          Hình ảnh sản phẩm ({selectedImages.length})
        </h3>
        <label className="inline-flex items-center gap-2 text-xs text-foreground cursor-pointer">
          <Switch
            checked={insertInlineImages}
            disabled={isBusy}
            onCheckedChange={onInsertInlineImagesChange}
          />
          <span>Tự động chèn ảnh xen kẽ các mục H2/H3 khi đăng</span>
        </label>
      </div>

      {selectedImages.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border bg-muted/20 px-3 py-2.5 text-xs text-muted-foreground">
          Bản nháp chưa có ảnh đính kèm.
        </p>
      ) : (
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4">
          {selectedImages.map((img, idx) => {
            const previewSrc = img.wpMediaUrl || img.base64Data || img.sourceUrl || ''
            const wpMediaId =
              img.wpMediaId ??
              (img.sourceUrl ? uploadedMediaByUrl.get(img.sourceUrl) : undefined)
            const isFeatured =
              Boolean(img.isFeatured) ||
              (draft.featuredImage?.sourceUrl != null &&
                img.sourceUrl === draft.featuredImage.sourceUrl)

            return (
              <div
                key={img.id || `${img.sourceUrl || 'img'}-${idx}`}
                className="overflow-hidden rounded-lg border border-border bg-card"
              >
                <div className="relative aspect-square bg-muted/40">
                  {previewSrc ? (
                    <img
                      src={previewSrc}
                      alt={img.altText || productName || draft.name}
                      className="h-full w-full object-cover"
                      loading="lazy"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-muted-foreground">
                      <ImageIcon className="h-6 w-6" />
                    </div>
                  )}
                  <div className="absolute top-1.5 left-1.5 flex flex-wrap gap-1">
                    {isFeatured && (
                      <Badge variant="default" className="gap-0.5 px-1.5 py-0 text-[10px]">
                        <Star className="h-2.5 w-2.5 fill-current" />
                        Ảnh đại diện
                      </Badge>
                    )}
                    {wpMediaId != null && (
                      <Badge variant="success" className="px-1.5 py-0 text-[10px]">
                        WP #{wpMediaId}
                      </Badge>
                    )}
                  </div>
                </div>
                <div className="border-t border-border p-1.5">
                  <Input
                    value={img.altText ?? ''}
                    disabled={isBusy}
                    maxLength={125}
                    aria-label={`Thẻ ALT ảnh ${idx + 1}`}
                    onChange={(event) => onUpdateImageAlt(idx, event.target.value)}
                    placeholder={`ALT tiếng Việt riêng cho ảnh ${idx + 1}`}
                    className="h-7 px-2 text-[11px]"
                  />
                </div>
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}
