import { AlertTriangle, ExternalLink, RefreshCw } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { automationApi, seoApi, type Integration } from '../../../api'
import {
  Badge,
  Button,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '../../../components/ui'
import { extractApiError } from '../../../lib/utils'

interface GoogleIntegrationSheetProps {
  open: boolean
  onClose: () => void
  googleRow: Integration | undefined
  hasGscScope: boolean
  savedGscSiteUrl: string
  gscSites: Array<{ siteUrl: string; permissionLevel: string }>
  setGscSites: (sites: Array<{ siteUrl: string; permissionLevel: string }>) => void
  selectedGscSite: string
  setSelectedGscSite: (siteUrl: string) => void
  googleSpreadsheet: string
  setGoogleSpreadsheet: (id: string) => void
  googleSheets: Array<{ title?: string }>
  setGoogleSheets: (sheets: Array<{ title?: string }>) => void
  onSaved: () => Promise<void>
}

export function GoogleIntegrationSheet({
  open,
  onClose,
  googleRow,
  hasGscScope,
  savedGscSiteUrl,
  gscSites,
  setGscSites,
  selectedGscSite,
  setSelectedGscSite,
  googleSpreadsheet,
  setGoogleSpreadsheet,
  googleSheets,
  setGoogleSheets,
  onSaved,
}: GoogleIntegrationSheetProps) {
  const [busyAction, setBusyAction] = useState<string | null>(null)

  const gscSelectOptions = [
    ...(savedGscSiteUrl && !gscSites.some((s) => s.siteUrl === savedGscSiteUrl)
      ? [{ siteUrl: savedGscSiteUrl, permissionLevel: 'đã lưu' }]
      : []),
    ...gscSites,
  ]

  async function connectGoogle() {
    setBusyAction('google-auth')
    try {
      const response = await automationApi.googleAuthorize()
      window.location.assign(response.data.url)
    } catch (err) {
      toast.error(extractApiError(err, 'Không thể khởi tạo Google OAuth'))
      setBusyAction(null)
    }
  }

  async function loadGscSites() {
    setBusyAction('gsc-sites')
    try {
      const response = await seoApi.listGscSites()
      setGscSites(response.data.sites)
      const hasSaved = response.data.sites.some((s) => s.siteUrl === savedGscSiteUrl)
      if (hasSaved) {
        setSelectedGscSite(savedGscSiteUrl)
      } else if (!response.data.sites.some((s) => s.siteUrl === selectedGscSite)) {
        setSelectedGscSite(response.data.sites[0]?.siteUrl ?? '')
      }
      toast.success(`Đã tải ${response.data.sites.length} Search Console properties`)
    } catch (err) {
      toast.error(
        extractApiError(
          err,
          'Không thể tải Search Console Properties. Hãy bấm Kết nối lại Google để cấp quyền Search Console.',
        ),
      )
    } finally {
      setBusyAction(null)
    }
  }

  async function saveGscProperty() {
    if (!selectedGscSite) return
    setBusyAction('gsc-save')
    try {
      await seoApi.saveGscProperty(selectedGscSite)
      toast.success(`Đã lưu GSC Property: ${selectedGscSite}`)
      await onSaved()
    } catch (err) {
      toast.error(extractApiError(err, 'Không thể lưu GSC Property'))
    } finally {
      setBusyAction(null)
    }
  }

  async function listSheets() {
    if (!googleSpreadsheet.trim()) return
    setBusyAction('google-sheets')
    try {
      const res = await automationApi.googleSheets(googleSpreadsheet.trim())
      setGoogleSheets(res.data)
      toast.success(`Tìm thấy ${res.data.length} sheet trong file`)
    } catch (err) {
      toast.error(extractApiError(err, 'Không thể đọc sheets. Kiểm tra quyền truy cập spreadsheet.'))
    } finally {
      setBusyAction(null)
    }
  }

  return (
    <Sheet open={open} onOpenChange={(next) => { if (!next) onClose() }}>
      <SheetContent>
        <SheetHeader>
          <SheetTitle>Cấu hình Google (Search Console &amp; Sheets)</SheetTitle>
          <SheetDescription>Kết nối tài khoản Google và chọn Search Console Property cho SEO</SheetDescription>
        </SheetHeader>
        <SheetBody className="space-y-5">
          {googleRow?.connected && !hasGscScope && (
            <div className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/50 dark:text-amber-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                Kết nối Google hiện chưa có quyền <code>webmasters.readonly</code>. Hãy bấm{' '}
                <strong>Kết nối lại Google</strong> để cấp quyền đọc Search Console.
              </span>
            </div>
          )}

          <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-muted/30 p-3.5">
            <div>
              <p className="text-sm font-medium text-foreground">Google OAuth 2.0</p>
              <p className="text-xs text-muted-foreground">
                Trạng thái: {googleRow?.connected ? 'Đã kết nối' : 'Chưa kết nối'}
              </p>
            </div>
            <Button loading={busyAction === 'google-auth'} onClick={() => void connectGoogle()}>
              <ExternalLink className="h-4 w-4" />
              {googleRow?.connected ? 'Kết nối lại Google' : 'Kết nối Google'}
            </Button>
          </div>

          <Tabs defaultValue="gsc">
            <TabsList className="w-full">
              <TabsTrigger value="gsc" className="flex-1">Search Console (SEO)</TabsTrigger>
              <TabsTrigger value="sheets" className="flex-1">Google Sheets</TabsTrigger>
            </TabsList>

            <TabsContent value="gsc" className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <Label>Danh sách Properties</Label>
                <Button
                  size="sm"
                  variant="outline"
                  loading={busyAction === 'gsc-sites'}
                  onClick={() => void loadGscSites()}
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Tải từ Google
                </Button>
              </div>

              {gscSelectOptions.length > 0 ? (
                <div className="space-y-1.5">
                  <Label>Chọn Search Console Property</Label>
                  <Select value={selectedGscSite} onValueChange={setSelectedGscSite}>
                    <SelectTrigger>
                      <SelectValue placeholder="Chọn property (VD: sc-domain:ihomestore.vn)" />
                    </SelectTrigger>
                    <SelectContent>
                      {gscSelectOptions.map((site) => (
                        <SelectItem key={site.siteUrl} value={site.siteUrl}>
                          {site.siteUrl} ({site.permissionLevel})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="text-[11px] leading-relaxed text-muted-foreground">
                    Khuyến nghị chọn Domain Property (dạng <code className="font-mono">sc-domain:...</code>) để lấy đủ dữ liệu toàn tên miền, tránh bị thiếu ngày do khác tiền tố http/https/www.
                  </p>
                </div>
              ) : (
                <div className="space-y-1.5">
                  <Label htmlFor="gsc-manual">Hoặc nhập tay Property URL</Label>
                  <Input
                    id="gsc-manual"
                    className="font-mono"
                    placeholder="sc-domain:ihomestore.vn"
                    value={selectedGscSite}
                    onChange={(e) => setSelectedGscSite(e.target.value)}
                  />
                </div>
              )}

              <Button
                className="w-full"
                disabled={!selectedGscSite.trim()}
                loading={busyAction === 'gsc-save'}
                onClick={() => void saveGscProperty()}
              >
                Lưu GSC Property
              </Button>
            </TabsContent>

            <TabsContent value="sheets" className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="sheets-id">Spreadsheet ID</Label>
                <Input
                  id="sheets-id"
                  className="font-mono"
                  placeholder="1AbCdEf..."
                  value={googleSpreadsheet}
                  onChange={(event) => setGoogleSpreadsheet(event.target.value)}
                />
              </div>
              <Button
                variant="outline"
                className="w-full"
                disabled={!googleSpreadsheet.trim()}
                loading={busyAction === 'google-sheets'}
                onClick={() => void listSheets()}
              >
                Kiểm tra &amp; Liệt kê sheets
              </Button>
              {googleSheets.length > 0 && (
                <div className="flex flex-wrap gap-1.5 rounded-lg border border-border bg-muted/20 p-3">
                  {googleSheets.map((sheet) => (
                    <Badge key={sheet.title} variant="secondary">
                      {sheet.title}
                    </Badge>
                  ))}
                </div>
              )}
            </TabsContent>
          </Tabs>
        </SheetBody>
      </SheetContent>
    </Sheet>
  )
}
