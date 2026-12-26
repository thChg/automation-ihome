import { CheckCircle2, Eye, EyeOff, Globe2, KeyRound } from 'lucide-react'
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

interface BrowserRenderingIntegrationSheetProps {
  open: boolean
  onClose: () => void
  row?: Integration
  onSaved: () => Promise<void>
}

interface FormProps {
  row?: Integration
  onClose: () => void
  onSaved: () => Promise<void>
}

function BrowserRenderingForm({ row, onClose, onSaved }: FormProps) {
  const existingAccountId =
    typeof row?.config?.accountId === 'string' ? row.config.accountId : ''
  const tokenHint = typeof row?.config?.tokenHint === 'string' ? row.config.tokenHint : ''
  const isConnected = Boolean(row?.connected)

  const [accountId, setAccountId] = useState(existingAccountId)
  const [apiToken, setApiToken] = useState('')
  const [showToken, setShowToken] = useState(false)
  const [saving, setSaving] = useState(false)

  async function handleSave(event: FormEvent) {
    event.preventDefault()
    const trimmedAccount = accountId.trim()
    const trimmedToken = apiToken.trim()
    if (!trimmedAccount || !trimmedToken) {
      toast.error('Vui lòng nhập đầy đủ Cloudflare Account ID và API Token')
      return
    }

    setSaving(true)
    try {
      await automationApi.saveBrowserRenderingIntegration({
        accountId: trimmedAccount,
        apiToken: trimmedToken,
      })
      toast.success('Đã lưu cấu hình Cloudflare Browser Rendering')
      await onSaved()
      onClose()
    } catch (err) {
      toast.error(extractApiError(err, 'Không thể lưu cấu hình Browser Rendering'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <SheetHeader>
        <div className="flex items-center justify-between gap-2 pr-6">
          <SheetTitle>Cloudflare Browser Rendering</SheetTitle>
          <Badge variant={isConnected ? 'success' : 'secondary'}>
            {isConnected && <CheckCircle2 className="h-3 w-3" />}
            {isConnected ? 'Đã kết nối' : 'Chưa kết nối'}
          </Badge>
        </div>
        <SheetDescription>
          Dùng REST API của Cloudflare để mở các trang đối thủ render bằng JavaScript hoặc chặn fetch() thuần khi quét giá sâu.
        </SheetDescription>
      </SheetHeader>

      <SheetBody>
        <form id="br-config-form" className="space-y-4" onSubmit={(e) => void handleSave(e)}>
          {isConnected && tokenHint && (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2.5 text-xs">
              <div className="flex items-center gap-2 text-muted-foreground">
                <KeyRound className="h-3.5 w-3.5 text-primary" />
                <span>API Token hiện tại:</span>
              </div>
              <span className="font-mono font-medium text-foreground">{tokenHint}</span>
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="br-account-id">Cloudflare Account ID *</Label>
            <Input
              id="br-account-id"
              required
              className="font-mono text-xs"
              placeholder="VD: b8b8989adf680bd0d3200f810ae515e7"
              value={accountId}
              onChange={(event) => setAccountId(event.target.value)}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="br-api-token">
              {isConnected ? 'API Token mới *' : 'API Token *'}
            </Label>
            <div className="relative">
              <Input
                id="br-api-token"
                type={showToken ? 'text' : 'password'}
                required
                autoComplete="new-password"
                className="pr-10 font-mono text-xs"
                placeholder="Nhập token có quyền Browser Rendering: Edit..."
                value={apiToken}
                onChange={(event) => setApiToken(event.target.value)}
              />
              <button
                type="button"
                aria-label={showToken ? 'Ẩn API Token' : 'Hiện API Token'}
                onClick={() => setShowToken((prev) => !prev)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
              >
                {showToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
            <p className="flex items-start gap-1.5 text-[11px] leading-relaxed text-muted-foreground">
              <Globe2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
              <span>
                Tạo API Token tại Cloudflare Dashboard → My Profile → API Tokens với quyền{' '}
                <strong>Account → Browser Rendering → Edit</strong>. Token được mã hóa AES-GCM trước khi lưu vào D1.
              </span>
            </p>
          </div>
        </form>
      </SheetBody>

      <SheetFooter>
        <Button type="button" variant="outline" disabled={saving} onClick={onClose}>
          Hủy
        </Button>
        <Button type="submit" form="br-config-form" loading={saving}>
          Lưu cấu hình
        </Button>
      </SheetFooter>
    </>
  )
}

export function BrowserRenderingIntegrationSheet({
  open,
  onClose,
  row,
  onSaved,
}: BrowserRenderingIntegrationSheetProps) {
  return (
    <Sheet open={open} onOpenChange={(next) => { if (!next) onClose() }}>
      <SheetContent>
        {open ? (
          <BrowserRenderingForm
            key={row?.updatedAt ?? 'new'}
            row={row}
            onClose={onClose}
            onSaved={onSaved}
          />
        ) : (
          <SheetHeader>
            <SheetTitle>Cloudflare Browser Rendering</SheetTitle>
            <SheetDescription className="sr-only">
              Biểu mẫu cấu hình Cloudflare Browser Rendering REST API.
            </SheetDescription>
          </SheetHeader>
        )}
      </SheetContent>
    </Sheet>
  )
}
