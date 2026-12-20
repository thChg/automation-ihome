import { Archive, CheckCircle2, Globe, Plug, RefreshCw, ShieldCheck, ShoppingBag } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { seoApi, type SeoBrandProfile, type SeoPostType, type SeoSite } from '../../api'
import {
  Badge,
  Button,
  ConfirmDialog,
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
  SheetFooter,
  SheetHeader,
  SheetTitle,
  Switch,
  Textarea,
} from '../../components/ui'
import { extractApiError } from '../../lib/utils'
import { validateSiteWpCredentialsSubmission } from './seo-validation'

interface SeoSiteManagerSheetProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  site: SeoSite | null
  onSaved: (site: SeoSite) => Promise<void> | void
  onWpSaved?: (site: SeoSite) => Promise<void> | void
  onDeleted?: (siteId: number) => Promise<void> | void
  canDelete?: boolean
}

interface SiteFormState {
  name: string
  slug: string
  isDefault: boolean
  gscSiteUrl: string
  wpSiteUrl: string
  wpUsername: string
  applicationPassword: string
  wcConsumerKey: string
  wcConsumerSecret: string
  brandName: string
  domain: string
  businessDescription: string
  allowedHotlinesText: string
  enabledPostTypes: SeoPostType[]
  excludedUrlPrefixesText: string
  slugPrefix: string
  mcpNamespace: string
  customPromptNotes: string
}

const POST_TYPE_OPTIONS: ReadonlyArray<{ value: SeoPostType; label: string; hint: string }> = [
  { value: 'post', label: 'Bài viết (post)', hint: 'Blog / tin tức / hướng dẫn' },
  { value: 'product', label: 'Sản phẩm (product)', hint: 'WooCommerce — chỉ sửa Meta' },
  { value: 'page', label: 'Trang tĩnh (page)', hint: 'Landing page / giới thiệu' },
]

function createInitialFormState(site: SeoSite | null): SiteFormState {
  return {
    name: site?.name ?? '',
    slug: site?.slug ?? '',
    isDefault: site?.isDefault ?? false,
    gscSiteUrl: site?.gscSiteUrl ?? '',
    wpSiteUrl: site?.wpSiteUrl ?? '',
    wpUsername: site?.wpUsername ?? '',
    applicationPassword: '',
    wcConsumerKey: '',
    wcConsumerSecret: '',
    brandName: site?.brandProfile.brandName ?? '',
    domain: site?.brandProfile.domain ?? '',
    businessDescription: site?.brandProfile.businessDescription ?? '',
    allowedHotlinesText: (site?.brandProfile.allowedHotlines ?? []).join(', '),
    enabledPostTypes:
      site?.brandProfile.enabledPostTypes && site.brandProfile.enabledPostTypes.length > 0
        ? site.brandProfile.enabledPostTypes
        : ['post', 'product'],
    excludedUrlPrefixesText: (site?.brandProfile.excludedUrlPrefixes ?? []).join(', '),
    slugPrefix: site?.brandProfile.slugPrefix ?? '',
    mcpNamespace: site?.brandProfile.mcpNamespace || 'ihome',
    customPromptNotes: site?.brandProfile.customPromptNotes ?? '',
  }
}

function parseListInput(raw: string): string[] {
  const result: string[] = []
  const seen = new Set<string>()
  for (const part of raw.split(/[\n,]+/)) {
    const trimmed = part.trim()
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    result.push(trimmed)
  }
  return result
}

interface SeoSiteManagerFormProps {
  initialSite: SeoSite | null
  canDelete: boolean
  onRequestClose: () => void
  onPartialCreate: (site: SeoSite) => void
  onSaved: (site: SeoSite) => Promise<void> | void
  onWpSaved: (site: SeoSite) => Promise<void> | void
  onDeleted?: (siteId: number) => Promise<void> | void
}

