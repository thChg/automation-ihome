import { afterEach, describe, expect, it, vi } from 'vitest'
import { analyzeUrlWithAi, buildSeoSystemPrompt, truncateHtmlForPrompt } from '../src/seo/ai'
import type { SeoBrandProfile } from '../src/seo/sites'
import type { CloudflareEnv } from '../src/lib/types'
import type { SeoWpSnapshot } from '../src/seo/types'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('truncateHtmlForPrompt', () => {
  it('preserves intro, all H2/H3 headings, and conclusion within 12000 chars', () => {
    const intro = '<p>Đoạn mở bài quan trọng về robot hút bụi lau nhà iHome Store.</p>'
    const bigMiddle = Array.from({ length: 40 }, (_, i) => `<h2>Mục số ${i + 1}</h2><h3>Chi tiết ${i + 1}</h3><p>${'Nội dung mô tả dài '.repeat(50)}</p>`).join('\n')
    const conclusion = '<p>Kết luận: Hãy đến iHome Store để trải nghiệm thực tế.</p>'
    const full = `${intro}\n${bigMiddle}\n${conclusion}`
    expect(full.length).toBeGreaterThan(25_000)

    const truncated = truncateHtmlForPrompt(full, 12_000)
    expect(truncated.length).toBeLessThanOrEqual(12_000)
    expect(truncated).toContain('Đoạn mở bài quan trọng')
    expect(truncated).toContain('Mục số 1')
    expect(truncated).toContain('Mục số 40')
    expect(truncated).toContain('Chi tiết 40')
    expect(truncated).toContain('Kết luận: Hãy đến iHome Store')
  })
})

