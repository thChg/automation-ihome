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

interface WordPressIntegrationSheetProps {
  open: boolean
  onClose: () => void
  wordPress: { siteUrl: string; username: string; applicationPassword: string }
  setWordPress: (next: { siteUrl: string; username: string; applicationPassword: string }) => void
  onSaved: () => Promise<void>
}

export function WordPressIntegrationSheet({
  open,
  onClose,
  wordPress,
  setWordPress,
  onSaved,
}: WordPressIntegrationSheetProps) {
  const [saving, setSaving] = useState(false)

  async function saveWordPress(event: FormEvent) {
    event.preventDefault()
    setSaving(true)
    try {
      await automationApi.saveWordPress(wordPress)
      toast.success('Đã kết nối và lưu cấu hình WordPress thành công')
      setWordPress({ ...wordPress, applicationPassword: '' })
      await onSaved()
      onClose()
    } catch (err) {
      toast.error(extractApiError(err, 'Kết nối WordPress thất bại. Kiểm tra Site URL và Application Password.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Sheet open={open} onOpenChange={(next) => { if (!next) onClose() }}>
      <SheetContent>
        <SheetHeader>
          <SheetTitle>Cấu hình WordPress</SheetTitle>
          <SheetDescription>Sử dụng Application Password của tài khoản Editor/Admin</SheetDescription>
        </SheetHeader>
        <SheetBody>
          <form id="wp-config-form" className="space-y-4" onSubmit={saveWordPress}>
            <div className="space-y-1.5">
              <Label htmlFor="wp-url">Site URL</Label>
              <Input
                id="wp-url"
                required
                placeholder="https://ihomestore.vn"
                value={wordPress.siteUrl}
                onChange={(event) => setWordPress({ ...wordPress, siteUrl: event.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="wp-user">Username</Label>
              <Input
                id="wp-user"
                required
                placeholder="admin"
                value={wordPress.username}
                onChange={(event) => setWordPress({ ...wordPress, username: event.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="wp-pass">Application Password</Label>
              <Input
                id="wp-pass"
                type="password"
                required
                placeholder="xxxx xxxx xxxx xxxx"
                value={wordPress.applicationPassword}
                onChange={(event) => setWordPress({ ...wordPress, applicationPassword: event.target.value })}
              />
            </div>
          </form>
        </SheetBody>
        <SheetFooter>
          <Button variant="outline" onClick={onClose}>Hủy</Button>
          <Button type="submit" form="wp-config-form" loading={saving}>
            Kiểm tra &amp; Lưu WordPress
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
}
