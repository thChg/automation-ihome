import { Bell, CheckCheck, ExternalLink } from 'lucide-react'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import type { SystemNotification } from '../api'
import { cn, extractApiError, formatDateVi } from '../lib/utils'
import {
  Badge,
  Button,
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from './ui'
import { useNotifications } from './useNotifications'

interface NotificationBellProps {
  compact?: boolean
}

export function NotificationBell({ compact = false }: NotificationBellProps) {
  const navigate = useNavigate()
  const { items, unreadCount, loading, refresh, markRead, markAllRead } = useNotifications()
  const [open, setOpen] = useState(false)
  const [busyAll, setBusyAll] = useState(false)

  function handleOpen() {
    setOpen(true)
    void refresh()
  }

  async function handleClickItem(item: SystemNotification) {
    if (!item.isRead) {
      try {
        await markRead(item.id)
      } catch (err) {
        toast.error(extractApiError(err, 'Không thể đánh dấu đã đọc thông báo.'))
      }
    }
    if (item.actionUrl) {
      setOpen(false)
      navigate(item.actionUrl)
    }
  }

  async function handleMarkAll() {
    setBusyAll(true)
    try {
      await markAllRead()
      toast.success('Đã đánh dấu tất cả thông báo là đã đọc.')
    } catch (err) {
      toast.error(extractApiError(err, 'Không thể cập nhật trạng thái thông báo.'))
    } finally {
      setBusyAll(false)
    }
  }

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size={compact ? 'icon' : 'sm'}
        className={cn(
          'relative text-muted-foreground hover:text-foreground',
          !compact && 'w-full justify-start',
        )}
        onClick={handleOpen}
        aria-label="Thông báo hệ thống"
        title="Thông báo hệ thống"
      >
        <Bell className="h-4 w-4 shrink-0" />
        {!compact && <span className="truncate">Thông báo</span>}
        {unreadCount > 0 && (
          <span
            className={cn(
              'inline-flex min-w-[18px] items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-bold text-destructive-foreground',
              compact ? 'absolute right-0.5 top-0.5 h-4' : 'ml-auto h-[18px]',
            )}
          >
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </Button>

      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent>
          <SheetHeader>
            <div className="flex items-center justify-between gap-2 pr-6">
              <SheetTitle>Thông báo hệ thống</SheetTitle>
              {unreadCount > 0 && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  loading={busyAll}
                  onClick={() => void handleMarkAll()}
                  className="h-7 px-2 text-xs"
                >
                  <CheckCheck className="h-3.5 w-3.5" />
                  Đọc tất cả
                </Button>
              )}
            </div>
            <SheetDescription>
              Cảnh báo chênh lệch giá đối thủ từ các đợt quét định kỳ và cập nhật hệ thống.
            </SheetDescription>
          </SheetHeader>

          <SheetBody>
            {loading ? (
              <p className="py-8 text-center text-xs text-muted-foreground">Đang tải thông báo…</p>
            ) : items.length === 0 ? (
              <p className="py-8 text-center text-xs text-muted-foreground">
                Chưa có thông báo nào.
              </p>
            ) : (
              <div className="space-y-2">
                {items.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => void handleClickItem(item)}
                    className={cn(
                      'w-full rounded-lg border p-3 text-left transition-colors cursor-pointer hover:bg-muted/60',
                      item.isRead
                        ? 'border-border bg-card opacity-75'
                        : 'border-primary/40 bg-primary/5',
                    )}
                  >
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <Badge
                        variant={
                          item.severity === 'CRITICAL'
                            ? 'destructive'
                            : item.severity === 'WARNING'
                              ? 'warning'
                              : 'secondary'
                        }
                        className="text-[10px]"
                      >
                        {item.severity === 'CRITICAL'
                          ? 'Lệch lớn'
                          : item.severity === 'WARNING'
                            ? 'Cảnh báo'
                            : 'Thông tin'}
                      </Badge>
                      <span className="text-[10px] text-muted-foreground">
                        {formatDateVi(item.createdAt)}
                      </span>
                    </div>
                    <p className="text-xs font-semibold text-foreground">{item.title}</p>
                    <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                      {item.message}
                    </p>
                    {item.actionUrl && (
                      <span className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-medium text-primary">
                        Xem chi tiết
                        <ExternalLink className="h-3 w-3" />
                      </span>
                    )}
                  </button>
                ))}
              </div>
            )}
          </SheetBody>
        </SheetContent>
      </Sheet>
    </>
  )
}
