import { HTTPException } from 'hono/http-exception'
import type {
  SeoSiteRecord,
  SiteWooCommerceCredentials,
  SiteWordPressCredentials,
} from '../seo/sites'
import { McpWordPressSeoAdapter } from '../seo/wp-adapter'
import { syncRankMathSeoMeta } from '../seo/wp-publisher'
import { buildBasicAuth, parseHttpSiteOrigin } from './media'

export { assertSafeExternalUrl, fetchSafeExternalResponse } from '../lib/safe-fetch'
export type { SafeFetchOptions } from '../lib/safe-fetch'
export {
  MAX_IMAGE_UPLOAD_BYTES,
  uploadImageToWordPressMedia,
  stripImagePlaceholders,
  insertInlineImagesIntoHtml,
  ensureDistinctImageAlts,
} from './media'
export type { EnsureDistinctImageAltsParams } from './media'
export { discoverVerifiedProductLinks } from './link-discovery'
export type {
  VerifiedProductLinkItem,
  DiscoveredProductLinks,
  DiscoverVerifiedProductLinksParams,
} from './link-discovery'

export interface WooCategoryItem {
  id: number
  name: string
  slug: string
  parent: number
  count: number
}

export interface WooProductSpec {
  name: string
  value: string
}

export interface PublishWooProductParams {
  site: SeoSiteRecord | null
  wcCredentials: SiteWooCommerceCredentials
  wpCredentials: SiteWordPressCredentials
  name: string
  slug: string
  shortDescriptionHtml: string
  descriptionHtml: string
  regularPrice?: number | null
  salePrice?: number | null
  sku?: string
  stockStatus?: 'instock' | 'outofstock'
  categoryIds?: number[]
  mediaIds?: number[]
  specs?: WooProductSpec[]
  publicationMode: 'DRAFT' | 'PUBLISH'
  existingWcProductId?: number | null
  focusKeyword?: string
  seoKeywords?: string[]
  seoTitle?: string
  metaDescription?: string
}

export async function listWooCommerceCategories(
  creds: SiteWooCommerceCredentials,
): Promise<WooCategoryItem[]> {
  const origin = parseHttpSiteOrigin(creds.siteUrl, 'WooCommerce site URL')
  const authorization = buildBasicAuth(creds.consumerKey, creds.consumerSecret)

  const response = await fetch(
    `${origin}/wp-json/wc/v3/products/categories?per_page=100&hide_empty=false`,
    {
      headers: {
        authorization,
        accept: 'application/json',
      },
      signal: AbortSignal.timeout(25_000),
    },
  )

  if (!response.ok) {
    const errText = await response.text().catch(() => '')
    throw new Error(`WooCommerce categories API HTTP ${response.status}: ${errText.slice(0, 160)}`)
  }

  const raw = (await response.json()) as unknown
  if (!Array.isArray(raw)) {
    throw new Error('WooCommerce categories API returned non-array payload')
  }

  return raw
    .map((item) => {
      const rec = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>
      return {
        id: Number(rec.id),
        name: String(rec.name ?? '').trim(),
        slug: String(rec.slug ?? '').trim(),
        parent: Number(rec.parent ?? 0),
        count: Number(rec.count ?? 0),
      }
    })
    .filter((cat) => Number.isSafeInteger(cat.id) && cat.id > 0 && cat.name.length > 0)
}

export async function verifyWooCommerceConnection(
  creds: SiteWooCommerceCredentials,
): Promise<WooCategoryItem[]> {
  parseHttpSiteOrigin(creds.siteUrl, 'WooCommerce site URL')
  if (!creds.consumerKey.trim() || !creds.consumerSecret.trim()) {
    throw new HTTPException(400, { message: 'Consumer Key và Consumer Secret WooCommerce là bắt buộc' })
  }

  try {
    return await listWooCommerceCategories(creds)
  } catch (error) {
    if (error instanceof HTTPException) throw error
    const detail = error instanceof Error ? error.message : String(error)
    throw new HTTPException(400, {
      message: `Kết nối WooCommerce thất bại. Vui lòng kiểm tra Consumer Key/Secret và quyền Read/Write (${detail.slice(0, 120)})`,
    })
  }
}

function formatWooPrice(value?: number | null): string {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return ''
  return String(Math.round(value))
}

