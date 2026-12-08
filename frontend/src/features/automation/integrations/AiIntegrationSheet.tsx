import { useState, type FormEvent } from 'react'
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
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '../../../components/ui'
import { extractApiError } from '../../../lib/utils'

interface AiIntegrationSheetProps {
  open: boolean
  onClose: () => void
  ai: { baseUrl: string; model: string }
  setAi: (next: { baseUrl: string; model: string }) => void
  onSaved: () => Promise<void>
}

export function AiIntegrationSheet({ open, onClose, ai, setAi, onSaved }: AiIntegrationSheetProps) {
  const [saving, setSaving] = useState(false)

  async function saveAi(event: FormEvent) {
    event.preventDefault()
    setSaving(true)
    try {
      await automationApi.saveAi(ai)
      toast.success(`Đã lưu cấu hình AI Provider (${ai.model})`)
      await onSaved()
      onClose()
    } catch (err) {
      toast.error(extractApiError(err, 'Không thể lưu cấu hình AI Provider'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Sheet open={open} onOpenChange={(next) => { if (!next) onClose() }}>
      <SheetContent>
        <SheetHeader>
          <SheetTitle>Cấu hình AI Provider</SheetTitle>
          <SheetDescription>API Key được bảo mật qua biến môi trường AI_API_KEY trên Cloudflare</SheetDescription>
        </SheetHeader>
        <SheetBody>
          <form id="ai-config-form" className="space-y-4" onSubmit={saveAi}>
            <div className="space-y-1.5">
              <Label htmlFor="ai-url">API Base URL</Label>
              <Input
                id="ai-url"
                type="url"
                required
                className="font-mono"
                value={ai.baseUrl}
                onChange={(event) => setAi({ ...ai, baseUrl: event.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ai-model">Model</Label>
              <Input
                id="ai-model"
                required
                className="font-mono"
                placeholder="gpt-4o-mini"
                value={ai.model}
                onChange={(event) => setAi({ ...ai, model: event.target.value })}
              />
            </div>
          </form>
        </SheetBody>
        <SheetFooter>
          <Button variant="outline" onClick={onClose}>Hủy</Button>
          <Button type="submit" form="ai-config-form" loading={saving}>
            Lưu cấu hình AI
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
}
