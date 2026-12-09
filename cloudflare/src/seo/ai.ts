import { requestAiChatJson } from '../ai-client'
import type { CloudflareEnv } from '../types'
import type { SeoBrandProfile } from './sites'
import type { SeoActionScope, SeoAiProposal, SeoIssueType, SeoPostType, SeoWpSnapshot } from './types'

export interface AnalyzeUrlInput {
  snapshot: SeoWpSnapshot
  issueType: SeoIssueType
  gscMetrics: {
    clicks: number
    impressions: number
    ctr: number
    position: number
    prevClicks: number
  }
  topQueries: Array<{
    query: string
    clicks: number
    impressions: number
    ctr: number
    position: number
  }>
  brandProfile?: SeoBrandProfile
}

export interface AnalyzeUrlOutput {
  proposal: SeoAiProposal
  tokenUsage: {
    promptTokens: number
    completionTokens: number
    totalTokens: number
  }
}

export function truncateHtmlForPrompt(html: string, maxChars = 12_000): string {
  const raw = (html || '').trim()
  if (raw.length <= maxChars) return raw

  const introBudget = Math.min(2_500, Math.floor(maxChars * 0.25))
  const outroBudget = Math.min(2_000, Math.floor(maxChars * 0.2))
  const intro = raw.slice(0, introBudget)
  const outro = raw.slice(-outroBudget)
  const middle = raw.slice(introBudget, raw.length - outroBudget)

  const headings = [...middle.matchAll(/<h[23]\b[^>]*>[\s\S]*?<\/h[23]>/gi)].map((m) => m[0].trim())
  const headingsBlock = headings.length
    ? `\n<!-- Headings tóm tắt -->\n${headings.join('\n')}\n<!-- Hết headings -->\n`
    : '\n<!-- Nội dung giữa đã rút gọn -->\n'

  const combined = `${intro}${headingsBlock}${outro}`
  if (combined.length <= maxChars) return combined

  const remainingForHeadings = Math.max(200, maxChars - intro.length - outro.length - 40)
  return `${intro}\n${headingsBlock.slice(0, remainingForHeadings)}\n${outro}`.slice(0, maxChars)
}

const DEFAULT_GENERIC_BRAND_PROFILE: SeoBrandProfile = {
  brandName: '',
  domain: '',
  businessDescription: '',
  language: 'vi',
  allowedHotlines: [],
  enabledPostTypes: ['post', 'product'],
  excludedUrlPrefixes: [],
  slugPrefix: 'post',
  mcpNamespace: '',
}

function formatLanguageLabel(language: string): string {
  const normalized = language.trim().toLowerCase()
  if (!normalized || normalized === 'vi' || normalized === 'vi-vn') return 'tiếng Việt'
  if (normalized === 'en' || normalized === 'en-us' || normalized === 'en-gb') return 'tiếng Anh'
  return `ngôn ngữ ${language.trim()}`
}

export function buildSeoSystemPrompt(brand: SeoBrandProfile): string {
  const langLabel = formatLanguageLabel(brand.language || 'vi')
  const brandName = brand.brandName.trim()
  const domain = brand.domain.trim()
  const businessDescription = brand.businessDescription.trim()
  const hotlines = brand.allowedHotlines.map((item) => item.trim()).filter(Boolean)
  const postTypes: SeoPostType[] = brand.enabledPostTypes.length > 0 ? brand.enabledPostTypes : ['post', 'product']
  const customNotes = brand.customPromptNotes?.trim() || ''

  const siteTarget = domain && brandName
    ? `website ${domain} (${brandName})`
    : domain
      ? `website ${domain}`
      : brandName
        ? `thương hiệu ${brandName}`
        : 'website mục tiêu'

  const contextParts: string[] = []
  if (businessDescription) contextParts.push(businessDescription)
  if (hotlines.length > 0) {
    contextParts.push(`hotline được phép duy nhất: ${hotlines.join(', ')}`)
  }
  const contextSuffix = contextParts.length > 0 ? ` — ${contextParts.join(', ')}` : ''

  const ctaTarget = brandName || domain || 'thương hiệu'
  const hotlineConstraint = hotlines.length > 0
    ? `, chỉ dùng hotline ${hotlines.join(', ')} nếu nhắc số điện thoại`
    : ', không tự bịa số điện thoại hoặc hotline'

  const faqPostTypes = postTypes.filter((pt) => pt !== 'product')
  const faqRule = faqPostTypes.length > 0
    ? `4. Với post_type thuộc ${faqPostTypes.map((pt) => `"${pt}"`).join(' hoặc ')} (khi không có Flatsome shortcodes): nếu gợi ý FAQ (action_scope = "META_AND_FAQ"), chỉ dùng thẻ <h2>Câu hỏi thường gặp</h2>, <h3>, <p>, <ul>, <li>, <strong> (3-4 câu hỏi ngắn sát query GSC).`
    : '4. Chỉ tối ưu metadata (action_scope = "META_ONLY" và suggested_faq_html = null).'

  const lines = [
    `Bạn là chuyên gia SEO Rank Math (${langLabel}) cho ${siteTarget}${contextSuffix}.`,
    'Trả về DUY NHẤT một JSON hợp lệ theo schema:',
    '{ "reason": string, "action_scope": "META_ONLY" | "META_AND_FAQ", "new_rank_math_title": string, "new_rank_math_description": string, "suggested_faq_html": string | null, "content_recommendations": string[], "confidence_score": number (0-100) }',
    'Quy tắc BẮT BUỘC (Rank Math 100/100):',
    `1. new_rank_math_title: 45-60 ký tự, ${langLabel} tự nhiên, KHÔNG dùng ký tự & hoặc thẻ HTML; nếu đã có primary focus keyword thì PHẢI chứa nguyên văn cụm từ đó.`,
    `2. new_rank_math_description: 130-155 ký tự, tuyệt đối KHÔNG dùng ký tự & (dùng "và"), có lợi ích/CTA rõ ràng cho ${ctaTarget}, không tự bịa % khuyến mãi${hotlineConstraint}.`,
    '3. Với post_type = "product" hoặc bài có Flatsome shortcodes: BẮT BUỘC action_scope = "META_ONLY" và suggested_faq_html = null.',
    faqRule,
    '5. content_recommendations: tối đa 4 gạch đầu dòng ngắn gọn để biên tập viên tự cập nhật thủ công trong wp-admin.',
  ]

  if (customNotes) {
    lines.push(`Ghi chú riêng của thương hiệu: ${customNotes}`)
  }

  return lines.join('\n')
}

