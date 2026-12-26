import {
  AlertTriangle,
  Archive,
  Bot,
  CheckCircle2,
  Globe,
  MessageSquare,
  Plus,
  Search,
  Settings2,
  Unplug,
} from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { automationApi, seoApi, type Integration, type SeoSite } from '../../api'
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
  EmptyState,
  PageHeader,
  Skeleton,
} from '../../components/ui'
import { extractApiError } from '../../lib/utils'
import { SeoSiteManagerSheet } from '../seo'
import { AiIntegrationSheet } from './integrations/AiIntegrationSheet'
import { BrowserRenderingIntegrationSheet } from './integrations/BrowserRenderingIntegrationSheet'
import { GoogleIntegrationSheet } from './integrations/GoogleIntegrationSheet'
import { SerperIntegrationSheet } from './integrations/SerperIntegrationSheet'
import { ZaloIntegrationSheet } from './integrations/ZaloIntegrationSheet'

type ActiveDrawer = 'google' | 'ai' | 'zalo' | 'serper' | 'browser-rendering' | null

export function AutomationIntegrationsPage() {
  const [integrations, setIntegrations] = useState<Integration[]>([])
  const [sites, setSites] = useState<SeoSite[]>([])
  const [loading, setLoading] = useState(true)
  const [activeDrawer, setActiveDrawer] = useState<ActiveDrawer>(null)
  const [disconnectTarget, setDisconnectTarget] = useState<Integration['integrationType'] | null>(null)
  const [siteSheetOpen, setSiteSheetOpen] = useState(false)
  const [editingSite, setEditingSite] = useState<SeoSite | null>(null)
  const [archiveTarget, setArchiveTarget] = useState<SeoSite | null>(null)
  const [busyAction, setBusyAction] = useState<string | null>(null)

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
    }
  }

  async function refreshSites() {
    try {
      const response = await seoApi.listSites()
      setSites(response.data)
    } catch (err) {
      toast.error(extractApiError(err, 'Không thể tải danh sách website'))
    }
  }

  useEffect(() => {
    let active = true
    async function loadInitial() {
      try {
        const [integrationsRes, sitesRes] = await Promise.all([
          automationApi.listIntegrations(),
          seoApi.listSites(),
        ])
        if (!active) return
        setIntegrations(integrationsRes.data)
        setSites(sitesRes.data)

        const aiRow = integrationsRes.data.find((i) => i.integrationType === 'AI')
        if (aiRow?.config) {
          setAi({
            baseUrl: String(aiRow.config.baseUrl || 'https://api.openai.com/v1'),
            model: String(aiRow.config.model || 'gpt-4o-mini'),
          })
        }
        const zaloRow = integrationsRes.data.find((i) => i.integrationType === 'ZALO')
        if (zaloRow?.config?.oaId) {
          setZalo((prev) => ({ ...prev, oaId: String(zaloRow.config.oaId || '') }))
        }
        const gRow = integrationsRes.data.find((i) => i.integrationType === 'GOOGLE')
        if (typeof gRow?.config?.gscSiteUrl === 'string' && gRow.config.gscSiteUrl) {
          setSelectedGscSite(gRow.config.gscSiteUrl)
        }
      } catch (err) {
        if (active) toast.error(extractApiError(err, 'Không thể tải dữ liệu cấu hình'))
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
  const aiRow = byType('AI')
  const zaloRow = byType('ZALO')
  const serperRow = byType('SERPER')
  const browserRenderingRow = byType('BROWSER_RENDERING')

  const googleScopes = Array.isArray(googleRow?.config?.scopes)
    ? (googleRow.config.scopes as string[])
    : []
  const hasGscScope = googleScopes.includes('webmasters.readonly')
  const savedGscSiteUrl =
    typeof googleRow?.config?.gscSiteUrl === 'string' ? googleRow.config.gscSiteUrl : ''
  const serperKeyHint =
    typeof serperRow?.config?.keyHint === 'string' ? serperRow.config.keyHint : ''
  const brTokenHint =
    typeof browserRenderingRow?.config?.tokenHint === 'string'
      ? browserRenderingRow.config.tokenHint
      : ''

  function openDrawer(key: Exclude<ActiveDrawer, null>) {
    if (key === 'ai') {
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

  function openCreateSiteSheet() {
    setEditingSite(null)
    setSiteSheetOpen(true)
  }

  function openEditSiteSheet(site: SeoSite) {
    setEditingSite(site)
    setSiteSheetOpen(true)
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

  async function confirmArchiveSite() {
    if (!archiveTarget) return
    const target = archiveTarget
    setBusyAction(`archive-site-${target.id}`)
    try {
      await seoApi.deleteSite(target.id)
      toast.success(`Đã lưu trữ website "${target.name}"`)
      setArchiveTarget(null)
      if (editingSite?.id === target.id) {
        setSiteSheetOpen(false)
        setEditingSite(null)
      }
      await refreshSites()
    } catch (err) {
      toast.error(extractApiError(err, 'Không thể lưu trữ website'))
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
    icon: ReactNode
    connected: boolean
    warning?: string
  }> = [
    {
      key: 'google',
      type: 'GOOGLE',
      title: 'Google (Search Console & Sheets)',
      subtitle: 'Dùng chung OAuth cho Search Console tất cả websites và đọc từ khóa Google Sheets',
      summary: googleRow?.connected
        ? savedGscSiteUrl
          ? `Property mặc định: ${savedGscSiteUrl}`
          : 'Đã kết nối Google OAuth'
        : 'Chưa kết nối Google OAuth',
      icon: <Globe className="h-5 w-5 text-primary" />,
      connected: Boolean(googleRow?.connected),
      warning: googleRow?.connected && !hasGscScope ? 'Thiếu quyền webmasters.readonly' : undefined,
    },
    {
      key: 'ai',
      type: 'AI',
      title: 'AI Provider',
      subtitle: 'OpenAI-compatible endpoint dùng chung để phân tích GSC và tạo nội dung SEO',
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
    {
      key: 'serper',
      type: 'SERPER',
      title: 'Serper.dev (Google Shopping)',
      subtitle: 'Quét giá đối thủ trên Google Shopping Việt Nam để gợi ý giá bán sản phẩm WooCommerce',
      summary: serperRow?.connected
        ? serperKeyHint
          ? `API Key: ${serperKeyHint}`
          : 'Đã kết nối Serper.dev'
        : 'Chưa cấu hình Serper API Key',
      icon: <Search className="h-5 w-5 text-amber-600 dark:text-amber-400" />,
      connected: Boolean(serperRow?.connected),
    },
    {
      key: 'browser-rendering',
      type: 'BROWSER_RENDERING',
      title: 'Cloudflare Browser Rendering',
      subtitle: 'Mở các trang đối thủ render bằng JavaScript hoặc chặn bot khi quét giá sâu',
      summary: browserRenderingRow?.connected
        ? brTokenHint
          ? `Token: ${brTokenHint}`
          : 'Đã kết nối Browser Rendering'
        : 'Chưa cấu hình Account ID / Token',
      icon: <Globe className="h-5 w-5 text-orange-600 dark:text-orange-400" />,
      connected: Boolean(browserRenderingRow?.connected),
    },
  ]

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow="Kết nối hệ thống"
        title="Tích hợp & Thông tin xác thực"
        description="Quản lý OAuth dùng chung và thông tin WordPress từng website được mã hóa AES-GCM trên Cloudflare D1"
      />

      {/* Shared workspace integrations */}
      <section className="space-y-4">
        <div>
          <h2 className="text-base font-semibold text-foreground">Tích hợp dùng chung (Workspace)</h2>
          <p className="text-xs text-muted-foreground">
            Google OAuth, AI Provider và Zalo OA được dùng chung cho toàn bộ các websites và công việc tự động hóa.
          </p>
        </div>

        {loading ? (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
            {[1, 2, 3, 4].map((n) => (
              <Skeleton key={n} className="h-48 rounded-xl" />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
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
      </section>

      {/* Multi-site WordPress & GSC management */}
      <section className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-semibold text-foreground">
              Websites (WordPress &amp; Search Console)
            </h2>
            <p className="text-xs text-muted-foreground">
              Quản lý kết nối WordPress REST API, Search Console Property và Brand Profile riêng cho từng website.
            </p>
          </div>
          <Button onClick={openCreateSiteSheet}>
            <Plus className="h-4 w-4" />
            Thêm website
          </Button>
        </div>

        {loading ? (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {[1, 2].map((n) => (
              <Skeleton key={n} className="h-48 rounded-xl" />
            ))}
          </div>
        ) : sites.length === 0 ? (
          <Card>
            <CardContent className="p-6">
              <EmptyState
                icon={<Globe className="h-5 w-5" />}
                title="Chưa có website nào được cấu hình"
                description="Thêm website đầu tiên để kết nối WordPress và Google Search Console."
                action={
                  <Button size="sm" onClick={openCreateSiteSheet}>
                    <Plus className="h-3.5 w-3.5" />
                    Thêm website
                  </Button>
                }
              />
            </CardContent>
          </Card>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {sites.map((site) => (
              <Card key={site.id} className="flex flex-col justify-between">
                <CardHeader className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <CardTitle className="truncate">{site.name}</CardTitle>
                      <CardDescription className="mt-0.5 font-mono text-xs">
                        {site.slug}
                      </CardDescription>
                    </div>
                    <div className="flex flex-wrap items-center justify-end gap-1.5">
                      {site.isDefault && <Badge variant="default">Mặc định</Badge>}
                      <Badge variant={site.wpStatus === 'CONNECTED' ? 'success' : 'secondary'}>
                        {site.wpStatus === 'CONNECTED' && <CheckCircle2 className="h-3 w-3" />}
                        WP: {site.wpStatus === 'CONNECTED' ? 'Đã kết nối' : 'Chưa kết nối'}
                      </Badge>
                      <Badge variant={site.wcStatus === 'CONNECTED' ? 'success' : 'secondary'}>
                        {site.wcStatus === 'CONNECTED' && <CheckCircle2 className="h-3 w-3" />}
                        WC: {site.wcStatus === 'CONNECTED' ? 'Đã kết nối' : 'Chưa kết nối'}
                      </Badge>
                    </div>
                  </div>
                </CardHeader>

                <CardContent className="space-y-2 pt-0">
                  <div className="rounded-md bg-muted/50 px-2.5 py-1.5 text-xs">
                    <span className="text-muted-foreground">WordPress: </span>
                    <span className="break-all font-mono text-foreground">
                      {site.wpSiteUrl || 'Chưa cấu hình URL'}
                    </span>
                  </div>
                  <div className="rounded-md bg-muted/50 px-2.5 py-1.5 text-xs">
                    <span className="text-muted-foreground">Search Console: </span>
                    <span className="break-all font-mono text-foreground">
                      {site.gscSiteUrl || 'Chưa chọn Property'}
                    </span>
                  </div>
                </CardContent>

                <CardFooter className="justify-between">
                  {sites.length > 1 ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-muted-foreground hover:text-destructive"
                      onClick={() => setArchiveTarget(site)}
                    >
                      <Archive className="h-3.5 w-3.5" />
                      Lưu trữ
                    </Button>
                  ) : (
                    <span className="text-xs text-muted-foreground">Website mặc định</span>
                  )}
                  <Button size="sm" variant="outline" onClick={() => openEditSiteSheet(site)}>
                    <Settings2 className="h-3.5 w-3.5" />
                    Cấu hình
                  </Button>
                </CardFooter>
              </Card>
            ))}
          </div>
        )}
      </section>

      <SeoSiteManagerSheet
        open={siteSheetOpen}
        onOpenChange={setSiteSheetOpen}
        site={editingSite}
        canDelete={sites.length > 1}
        onSaved={async () => {
          setSiteSheetOpen(false)
          await refreshSites()
        }}
        onWpSaved={async (saved) => {
          setEditingSite((prev) => (prev && prev.id === saved.id ? saved : prev))
          await refreshSites()
        }}
        onDeleted={async () => {
          setSiteSheetOpen(false)
          await refreshSites()
        }}
      />

      <GoogleIntegrationSheet
        open={activeDrawer === 'google'}
        onClose={() => setActiveDrawer(null)}
        googleRow={googleRow}
        hasGscScope={hasGscScope}
        savedGscSiteUrl={savedGscSiteUrl}
        gscSites={gscSites}
        setGscSites={setGscSites}
        selectedGscSite={selectedGscSite}
        setSelectedGscSite={setSelectedGscSite}
        googleSpreadsheet={googleSpreadsheet}
        setGoogleSpreadsheet={setGoogleSpreadsheet}
        googleSheets={googleSheets}
        setGoogleSheets={setGoogleSheets}
        onSaved={async () => {
          await Promise.all([refreshIntegrations(), refreshSites()])
        }}
      />

      <AiIntegrationSheet
        open={activeDrawer === 'ai'}
        onClose={() => setActiveDrawer(null)}
        ai={ai}
        setAi={setAi}
        onSaved={refreshIntegrations}
      />

      <ZaloIntegrationSheet
        open={activeDrawer === 'zalo'}
        onClose={() => setActiveDrawer(null)}
        zalo={zalo}
        setZalo={setZalo}
        onSaved={refreshIntegrations}
      />

      <SerperIntegrationSheet
        open={activeDrawer === 'serper'}
        onClose={() => setActiveDrawer(null)}
        serperRow={serperRow}
        onSaved={refreshIntegrations}
      />

      <BrowserRenderingIntegrationSheet
        open={activeDrawer === 'browser-rendering'}
        onClose={() => setActiveDrawer(null)}
        row={browserRenderingRow}
        onSaved={refreshIntegrations}
      />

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

      <ConfirmDialog
        open={Boolean(archiveTarget)}
        onOpenChange={(open) => {
          if (!open) setArchiveTarget(null)
        }}
        title={`Lưu trữ website "${archiveTarget?.name ?? ''}"?`}
        description="Website sẽ được chuyển sang trạng thái lưu trữ và các công việc SEO tự động liên quan sẽ bị tạm dừng. Dữ liệu lịch sử vẫn được giữ nguyên."
        confirmLabel="Lưu trữ website"
        variant="destructive"
        loading={archiveTarget !== null && busyAction === `archive-site-${archiveTarget.id}`}
        onConfirm={confirmArchiveSite}
      />
    </div>
  )
}
