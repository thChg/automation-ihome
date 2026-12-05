import { integrationConfig } from '../integrations'
import type { CloudflareEnv } from '../types'
import type { SeoActionScope, SeoAiProposal, SeoIssueType, SeoWpSnapshot } from './types'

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

const SYSTEM_PROMPT = [
  'Bạn là chuyên gia SEO Rank Math tiếng Việt cho website ihomestore.vn (iHome Store - Robot hút bụi lau nhà, máy tăm nước, gia dụng thông minh chính hãng, hotline duy nhất 0905.663.883).',
  'Trả về DUY NHẤT một JSON hợp lệ theo schema:',
  '{ "reason": string, "action_scope": "META_ONLY" | "META_AND_FAQ", "new_rank_math_title": string, "new_rank_math_description": string, "suggested_faq_html": string | null, "content_recommendations": string[], "confidence_score": number (0-100) }',
  'Quy tắc BẮT BUỘC (Rank Math 100/100):',
  '1. new_rank_math_title: 45-60 ký tự, tiếng Việt tự nhiên, KHÔNG dùng ký tự & hoặc thẻ HTML; nếu đã có primary focus keyword thì PHẢI chứa nguyên văn cụm từ đó.',
  '2. new_rank_math_description: 130-155 ký tự, tuyệt đối KHÔNG dùng ký tự & (dùng "và"), có lợi ích/CTA rõ ràng cho iHome Store, không tự bịa % khuyến mãi.',
  '3. Với post_type = "product" hoặc bài có Flatsome shortcodes: BẮT BUỘC action_scope = "META_ONLY" và suggested_faq_html = null.',
  '4. Với post_type = "post": nếu gợi ý FAQ (action_scope = "META_AND_FAQ"), chỉ dùng thẻ <h2>Câu hỏi thường gặp</h2>, <h3>, <p>, <ul>, <li>, <strong> (3-4 câu hỏi ngắn sát query GSC).',
  '5. content_recommendations: tối đa 4 gạch đầu dòng ngắn gọn để biên tập viên tự cập nhật thủ công trong wp-admin.',
].join('\n')

export async function analyzeUrlWithAi(env: CloudflareEnv, input: AnalyzeUrlInput): Promise<AnalyzeUrlOutput> {
  if (!env.AI_API_KEY) throw new Error('AI_API_KEY is not configured')
  const config = await integrationConfig(env, 'AI')
  const baseUrl = String(config.baseUrl || env.AI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '')
  const model = String(config.model || env.AI_MODEL || 'gpt-4o-mini')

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

  const response = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${env.AI_API_KEY}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      model,
      temperature: 0.4,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: JSON.stringify(userPayload) },
      ],
    }),
    signal: AbortSignal.timeout(90_000),
  })
  if (!response.ok) {
    throw new Error(`AI SEO analysis failed with HTTP ${response.status}`)
  }

  const data = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>
    usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number }
  }
  const rawContent = data.choices?.[0]?.message?.content
  if (!rawContent) throw new Error('AI provider returned empty content')

  const parsed = JSON.parse(rawContent) as Partial<SeoAiProposal>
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

  const promptTokens = Number(data.usage?.prompt_tokens || 0)
  const completionTokens = Number(data.usage?.completion_tokens || 0)
  const totalTokens = Number(data.usage?.total_tokens || promptTokens + completionTokens)

  return {
    proposal,
    tokenUsage: { promptTokens, completionTokens, totalTokens },
  }
}