export async function publishProductToWooCommerce(
  params: PublishWooProductParams,
): Promise<{ id: number; url: string; status: string }> {
  const origin = parseHttpSiteOrigin(params.wcCredentials.siteUrl, 'WooCommerce site URL')
  const wcAuth = buildBasicAuth(params.wcCredentials.consumerKey, params.wcCredentials.consumerSecret)
  const productsUrl = `${origin}/wp-json/wc/v3/products`

  const name = params.name.trim()
  if (!name) {
    throw new HTTPException(400, { message: 'Tên sản phẩm là bắt buộc' })
  }

  const slug = params.slug.trim()
  const sku = (params.sku ?? '').trim()
  const existingId =
    typeof params.existingWcProductId === 'number' &&
    Number.isSafeInteger(params.existingWcProductId) &&
    params.existingWcProductId > 0
      ? params.existingWcProductId
      : null

  if (!existingId) {
    if (slug) {
      const slugLookup = await fetch(
        `${productsUrl}?slug=${encodeURIComponent(slug)}&status=any`,
        {
          headers: { authorization: wcAuth, accept: 'application/json' },
          signal: AbortSignal.timeout(25_000),
        },
      )
      if (!slugLookup.ok) {
        throw new Error(`WooCommerce slug lookup failed with status ${slugLookup.status}`)
      }
      const existingBySlug = (await slugLookup.json()) as Array<{ id?: number }>
      if (Array.isArray(existingBySlug) && existingBySlug.length > 0) {
        throw new HTTPException(409, {
          message: `Sản phẩm với Slug "${slug}" đã tồn tại trên WooCommerce. Vui lòng đổi Slug trước khi đẩy lên.`,
        })
      }
    }

    if (sku) {
      const skuLookup = await fetch(
        `${productsUrl}?sku=${encodeURIComponent(sku)}&status=any`,
        {
          headers: { authorization: wcAuth, accept: 'application/json' },
          signal: AbortSignal.timeout(25_000),
        },
      )
      if (!skuLookup.ok) {
        throw new Error(`WooCommerce SKU lookup failed with status ${skuLookup.status}`)
      }
      const existingBySku = (await skuLookup.json()) as Array<{ id?: number }>
      if (Array.isArray(existingBySku) && existingBySku.length > 0) {
        throw new HTTPException(409, {
          message: `Sản phẩm với mã SKU "${sku}" đã tồn tại trên WooCommerce. Vui lòng đổi SKU trước khi đẩy lên.`,
        })
      }
    }
  }

  const status = params.publicationMode === 'PUBLISH' ? 'publish' : 'draft'
  const categoryIds = (params.categoryIds ?? []).filter((id) => Number.isSafeInteger(id) && id > 0)
  const mediaIds = (params.mediaIds ?? []).filter((id) => Number.isSafeInteger(id) && id > 0)
  const attributes = (params.specs ?? [])
    .filter((spec) => spec?.name?.trim() && spec?.value?.trim())
    .map((spec, idx) => ({
      name: spec.name.trim(),
      position: idx,
      visible: true,
      variation: false,
      options: [spec.value.trim()],
    }))

  const payload = {
    name,
    type: 'simple',
    status,
    slug,
    regular_price: formatWooPrice(params.regularPrice),
    sale_price: formatWooPrice(params.salePrice),
    sku,
    stock_status: params.stockStatus === 'outofstock' ? 'outofstock' : 'instock',
    manage_stock: false,
    categories: categoryIds.map((id) => ({ id })),
    short_description: params.shortDescriptionHtml,
    description: params.descriptionHtml,
    images: mediaIds.map((id) => ({ id })),
    attributes,
  }

  const targetUrl = existingId ? `${productsUrl}/${existingId}` : productsUrl
  const method = existingId ? 'PUT' : 'POST'
  const response = await fetch(targetUrl, {
    method,
    headers: {
      authorization: wcAuth,
      'content-type': 'application/json',
      accept: 'application/json',
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(60_000),
  })

  if (!response.ok) {
    const errText = await response.text().catch(() => '')
    throw new Error(`WooCommerce product ${method} failed (${response.status}): ${errText.slice(0, 200)}`)
  }

  const product = (await response.json()) as {
    id?: number
    permalink?: string
    link?: string
    status?: string
  }
  const productUrl = product.permalink || product.link || ''
  if (!product.id || !productUrl) {
    throw new Error('WooCommerce returned no product ID or URL')
  }

  const hasSeoMeta = Boolean(
    params.focusKeyword?.trim() || params.seoTitle?.trim() || params.metaDescription?.trim(),
  )
  if (hasSeoMeta) {
    await syncRankMathSeoMeta(
      new McpWordPressSeoAdapter(params.wpCredentials, {
        mcpNamespace: params.site?.brandProfile.mcpNamespace,
        enabledPostTypes: params.site?.brandProfile.enabledPostTypes,
      }),
      product.id,
      {
        focusKeyword: params.focusKeyword ?? '',
        seoKeywords: params.seoKeywords ?? [],
        seoTitle: params.seoTitle ?? '',
        metaDescription: params.metaDescription ?? '',
      },
    )
  }

  return {
    id: product.id,
    url: productUrl,
    status: product.status || status,
  }
}
