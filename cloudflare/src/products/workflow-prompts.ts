import { integrationCredentials } from '../integrations/service'
import type { CloudflareEnv } from '../lib/types'
import type { GeneratedWooProduct, ProductDraftImage, WcProductDraftDetail } from './types'
import type {
  DiscoveredProductLinks,
  VerifiedProductLinkItem,
  WooProductSpec,
} from './wc-client'
import type { ProductSeoAuditIssue } from './workflow-audit'
import { extractDomainHost } from './workflow-sanitize'

export interface SerperWebSnippet {
  title: string
  link: string
  snippet: string
}

const NON_MANUFACTURER_DOMAINS = [
  'shopee.', 'lazada.', 'tiki.', 'sendo.', 'tiktok.', 'facebook.', 'youtube.',
  'instagram.', 'wikipedia.', 'reddit.', 'tinhte.', 'vnexpress.', 'genk.',
  'cellphones.com.vn', 'dienmayxanh.com', 'fptshop.com.vn', 'nguyenkim.com',
  'mediamart.vn', 'pico.vn', 'hc.com.vn', 'hoanghamobile.com', 'thegioididong.com',
  'gigadigital.vn', 'mihanoi.vn', 'mivietnam.vn', 'meta.vn', 'websosanh.vn',
]

function formatVnd(amount: number): string {
  return `${Math.round(amount).toLocaleString('vi-VN')} ₫`
}

export function shouldRunSerperSpecGrounding(
  productName: string,
  specs: WooProductSpec[],
  sourceContent: string,
): boolean {
  if (specs.length < 8 || sourceContent.trim().length < 800) {
    return true
  }
  const combinedCorpus = [
    productName,
    ...specs.map((s) => `${s.name} ${s.value}`),
    sourceContent,
  ]
    .join(' ')
    .normalize('NFC')
    .toLowerCase()

  const isRobotOrVacuum = /robot|hút bụi|lau nhà|lau sàn/i.test(productName)
  if (!isRobotOrVacuum) {
    const hasPowerOrCapacity = /công suất|dung tích|kích thước|điện áp|w\b|ml\b|lít/i.test(combinedCorpus)
    return !/bảo hành/i.test(combinedCorpus) || !hasPowerOrCapacity
  }

  const hasNavigation = /điều hướng|camera|vslam|slam|lidar|laser|lds|bản đồ/i.test(combinedCorpus)
  const hasApp = /\bapp\b|ứng dụng|wi-?fi|điện thoại|weback|mi home|roborock|ecovacs|dreame/i.test(combinedCorpus)
  const hasSensors = /cảm biến|chống rơi|chống va chạm|vật cản/i.test(combinedCorpus)
  const hasWarranty = /bảo hành/i.test(combinedCorpus)
  return !hasNavigation || !hasApp || !hasSensors || !hasWarranty
}

export function detectOfficialBrandLinkFromSerper(params: {
  ownOrigin: string
  productName: string
  specs: WooProductSpec[]
  serperSnippets: SerperWebSnippet[]
  competitorDomains: string[]
}): VerifiedProductLinkItem | null {
  const ownHost = extractDomainHost(params.ownOrigin)
  const blockedCompetitors = new Set(params.competitorDomains.map((d) => d.toLowerCase()))

  const brandSpec = params.specs.find((s) =>
    /^(?:thương hiệu|hãng|brand|nhà sản xuất)$/i.test(s.name.trim()),
  )
  const rawBrand = brandSpec?.value?.trim() || ''
  if (!rawBrand) return null

  const brandSlug = rawBrand
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^a-z0-9]+/g, '')
    .trim()
  if (brandSlug.length < 3) return null

  for (const snippet of params.serperSnippets) {
    let parsed: URL
    try {
      parsed = new URL(snippet.link)
    } catch {
      continue
    }
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '')
    if (!host || (ownHost && host === ownHost)) continue
    if (blockedCompetitors.has(host)) continue
    if (NON_MANUFACTURER_DOMAINS.some((pattern) => host.includes(pattern))) continue
    const hostCompact = host.replace(/[^a-z0-9]+/g, '')
    if (hostCompact.includes(brandSlug)) {
      return {
        url: `${parsed.origin}/`,
        label: `Trang chủ chính thức ${rawBrand}`,
        kind: 'external',
      }
    }
  }
  return null
}

