import { Archive, Globe, RefreshCw } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { seoApi, type SeoBrandProfile, type SeoPostType, type SeoSite } from '../../api'
import {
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
} from '../../components/ui'
import { extractApiError } from '../../lib/utils'
import { validateSiteWpCredentialsSubmission } from './seo-validation'
import {
  createInitialFormState,
  parseListInput,
  type SiteFormState,
} from './site-manager/site-form-state'
import { SiteBrandProfileFields } from './site-manager/SiteBrandProfileFields'
import { SiteCredentialsFields } from './site-manager/SiteCredentialsFields'

interface SeoSiteManagerSheetProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  site: SeoSite | null
  onSaved: (site: SeoSite) => Promise<void> | void
  onWpSaved?: (site: SeoSite) => Promise<void> | void
  onDeleted?: (siteId: number) => Promise<void> | void
  canDelete?: boolean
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
      competitorDomains: parseListInput(form.competitorDomainsText),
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

          <SiteCredentialsFields
            form={form}
            persistedSite={persistedSite}
            busyAction={busyAction}
            isBusy={isBusy}
            updateField={updateField}
            onSaveWordPress={() => void handleSaveWordPress()}
            onSaveWooCommerce={() => void handleSaveWooCommerce()}
          />

          <SiteBrandProfileFields
            form={form}
            updateField={updateField}
            togglePostType={togglePostType}
          />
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
