import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Globe,
  MessageSquare,
  Settings2,
  Sparkles,
  Unplug,
} from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { automationApi, type Integration } from '../../api'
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
  PageHeader,
  Skeleton,
} from '../../components/ui'
import { extractApiError } from '../../lib/utils'
import { AiIntegrationSheet } from './integrations/AiIntegrationSheet'
import { GoogleIntegrationSheet } from './integrations/GoogleIntegrationSheet'
import { WordPressIntegrationSheet } from './integrations/WordPressIntegrationSheet'
import { ZaloIntegrationSheet } from './integrations/ZaloIntegrationSheet'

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
    icon: ReactNode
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
        onSaved={refreshIntegrations}
      />

      <WordPressIntegrationSheet
        open={activeDrawer === 'wordpress'}
        onClose={() => setActiveDrawer(null)}
        wordPress={wordPress}
        setWordPress={setWordPress}
        onSaved={refreshIntegrations}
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