export async function fetchSerperSpecGrounding(
  env: CloudflareEnv,
  productName: string,
  competitorDomains: string[],
): Promise<SerperWebSnippet[]> {
  let apiKey = ''
  try {
    const creds = (await integrationCredentials(env, 'SERPER')) as Record<string, unknown> | null
    apiKey = typeof creds?.apiKey === 'string' ? creds.apiKey.trim() : ''
  } catch {
    return []
  }
  if (!apiKey) return []

  const query = `${productName.trim()} thông số kỹ thuật chính hãng`
  if (!query) return []

  try {
    const response = await fetch('https://google.serper.dev/search', {
      method: 'POST',
      headers: {
        'X-API-KEY': apiKey,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        q: query,
        gl: 'vn',
        hl: 'vi',
        num: 8,
      }),
      signal: AbortSignal.timeout(8_000),
    })
    if (!response.ok) return []

    const payload = (await response.json()) as {
      organic?: Array<{ title?: unknown; link?: unknown; snippet?: unknown }>
    }
    const items = Array.isArray(payload?.organic) ? payload.organic : []
    const blockedHosts = new Set(competitorDomains.map((d) => d.toLowerCase()))
    const result: SerperWebSnippet[] = []
    for (const item of items) {
      if (result.length >= 6) break
      const title = typeof item?.title === 'string' ? item.title.trim() : ''
      const link = typeof item?.link === 'string' ? item.link.trim() : ''
      const snippet = typeof item?.snippet === 'string' ? item.snippet.trim() : ''
      if (!link || !snippet) continue
      const host = extractDomainHost(link)
      if (host && blockedHosts.has(host)) continue
      result.push({ title, link, snippet })
    }
    return result
  } catch {
    return []
  }
}

function buildProductImageHint(img: ProductDraftImage, index: number): string {
  let filename = ''
  const rawUrl = img.wpMediaUrl || img.sourceUrl || ''
  if (rawUrl) {
    try {
      const parsed = new URL(rawUrl)
      filename = parsed.pathname.split('/').pop() || ''
    } catch {
      filename = rawUrl.split('/').pop() || ''
    }
  }
  const altHint = img.altText?.trim() ? `ALT gốc: "${img.altText.trim()}"` : 'chưa có ALT gốc'
  const fileHint = filename ? `file: ${filename}` : ''
  return `- {{IMG_${index + 1}}}: ${[fileHint, altHint].filter(Boolean).join(' | ')}`
}

export function buildRepairUserContent(
  normalized: GeneratedWooProduct,
  issues: ProductSeoAuditIssue[],
  discovered: DiscoveredProductLinks,
): string {
  const lines: string[] = [
    'Bản nháp sản phẩm vừa sinh ra bị trượt các tiêu chí kiểm định SEO Rank Math / CRO sau. Hãy CHỈ SỬA ĐÚNG CÁC LỖI NÀY, giữ nguyên thông tin kỹ thuật chính xác và placeholder {{IMG_N}} đúng vị trí:',
    issues.map((issue, idx) => `${idx + 1}. [${issue.code}] ${issue.message}`).join('\n'),
  ]

  if (discovered.internalLinks.length > 0 || discovered.externalLinks.length > 0) {
    lines.push(
      'LIÊN KẾT ĐÃ XÁC THỰC ĐƯỢC PHÉP DÙNG:\n' +
        [
          ...discovered.internalLinks.map((l) => `- [internal/${l.kind}] ${l.label}: ${l.url}`),
          ...discovered.externalLinks.map((l) => `- [external/brand] ${l.label}: ${l.url}`),
        ].join('\n'),
    )
  }

  lines.push(
    'JSON hiện tại cần sửa:\n' +
      JSON.stringify({
        productTitle: normalized.productTitle,
        shortDescriptionHtml: normalized.shortDescriptionHtml,
        descriptionHtml: normalized.descriptionHtml,
        specs: normalized.specs,
        imageAlts: normalized.imageAlts,
        imageCaptions: normalized.imageCaptions,
        focusKeyword: normalized.focusKeyword,
        seoTitle: normalized.seoTitle,
        metaDescription: normalized.metaDescription,
        seoKeywords: normalized.seoKeywords,
        slug: normalized.slug,
      }),
  )
  lines.push(
    'Trả về DUY NHẤT JSON hợp lệ theo schema: { "productTitle": string, "shortDescriptionHtml": string, "descriptionHtml": string, "specs": Array<{ "name": string, "value": string }>, "imageAlts": string[], "imageCaptions": string[], "focusKeyword": string, "seoTitle": string, "metaDescription": string, "seoKeywords": string[], "slug": string }.',
  )
  return lines.join('\n\n')
}

