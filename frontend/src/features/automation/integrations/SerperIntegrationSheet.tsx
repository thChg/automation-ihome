import { CheckCircle2, Eye, EyeOff, KeyRound } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { automationApi, type Integration } from '../../../api'
import {
  Badge,
  Button,
  Input,
  Label,
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '../../../components/ui'
import { extractApiError } from '../../../lib/utils'

interface SerperIntegrationSheetProps {
  open: boolean
  onClose: () => void
  serperRow?: Integration
  onSaved: () => Promise<void>
}

interface SerperFormProps {
  serperRow?: Integration
  onClose: () => void
  onSaved: () => Promise<void>
}

function SerperIntegrationForm({ serperRow, onClose, onSaved }: SerperFormProps) {
  const [apiKey, setApiKey] = useState('')
  const [showKey, setShowKey] = useState(false)
  const [saving, setSaving] = useState(false)

  const keyHint = typeof serperRow?.config?.keyHint === 'string' ? serperRow.config.keyHint : ''
  const isConnected = Boolean(serperRow?.connected)

  async function handleSave(event: FormEvent) {
    event.preventDefault()
    const trimmed = apiKey.trim()
    if (!trimmed) {
      toast.error('Vui lòng nhập Serper API Key')
      return
    }

    setSaving(true)
    try {
      await automationApi.saveSerperIntegration({ apiKey: trimmed })
      toast.success('Đã lưu Serper API Key thành công')
      await onSaved()
      onClose()
    } catch (err) {
      toast.error(extractApiError(err, 'Không thể lưu Serper API Key'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <SheetHeader>
        <div className="flex items-center justify-between gap-2 pr-6">
          <SheetTitle>Cấu hình Serper.dev (Google Shopping)</SheetTitle>
          <Badge variant={isConnected ? 'success' : 'secondary'}>
            {isConnected && <CheckCircle2 className="h-3 w-3" />}
            {isConnected ? 'Đã kết nối' : 'Chưa kết nối'}
          </Badge>
        </div>
        <SheetDescription>
          Serper API Key dùng để quét giá đối thủ trên Google Shopping Việt Nam và gợi ý giá bán cạnh tranh khi tạo sản phẩm WooCommerce.
        </SheetDescription>
      </SheetHeader>

      <SheetBody>
        <form id="serper-config-form" className="space-y-4" onSubmit={(e) => void handleSave(e)}>
          {isConnected && keyHint && (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2.5 text-xs">
              <div className="flex items-center gap-2 text-muted-foreground">
                <KeyRound className="h-3.5 w-3.5 text-primary" />
                <span>API Key hiện tại:</span>
              </div>
              <span className="font-mono font-medium text-foreground">{keyHint}</span>
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="serper-api-key">
              {isConnected ? 'Serper API Key mới' : 'Serper API Key *'}
            </Label>
            <div className="relative">
              <Input
                id="serper-api-key"
                type={showKey ? 'text' : 'password'}
                required
                autoComplete="new-password"
                className="pr-10 font-mono"
                placeholder={isConnected ? 'Nhập API Key mới để thay thế...' : 'Nhập API Key từ serper.dev...'}
                value={apiKey}
                onChange={(event) => setApiKey(event.target.value)}
              />
              <button
                type="button"
                aria-label={showKey ? 'Ẩn API Key' : 'Hiện API Key'}
                onClick={() => setShowKey((prev) => !prev)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
              >
                {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              Lấy API Key miễn phí (2.500 truy vấn) tại{' '}
              <a
                href="https://serper.dev"
                target="_blank"
                rel="noreferrer"
                className="font-medium text-primary underline underline-offset-2"
              >
                serper.dev
              </a>
              . Khóa được mã hóa AES-GCM trước khi lưu vào Cloudflare D1.
            </p>
          </div>
        </form>
      </SheetBody>

      <SheetFooter>
        <Button type="button" variant="outline" disabled={saving} onClick={onClose}>
          Hủy
        </Button>
        <Button type="submit" form="serper-config-form" loading={saving}>
          Lưu Serper API Key
        </Button>
      </SheetFooter>
    </>
  )
}

export function SerperIntegrationSheet({
  open,
  onClose,
  serperRow,
  onSaved,
}: SerperIntegrationSheetProps) {
  return (
    <Sheet open={open} onOpenChange={(next) => { if (!next) onClose() }}>
      <SheetContent>
        {open ? (
          <SerperIntegrationForm
            key={serperRow?.updatedAt ?? 'new'}
            serperRow={serperRow}
            onClose={onClose}
            onSaved={onSaved}
          />
        ) : (
          <SheetHeader>
            <SheetTitle>Cấu hình Serper.dev</SheetTitle>
            <SheetDescription className="sr-only">
              Biểu mẫu cấu hình Serper API Key cho Google Shopping.
            </SheetDescription>
          </SheetHeader>
        )}
      </SheetContent>
    </Sheet>
  )
}