export async function analyzeUrlWithAi(env: CloudflareEnv, input: AnalyzeUrlInput): Promise<AnalyzeUrlOutput> {
  const systemPrompt = buildSeoSystemPrompt(input.brandProfile ?? DEFAULT_GENERIC_BRAND_PROFILE)
  const primaryFocusKeyword = (input.snapshot.rankMath.focusKeyword || '').split(',')[0]?.trim() || null
  const userPayload = {
    url: input.snapshot.link,
    post_type: input.snapshot.postType,
    has_flatsome_shortcodes: input.snapshot.hasFlatsomeShortcodes,
    has_existing_faq: input.snapshot.hasExistingFaq,
    issue_type: input.issueType,
    gsc_28d: input.gscMetrics,
    top_10_gsc_queries: input.topQueries.slice(0, 10),
    current_post_title: input.snapshot.title,
    current_rank_math: {
      primary_focus_keyword: primaryFocusKeyword,
      all_focus_keywords: input.snapshot.rankMath.focusKeyword,
      seo_title: input.snapshot.rankMath.seoTitle,
      description: input.snapshot.rankMath.description,
    },
    content_excerpt_html: truncateHtmlForPrompt(input.snapshot.content, 12_000),
  }

  const { data: parsed, tokenUsage } = await requestAiChatJson<Partial<SeoAiProposal>>(env, {
    systemPrompt,
    userContent: JSON.stringify(userPayload),
    defaultModel: 'gpt-4o-mini',
    temperature: 0.4,
    timeoutMs: 90_000,
    errorPrefix: 'AI SEO analysis',
  })
  if (
    typeof parsed.reason !== 'string'
    || !parsed.reason.trim()
    || typeof parsed.new_rank_math_title !== 'string'
    || !parsed.new_rank_math_title.trim()
    || typeof parsed.new_rank_math_description !== 'string'
    || !parsed.new_rank_math_description.trim()
    || typeof parsed.confidence_score !== 'number'
  ) {
    throw new Error('AI provider response is missing required SEO proposal fields')
  }

  const actionScope: SeoActionScope = parsed.action_scope === 'META_AND_FAQ' ? 'META_AND_FAQ' : 'META_ONLY'
  const proposal: SeoAiProposal = {
    reason: parsed.reason.trim(),
    action_scope: actionScope,
    new_rank_math_title: parsed.new_rank_math_title.trim(),
    new_rank_math_description: parsed.new_rank_math_description.trim(),
    suggested_faq_html: typeof parsed.suggested_faq_html === 'string' && parsed.suggested_faq_html.trim()
      ? parsed.suggested_faq_html.trim()
      : null,
    content_recommendations: Array.isArray(parsed.content_recommendations)
      ? parsed.content_recommendations.map((item) => String(item ?? '').trim()).filter(Boolean)
      : [],
    confidence_score: Math.round(Math.min(100, Math.max(0, parsed.confidence_score))),
  }

  return {
    proposal,
    tokenUsage,
  }
}
