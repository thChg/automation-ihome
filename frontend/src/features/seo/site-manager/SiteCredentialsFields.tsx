import { CheckCircle2, Plug, ShoppingBag } from 'lucide-react'
import type { SeoSite } from '../../../api'
import { Badge, Button, Input, Label } from '../../../components/ui'
import type { SiteFormState } from './site-form-state'

export interface SiteCredentialsFieldsProps {
  form: SiteFormState
  persistedSite: SeoSite | null
  busyAction: string | null
  isBusy: boolean
  updateField: <K extends keyof SiteFormState>(key: K, value: SiteFormState[K]) => void
  onSaveWordPress: () => void
  onSaveWooCommerce: () => void
}

export function SiteCredentialsFields({
  form,
  persistedSite,
  busyAction,
  isBusy,
  updateField,
  onSaveWordPress,
  onSaveWooCommerce,
}: SiteCredentialsFieldsProps) {
  const isEditMode = Boolean(persistedSite)

  return (
    <>
      {/* WordPress Connection */}
      <section className="space-y-4 border-t border-border pt-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            <Plug className="h-3.5 w-3.5 text-primary" />
            <span>Kết nối WordPress (REST API)</span>
          </div>
          {persistedSite && (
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
              onClick={onSaveWordPress}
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
          {persistedSite && (
            <Badge variant={persistedSite.wcStatus === 'CONNECTED' ? 'success' : 'secondary'}>
              {persistedSite.wcStatus === 'CONNECTED' ? 'Đã kết nối' : 'Chưa kết nối'}
            </Badge>
          )}
        </div>

        {persistedSite ? (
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
                onClick={onSaveWooCommerce}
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
    </>
  )
}
