import { RefreshCw, Send } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { automationApi } from '../../../api'
import {
  Button,
  Input,
  Label,
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  Textarea,
} from '../../../components/ui'
import { extractApiError } from '../../../lib/utils'

interface ZaloIntegrationSheetProps {
  open: boolean
  onClose: () => void
  zalo: { oaId: string; groupId: string; message: string }
  setZalo: (next: { oaId: string; groupId: string; message: string }) => void
  onSaved: () => Promise<void>
}

export function ZaloIntegrationSheet({ open, onClose, zalo, setZalo, onSaved }: ZaloIntegrationSheetProps) {
  const [busyAction, setBusyAction] = useState<string | null>(null)

  async function saveZalo() {
    setBusyAction('zalo-save')
    try {
      await automationApi.saveZalo({ oaId: zalo.oaId })
      toast.success('Đã lưu cấu hình Zalo Official Account')
      await onSaved()
    } catch (err) {
      toast.error(extractApiError(err, 'Không thể lưu cấu hình Zalo OA'))
    } finally {
      setBusyAction(null)
    }
  }

  async function refreshZalo() {
    setBusyAction('zalo-refresh')
    try {
      await automationApi.zaloRefresh()
      toast.success('Đã làm mới Zalo access token')
      await onSaved()
    } catch (err) {
      toast.error(extractApiError(err, 'Không thể làm mới Zalo token'))
    } finally {
      setBusyAction(null)
    }
  }

  async function testZalo() {
    if (!zalo.groupId.trim() || !zalo.message.trim()) return
    setBusyAction('zalo-test')
    try {
      const response = await automationApi.zaloTestSend(zalo.groupId.trim(), zalo.message.trim())
      toast.success(`Zalo đã nhận tin nhắn (ID: ${response.data.messageId || 'n/a'})`)
    } catch (err) {
      toast.error(extractApiError(err, 'Gửi tin nhắn Zalo test thất bại'))
    } finally {
      setBusyAction(null)
    }
  }

  return (
    <Sheet open={open} onOpenChange={(next) => { if (!next) onClose() }}>
      <SheetContent>
        <SheetHeader>
          <SheetTitle>Cấu hình Zalo Official Account</SheetTitle>
          <SheetDescription>Quản lý OA ID, làm mới token và gửi tin nhắn kiểm thử tới nhóm GMF</SheetDescription>
        </SheetHeader>
        <SheetBody className="space-y-5">
          <div className="space-y-3 rounded-lg border border-border bg-muted/20 p-4">
            <div className="space-y-1.5">
              <Label htmlFor="zalo-oa">Zalo OA ID</Label>
              <Input
                id="zalo-oa"
                className="font-mono"
                value={zalo.oaId}
                onChange={(event) => setZalo({ ...zalo, oaId: event.target.value })}
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" loading={busyAction === 'zalo-save'} onClick={() => void saveZalo()}>
                Lưu OA ID
              </Button>
              <Button size="sm" variant="outline" loading={busyAction === 'zalo-refresh'} onClick={() => void refreshZalo()}>
                <RefreshCw className="h-3.5 w-3.5" />
                Làm mới token
              </Button>
            </div>
          </div>

          <div className="space-y-3 rounded-lg border border-border bg-muted/20 p-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Gửi tin nhắn kiểm thử</p>
            <div className="space-y-1.5">
              <Label htmlFor="zalo-group">GMF Group ID</Label>
              <Input
                id="zalo-group"
                className="font-mono"
                placeholder="Nhập group_id"
                value={zalo.groupId}
                onChange={(event) => setZalo({ ...zalo, groupId: event.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="zalo-msg">Nội dung tin nhắn</Label>
              <Textarea
                id="zalo-msg"
                rows={3}
                placeholder="Kiểm thử thông báo từ iHome Automation"
                value={zalo.message}
                onChange={(event) => setZalo({ ...zalo, message: event.target.value })}
              />
            </div>
            <Button
              variant="outline"
              disabled={!zalo.groupId.trim() || !zalo.message.trim()}
              loading={busyAction === 'zalo-test'}
              onClick={() => void testZalo()}
            >
              <Send className="h-3.5 w-3.5" />
              Gửi tin nhắn test
            </Button>
          </div>
        </SheetBody>
      </SheetContent>
    </Sheet>
  )
}