export function buildProductUserContent(
  draft: WcProductDraftDetail,
  discovered: DiscoveredProductLinks,
  serperSnippets: SerperWebSnippet[] = [],
): string {
  const lines: string[] = [
    `Tên sản phẩm đầu vào: ${draft.name}`,
  ]

  if (draft.sourceUrl.trim()) {
    lines.push(`URL nguồn tham khảo thông số (KHÔNG dùng làm liên kết trong bài nếu là cửa hàng bán lẻ khác): ${draft.sourceUrl.trim()}`)
  }

  if (draft.sku.trim()) {
    lines.push(`Mã SKU: ${draft.sku.trim()}`)
  }

  if (draft.regularPrice !== null || draft.salePrice !== null) {
    const priceParts: string[] = []
    if (draft.regularPrice !== null) priceParts.push(`Giá gốc: ${formatVnd(draft.regularPrice)}`)
    if (draft.salePrice !== null) priceParts.push(`Giá ưu đãi: ${formatVnd(draft.salePrice)}`)
    lines.push(
      `Ngữ cảnh phân khúc giá (${priceParts.join(' | ')}): CHỈ dùng để xác định phân khúc khách hàng mục tiêu khi tư vấn phù hợp với ai. TUYỆT ĐỐI KHÔNG ghi cứng con số giá tiền (₫, VNĐ, triệu đồng) vào descriptionHtml hoặc shortDescriptionHtml.`,
    )
  } else {
    lines.push('Giá bán: Chưa cung cấp (không nhắc tới con số giá cụ thể trong bài).')
  }

  const validCompetitors = draft.competitorPrices.filter((item) => item.included)
  if (validCompetitors.length > 0) {
    const prices = validCompetitors.map((item) => item.price)
    const minPrice = Math.min(...prices)
    const maxPrice = Math.max(...prices)
    lines.push(
      `Tham chiếu thị trường (${validCompetitors.length} cửa hàng hợp lệ): dao động ${formatVnd(minPrice)} – ${formatVnd(maxPrice)} (chỉ dùng để nắm phân khúc, KHÔNG tự ghi giá hay tên/link đối thủ vào mô tả).`,
    )
  }

  if (draft.selectedImages.length > 0) {
    const targetInlineCount = Math.min(5, draft.selectedImages.length)
    lines.push(
      [
        `DANH SÁCH ẢNH SẢN PHẨM (${draft.selectedImages.length} ảnh — chỉ chọn 3–${targetInlineCount} ảnh tiêu biểu nhất chèn {{IMG_N}} vào thân bài, ảnh thừa để ở Gallery đầu trang; sinh đủ ${draft.selectedImages.length} câu imageAlts dài 30–125 ký tự chứa tên sản phẩm VÀ ${draft.selectedImages.length} câu imageCaptions ngắn gọn khác hẳn imageAlts):`,
        ...draft.selectedImages.map((img, idx) => buildProductImageHint(img, idx)),
      ].join('\n'),
    )
  } else {
    lines.push(
      'Số lượng câu mô tả ALT cần sinh trong mảng imageAlts: 4 câu riêng biệt (30–125 ký tự/câu, chứa tên sản phẩm/model, không trùng lặp).',
    )
  }

  if (discovered.internalLinks.length > 0 || discovered.externalLinks.length > 0) {
    const linkLines: string[] = ['LIÊN KẾT ĐÃ XÁC THỰC (chỉ dùng các URL có thật dưới đây để gắn thẻ <a href="...">, tuyệt đối không bịa URL khác và không viết [Internal Link: ...]):']
    if (discovered.internalLinks.length > 0) {
      linkLines.push('Liên kết nội bộ (chọn chèn tự nhiên 3–5 link phù hợp nhất):')
      for (const link of discovered.internalLinks) {
        linkLines.push(`- [${link.kind}] ${link.label}: ${link.url}`)
      }
    }
    if (discovered.externalLinks.length > 0) {
      linkLines.push('Liên kết ngoài uy tín (chèn tự nhiên 1 link trang hãng):')
      for (const link of discovered.externalLinks) {
        linkLines.push(`- [brand] ${link.label}: ${link.url}`)
      }
    }
    lines.push(linkLines.join('\n'))
  } else {
    lines.push(
      'Liên kết: Chưa có danh sách URL xác thực; KHÔNG tự bịa thẻ <a href="..."> và tuyệt đối KHÔNG ghi placeholder [Internal Link: ...].',
    )
  }

  const effectiveSpecs = draft.specs.length > 0 ? draft.specs : draft.sourceSpecs
  if (effectiveSpecs.length > 0) {
    lines.push('Thông số kỹ thuật từ nguồn:')
    for (const spec of effectiveSpecs) {
      lines.push(`- ${spec.name}: ${spec.value}`)
    }
  }

  if (serperSnippets.length > 0) {
    lines.push(
      [
        'THÔNG TIN THAM KHẢO BỔ SUNG TỪ TÌM KIẾM WEB (ưu tiên số liệu từ website chính hãng nếu có khác biệt nhỏ; KHÔNG dẫn link hay nhắc tên cửa hàng bán lẻ đối thủ; chỉ bổ sung thông số xuất hiện rõ ràng trong snippet):',
        ...serperSnippets.map((item, idx) => `${idx + 1}. ${item.title} (${extractDomainHost(item.link) || 'web'}): ${item.snippet}`),
      ].join('\n'),
    )
  }

  if (draft.sourceContent.trim()) {
    lines.push(`Nội dung bài viết nguồn (hãy paraphrase hoàn toàn theo giọng tư vấn viên thực tế, không sao chép nguyên văn):\n${draft.sourceContent.trim()}`)
  }

  if (draft.regenerateInstruction?.trim()) {
    lines.push(`Yêu cầu chỉnh sửa / nhấn mạnh thêm từ biên tập viên:\n${draft.regenerateInstruction.trim()}`)
  }

  lines.push(
    'Trả về DUY NHẤT JSON hợp lệ theo schema: { "productTitle": string, "shortDescriptionHtml": string, "descriptionHtml": string, "specs": Array<{ "name": string, "value": string }>, "imageAlts": string[], "imageCaptions": string[], "focusKeyword": string, "seoTitle": string, "metaDescription": string, "seoKeywords": string[], "slug": string }.',
  )

  return lines.join('\n\n')
}
