import { AlertTriangle, CheckCircle2, ExternalLink, ShieldAlert, Sparkles } from 'lucide-react'
import { useState } from 'react'
import type { SeoUrlTask } from '../../api'
import {
  Badge,
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  Switch,
  Textarea,
} from '../../components/ui'
import { cn } from '../../lib/utils'

interface SeoDiffModalProps {
  task: SeoUrlTask
  busy: boolean
  error: string
  onClose: () => void
  onApprove: (overrides: {
    seoTitle: string
    seoDescription: string
    applyFaq: boolean
    replaceExistingFaq: boolean
    faqHtml: string
  }) => void
  onReject: () => void
}

export function SeoDiffModal({ task, busy, error, onClose, onApprove, onReject }: SeoDiffModalProps) {
  const before = task.beforeJson
  const proposal = task.proposalJson
  const isProduct = task.postType === 'product' || before?.postType === 'product'
  const hasFlatsome = Boolean(before?.hasFlatsomeShortcodes)
  const hasExistingFaq = Boolean(task.hasExistingFaq || before?.hasExistingFaq)

  const [seoTitle, setSeoTitle] = useState(proposal?.new_rank_math_title || '')
  const [seoDescription, setSeoDescription] = useState(proposal?.new_rank_math_description || '')
  const [faqHtml, setFaqHtml] = useState(proposal?.suggested_faq_html || '')
  const [faqMode, setFaqMode] = useState<'none' | 'append' | 'replace'>(
    !isProduct && !hasFlatsome && Boolean(proposal?.suggested_faq_html) && !hasExistingFaq ? 'append' : 'none',
  )

  const titleHasAmp = seoTitle.includes('&')
  const descHasAmp = seoDescription.includes('&')
  const titleValid = seoTitle.length >= 35 && seoTitle.length <= 60 && !titleHasAmp
  const descValid = seoDescription.length >= 120 && seoDescription.length <= 155 && !descHasAmp
  const canEditFaq = !isProduct && !hasFlatsome && Boolean(faqHtml.trim())

  const wpOrigin = (() => {
    try {
      return new URL(task.url).origin
    } catch {
      return 'https://ihomestore.vn'
    }
  })()
  const wpAdminEditUrl = task.wpPostId ? `${wpOrigin}/wp-admin/post.php?post=${task.wpPostId}&action=edit` : null

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent className="max-w-4xl">
        <DialogHeader>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="default">{task.issueType}</Badge>
            <Badge variant="secondary">{task.postType || 'unknown'}</Badge>
            {task.confidenceScore !== null && (
              <Badge variant={task.confidenceScore >= 80 ? 'success' : 'warning'}>
                Tự tin {task.confidenceScore}%
              </Badge>
            )}
          </div>
          <DialogTitle className="mt-1 break-all font-mono text-sm">{task.url}</DialogTitle>
          <DialogDescription>So sánh Trước / Sau và điều chỉnh trước khi áp dụng lên WordPress</DialogDescription>
        </DialogHeader>

        <DialogBody className="space-y-5">
          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300"
            >
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {task.guardrailIssues.length > 0 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
              <div className="flex items-center gap-1.5 font-semibold">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>Cảnh báo Guardrail ({task.guardrailIssues.length})</span>
              </div>
              <ul className="mt-2 list-disc space-y-1 pl-5">
                {task.guardrailIssues.map((issue) => (
                  <li key={issue}>{issue}</li>
                ))}
              </ul>
            </div>
          )}

          {proposal?.reason && (
            <div className="flex items-start gap-2.5 rounded-lg border border-border bg-muted/30 p-3.5 text-xs leading-relaxed">
              <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
              <div>
                <span className="font-semibold text-foreground">Phân tích AI: </span>
                <span className="text-muted-foreground">{proposal.reason}</span>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {/* Before column */}
            <div className="space-y-3.5 rounded-xl border border-border bg-muted/20 p-4">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Trước tối ưu (WordPress hiện tại)
              </h3>
              <div className="space-y-1">
                <Label className="text-muted-foreground">Post Title (H1 — giữ nguyên)</Label>
                <p className="rounded-md bg-card px-3 py-2 text-xs text-foreground border border-border">
                  {before?.title || '—'}
                </p>
              </div>
              <div className="space-y-1">
                <Label className="text-muted-foreground">Primary Focus Keyword</Label>
                <p className="rounded-md bg-card px-3 py-2 font-mono text-xs text-foreground border border-border">
                  {before?.rankMath?.focusKeyword || '(Chưa thiết lập)'}
                </p>
              </div>
              <div className="space-y-1">
                <Label className="text-muted-foreground">Rank Math SEO Title</Label>
                <p className="rounded-md bg-card px-3 py-2 text-xs text-foreground border border-border">
                  {before?.rankMath?.seoTitle || '(Dùng mặc định)'}
                </p>
              </div>
              <div className="space-y-1">
                <Label className="text-muted-foreground">Rank Math Meta Description</Label>
                <p className="rounded-md bg-card px-3 py-2 text-xs leading-relaxed text-foreground border border-border">
                  {before?.rankMath?.description || '(Chưa thiết lập)'}
                </p>
              </div>
            </div>

            {/* After column */}
            <div className="space-y-3.5 rounded-xl border border-primary/35 bg-card p-4">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-primary">
                Sau tối ưu (Chỉnh sửa trước khi áp dụng)
              </h3>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="diff-seo-title">SEO Title mới</Label>
                  <span className={cn('text-xs font-medium tabular-nums', titleValid ? 'text-primary' : 'text-destructive')}>
                    {seoTitle.length}/60{titleHasAmp ? ' · Cấm &' : ''}
                  </span>
                </div>
                <Input
                  id="diff-seo-title"
                  disabled={task.status === 'APPLIED'}
                  value={seoTitle}
                  onChange={(e) => setSeoTitle(e.target.value)}
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="diff-seo-desc">Meta Description mới</Label>
                  <span className={cn('text-xs font-medium tabular-nums', descValid ? 'text-primary' : 'text-destructive')}>
                    {seoDescription.length}/155{descHasAmp ? ' · CẤM dấu &' : ''}
                  </span>
                </div>
                <Textarea
                  id="diff-seo-desc"
                  rows={3}
                  disabled={task.status === 'APPLIED'}
                  value={seoDescription}
                  onChange={(e) => setSeoDescription(e.target.value)}
                />
              </div>

              {isProduct && (
                <p className="rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-300">
                  Sản phẩm WooCommerce được khóa chỉ sửa Rank Math Meta nhằm bảo vệ trang bán hàng.
                </p>
              )}

              {!isProduct && hasFlatsome && (
                <p className="rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-300">
                  Bài viết sử dụng Flatsome UX Builder — khóa chỉ sửa Rank Math Meta.
                </p>
              )}

              {!isProduct && !hasFlatsome && (
                <div className="space-y-3 border-t border-border pt-3">
                  {hasExistingFaq ? (
                    <div className="space-y-2">
                      <Label>Bài đã có mục FAQ — chọn cách xử lý</Label>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <button
                          type="button"
                          aria-pressed={faqMode === 'none'}
                          disabled={task.status === 'APPLIED'}
                          onClick={() => setFaqMode('none')}
                          className={cn(
                            'rounded-lg border px-3 py-2 text-left text-xs transition-colors cursor-pointer disabled:opacity-50',
                            faqMode === 'none'
                              ? 'border-primary bg-primary/10 font-medium text-foreground'
                              : 'border-border bg-muted/30 text-muted-foreground hover:bg-muted',
                          )}
                        >
                          Chỉ cập nhật Meta (giữ FAQ cũ)
                        </button>
                        <button
                          type="button"
                          aria-pressed={faqMode === 'replace'}
                          disabled={!canEditFaq || task.status === 'APPLIED'}
                          onClick={() => setFaqMode('replace')}
                          className={cn(
                            'rounded-lg border px-3 py-2 text-left text-xs transition-colors cursor-pointer disabled:opacity-50',
                            faqMode === 'replace'
                              ? 'border-primary bg-primary/10 font-medium text-foreground'
                              : 'border-border bg-muted/30 text-muted-foreground hover:bg-muted',
                          )}
                        >
                          Thay thế mục FAQ hiện có
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <p className="text-xs font-medium text-foreground">Chèn khối FAQ vào cuối bài viết</p>
                        <p className="text-[11px] text-muted-foreground">Bọc marker để hỗ trợ 1-Click Rollback nguyên vẹn</p>
                      </div>
                      <Switch
                        checked={canEditFaq && faqMode === 'append'}
                        disabled={!canEditFaq || task.status === 'APPLIED'}
                        onCheckedChange={(checked) => setFaqMode(checked ? 'append' : 'none')}
                      />
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <Label htmlFor="diff-faq-html">FAQ HTML đề xuất</Label>
                    <Textarea
                      id="diff-faq-html"
                      rows={4}
                      disabled={task.status === 'APPLIED'}
                      className="font-mono text-xs"
                      placeholder="<h2>Câu hỏi thường gặp</h2>..."
                      value={faqHtml}
                      onChange={(e) => setFaqHtml(e.target.value)}
                    />
                  </div>
                </div>
              )}
            </div>
          </div>

          {proposal && proposal.content_recommendations.length > 0 && (
            <div className="rounded-xl border border-border bg-muted/20 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold text-foreground">
                  Gợi ý chỉnh sửa nội dung thủ công (chỉ tham khảo — không tự ghi đè thân bài)
                </p>
                {wpAdminEditUrl && (
                  <a
                    href={wpAdminEditUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                  >
                    Mở trong wp-admin
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                )}
              </div>
              <ul className="mt-2.5 list-disc space-y-1 pl-5 text-xs text-muted-foreground">
                {proposal.content_recommendations.map((rec) => (
                  <li key={rec}>{rec}</li>
                ))}
              </ul>
            </div>
          )}

          {task.topQueriesJson.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs font-semibold text-foreground">Top từ khóa Google Search Console (28 ngày)</p>
              <div className="flex flex-wrap gap-1.5">
                {task.topQueriesJson.slice(0, 10).map((q) => (
                  <Badge key={q.query} variant="outline" className="font-normal">
                    {q.query} · {q.clicks} clicks · #{q.position.toFixed(1)}
                  </Badge>
                ))}
              </div>
            </div>
          )}
        </DialogBody>

        <DialogFooter className="justify-between">
          <Button variant="outline" disabled={busy} onClick={onClose}>
            Đóng
          </Button>
          {task.status !== 'APPLIED' && (
            <div className="flex items-center gap-2">
              <Button variant="destructive-outline" disabled={busy} onClick={onReject}>
                Từ chối (Skip)
              </Button>
              <Button
                loading={busy}
                onClick={() =>
                  onApprove({
                    seoTitle,
                    seoDescription,
                    applyFaq: canEditFaq && faqMode !== 'none',
                    replaceExistingFaq: faqMode === 'replace',
                    faqHtml,
                  })
                }
              >
                <CheckCircle2 className="h-4 w-4" />
                Approve &amp; Apply lên WordPress
              </Button>
            </div>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
