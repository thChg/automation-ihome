import { ShieldCheck } from 'lucide-react'
import type { SeoPostType } from '../../../api'
import { Input, Label, Textarea } from '../../../components/ui'
import { POST_TYPE_OPTIONS, type SiteFormState } from './site-form-state'

export interface SiteBrandProfileFieldsProps {
  form: SiteFormState
  updateField: <K extends keyof SiteFormState>(key: K, value: SiteFormState[K]) => void
  togglePostType: (postType: SeoPostType, checked: boolean) => void
}

export function SiteBrandProfileFields({
  form,
  updateField,
  togglePostType,
}: SiteBrandProfileFieldsProps) {
  return (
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
        <Label htmlFor="brand-competitors">Trang đại lý / đối thủ theo dõi giá (mỗi dòng hoặc dấu phẩy)</Label>
        <Textarea
          id="brand-competitors"
          rows={3}
          className="font-mono text-xs"
          placeholder={'cellphones.com.vn\ngigadigital.vn\ndienmayxanh.com\nmihanoi.vn'}
          value={form.competitorDomainsText}
          onChange={(e) => updateField('competitorDomainsText', e.target.value)}
        />
        <p className="text-[11px] text-muted-foreground">
          Khi quét giá thị trường cho website này, hệ thống sẽ ưu tiên tìm và đọc giá trực tiếp từ các tên miền trên (để trống sẽ dùng danh sách mặc định).
        </p>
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
  )
}
