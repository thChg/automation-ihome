import { afterEach, describe, expect, it, vi } from 'vitest'
import { parseAiJsonContent, requestAiChatJson, stripJsonCodeFence } from '../src/lib/ai-client'
import type { CloudflareEnv } from '../src/lib/types'
import { createTestD1 } from './helpers/d1-sqlite'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('ai-client JSON parsing & retry', () => {
  it('parses raw JSON, fenced JSON, and JSON embedded inside Vietnamese prose', () => {
    expect(stripJsonCodeFence('```json\n{"ok":true}\n```')).toBe('{"ok":true}')
    expect(parseAiJsonContent<{ ok: boolean }>('{"ok":true}')).toEqual({ ok: true })
    expect(
      parseAiJsonContent<{ title: string }>(
        'Lượt thử này tôi trình bày bài viết như sau:\n```json\n{"title":"Robot {hút bụi}"}\n```\nHy vọng hữu ích!',
      ),
    ).toEqual({ title: 'Robot {hút bụi}' })
    expect(
      parseAiJsonContent<{ title: string; count: number }>(
        'Dưới đây là kết quả: {"title":"Đánh giá \\"R6S\\" cũ","count":3} Chúc bạn thành công.',
      ),
    ).toEqual({ title: 'Đánh giá "R6S" cũ', count: 3 })
  })

  it('throws a clear Vietnamese error containing a preview when no JSON exists', () => {
    expect(() =>
      parseAiJsonContent('Lượt thử này chưa thể hoàn thành do thiếu dữ liệu'),
    ).toThrow(/AI không trả về JSON hợp lệ: "Lượt thử này/)
  })

  it('retries once with a corrective JSON prompt and merges token usage', async () => {
    const { db } = createTestD1()
    const env = {
      DB: db,
      AI_API_KEY: 'test-key',
      AI_BASE_URL: 'https://example-ai.test/v1',
      AI_MODEL: 'gpt-6.2-sol',
    } as unknown as CloudflareEnv

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            choices: [{ message: { content: 'Lượt thử này tôi cần kiểm tra lại thông tin.' } }],
            usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            choices: [{ message: { content: '{"ok":true,"title":"Rapido R6S cũ"}' } }],
            usage: { prompt_tokens: 150, completion_tokens: 30, total_tokens: 180 },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      )

    const result = await requestAiChatJson<{ ok: boolean; title: string }>(env, {
      systemPrompt: 'Return JSON only.',
      userContent: 'Write article.',
      defaultModel: 'gpt-6-luna',
      temperature: 0.7,
      timeoutMs: 30_000,
      errorPrefix: 'AI test',
    })

    expect(fetchSpy).toHaveBeenCalledTimes(2)
    expect(result.data).toEqual({ ok: true, title: 'Rapido R6S cũ' })
    expect(result.tokenUsage).toEqual({
      promptTokens: 250,
      completionTokens: 50,
      totalTokens: 300,
    })

    const retryBody = JSON.parse(String(fetchSpy.mock.calls[1][1]?.body))
    expect(retryBody.temperature).toBe(0.3)
  })
})
