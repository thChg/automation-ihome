import { integrationCredentials } from '../integrations/service'
import type { VerifiedProductLinkItem } from '../products/wc-client'
import type { GeneratedArticle } from '../seo/wp-publisher'
import type { CloudflareEnv } from '../lib/types'
import type { SeoDraftDetail } from './types'
import type { BlogSeoAuditIssue } from './workflow-sanitize'

export interface BlogSerperGrounding {
  snippets: Array<{ title: string; link: string; snippet: string }>
  peopleAlsoAsk: string[]
}

export function extractDomainHost(rawUrl: string): string | null {
  const trimmed = rawUrl.trim()
  if (!trimmed) return null
  try {
    const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
    return new URL(withProto).hostname.toLowerCase().replace(/^www\./, '') || null
  } catch {
    return null
  }
}

export function mergeInternalLinks(
  userLinks: Array<{ label: string; url: string }>,
  discoveredLinks: VerifiedProductLinkItem[],
): Array<{ label: string; url: string }> {
  const seen = new Set<string>()
  const merged: Array<{ label: string; url: string }> = []
  for (const item of [...userLinks, ...discoveredLinks]) {
    const url = item.url.trim()
    const label = item.label.trim()
    if (!url || !label) continue
    const key = url.replace(/\/+$/, '').toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    merged.push({ label, url })
  }
  return merged
}

export async function fetchBlogSerperGrounding(
  env: CloudflareEnv,
  keyword: string,
): Promise<BlogSerperGrounding> {
  let apiKey = ''
  try {
    const creds = (await integrationCredentials(env, 'SERPER')) as Record<string, unknown> | null
    apiKey = typeof creds?.apiKey === 'string' ? creds.apiKey.trim() : ''
  } catch {
    return { snippets: [], peopleAlsoAsk: [] }
  }
  if (!apiKey || !keyword.trim()) {
    return { snippets: [], peopleAlsoAsk: [] }
  }

  try {
    const response = await fetch('https://google.serper.dev/search', {
      method: 'POST',
      headers: {
        'X-API-KEY': apiKey,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        q: keyword.trim(),
        gl: 'vn',
        hl: 'vi',
        num: 8,
      }),
      signal: AbortSignal.timeout(8_000),
    })
    if (!response.ok) {
      return { snippets: [], peopleAlsoAsk: [] }
    }

    const payload = (await response.json()) as {
      organic?: Array<{ title?: unknown; link?: unknown; snippet?: unknown }>
      peopleAlsoAsk?: Array<{ question?: unknown }>
    }
    const snippets = (Array.isArray(payload?.organic) ? payload.organic : [])
      .slice(0, 6)
      .map((item) => ({
        title: typeof item?.title === 'string' ? item.title.trim() : '',
        link: typeof item?.link === 'string' ? item.link.trim() : '',
        snippet: typeof item?.snippet === 'string' ? item.snippet.trim() : '',
      }))
      .filter((item) => item.link && item.snippet)

    const peopleAlsoAsk = (Array.isArray(payload?.peopleAlsoAsk) ? payload.peopleAlsoAsk : [])
      .slice(0, 5)
      .map((item) => (typeof item?.question === 'string' ? item.question.trim() : ''))
      .filter(Boolean)

    return { snippets, peopleAlsoAsk }
  } catch {
    return { snippets: [], peopleAlsoAsk: [] }
  }
}

