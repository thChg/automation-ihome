import { Code2, Eye } from 'lucide-react'
import { Label, Tabs, TabsContent, TabsList, TabsTrigger, Textarea } from '../../../components/ui'
import { cn, formatNumber } from '../../../lib/utils'

export interface ProductHtmlContentSectionProps {
  productName: string
  shortDescTab: 'preview' | 'html'
  descTab: 'preview' | 'html'
  shortDescriptionHtml: string
  descriptionHtml: string
  sanitizedShortDescHtml: string
  sanitizedDescHtml: string
  descWordCount: number
  isBusy: boolean
  onShortDescTabChange: (tab: 'preview' | 'html') => void
  onDescTabChange: (tab: 'preview' | 'html') => void
  onShortDescriptionChange: (html: string) => void
  onDescriptionChange: (html: string) => void
}

export function ProductHtmlContentSection({
  productName,
  shortDescTab,
  descTab,
  shortDescriptionHtml,
  descriptionHtml,
  sanitizedShortDescHtml,
  sanitizedDescHtml,
  descWordCount,
  isBusy,
  onShortDescTabChange,
  onDescTabChange,
  onShortDescriptionChange,
  onDescriptionChange,
}: ProductHtmlContentSectionProps) {
  return (
    <>
      {/* Short Description */}
      <section className="space-y-2" aria-label="Mô tả ngắn sản phẩm">
        <Tabs
          value={shortDescTab}
          onValueChange={(next) => onShortDescTabChange(next as 'preview' | 'html')}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Mô tả ngắn (Short Description)
            </Label>
            <TabsList>
              <TabsTrigger value="preview" className="gap-1.5 text-xs">
                <Eye className="h-3.5 w-3.5" />
                Xem trước
              </TabsTrigger>
              <TabsTrigger value="html" className="gap-1.5 text-xs">
                <Code2 className="h-3.5 w-3.5" />
                Chỉnh sửa HTML
              </TabsTrigger>
            </TabsList>
          </div>

          <TabsContent value="preview" className="mt-2">
            <div className="rounded-lg border border-border bg-background/60 p-4">
              {sanitizedShortDescHtml.trim() ? (
                <div
                  className={cn(
                    'text-sm leading-relaxed text-foreground/95',
                    '[&_p]:my-1.5',
                    '[&_ul]:my-2 [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:space-y-1',
                    '[&_ol]:my-2 [&_ol]:list-decimal [&_ol]:pl-5 [&_ol]:space-y-1',
                    '[&_li]:leading-relaxed',
                    '[&_strong]:font-semibold',
                  )}
                  dangerouslySetInnerHTML={{ __html: sanitizedShortDescHtml }}
                />
              ) : (
                <p className="text-xs text-muted-foreground">Chưa có mô tả ngắn.</p>
              )}
            </div>
          </TabsContent>

          <TabsContent value="html" className="mt-2">
            <Textarea
              value={shortDescriptionHtml}
              disabled={isBusy}
              onChange={(event) => onShortDescriptionChange(event.target.value)}
              rows={5}
              aria-label="HTML mô tả ngắn sản phẩm"
              className="font-mono text-xs leading-relaxed"
              placeholder="<ul><li>Điểm nổi bật 1</li><li>Điểm nổi bật 2</li></ul>"
            />
          </TabsContent>
        </Tabs>
      </section>

      {/* Full Description Tabs */}
      <section className="space-y-2" aria-label="Mô tả chi tiết sản phẩm">
        <Tabs
          value={descTab}
          onValueChange={(next) => onDescTabChange(next as 'preview' | 'html')}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Mô tả chi tiết sản phẩm
              </Label>
              <span className="font-mono text-[11px] text-muted-foreground">
                ~{formatNumber(descWordCount)} từ · {formatNumber(descriptionHtml.length)} ký tự
                HTML
              </span>
            </div>
            <TabsList>
              <TabsTrigger value="preview" className="gap-1.5 text-xs">
                <Eye className="h-3.5 w-3.5" />
                Xem trước
              </TabsTrigger>
              <TabsTrigger value="html" className="gap-1.5 text-xs">
                <Code2 className="h-3.5 w-3.5" />
                Chỉnh sửa HTML
              </TabsTrigger>
            </TabsList>
          </div>

          <TabsContent value="preview" className="mt-2">
            <div className="rounded-lg border border-border bg-background/60 p-5 sm:p-6">
              {productName.trim() && (
                <h1 className="mb-4 border-b border-border pb-3 text-xl font-bold leading-tight text-foreground sm:text-2xl">
                  {productName.trim()}
                </h1>
              )}

              {sanitizedDescHtml.trim() ? (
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
                  dangerouslySetInnerHTML={{ __html: sanitizedDescHtml }}
                />
              ) : (
                <p className="text-sm text-muted-foreground">
                  Chưa có nội dung mô tả chi tiết để xem trước.
                </p>
              )}
            </div>
          </TabsContent>

          <TabsContent value="html" className="mt-2">
            <Textarea
              value={descriptionHtml}
              disabled={isBusy}
              onChange={(event) => onDescriptionChange(event.target.value)}
              rows={18}
              aria-label="Nội dung HTML mô tả chi tiết sản phẩm"
              className="min-h-[380px] font-mono text-xs leading-relaxed"
              placeholder="<h2>Tổng quan sản phẩm</h2><p>Nội dung mô tả chi tiết...</p>"
            />
          </TabsContent>
        </Tabs>
      </section>
    </>
  )
}
