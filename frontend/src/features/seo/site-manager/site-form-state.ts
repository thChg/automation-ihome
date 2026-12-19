import type { SeoPostType, SeoSite } from '../../../api'

export interface SiteFormState {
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
  competitorDomainsText: string
  slugPrefix: string
  mcpNamespace: string
  customPromptNotes: string
}

export const POST_TYPE_OPTIONS: ReadonlyArray<{ value: SeoPostType; label: string; hint: string }> = [
  { value: 'post', label: 'Bài viết (post)', hint: 'Blog / tin tức / hướng dẫn' },
  { value: 'product', label: 'Sản phẩm (product)', hint: 'WooCommerce — chỉ sửa Meta' },
  { value: 'page', label: 'Trang tĩnh (page)', hint: 'Landing page / giới thiệu' },
]

export function createInitialFormState(site: SeoSite | null): SiteFormState {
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
    competitorDomainsText: (site?.brandProfile.competitorDomains ?? []).join('\n'),
    slugPrefix: site?.brandProfile.slugPrefix ?? '',
    mcpNamespace: site?.brandProfile.mcpNamespace || 'ihome',
    customPromptNotes: site?.brandProfile.customPromptNotes ?? '',
  }
}

export function parseListInput(raw: string): string[] {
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
