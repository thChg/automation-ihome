import { HTTPException } from 'hono/http-exception'
import { requestAiChatJson } from '../lib/ai-client'
import { integrationCredentials } from '../integrations/service'
import { getSeoSiteById, getSiteWordPressCredentials } from '../seo/sites'
import {
  fetchExistingWordPressPosts,
  fetchWordPressMediaCandidates,
  type WordPressMediaCandidate,
} from '../seo/wp-media'
import type { CloudflareEnv } from '../lib/types'
import { parseArticleJson, parseOptionalTextField, parsePositiveIntParam } from './mappers'
import {
  MAX_KEYWORD_LENGTH,
  type SuggestedTopicItem,
  type SuggestTopicsInput,
  type SuggestTopicsResult,
} from './types'

function normalizeDedupTokens(value: string): Set<string> {
  const norm = value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
  const tokens = norm.split(/\s+/).filter((t) => t.length >= 2)
  return new Set(tokens)
}

function normalizeDedupKey(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
}

function isTooSimilarText(candidate: string, existingSet: string[]): boolean {
  const candKey = normalizeDedupKey(candidate)
  if (!candKey) return true
  const candTokens = normalizeDedupTokens(candidate)

  for (const existing of existingSet) {
    const extKey = normalizeDedupKey(existing)
    if (!extKey) continue
    if (candKey === extKey) return true

    const extTokens = normalizeDedupTokens(existing)
    if (candTokens.size === 0 || extTokens.size === 0) continue
    let overlap = 0
    for (const token of candTokens) {
      if (extTokens.has(token)) overlap++
    }
    const union = candTokens.size + extTokens.size - overlap
    const jaccard = union > 0 ? overlap / union : 0
    if (jaccard >= 0.8) return true
  }
  return false
}

async function fetchTopicSerperHints(
  env: CloudflareEnv,
  keyword: string,
): Promise<{ titles: string[]; peopleAlsoAsk: string[] }> {
  let apiKey = ''
  try {
    const creds = (await integrationCredentials(env, 'SERPER')) as Record<string, unknown> | null
    apiKey = typeof creds?.apiKey === 'string' ? creds.apiKey.trim() : ''
  } catch {
    return { titles: [], peopleAlsoAsk: [] }
  }
  if (!apiKey || !keyword.trim()) return { titles: [], peopleAlsoAsk: [] }

  try {
    const response = await fetch('https://google.serper.dev/search', {
      method: 'POST',
      headers: {
        'X-API-KEY': apiKey,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ q: keyword.trim(), gl: 'vn', hl: 'vi', num: 8 }),
      signal: AbortSignal.timeout(8_000),
    })
    if (!response.ok) return { titles: [], peopleAlsoAsk: [] }
    const payload = (await response.json()) as {
      organic?: Array<{ title?: unknown }>
      peopleAlsoAsk?: Array<{ question?: unknown }>
    }
    return {
      titles: (Array.isArray(payload?.organic) ? payload.organic : [])
        .slice(0, 6)
        .map((i) => (typeof i?.title === 'string' ? i.title.trim() : ''))
        .filter(Boolean),
      peopleAlsoAsk: (Array.isArray(payload?.peopleAlsoAsk) ? payload.peopleAlsoAsk : [])
        .slice(0, 6)
        .map((i) => (typeof i?.question === 'string' ? i.question.trim() : ''))
        .filter(Boolean),
    }
  } catch {
    return { titles: [], peopleAlsoAsk: [] }
  }
}

export async function listSiteMedia(
  env: CloudflareEnv,
  siteIdRaw: unknown,
  query = '',
): Promise<WordPressMediaCandidate[]> {
  const siteId = parsePositiveIntParam(siteIdRaw, 'siteId')
  const site = await getSeoSiteById(env.DB, siteId)
  if (!site || site.status !== 'ACTIVE') {
    throw new HTTPException(404, { message: 'Không tìm thấy website SEO đang hoạt động.' })
  }
  const wpCredentials = await getSiteWordPressCredentials(env, site.id)
  if (!wpCredentials) {
    throw new HTTPException(400, {
      message: 'Website chưa kết nối WordPress để tải thư viện Media.',
    })
  }
  return fetchWordPressMediaCandidates(wpCredentials, query, { limit: 40, timeoutMs: 12_000 })
}

