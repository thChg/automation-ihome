import type { ChangeEvent, RefObject } from 'react'
import { Image as ImageIcon, Plus, Star, Trash2, Upload } from 'lucide-react'
import { Badge, Button, Input, Label, Switch } from '../../../components/ui'
import { cn } from '../../../lib/utils'
import type { LocalProductImage } from './create-helpers'

export interface ProductCreateImagesSectionProps {
  images: LocalProductImage[]
  selectedImageCount: number
  newImageUrl: string
  insertInlineImages: boolean
  creating: boolean
  fileInputRef: RefObject<HTMLInputElement | null>
  onNewImageUrlChange: (value: string) => void
  onAddImageUrl: () => void
  onUploadImageFiles: (event: ChangeEvent<HTMLInputElement>) => void
  onSetFeaturedImage: (imageId: string) => void
  onToggleGalleryImage: (imageId: string) => void
  onUpdateImageAlt: (imageId: string, nextAlt: string) => void
  onRemoveImage: (imageId: string) => void
  onInsertInlineImagesChange: (checked: boolean) => void
}

export function ProductCreateImagesSection({
  images,
  selectedImageCount,
  newImageUrl,
  insertInlineImages,
  creating,
  fileInputRef,
  onNewImageUrlChange,
  onAddImageUrl,
  onUploadImageFiles,
  onSetFeaturedImage,
  onToggleGalleryImage,
  onUpdateImageAlt,
  onRemoveImage,
  onInsertInlineImagesChange,
}: ProductCreateImagesSectionProps) {
  return (
    <section className="space-y-3 rounded-lg border border-border bg-card p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-foreground">
            Bước 4 · Hình ảnh sản phẩm SEO
          </h3>
          <Badge variant="secondary" className="text-[10px]">
            Đã chọn {selectedImageCount}/{images.length}
          </Badge>
        </div>
        <div>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={onUploadImageFiles}
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={creating}
            onClick={() => fileInputRef.current?.click()}
            className="h-7 px-2.5 text-[11px]"
          >
            <Upload className="h-3 w-3" />
            Tải ảnh từ máy (≤ 5MB)
          </Button>
        </div>
      </div>

      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          value={newImageUrl}
          disabled={creating}
          onChange={(event) => onNewImageUrlChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              onAddImageUrl()
            }
          }}
          placeholder="Dán URL hình ảnh (https://...)"
          className="h-8 flex-1 font-mono text-xs"
        />
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={creating || !newImageUrl.trim()}
          onClick={onAddImageUrl}
          className="h-8 shrink-0 text-xs"
        >
          <Plus className="h-3.5 w-3.5" />
          Thêm ảnh URL
        </Button>
      </div>

      {images.length === 0 ? (
        <div className="flex items-center gap-2 rounded-md border border-dashed border-border bg-muted/20 px-3 py-3 text-xs text-muted-foreground">
          <ImageIcon className="h-4 w-4 shrink-0" />
          <span>
            Chưa có ảnh sản phẩm. Lấy từ URL hãng, thêm URL ảnh hoặc tải trực tiếp từ máy.
          </span>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {images.map((img) => {
            const isChosen = img.isFeatured || img.inGallery
            return (
              <div
                key={img.id}
                className={cn(
                  'flex flex-col gap-2 rounded-lg border p-2 transition-colors',
                  img.isFeatured
                    ? 'border-primary bg-primary/5'
                    : img.inGallery
                      ? 'border-primary/40 bg-card'
                      : 'border-border bg-muted/20 opacity-75',
                )}
              >
                <div className="flex items-start gap-2.5">
                  <img
                    src={img.previewUrl}
                    alt={img.altText || 'Ảnh sản phẩm'}
                    className="h-16 w-16 shrink-0 rounded-md border border-border bg-background object-cover"
                    loading="lazy"
                  />
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex items-center justify-between gap-1">
                      <button
                        type="button"
                        disabled={creating}
                        onClick={() => onSetFeaturedImage(img.id)}
                        className={cn(
                          'inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium transition-colors cursor-pointer',
                          img.isFeatured
                            ? 'bg-primary text-primary-foreground'
                            : 'bg-muted text-muted-foreground hover:text-foreground',
                        )}
                      >
                        <Star className="h-3 w-3" />
                        Ảnh đại diện
                      </button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        disabled={creating}
                        aria-label="Xóa ảnh"
                        onClick={() => onRemoveImage(img.id)}
                        className="h-6 w-6 text-muted-foreground hover:text-destructive"
                      >
                        <Trash2 className="h-3 w-3" />
                      </Button>
                    </div>

                    <label className="inline-flex items-center gap-1.5 text-[11px] text-foreground cursor-pointer">
                      <input
                        type="checkbox"
                        checked={img.inGallery}
                        disabled={creating}
                        onChange={() => onToggleGalleryImage(img.id)}
                        className="h-3.5 w-3.5 accent-primary cursor-pointer"
                      />
                      <span>Đưa vào Gallery</span>
                    </label>
                  </div>
                </div>

                {isChosen && (
                  <Input
                    value={img.altText}
                    disabled={creating}
                    onChange={(event) => onUpdateImageAlt(img.id, event.target.value)}
                    placeholder="Thẻ ALT tiếng Việt chuẩn SEO..."
                    className="h-7 text-[11px]"
                  />
                )}
              </div>
            )
          })}
        </div>
      )}

      <div className="flex items-center justify-between gap-3 rounded-md border border-border/70 bg-muted/25 px-3 py-2">
        <div className="space-y-0.5">
          <Label htmlFor="product-inline-images-switch" className="text-xs font-medium">
            Tự động chèn ảnh vào giữa các mục H2 khi đăng
          </Label>
          <p className="text-[11px] text-muted-foreground">
            Hệ thống sẽ tải ảnh lên WordPress Media và xen kẽ vào mô tả chi tiết chuẩn SEO.
          </p>
        </div>
        <Switch
          id="product-inline-images-switch"
          checked={insertInlineImages}
          disabled={creating}
          onCheckedChange={onInsertInlineImagesChange}
        />
      </div>
    </section>
  )
}