describe('analyzeUrlWithAi', () => {
  const mockEnv = {
    AI_API_KEY: 'test-key',
    AI_BASE_URL: 'https://api.example.com/v1',
    AI_MODEL: 'gpt-test',
    DB: {
      prepare: () => ({
        bind: () => ({
          first: async () => ({ config: JSON.stringify({ baseUrl: 'https://api.example.com/v1', model: 'gpt-test' }) }),
        }),
      }),
    },
  } as unknown as CloudflareEnv

  const snapshot: SeoWpSnapshot = {
    wpPostId: 12,
    postType: 'post',
    slug: 'top-robot-hut-bui',
    link: 'https://ihomestore.vn/top-robot-hut-bui/',
    status: 'publish',
    title: 'Top robot hút bụi lau nhà tốt nhất 2026',
    content: '<p>Mở bài</p><h2>Tiêu chí chọn mua</h2><p>Chi tiết</p>',
    excerpt: 'Tóm tắt',
    rankMath: {
      focusKeyword: 'robot hút bụi lau nhà',
      seoTitle: 'Top robot hút bụi lau nhà tốt nhất',
      description: 'Mô tả cũ',
    },
    hasFlatsomeShortcodes: false,
    hasExistingFaq: false,
  }

  it('parses structured SEO proposal and token usage from OpenAI-compatible response', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  reason: 'Tiêu đề hiện tại thiếu yếu tố thu hút CTR',
                  action_scope: 'META_AND_FAQ',
                  new_rank_math_title: 'Top Robot Hút Bụi Lau Nhà Tốt Nhất 2026 | iHome Store',
                  new_rank_math_description:
                    'Khám phá top robot hút bụi lau nhà tốt nhất 2026: lực hút mạnh, tự giặt giẻ thông minh và bảo hành chính hãng tại iHome Store.',
                  suggested_faq_html: '<h2>Câu hỏi thường gặp</h2><h3>Nên chọn lực hút nào?</h3><p>Từ 5000Pa.</p>',
                  content_recommendations: ['Thêm bảng so sánh lực hút'],
                  confidence_score: 91,
                }),
              },
            },
          ],
          usage: { prompt_tokens: 800, completion_tokens: 250, total_tokens: 1050 },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    )

    const result = await analyzeUrlWithAi(mockEnv, {
      snapshot,
      issueType: 'LOW_CTR',
      gscMetrics: { clicks: 10, impressions: 1000, ctr: 0.01, position: 3.1, prevClicks: 12 },
      topQueries: [{ query: 'robot hút bụi lau nhà', clicks: 6, impressions: 600, ctr: 0.01, position: 3 }],
    })

    expect(result.proposal.confidence_score).toBe(91)
    expect(result.proposal.action_scope).toBe('META_AND_FAQ')
    expect(result.tokenUsage).toEqual({ promptTokens: 800, completionTokens: 250, totalTokens: 1050 })
  })

  it('throws descriptive error when required fields are missing from AI JSON', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({ choices: [{ message: { content: JSON.stringify({ reason: 'Thiếu trường' }) } }] }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    )

    await expect(
      analyzeUrlWithAi(mockEnv, {
        snapshot,
        issueType: 'LOW_CTR',
        gscMetrics: { clicks: 10, impressions: 1000, ctr: 0.01, position: 3.1, prevClicks: 12 },
        topQueries: [],
      }),
    ).rejects.toThrow(/missing required/i)
  })

  it('strips markdown code fences when AI provider wraps JSON output', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: '```json\n' + JSON.stringify({
                  reason: 'Fenced JSON',
                  action_scope: 'META_ONLY',
                  new_rank_math_title: 'Top Robot Hút Bụi Lau Nhà Tốt Nhất 2026 | iHome Store',
                  new_rank_math_description:
                    'Khám phá top robot hút bụi lau nhà tốt nhất 2026: lực hút mạnh, tự giặt giẻ thông minh và bảo hành chính hãng tại iHome Store.',
                  suggested_faq_html: null,
                  content_recommendations: [],
                  confidence_score: 88,
                }) + '\n```',
              },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    )

    const result = await analyzeUrlWithAi(mockEnv, {
      snapshot,
      issueType: 'LOW_CTR',
      gscMetrics: { clicks: 10, impressions: 1000, ctr: 0.01, position: 3.1, prevClicks: 12 },
      topQueries: [],
    })
    expect(result.proposal.confidence_score).toBe(88)
  })

  it('uses clean generic system prompt without iHome hardcoded brand when brandProfile is omitted', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  reason: 'Cần tối ưu tiêu đề',
                  action_scope: 'META_ONLY',
                  new_rank_math_title: 'Tiêu đề bài viết tối ưu SEO Rank Math chuẩn chỉnh',
                  new_rank_math_description:
                    'Mô tả bài viết ngắn gọn, hấp dẫn và tối ưu tỷ lệ nhấp chuột tự nhiên trên kết quả tìm kiếm Google hiện nay.',
                  suggested_faq_html: null,
                  content_recommendations: [],
                  confidence_score: 85,
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    )

    await analyzeUrlWithAi(mockEnv, {
      snapshot: { ...snapshot, link: 'https://example.vn/bai-viet/' },
      issueType: 'LOW_CTR',
      gscMetrics: { clicks: 10, impressions: 1000, ctr: 0.01, position: 3.1, prevClicks: 12 },
      topQueries: [],
    })

    const requestBody = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body || '{}')) as {
      messages?: Array<{ role: string; content: string }>
    }
    const systemMessage = requestBody.messages?.find((m) => m.role === 'system')?.content || ''
    expect(systemMessage.toLowerCase()).not.toContain('ihomestore')
    expect(systemMessage).not.toContain('0905.663.883')
    expect(systemMessage).not.toContain('0905663883')
  })

  it('passes brand-specific system prompt when brandProfile is provided', async () => {
    const bepXanhBrand: SeoBrandProfile = {
      brandName: 'Bếp Xanh',
      domain: 'bepxanh.vn',
      businessDescription: 'Thiết bị nhà bếp chính hãng',
      language: 'vi',
      allowedHotlines: ['0911222333'],
      enabledPostTypes: ['post', 'product'],
      excludedUrlPrefixes: [],
      slugPrefix: 'bepxanh',
      mcpNamespace: 'bepxanh',
      customPromptNotes: 'Ưu tiên nhắc bảo hành 24 tháng.',
    }

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  reason: 'Cần tối ưu CTR cho Bếp Xanh',
                  action_scope: 'META_ONLY',
                  new_rank_math_title: 'Top robot hút bụi lau nhà tốt nhất tại Bếp Xanh',
                  new_rank_math_description:
                    'Khám phá thiết bị nhà bếp chính hãng tại Bếp Xanh với bảo hành 24 tháng và tư vấn tận tâm qua hotline 0911222333.',
                  suggested_faq_html: null,
                  content_recommendations: [],
                  confidence_score: 90,
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    )

    await analyzeUrlWithAi(mockEnv, {
      snapshot: { ...snapshot, link: 'https://bepxanh.vn/top-bep-tu/' },
      issueType: 'LOW_CTR',
      gscMetrics: { clicks: 10, impressions: 1000, ctr: 0.01, position: 3.1, prevClicks: 12 },
      topQueries: [],
      brandProfile: bepXanhBrand,
    })

    const requestBody = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body || '{}')) as {
      messages?: Array<{ role: string; content: string }>
    }
    const systemMessage = requestBody.messages?.find((m) => m.role === 'system')?.content || ''
    expect(systemMessage).toContain('Bếp Xanh')
    expect(systemMessage).toContain('bepxanh.vn')
    expect(systemMessage).toContain('0911222333')
    expect(systemMessage).toContain('Ưu tiên nhắc bảo hành 24 tháng.')
    expect(systemMessage.toLowerCase()).not.toContain('ihomestore')
    expect(systemMessage).not.toContain('0905.663.883')
  })
})

describe('buildSeoSystemPrompt', () => {
  it('builds brand-specific Rank Math prompt without hardcoded ihomestore or legacy hotline', () => {
    const prompt = buildSeoSystemPrompt({
      brandName: 'Bếp Xanh',
      domain: 'bepxanh.vn',
      businessDescription: 'Thiết bị nhà bếp và gia dụng cao cấp',
      language: 'vi',
      allowedHotlines: ['0911222333'],
      enabledPostTypes: ['post', 'product', 'page'],
      excludedUrlPrefixes: ['/promo'],
      slugPrefix: 'bepxanh',
      mcpNamespace: 'custom',
      customPromptNotes: 'Không dùng từ giảm giá sốc.',
    })

    expect(prompt).toContain('Bếp Xanh')
    expect(prompt).toContain('bepxanh.vn')
    expect(prompt).toContain('0911222333')
    expect(prompt).toContain('Thiết bị nhà bếp và gia dụng cao cấp')
    expect(prompt).toContain('Không dùng từ giảm giá sốc.')
    expect(prompt.toLowerCase()).not.toContain('ihomestore')
    expect(prompt).not.toContain('0905.663.883')
    expect(prompt).not.toContain('0905663883')
  })
})
