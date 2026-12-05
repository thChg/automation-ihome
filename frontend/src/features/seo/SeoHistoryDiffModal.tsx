import type { SeoHistoryItem } from '../../api'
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
  Label,
} from '../../components/ui'
import { formatDateVi, formatNumber } from '../../lib/utils'

interface SeoHistoryDiffModalProps {
  item: SeoHistoryItem
  onClose: () => void
}

export function SeoHistoryDiffModal({ item, onClose }: SeoHistoryDiffModalProps) {
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary">{item.postType}</Badge>
            <Badge variant="default">{item.actionScope}</Badge>
            {item.isRolledBack ? (
              <Badge variant="outline">Đã Rollback</Badge>
            ) : item.impactStatus ? (
              <Badge
                variant={
                  item.impactStatus === 'IMPROVED'
                    ? 'success'
                    : item.impactStatus === 'DECLINED'
                      ? 'destructive'
                      : 'secondary'
                }
              >
                {item.impactStatus}
              </Badge>
            ) : null}
          </div>
          <DialogTitle className="mt-1 break-all font-mono text-sm">{item.url}</DialogTitle>
          <DialogDescription>
            Áp dụng lúc {formatDateVi(item.appliedAt, true)} bởi {item.appliedBy}
          </DialogDescription>
        </DialogHeader>

        <DialogBody className="space-y-4">
          {item.aiReasoning && (
            <p className="rounded-lg border border-border bg-muted/30 p-3 text-xs leading-relaxed text-muted-foreground">
              <strong className="text-foreground">Lý do AI: </strong>
              {item.aiReasoning}
            </p>
          )}

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="space-y-3 rounded-xl border border-border bg-muted/20 p-4">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Trước áp dụng</h3>
              <div className="space-y-1">
                <Label className="text-muted-foreground">SEO Title</Label>
                <p className="rounded-md border border-border bg-card px-3 py-2 text-xs">
                  {item.beforeJson?.rankMath?.seoTitle || '(Dùng mặc định)'}
                </p>
              </div>
              <div className="space-y-1">
                <Label className="text-muted-foreground">Meta Description</Label>
                <p className="rounded-md border border-border bg-card px-3 py-2 text-xs leading-relaxed">
                  {item.beforeJson?.rankMath?.description || '(Chưa thiết lập)'}
                </p>
              </div>
            </div>

            <div className="space-y-3 rounded-xl border border-primary/35 bg-card p-4">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-primary">Sau áp dụng</h3>
              <div className="space-y-1">
                <Label className="text-muted-foreground">SEO Title mới</Label>
                <p className="rounded-md border border-border bg-muted/20 px-3 py-2 text-xs font-medium">
                  {item.afterJson?.rankMath?.seoTitle || '—'}
                </p>
              </div>
              <div className="space-y-1">
                <Label className="text-muted-foreground">Meta Description mới</Label>
                <p className="rounded-md border border-border bg-muted/20 px-3 py-2 text-xs leading-relaxed">
                  {item.afterJson?.rankMath?.description || '—'}
                </p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 rounded-xl border border-border bg-muted/20 p-4 text-xs sm:grid-cols-4">
            <div>
              <p className="text-muted-foreground">Clicks (Baseline → 28d)</p>
              <p className="mt-1 font-semibold tabular-nums text-foreground">
                {formatNumber(item.baselineClicks)} → {item.post28dClicks !== null ? formatNumber(item.post28dClicks) : '…'}
              </p>
            </div>
            <div>
              <p className="text-muted-foreground">Impressions</p>
              <p className="mt-1 font-semibold tabular-nums text-foreground">
                {formatNumber(item.baselineImpressions)} → {item.post28dImpressions !== null ? formatNumber(item.post28dImpressions) : '…'}
              </p>
            </div>
            <div>
              <p className="text-muted-foreground">CTR</p>
              <p className="mt-1 font-semibold tabular-nums text-foreground">
                {(item.baselineCtr * 100).toFixed(2)}% → {item.post28dCtr !== null ? `${(item.post28dCtr * 100).toFixed(2)}%` : '…'}
              </p>
            </div>
            <div>
              <p className="text-muted-foreground">Vị trí TB</p>
              <p className="mt-1 font-semibold tabular-nums text-foreground">
                {item.baselinePosition.toFixed(1)} → {item.post28dPosition !== null ? item.post28dPosition.toFixed(1) : '…'}
              </p>
            </div>
          </div>
        </DialogBody>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Đóng</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