export function buildWriterUserContent(
  draft: SeoDraftDetail,
  fallbackLanguage: string,
  options: {
    mergedInternalLinks: Array<{ label: string; url: string }>
    discoveredExternalLinks: VerifiedProductLinkItem[]
    grounding: BlogSerperGrounding
  },
): string {
  const lines = [
    `Keyword: ${draft.keyword}`,
    `Language: ${draft.language || fallbackLanguage || 'vi'}`,
    `Writing style: ${draft.writingStyle || 'professional'}`,
    `Article length: ${draft.articleLength || '1500-2500 words'}`,
  ]

  if (draft.brief.trim()) {
    lines.push(`Editorial brief / angle:\n${draft.brief.trim()}`)
  }

  if (options.grounding.snippets.length > 0 || options.grounding.peopleAlsoAsk.length > 0) {
    const researchLines: string[] = [
      'THÔNG TIN THAM KHẢO TỪ GOOGLE SEARCH (dùng để nắm ý định tìm kiếm, cập nhật thực tế và câu hỏi người dùng quan tâm; KHÔNG sao chép nguyên văn, KHÔNG dẫn link cửa hàng đối thủ):',
    ]
    if (options.grounding.snippets.length > 0) {
      for (const [idx, item] of options.grounding.snippets.entries()) {
        researchLines.push(`${idx + 1}. ${item.title} (${extractDomainHost(item.link) || 'web'}): ${item.snippet}`)
      }
    }
    if (options.grounding.peopleAlsoAsk.length > 0) {
      researchLines.push('Câu hỏi người dùng thường tìm (PAA):')
      for (const q of options.grounding.peopleAlsoAsk) {
        researchLines.push(`- ${q}`)
      }
    }
    lines.push(researchLines.join('\n'))
  }

  if (options.mergedInternalLinks.length > 0) {
    lines.push(
      `LIÊN KẾT NỘI BỘ ĐÃ XÁC THỰC (chèn tự nhiên 3–5 link rải đều qua các mục H2 khác nhau, anchor text giàu ngữ cảnh, không dồn hết vào 1 đoạn):\n` +
        options.mergedInternalLinks.map((link) => `- ${link.label}: ${link.url}`).join('\n'),
    )
  }

  if (options.discoveredExternalLinks.length > 0) {
    lines.push(
      `LIÊN KẾT NGOÀI UY TÍN (chèn tự nhiên 1 link tham khảo):\n` +
        options.discoveredExternalLinks.map((link) => `- ${link.label}: ${link.url}`).join('\n'),
    )
  }

  lines.push(
    "Requirements: seoTitle 45-60 chars (capitalize first letter, start with primary focus keyword, no '&'); metaDescription 130-155 chars containing the primary focus keyword without '&'; include focusKeyword equal to the primary keyword; place focusKeyword naturally in introduction and at least one heading; never write meta-comments like 'dữ liệu hiện có không nêu'.",
  )
  lines.push(
    'Return ONLY a single valid raw JSON object (no prose preamble, no explanation, no markdown code fence) with seoTitle, h1, focusKeyword, sections, introduction, conclusion, metaDescription, seoKeywords, faq.',
  )

  return lines.join('\n\n')
}

export function buildBlogRepairUserContent(
  article: GeneratedArticle,
  issues: BlogSeoAuditIssue[],
  mergedInternalLinks: Array<{ label: string; url: string }>,
  externalLinks: VerifiedProductLinkItem[],
): string {
  const lines: string[] = [
    'Bài viết vừa sinh bị trượt các tiêu chí SEO kỹ thuật Rank Math sau. Hãy GIỮ NGUYÊN sườn bài, giọng văn và góc nhìn của Skill/Brief hiện tại — CHỈ SỬA ĐÚNG các lỗi sau:',
    issues.map((issue, idx) => `${idx + 1}. [${issue.code}] ${issue.message}`).join('\n'),
  ]

  if (mergedInternalLinks.length > 0 || externalLinks.length > 0) {
    lines.push(
      'LIÊN KẾT ĐÃ XÁC THỰC ĐƯỢC PHÉP DÙNG:\n' +
        [
          ...mergedInternalLinks.map((l) => `- [internal] ${l.label}: ${l.url}`),
          ...externalLinks.map((l) => `- [external] ${l.label}: ${l.url}`),
        ].join('\n'),
    )
  }

  lines.push('JSON hiện tại cần sửa:\n' + JSON.stringify(article))
  lines.push(
    'Trả về DUY NHẤT JSON hợp lệ với các trường: seoTitle, h1, focusKeyword, sections, introduction, conclusion, metaDescription, seoKeywords, faq.',
  )
  return lines.join('\n\n')
}
