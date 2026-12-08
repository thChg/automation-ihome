import { ScrollText } from 'lucide-react'
import type { SeoTaskLog, SeoUrlTask } from '../../api'
import {
  Badge,
  EmptyState,
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  Skeleton,
} from '../../components/ui'
import { formatDateVi } from '../../lib/utils'

interface SeoTaskLogsSheetProps {
  task: SeoUrlTask | null
  logs: SeoTaskLog[]
  loading: boolean
  onClose: () => void
}

export function SeoTaskLogsSheet({ task, logs, loading, onClose }: SeoTaskLogsSheetProps) {
  return (
    <Sheet
      open={Boolean(task)}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <SheetContent>
        <SheetHeader>
          <SheetTitle>Nhật ký xử lý Task #{task?.id}</SheetTitle>
          <SheetDescription className="break-all font-mono">{task?.url}</SheetDescription>
        </SheetHeader>
        <SheetBody>
          {loading ? (
            <div className="space-y-3">
              {[1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-14 w-full" />
              ))}
            </div>
          ) : logs.length === 0 ? (
            <EmptyState icon={<ScrollText className="h-5 w-5" />} title="Chưa có log cho URL này" />
          ) : (
            <div className="space-y-3">
              {logs.map((log) => (
                <div key={log.id} className="rounded-lg border border-border bg-muted/20 p-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <Badge
                        variant={
                          log.level === 'ERROR' ? 'destructive' : log.level === 'WARN' ? 'warning' : 'info'
                        }
                      >
                        {log.level}
                      </Badge>
                      <code className="font-mono text-[11px] text-foreground">{log.stepName}</code>
                    </div>
                    <span className="text-[11px] text-muted-foreground tabular-nums">
                      {formatDateVi(log.createdAt, true)}
                    </span>
                  </div>
                  <p className="mt-2 leading-relaxed text-foreground">{log.message}</p>
                </div>
              ))}
            </div>
          )}
        </SheetBody>
      </SheetContent>
    </Sheet>
  )
}