export async function suggestTopics(
  env: CloudflareEnv,
  input: SuggestTopicsInput,
): Promise<SuggestTopicsResult> {
  const siteId = parsePositiveIntParam(input.siteId, 'siteId')
  const site = await getSeoSiteById(env.DB, siteId)
  if (!site || site.status !== 'ACTIVE') {
    throw new HTTPException(404, { message: 'Không tìm thấy website SEO đang hoạt động.' })
  }

  const seedKeyword = typeof input.keyword === 'string' ? input.keyword.normalize('NFC').trim() : ''
  if (!seedKeyword) {
    throw new HTTPException(400, { message: 'Vui lòng nhập từ khóa gốc để gợi ý chủ đề.' })
  }
  if (seedKeyword.length > MAX_KEYWORD_LENGTH) {
    throw new HTTPException(400, { message: `Từ khóa gốc tối đa ${MAX_KEYWORD_LENGTH} ký tự.` })
  }

  const rawCount = input.count === undefined || input.count === null ? 8 : Number(input.count)
  const count = Number.isFinite(rawCount) ? Math.min(10, Math.max(5, Math.round(rawCount))) : 8
  const language = parseOptionalTextField(input.language, 'language', site.brandProfile.language || 'vi')

  const warnings: string[] = []
  const existingTitlesAndKeywords: string[] = []

  const [wpCredentials, draftRowsRes, trackedRowsRes, serperHints] = await Promise.all([
    getSiteWordPressCredentials(env, site.id),
    env.DB.prepare(
      `SELECT keyword, slug, article_json
       FROM seo_article_drafts
       WHERE site_id = ?
       ORDER BY created_at DESC, id DESC
       LIMIT 200`,
    )
      .bind(site.id)
      .all<{ keyword: string; slug: string; article_json: string | null }>(),
    env.DB.prepare(
      `SELECT title, focus_keyword
       FROM seo_tracked_articles
       WHERE site_id = ?
       ORDER BY last_synced_at DESC, id DESC
       LIMIT 200`,
    )
      .bind(site.id)
      .all<{ title: string; focus_keyword: string | null }>(),
    fetchTopicSerperHints(env, seedKeyword),
  ])

  let wpPostCount = 0
  if (wpCredentials) {
    const wpPosts = await fetchExistingWordPressPosts(wpCredentials, { maxPages: 3, timeoutMs: 12_000 })
    wpPostCount = wpPosts.length
    for (const post of wpPosts) {
      if (post.title) existingTitlesAndKeywords.push(post.title)
    }
  } else {
    warnings.push('Website chưa kết nối WordPress — chỉ đối chiếu trùng lặp với các bài nháp trong hệ thống.')
  }

  for (const row of draftRowsRes.results ?? []) {
    if (row.keyword) existingTitlesAndKeywords.push(row.keyword)
    const parsed = parseArticleJson(row.article_json)
    if (parsed?.h1) existingTitlesAndKeywords.push(parsed.h1)
    if (parsed?.seoTitle) existingTitlesAndKeywords.push(parsed.seoTitle)
  }
  for (const row of trackedRowsRes.results ?? []) {
    if (row.title) existingTitlesAndKeywords.push(row.title)
    if (row.focus_keyword) existingTitlesAndKeywords.push(row.focus_keyword)
  }

  const dedupedExisting: string[] = []
  const seenKeys = new Set<string>()
  for (const item of existingTitlesAndKeywords) {
    const key = normalizeDedupKey(item)
    if (!key || seenKeys.has(key)) continue
    seenKeys.add(key)
    dedupedExisting.push(item.trim())
  }

  const checkedExistingCount = Math.max(
    wpPostCount + (draftRowsRes.results?.length ?? 0),
    dedupedExisting.length,
  )

  const systemPrompt = [
    'Bạn là chuyên gia chiến lược nội dung SEO (Topic Cluster & Content Gap).',
    `Nhiệm vụ: dựa trên từ khóa gốc, đề xuất đúng ${count} chủ đề bài viết MỚI, khác biệt rõ rệt về góc nhìn/ý định tìm kiếm và KHÔNG trùng lặp với danh sách bài viết đã có.`,
    'Ưu tiên các dạng bài giàu giá trị chuyển đổi/thông tin: hướng dẫn thực tế, so sánh tiêu chí, xử lý lỗi thường gặp, tư vấn chọn mua theo nhu cầu cụ thể, checklist bảo dưỡng...',
    'Mỗi đề xuất gồm: keyword (từ khóa mục tiêu ngắn gọn, tự nhiên), title (tiêu đề bài hấp dẫn), brief (góc nhìn/dàn ý ngắn 2–3 câu để giao cho AI viết bài), intent (một trong: informational, commercial, comparison, howto), reasonNotDuplicate (1 câu ngắn giải thích khác gì với bài cũ).',
    'Trả về DUY NHẤT JSON hợp lệ: { "topics": [{ "keyword": string, "title": string, "brief": string, "intent": string, "reasonNotDuplicate": string }] }.',
  ].join('\n')

  const promptParts = [
    `Ngôn ngữ: ${language}`,
    `Website/Thương hiệu: ${site.brandProfile.brandName || site.name}`,
    `Từ khóa gốc: ${seedKeyword}`,
    `Số lượng cần đề xuất: ${count}`,
  ]

  if (serperHints.peopleAlsoAsk.length > 0 || serperHints.titles.length > 0) {
    promptParts.push(
      [
        'Gợi ý xu hướng tìm kiếm thực tế (Google):',
        ...serperHints.peopleAlsoAsk.map((q) => `- Câu hỏi: ${q}`),
        ...serperHints.titles.map((t) => `- Tham khảo chủ đề SERP: ${t}`),
      ].join('\n'),
    )
  }

  if (dedupedExisting.length > 0) {
    promptParts.push(
      'DANH SÁCH BÀI VIẾT CŨ CẦN TRÁNH TRÙNG LẶP (KHÔNG đề xuất lại chủ đề/góc nhìn trùng với bất kỳ dòng nào sau đây):\n' +
        dedupedExisting.slice(0, 150).map((t) => `- ${t}`).join('\n'),
    )
  } else {
    promptParts.push('Hiện chưa có bài viết cũ nào được ghi nhận cho website này.')
  }

  const { data } = await requestAiChatJson<{ topics?: unknown }>(env, {
    systemPrompt,
    userContent: promptParts.join('\n\n'),
    defaultModel: 'gpt-6-luna',
    temperature: 0.7,
    timeoutMs: 60_000,
    errorPrefix: 'AI topic suggestion',
  })

  const rawTopics = Array.isArray(data?.topics) ? data.topics : []
  const acceptedTopics: SuggestedTopicItem[] = []
  const comparePool = [...dedupedExisting]

  for (const entry of rawTopics) {
    if (acceptedTopics.length >= count) break
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue
    const rec = entry as Record<string, unknown>
    const keyword = typeof rec.keyword === 'string' ? rec.keyword.normalize('NFC').trim() : ''
    const title = typeof rec.title === 'string' ? rec.title.normalize('NFC').trim() : ''
    const brief = typeof rec.brief === 'string' ? rec.brief.normalize('NFC').trim() : ''
    const intent = typeof rec.intent === 'string' && rec.intent.trim() ? rec.intent.trim().toLowerCase() : 'informational'
    const reasonNotDuplicate =
      typeof rec.reasonNotDuplicate === 'string' ? rec.reasonNotDuplicate.normalize('NFC').trim() : ''

    if (!keyword || !title) continue
    if (isTooSimilarText(keyword, comparePool) || isTooSimilarText(title, comparePool)) {
      continue
    }

    comparePool.push(keyword, title)
    acceptedTopics.push({
      keyword: keyword.slice(0, MAX_KEYWORD_LENGTH),
      title: title.slice(0, 180),
      brief: brief.slice(0, 800),
      intent,
      reasonNotDuplicate: reasonNotDuplicate.slice(0, 300),
    })
  }

  return {
    topics: acceptedTopics,
    checkedExistingCount,
    warnings,
  }
}