function SeoSiteManagerForm({
  initialSite,
  canDelete,
  onRequestClose,
  onPartialCreate,
  onSaved,
  onWpSaved,
  onDeleted,
}: SeoSiteManagerFormProps) {
  const [persistedSite, setPersistedSite] = useState<SeoSite | null>(initialSite)
  const [form, setForm] = useState<SiteFormState>(() => createInitialFormState(initialSite))
  const [gscOptions, setGscOptions] = useState<Array<{ siteUrl: string; permissionLevel: string }>>([])
  const [manualGscMode, setManualGscMode] = useState(false)
  const [busyAction, setBusyAction] = useState<'save-site' | 'load-gsc' | 'save-wp' | 'save-wc' | 'delete-site' | null>(null)
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false)

  const isEditMode = persistedSite !== null

  const savedGscUrl = (persistedSite?.gscSiteUrl ?? '').trim()
  const validLoadedGsc = gscOptions.filter((item) => item.siteUrl.trim().length > 0)
  const gscSelectOptions = [
    ...(savedGscUrl && !validLoadedGsc.some((item) => item.siteUrl === savedGscUrl)
      ? [{ siteUrl: savedGscUrl, permissionLevel: 'đã lưu' }]
      : []),
    ...validLoadedGsc,
  ]

  function updateField<K extends keyof SiteFormState>(key: K, value: SiteFormState[K]) {
    setForm((prev) => ({ ...prev, [key]: value }))
  }

  function togglePostType(postType: SeoPostType, checked: boolean) {
    setForm((prev) => {
      const next = checked
        ? [...prev.enabledPostTypes, postType]
        : prev.enabledPostTypes.filter((item) => item !== postType)
      return { ...prev, enabledPostTypes: Array.from(new Set(next)) }
    })
  }

  async function handleLoadGscSites() {
    setBusyAction('load-gsc')
    try {
      const response = await seoApi.listGscSites()
      const loaded = response.data.sites.filter((item) => item.siteUrl.trim().length > 0)
      setGscOptions(loaded)
      setManualGscMode(false)
      if (loaded.length > 0 && !form.gscSiteUrl.trim()) {
        updateField('gscSiteUrl', loaded[0].siteUrl)
      }
      toast.success(`Đã tải ${loaded.length} Search Console properties`)
    } catch (err) {
      toast.error(
        extractApiError(
          err,
          'Không thể tải Search Console Properties. Hãy kiểm tra kết nối Google trong trang Cấu hình.',
        ),
      )
    } finally {
      setBusyAction(null)
    }
  }

  async function handleSaveWordPress() {
    if (!persistedSite) return
    const siteUrl = form.wpSiteUrl.trim()
    const username = form.wpUsername.trim()
    const applicationPassword = form.applicationPassword.trim()

    if (!siteUrl || !username || !applicationPassword) {
      toast.error('Vui lòng nhập đầy đủ WordPress Site URL, Username và Application Password')
      return
    }

    setBusyAction('save-wp')
    try {
      const res = await seoApi.saveSiteWordPress(persistedSite.id, {
        siteUrl,
        username,
        applicationPassword,
      })
      setPersistedSite(res.data)
      setForm((prev) => ({
        ...prev,
        wpSiteUrl: res.data.wpSiteUrl,
        wpUsername: res.data.wpUsername,
        applicationPassword: '',
      }))
      toast.success('Đã kiểm tra và lưu kết nối WordPress')
      await onWpSaved(res.data)
    } catch (err) {
      toast.error(extractApiError(err, 'Không thể kết nối WordPress. Kiểm tra URL, Username hoặc Application Password.'))
    } finally {
      setBusyAction(null)
    }
  }

  async function handleSaveWooCommerce() {
    if (!persistedSite) return
    const consumerKey = form.wcConsumerKey.trim()
    const consumerSecret = form.wcConsumerSecret.trim()
    const siteUrl = form.wpSiteUrl.trim() || persistedSite.wpSiteUrl

    if (!siteUrl) {
      toast.error('Vui lòng nhập WordPress Site URL trước khi kết nối WooCommerce')
      return
    }
    if (!consumerKey || !consumerSecret) {
      toast.error('Vui lòng nhập đầy đủ Consumer Key và Consumer Secret của WooCommerce')
      return
    }

    setBusyAction('save-wc')
    try {
      const res = await seoApi.saveSiteWooCommerceCredentials(persistedSite.id, {
        consumerKey,
        consumerSecret,
        siteUrl,
      })
      const { categories, ...savedSite } = res.data
      setPersistedSite(savedSite)
      setForm((prev) => ({
        ...prev,
        wcConsumerKey: '',
        wcConsumerSecret: '',
      }))
      toast.success(
        `Đã kết nối WooCommerce thành công (${categories.length} danh mục sản phẩm)`,
      )
      await onWpSaved(savedSite)
    } catch (err) {
      toast.error(
        extractApiError(
          err,
          'Không thể kết nối WooCommerce REST API. Kiểm tra Consumer Key, Consumer Secret và quyền Đọc/Ghi.',
        ),
      )
    } finally {
      setBusyAction(null)
    }
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()

    const trimmedName = form.name.trim()
    if (!trimmedName) {
      toast.error('Vui lòng nhập tên website')
      return
    }

    if (form.enabledPostTypes.length === 0) {
      toast.error('Vui lòng chọn ít nhất một loại bài viết được phép tối ưu')
      return
    }

    const wpSiteUrl = form.wpSiteUrl.trim()
    const wpUsername = form.wpUsername.trim()
    const applicationPassword = form.applicationPassword.trim()
    const wpValidation = validateSiteWpCredentialsSubmission({
      isEditMode,
      persistedWpUsername: persistedSite?.wpUsername,
      wpSiteUrl,
      wpUsername,
      applicationPassword,
    })

    if (!wpValidation.ok) {
      toast.error(wpValidation.error)
      return
    }

    const shouldSaveWp = wpValidation.shouldSaveWp

    const brandProfile: Partial<SeoBrandProfile> = {
      brandName: form.brandName.trim() || trimmedName,
      domain: form.domain.trim(),
      businessDescription: form.businessDescription.trim(),
      language: 'vi',
      allowedHotlines: parseListInput(form.allowedHotlinesText),
      enabledPostTypes: form.enabledPostTypes,
      excludedUrlPrefixes: parseListInput(form.excludedUrlPrefixesText),
      slugPrefix: form.slugPrefix.trim(),
      mcpNamespace: form.mcpNamespace.trim() || 'ihome',
      customPromptNotes: form.customPromptNotes.trim(),
    }

    setBusyAction('save-site')
    try {
      if (isEditMode && persistedSite) {
        const updatedRes = await seoApi.updateSite(persistedSite.id, {
          name: trimmedName,
          slug: form.slug.trim() || undefined,
          gscSiteUrl: form.gscSiteUrl.trim(),
          wpSiteUrl,
          brandProfile,
          isDefault: form.isDefault,
        })

        if (shouldSaveWp) {
          try {
            const wpRes = await seoApi.saveSiteWordPress(persistedSite.id, {
              siteUrl: wpSiteUrl,
              username: wpUsername,
              applicationPassword,
            })
            setPersistedSite(wpRes.data)
            setForm((prev) => ({
              ...prev,
              wpSiteUrl: wpRes.data.wpSiteUrl,
              wpUsername: wpRes.data.wpUsername,
              applicationPassword: '',
            }))
            toast.success(`Đã cập nhật website "${wpRes.data.name}" và lưu kết nối WordPress`)
            await onSaved(wpRes.data)
            return
          } catch (wpErr) {
            setPersistedSite(updatedRes.data)
            await onWpSaved(updatedRes.data)
            toast.error(
              extractApiError(
                wpErr,
                'Đã lưu thông tin website nhưng kiểm tra kết nối WordPress thất bại. Vui lòng kiểm tra lại thông tin WordPress.',
              ),
            )
            return
          }
        }

        toast.success(`Đã cập nhật website "${updatedRes.data.name}"`)
        await onSaved(updatedRes.data)
        return
      }

      const createdRes = await seoApi.createSite({
        name: trimmedName,
        slug: form.slug.trim() || undefined,
        gscSiteUrl: form.gscSiteUrl.trim() || undefined,
        wpSiteUrl: wpSiteUrl || undefined,
        brandProfile,
        isDefault: form.isDefault,
      })

      const createdSite = createdRes.data
      if (shouldSaveWp) {
        try {
          const wpRes = await seoApi.saveSiteWordPress(createdSite.id, {
            siteUrl: wpSiteUrl,
            username: wpUsername,
            applicationPassword,
          })
          toast.success(`Đã tạo website "${wpRes.data.name}" và kết nối WordPress`)
          await onSaved(wpRes.data)
          return
        } catch (wpErr) {
          setPersistedSite(createdSite)
          onPartialCreate(createdSite)
          setForm((prev) => ({
            ...prev,
            slug: createdSite.slug,
            wpSiteUrl: createdSite.wpSiteUrl || prev.wpSiteUrl,
          }))
          toast.error(
            extractApiError(
              wpErr,
              'Đã tạo website nhưng kiểm tra kết nối WordPress thất bại. Vui lòng kiểm tra lại thông tin WordPress.',
            ),
          )
          return
        }
      }

      toast.success(`Đã tạo website "${createdSite.name}"`)
      await onSaved(createdSite)
    } catch (err) {
      toast.error(extractApiError(err, isEditMode ? 'Không thể cập nhật website SEO' : 'Không thể tạo website SEO'))
    } finally {
      setBusyAction(null)
    }
  }

  async function handleConfirmDelete() {
    if (!persistedSite) return
    setBusyAction('delete-site')
    try {
      await seoApi.deleteSite(persistedSite.id)
      setConfirmDeleteOpen(false)
      toast.success(`Đã lưu trữ website "${persistedSite.name}"`)
      await onDeleted?.(persistedSite.id)
    } catch (err) {
      toast.error(extractApiError(err, 'Không thể lưu trữ website SEO'))
    } finally {
      setBusyAction(null)
    }
  }

  const isBusy = busyAction !== null

  return (
    <>
      <SheetHeader>
        <SheetTitle>{isEditMode ? `Quản lý site: ${persistedSite.name}` : 'Thêm website SEO mới'}</SheetTitle>
        <SheetDescription>
          Cấu hình Google Search Console Property, kết nối WordPress và hồ sơ thương hiệu (Brand Profile &amp; Guardrails) cho từng website.
        </SheetDescription>
      </SheetHeader>

      <SheetBody>
        <form id="seo-site-manager-form" className="space-y-6" onSubmit={(e) => void handleSubmit(e)}>
          {/* Basic info */}
          <section className="space-y-4">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              <Globe className="h-3.5 w-3.5 text-primary" />
              <span>Thông tin website</span>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="site-name">Tên website *</Label>
                <Input
                  id="site-name"
                  required
                  placeholder="VD: iHome Store"
                  value={form.name}
                  onChange={(e) => updateField('name', e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="site-slug">Slug (tùy chọn)</Label>
                <Input
                  id="site-slug"
                  className="font-mono"
                  placeholder="Tự sinh từ tên nếu để trống"
                  value={form.slug}
                  onChange={(e) => updateField('slug', e.target.value)}
                />
              </div>
            </div>

            <div className="flex items-center justify-between gap-4 rounded-lg border border-border bg-muted/30 p-3.5">
              <div>
                <p className="text-sm font-medium text-foreground">Đặt làm website mặc định</p>
                <p className="text-xs text-muted-foreground">
                  {persistedSite?.isDefault
                    ? 'Website này đang là mặc định. Hãy đặt một website khác làm mặc định để chuyển đổi.'
                    : 'Tự động chọn khi mở trang SEO nếu chưa chọn site khác'}
                </p>
              </div>
              <Switch
                checked={form.isDefault}
                disabled={Boolean(persistedSite?.isDefault)}
                aria-label="Đặt làm website mặc định"
                onCheckedChange={(checked) => updateField('isDefault', checked)}
              />
            </div>
          </section>

          {/* Google Search Console */}
          <section className="space-y-3 border-t border-border pt-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5">
                <Label>Google Search Console Property</Label>
                <p className="text-[11px] text-muted-foreground">
                  Dùng chung tài khoản Google OAuth đã kết nối trên hệ thống
                </p>
              </div>
              <div className="flex items-center gap-2">
                {gscSelectOptions.length > 0 && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => setManualGscMode((prev) => !prev)}
                  >
                    {manualGscMode ? 'Chọn từ danh sách' : 'Nhập tay'}
                  </Button>
                )}
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  loading={busyAction === 'load-gsc'}
                  disabled={isBusy && busyAction !== 'load-gsc'}
                  onClick={() => void handleLoadGscSites()}
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Tải từ Google
                </Button>
              </div>
            </div>

            {gscSelectOptions.length > 0 && !manualGscMode ? (
              <Select
                value={form.gscSiteUrl.trim() ? form.gscSiteUrl.trim() : undefined}
                onValueChange={(value) => updateField('gscSiteUrl', value)}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Chọn property (VD: sc-domain:example.com)" />
                </SelectTrigger>
                <SelectContent>
                  {gscSelectOptions.map((item) => (
                    <SelectItem key={item.siteUrl} value={item.siteUrl}>
                      {item.siteUrl} ({item.permissionLevel})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <Input
                id="site-gsc-url"
                className="font-mono"
                placeholder="sc-domain:example.com hoặc https://example.com/"
                value={form.gscSiteUrl}
                onChange={(e) => updateField('gscSiteUrl', e.target.value)}
              />
            )}
          </section>

          {/* WordPress Connection */}
          <section className="space-y-4 border-t border-border pt-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                <Plug className="h-3.5 w-3.5 text-primary" />
                <span>Kết nối WordPress (REST API)</span>
              </div>
              {isEditMode && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge variant={persistedSite.wpStatus === 'CONNECTED' ? 'success' : 'warning'}>
                    WP: {persistedSite.wpStatus === 'CONNECTED' ? 'Đã kết nối' : 'Chưa kết nối'}
                  </Badge>
                  <Badge variant={persistedSite.wcStatus === 'CONNECTED' ? 'success' : 'secondary'}>
                    WC: {persistedSite.wcStatus === 'CONNECTED' ? 'Đã kết nối' : 'Chưa kết nối'}
                  </Badge>
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="site-wp-url">WordPress Site URL</Label>
              <Input
                id="site-wp-url"
                className="font-mono"
                placeholder="https://example.com"
                value={form.wpSiteUrl}
                onChange={(e) => updateField('wpSiteUrl', e.target.value)}
              />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="site-wp-username">WordPress Username</Label>
                <Input
                  id="site-wp-username"
                  placeholder="admin"
                  value={form.wpUsername}
                  onChange={(e) => updateField('wpUsername', e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="site-wp-password">Application Password</Label>
                <Input
                  id="site-wp-password"
                  type="password"
                  autoComplete="new-password"
                  placeholder={isEditMode ? 'Nhập để cập nhật mật khẩu mới' : 'xxxx xxxx xxxx xxxx'}
                  value={form.applicationPassword}
                  onChange={(e) => updateField('applicationPassword', e.target.value)}
                />
              </div>
            </div>

            {isEditMode ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-muted/20 p-3">
                <p className="text-xs text-muted-foreground">
                  Kiểm tra xác thực REST API và lưu thông tin đăng nhập WordPress riêng cho site này.
                </p>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  loading={busyAction === 'save-wp'}
                  disabled={isBusy && busyAction !== 'save-wp'}
                  onClick={() => void handleSaveWordPress()}
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Kiểm tra &amp; Lưu WordPress
                </Button>
              </div>
            ) : (
              <p className="text-[11px] text-muted-foreground">
                Nếu nhập đủ URL, Username và Application Password, hệ thống sẽ tự động kiểm tra và lưu kết nối WordPress ngay khi tạo site.
              </p>
            )}
          </section>

          {/* WooCommerce REST API v3 */}
          <section className="space-y-4 border-t border-border pt-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                <ShoppingBag className="h-3.5 w-3.5 text-primary" />
                <span>Kết nối WooCommerce (REST API v3)</span>
              </div>
              {isEditMode && (
                <Badge variant={persistedSite.wcStatus === 'CONNECTED' ? 'success' : 'secondary'}>
                  {persistedSite.wcStatus === 'CONNECTED' ? 'Đã kết nối' : 'Chưa kết nối'}
                </Badge>
              )}
            </div>

            {isEditMode ? (
              <>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="site-wc-key">Consumer Key (ck_...)</Label>
                    <Input
                      id="site-wc-key"
                      type="password"
                      autoComplete="new-password"
                      className="font-mono"
                      placeholder={
                        persistedSite.wcStatus === 'CONNECTED'
                          ? 'Nhập để cập nhật Consumer Key mới'
                          : 'ck_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx'
                      }
                      value={form.wcConsumerKey}
                      onChange={(e) => updateField('wcConsumerKey', e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="site-wc-secret">Consumer Secret (cs_...)</Label>
                    <Input
                      id="site-wc-secret"
                      type="password"
                      autoComplete="new-password"
                      className="font-mono"
                      placeholder={
                        persistedSite.wcStatus === 'CONNECTED'
                          ? 'Nhập để cập nhật Consumer Secret mới'
                          : 'cs_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx'
                      }
                      value={form.wcConsumerSecret}
                      onChange={(e) => updateField('wcConsumerSecret', e.target.value)}
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-muted/20 p-3">
                  <p className="text-xs text-muted-foreground">
                    WooCommerce → Cài đặt → Nâng cao → REST API, quyền Đọc/Ghi.
                  </p>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    loading={busyAction === 'save-wc'}
                    disabled={isBusy && busyAction !== 'save-wc'}
                    onClick={() => void handleSaveWooCommerce()}
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Kiểm tra &amp; Lưu WooCommerce
                  </Button>
                </div>
              </>
            ) : (
              <p className="text-[11px] text-muted-foreground">
                Sau khi tạo website, bạn có thể mở lại phần cấu hình để kết nối WooCommerce REST API v3 (Consumer Key &amp; Consumer Secret, quyền Đọc/Ghi).
              </p>
            )}
          </section>

          {/* Brand Profile & Guardrails */}
          <section className="space-y-4 border-t border-border pt-5">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              <ShieldCheck className="h-3.5 w-3.5 text-primary" />
              <span>Brand Profile &amp; Guardrails</span>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="brand-name">Tên thương hiệu</Label>
                <Input
                  id="brand-name"
                  placeholder="VD: iHome Store"
                  value={form.brandName}
                  onChange={(e) => updateField('brandName', e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="brand-domain">Domain chính</Label>
                <Input
                  id="brand-domain"
                  className="font-mono"
                  placeholder="example.com"
                  value={form.domain}
                  onChange={(e) => updateField('domain', e.target.value)}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="brand-desc">Mô tả doanh nghiệp / ngành hàng</Label>
              <Textarea
                id="brand-desc"
                rows={2}
                placeholder="VD: Robot hút bụi lau nhà, thiết bị gia dụng thông minh chính hãng..."
                value={form.businessDescription}
                onChange={(e) => updateField('businessDescription', e.target.value)}
              />
            </div>

            <div className="space-y-2">
              <Label>Loại nội dung được phép tối ưu</Label>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {POST_TYPE_OPTIONS.map((option) => {
                  const checked = form.enabledPostTypes.includes(option.value)
                  return (
                    <label
                      key={option.value}
                      className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-border bg-card p-2.5 text-xs hover:bg-muted/40"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => togglePostType(option.value, e.target.checked)}
                        className="mt-0.5 h-4 w-4 accent-[#72a440]"
                      />
                      <div className="min-w-0">
                        <p className="font-medium text-foreground">{option.label}</p>
                        <p className="text-[11px] text-muted-foreground">{option.hint}</p>
                      </div>
                    </label>
                  )
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="brand-hotlines">Hotline được phép (phân cách dấu phẩy)</Label>
                <Input
                  id="brand-hotlines"
                  className="font-mono"
                  placeholder="0905663883, 0909123456"
                  value={form.allowedHotlinesText}
                  onChange={(e) => updateField('allowedHotlinesText', e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="brand-excluded">URL prefix loại trừ (phân cách dấu phẩy)</Label>
                <Input
                  id="brand-excluded"
                  className="font-mono"
                  placeholder="/cart, /checkout, /tai-khoan"
                  value={form.excludedUrlPrefixesText}
                  onChange={(e) => updateField('excludedUrlPrefixesText', e.target.value)}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="brand-slug-prefix">Tiền tố slug bài viết AI</Label>
                <Input
                  id="brand-slug-prefix"
                  className="font-mono"
                  placeholder="ihome"
                  value={form.slugPrefix}
                  onChange={(e) => updateField('slugPrefix', e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="brand-mcp-ns">MCP Namespace</Label>
                <Input
                  id="brand-mcp-ns"
                  className="font-mono"
                  placeholder="ihome"
                  value={form.mcpNamespace}
                  onChange={(e) => updateField('mcpNamespace', e.target.value)}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="brand-notes">Ghi chú prompt AI bổ sung (tùy chọn)</Label>
              <Textarea
                id="brand-notes"
                rows={2}
                placeholder="VD: Nhấn mạnh bảo hành 24 tháng, giao hàng toàn quốc..."
                value={form.customPromptNotes}
                onChange={(e) => updateField('customPromptNotes', e.target.value)}
              />
            </div>
          </section>
        </form>
      </SheetBody>

      <SheetFooter className="justify-between">
        <div>
          {isEditMode && canDelete && (
            <Button
              type="button"
              variant="destructive-outline"
              disabled={isBusy}
              onClick={() => setConfirmDeleteOpen(true)}
            >
              <Archive className="h-4 w-4" />
              Lưu trữ site
            </Button>
          )}
        </div>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={isBusy}
            onClick={onRequestClose}
          >
            Hủy
          </Button>
          <Button
            type="submit"
            form="seo-site-manager-form"
            loading={busyAction === 'save-site'}
            disabled={isBusy && busyAction !== 'save-site'}
          >
            {isEditMode ? 'Lưu thay đổi' : 'Tạo website'}
          </Button>
        </div>
      </SheetFooter>

      {isEditMode && persistedSite && (
        <ConfirmDialog
          open={confirmDeleteOpen}
          onOpenChange={setConfirmDeleteOpen}
          title={`Lưu trữ website "${persistedSite.name}"?`}
          description="Website sẽ được chuyển sang trạng thái lưu trữ và các job SEO tự động liên quan sẽ bị tạm dừng. Dữ liệu lịch sử vẫn được giữ nguyên."
          confirmLabel="Lưu trữ website"
          variant="destructive"
          loading={busyAction === 'delete-site'}
          onConfirm={handleConfirmDelete}
        />
      )}
    </>
  )
}

export function SeoSiteManagerSheet({
  open,
  onOpenChange,
  site,
  onSaved,
  onWpSaved,
  onDeleted,
  canDelete = true,
}: SeoSiteManagerSheetProps) {
  const [partialCreatedSite, setPartialCreatedSite] = useState<SeoSite | null>(null)

  function handleOpenChange(nextOpen: boolean) {
    if (!nextOpen && partialCreatedSite) {
      const created = partialCreatedSite
      setPartialCreatedSite(null)
      void onSaved(created)
      return
    }
    if (!nextOpen) {
      setPartialCreatedSite(null)
    }
    onOpenChange(nextOpen)
  }

  return (
    <Sheet open={open} onOpenChange={handleOpenChange}>
      <SheetContent className="max-w-2xl">
        {open && (
          <SeoSiteManagerForm
            key={`${open ? 'open' : 'closed'}-${site?.id ?? 'new'}`}
            initialSite={site}
            canDelete={canDelete}
            onRequestClose={() => handleOpenChange(false)}
            onPartialCreate={setPartialCreatedSite}
            onSaved={async (savedSite) => {
              setPartialCreatedSite(null)
              await onSaved(savedSite)
            }}
            onWpSaved={async (savedSite) => {
              setPartialCreatedSite(null)
              if (onWpSaved) {
                await onWpSaved(savedSite)
              } else {
                await onSaved(savedSite)
              }
            }}
            onDeleted={async (deletedSiteId) => {
              setPartialCreatedSite(null)
              await onDeleted?.(deletedSiteId)
            }}
          />
        )}
      </SheetContent>
    </Sheet>
  )
}
