import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  ExternalLink,
  Globe,
  MessageSquare,
  RefreshCw,
  Send,
  Settings2,
  Sparkles,
  Unplug,
} from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { automationApi, seoApi, type Integration } from '../../api'
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  ConfirmDialog,
  Input,
  Label,
  PageHeader,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  Skeleton,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
} from '../../components/ui'
import { extractApiError } from '../../lib/utils'

type ActiveDrawer = 'google' | 'wordpress' | 'ai' | 'zalo' | null

export function AutomationIntegrationsPage() {
  const [integrations, setIntegrations] = useState<Integration[]>([])
  const [loading, setLoading] = useState(true)
  const [activeDrawer, setActiveDrawer] = useState<ActiveDrawer>(null)
  const [disconnectTarget, setDisconnectTarget] = useState<Integration['integrationType'] | null>(null)
  const [busyAction, setBusyAction] = useState<string | null>(null)

  const [wordPress, setWordPress] = useState({
    siteUrl: '',
    username: '',
    applicationPassword: '',
  })
  const [ai, setAi] = useState({
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
  })
  const [googleSpreadsheet, setGoogleSpreadsheet] = useState('')
  const [googleSheets, setGoogleSheets] = useState<Array<{ title?: string }>>([])
  const [gscSites, setGscSites] = useState<Array<{ siteUrl: string; permissionLevel: string }>>([])
  const [selectedGscSite, setSelectedGscSite] = useState('')
  const [zalo, setZalo] = useState({ oaId: '', groupId: '', message: '' })

  async function refreshIntegrations() {
    try {
      const response = await automationApi.listIntegrations()
      setIntegrations(response.data)
    } catch (err) {
      toast.error(extractApiError(err, 'Không thể tải danh sách tích hợp'))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    let active = true
    async function loadInitial() {
      try {
        const response = await automationApi.listIntegrations()
        if (!active) return
        setIntegrations(response.data)
        const wpRow = response.data.find((i) => i.integrationType === 'WORDPRESS')
        if (wpRow?.config) {
          setWordPress((prev) => ({
            ...prev,
            siteUrl: String(wpRow.config.siteUrl || ''),
            username: String(wpRow.config.username || ''),
          }))
        }
        const aiRow = response.data.find((i) => i.integrationType === 'AI')
        if (aiRow?.config) {
          setAi({
            baseUrl: String(aiRow.config.baseUrl || 'https://api.openai.com/v1'),
            model: String(aiRow.config.model || 'gpt-4o-mini'),
          })
        }
        const zaloRow = response.data.find((i) => i.integrationType === 'ZALO')
        if (zaloRow?.config?.oaId) {
          setZalo((prev) => ({ ...prev, oaId: String(zaloRow.config.oaId || '') }))
        }
        const gRow = response.data.find((i) => i.integrationType === 'GOOGLE')
        if (typeof gRow?.config?.gscSiteUrl === 'string' && gRow.config.gscSiteUrl) {
          setSelectedGscSite(gRow.config.gscSiteUrl)
        }
      } catch (err) {
        if (active) toast.error(extractApiError(err, 'Không thể tải danh sách tích hợp'))
      } finally {
        if (active) setLoading(false)
      }
    }
    void loadInitial()
    return () => {
      active = false
    }
  }, [])

  const byType = (type: Integration['integrationType']) =>
    integrations.find((item) => item.integrationType === type)

  const googleRow = byType('GOOGLE')
  const wpRow = byType('WORDPRESS')
  const aiRow = byType('AI')
  const zaloRow = byType('ZALO')

  const googleScopes = Array.isArray(googleRow?.config?.scopes)
    ? (googleRow.config.scopes as string[])
    : []
  const hasGscScope = googleScopes.includes('webmasters.readonly')
  const savedGscSiteUrl =
    typeof googleRow?.config?.gscSiteUrl === 'string' ? googleRow.config.gscSiteUrl : ''

  function openDrawer(key: Exclude<ActiveDrawer, null>) {
    if (key === 'wordpress') {
      setWordPress({
        siteUrl: String(wpRow?.config?.siteUrl || ''),
        username: String(wpRow?.config?.username || ''),
        applicationPassword: '',
      })
    } else if (key === 'ai') {
      setAi({
        baseUrl: String(aiRow?.config?.baseUrl || 'https://api.openai.com/v1'),
        model: String(aiRow?.config?.model || 'gpt-4o-mini'),
      })
    } else if (key === 'zalo') {
      setZalo({
        oaId: String(zaloRow?.config?.oaId || ''),
        groupId: '',
        message: '',
      })
    } else if (key === 'google') {
      setSelectedGscSite(savedGscSiteUrl)
    }
    setActiveDrawer(key)
  }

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
      await refreshIntegrations()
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

  async function saveWordPress(event: FormEvent) {
    event.preventDefault()
    setBusyAction('wp-save')
    try {
      await automationApi.saveWordPress(wordPress)
      toast.success('Đã kết nối và lưu cấu hình WordPress thành công')
      setWordPress((prev) => ({ ...prev, applicationPassword: '' }))
      await refreshIntegrations()
      setActiveDrawer(null)
    } catch (err) {
      toast.error(extractApiError(err, 'Kết nối WordPress thất bại. Kiểm tra Site URL và Application Password.'))
    } finally {
      setBusyAction(null)
    }
  }

  async function saveAi(event: FormEvent) {
    event.preventDefault()
    setBusyAction('ai-save')
    try {
      await automationApi.saveAi(ai)
      toast.success(`Đã lưu cấu hình AI Provider (${ai.model})`)
      await refreshIntegrations()
      setActiveDrawer(null)
    } catch (err) {
      toast.error(extractApiError(err, 'Không thể lưu cấu hình AI Provider'))
    } finally {
      setBusyAction(null)
    }
  }

  async function saveZalo() {
    setBusyAction('zalo-save')
    try {
      await automationApi.saveZalo({ oaId: zalo.oaId })
      toast.success('Đã lưu cấu hình Zalo Official Account')
      await refreshIntegrations()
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
      await refreshIntegrations()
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

  async function confirmDisconnect() {
    if (!disconnectTarget) return
    setBusyAction(`disconnect-${disconnectTarget}`)
    try {
      await automationApi.disconnectIntegration(disconnectTarget)
      toast.success(`Đã ngắt kết nối ${disconnectTarget}`)
      if (disconnectTarget === 'GOOGLE') {
        setGscSites([])
        setGoogleSheets([])
        setSelectedGscSite('')
        setGoogleSpreadsheet('')
      }
      setDisconnectTarget(null)
      setActiveDrawer(null)
      await refreshIntegrations()
    } catch (err) {
      toast.error(extractApiError(err, 'Không thể ngắt kết nối'))
    } finally {
      setBusyAction(null)
    }
  }

  const cards: Array<{
    key: Exclude<ActiveDrawer, null>
    type: Integration['integrationType']
    title: string
    subtitle: string
    summary: string
    icon: React.ReactNode
    connected: boolean
    warning?: string
  }> = [
    {
      key: 'google',
      type: 'GOOGLE',
      title: 'Google (Search Console & Sheets)',
      subtitle: 'Đồng bộ chỉ số SEO từ Search Console và đọc danh sách từ khóa Google Sheets',
      summary: savedGscSiteUrl ? `Property: ${savedGscSiteUrl}` : 'Chưa chọn Search Console Property',
      icon: <Globe className="h-5 w-5 text-primary" />,
      connected: Boolean(googleRow?.connected),
      warning: googleRow?.connected && !hasGscScope ? 'Thiếu quyền webmasters.readonly' : undefined,
    },
    {
      key: 'wordpress',
      type: 'WORDPRESS',
      title: 'WordPress & Rank Math',
      subtitle: 'Kết nối Application Password để đọc/cập nhật bài viết, sản phẩm và Rank Math SEO',
      summary: wpRow?.config?.siteUrl ? String(wpRow.config.siteUrl) : 'Chưa cấu hình Site URL',
      icon: <Sparkles className="h-5 w-5 text-sky-600 dark:text-sky-400" />,
      connected: Boolean(wpRow?.connected),
    },
    {
      key: 'ai',
      type: 'AI',
      title: 'AI Provider',
      subtitle: 'OpenAI-compatible endpoint dùng để phân tích GSC và tạo đề xuất tối ưu SEO',
      summary: aiRow?.config?.model ? `Model: ${String(aiRow.config.model)}` : 'Mặc định từ biến môi trường',
      icon: <Bot className="h-5 w-5 text-violet-600 dark:text-violet-400" />,
      connected: Boolean(aiRow?.connected),
    },
    {
      key: 'zalo',
      type: 'ZALO',
      title: 'Zalo Official Account',
      subtitle: 'Gửi báo cáo tóm tắt sau mỗi đợt chạy SEO và tin nhắn tự động tới nhóm GMF',
      summary: zaloRow?.config?.oaId ? `OA ID: ${String(zaloRow.config.oaId)}` : 'Chưa thiết lập OA ID',
      icon: <MessageSquare className="h-5 w-5 text-blue-600 dark:text-blue-400" />,
      connected: Boolean(zaloRow?.connected),
    },
  ]

  const gscSelectOptions = [
    ...(savedGscSiteUrl && !gscSites.some((s) => s.siteUrl === savedGscSiteUrl)
      ? [{ siteUrl: savedGscSiteUrl, permissionLevel: 'đã lưu' }]
      : []),
    ...gscSites,
  ]

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Kết nối hệ thống"
        title="Tích hợp & Thông tin xác thực"
        description="Quản lý OAuth và API keys được mã hóa AES-GCM trên Cloudflare D1"
      />

      {loading ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {[1, 2, 3, 4].map((n) => (
            <Skeleton key={n} className="h-44 rounded-xl" />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {cards.map((item) => (
            <Card key={item.key} className="flex flex-col justify-between">
              <CardHeader className="space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-muted">
                    {item.icon}
                  </div>
                  <div className="flex flex-wrap items-center justify-end gap-1.5">
                    {item.warning && (
                      <Badge variant="warning">
                        <AlertTriangle className="h-3 w-3" />
                        Cần cấp lại quyền
                      </Badge>
                    )}
                    <Badge variant={item.connected ? 'success' : 'secondary'}>
                      {item.connected && <CheckCircle2 className="h-3 w-3" />}
                      {item.connected ? 'Đã kết nối' : 'Chưa kết nối'}
                    </Badge>
                  </div>
                </div>
                <div className="space-y-1">
                  <CardTitle>{item.title}</CardTitle>
                  <CardDescription className="leading-relaxed">{item.subtitle}</CardDescription>
                </div>
              </CardHeader>
              <CardContent className="pt-0">
                <p className="truncate rounded-md bg-muted/50 px-2.5 py-1.5 font-mono text-xs text-muted-foreground">
                  {item.summary}
                </p>
              </CardContent>
              <CardFooter className="justify-between">
                {item.connected ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-muted-foreground hover:text-destructive"
                    onClick={() => setDisconnectTarget(item.type)}
                  >
                    <Unplug className="h-3.5 w-3.5" />
                    Ngắt kết nối
                  </Button>
                ) : (
                  <span className="text-xs text-muted-foreground">Chưa thiết lập</span>
                )}
                <Button size="sm" variant="outline" onClick={() => openDrawer(item.key)}>
                  <Settings2 className="h-3.5 w-3.5" />
                  Cấu hình
                </Button>
              </CardFooter>
            </Card>
          ))}
        </div>
      )}

      {/* Google Slide-over Sheet */}
      <Sheet
        open={activeDrawer === 'google'}
        onOpenChange={(open) => {
          if (!open) setActiveDrawer(null)
        }}
      >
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

      {/* WordPress Slide-over Sheet */}
      <Sheet
        open={activeDrawer === 'wordpress'}
        onOpenChange={(open) => {
          if (!open) setActiveDrawer(null)
        }}
      >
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
            <Button variant="outline" onClick={() => setActiveDrawer(null)}>Hủy</Button>
            <Button type="submit" form="wp-config-form" loading={busyAction === 'wp-save'}>
              Kiểm tra &amp; Lưu WordPress
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      {/* AI Provider Slide-over Sheet */}
      <Sheet
        open={activeDrawer === 'ai'}
        onOpenChange={(open) => {
          if (!open) setActiveDrawer(null)
        }}
      >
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
            <Button variant="outline" onClick={() => setActiveDrawer(null)}>Hủy</Button>
            <Button type="submit" form="ai-config-form" loading={busyAction === 'ai-save'}>
              Lưu cấu hình AI
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      {/* Zalo OA Slide-over Sheet */}
      <Sheet
        open={activeDrawer === 'zalo'}
        onOpenChange={(open) => {
          if (!open) setActiveDrawer(null)
        }}
      >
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

      <ConfirmDialog
        open={Boolean(disconnectTarget)}
        onOpenChange={(open) => {
          if (!open) setDisconnectTarget(null)
        }}
        title="Ngắt kết nối tích hợp?"
        description={`Bạn chắc chắn muốn ngắt kết nối ${disconnectTarget ?? ''} và xóa thông tin xác thực đã lưu?`}
        confirmLabel="Ngắt kết nối"
        variant="destructive"
        loading={disconnectTarget !== null && busyAction === `disconnect-${disconnectTarget}`}
        onConfirm={confirmDisconnect}
      />
    </div>
  )
}
