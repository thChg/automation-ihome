import { Code2, Eye } from 'lucide-react'
import { Tabs, TabsContent, TabsList, TabsTrigger, Textarea } from '../../../components/ui'
import { cn, formatNumber } from '../../../lib/utils'

export interface WriterContentEditorSectionProps {
  contentTab: 'preview' | 'html'
  h1: string
  renderedHtml: string
  sanitizedPreviewHtml: string
  wordCount: number
  isBusy: boolean
  onContentTabChange: (tab: 'preview' | 'html') => void
  onRenderedHtmlChange: (html: string) => void
}

export function WriterContentEditorSection({
  contentTab,
  h1,
  renderedHtml,
  sanitizedPreviewHtml,
  wordCount,
  isBusy,
  onContentTabChange,
  onRenderedHtmlChange,
}: WriterContentEditorSectionProps) {
  return (
    <section className="space-y-2" aria-label="Nội dung bài viết">
      <Tabs
        value={contentTab}
        onValueChange={(next) => onContentTabChange(next as 'preview' | 'html')}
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
                  '[&_figure]:my-4 [&_figure]:space-y-1.5',
                  '[&_img]:max-w-full [&_img]:h-auto [&_img]:rounded-lg [&_img]:border [&_img]:border-border',
                  '[&_figcaption]:text-center [&_figcaption]:text-xs [&_figcaption]:italic [&_figcaption]:text-muted-foreground',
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
            onChange={(event) => onRenderedHtmlChange(event.target.value)}
            rows={20}
            aria-label="Nội dung HTML bài viết"
            className="min-h-[420px] font-mono text-xs leading-relaxed"
            placeholder="<h2>Tiêu đề mục</h2><p>Nội dung bài viết...</p>"
          />
        </TabsContent>
      </Tabs>
    </section>
  )
}
