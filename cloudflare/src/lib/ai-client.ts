import { integrationConfig } from '../integrations/service'
import type { CloudflareEnv } from './types'

export interface AiChatJsonOptions {
  systemPrompt: string
  userContent: string
  defaultModel: string
  temperature: number
  timeoutMs: number
  errorPrefix: string
}

export interface AiTokenUsage {
  promptTokens: number
  completionTokens: number
  totalTokens: number
}

export interface AiChatJsonResult<T> {
  data: T
  tokenUsage: AiTokenUsage
}

interface ChatCompletionMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

interface RawChatCompletionPayload {
  choices?: Array<{ message?: { content?: string } }>
  usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number }
}

export function stripJsonCodeFence(raw: string): string {
  const trimmed = raw.trim()
  const match = trimmed.match(/^```(?:json)?\s*\n?([\s\S]*?)\n?```$/i)
  return match ? match[1].trim() : trimmed
}

function extractBalancedJsonObjects(raw: string): string[] {
  const candidates: string[] = []
  let depth = 0
  let start = -1
  let inString = false
  let escaped = false

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]
    if (inString) {
      if (escaped) {
        escaped = false
      } else if (ch === '\\') {
        escaped = true
      } else if (ch === '"') {
        inString = false
      }
      continue
    }

    if (ch === '"') {
      inString = true
      continue
    }

    if (ch === '{') {
      if (depth === 0) start = i
      depth++
    } else if (ch === '}' && depth > 0) {
      depth--
      if (depth === 0 && start !== -1) {
        candidates.push(raw.slice(start, i + 1))
        start = -1
      }
    }
  }

  return candidates
}

function previewText(raw: string, maxLen = 160): string {
  const singleLine = raw.replace(/\s+/g, ' ').trim()
  return singleLine.length > maxLen ? `${singleLine.slice(0, maxLen)}…` : singleLine
}

export function parseAiJsonContent<T>(rawContent: string): T {
  const trimmed = rawContent.trim()
  if (!trimmed) {
    throw new Error('AI provider returned empty content')
  }

  // 1) Direct parse (or single wrapping markdown code fence)
  try {
    return JSON.parse(stripJsonCodeFence(trimmed)) as T
  } catch {
    // continue to extraction strategies
  }

  // 2) Any fenced code block embedded inside prose
  const fenceMatches = trimmed.matchAll(/```(?:json)?\s*\n?([\s\S]*?)\n?```/gi)
  for (const match of fenceMatches) {
    const block = match[1]?.trim()
    if (!block) continue
    try {
      return JSON.parse(block) as T
    } catch {
      // keep trying
    }
  }

  // 3) Balanced JSON object(s) embedded inside prose
  for (const candidate of extractBalancedJsonObjects(trimmed)) {
    try {
      return JSON.parse(candidate) as T
    } catch {
      // keep trying
    }
  }

  throw new Error(`AI không trả về JSON hợp lệ: "${previewText(trimmed)}"`)
}

function extractUsage(payload: RawChatCompletionPayload): AiTokenUsage {
  const promptTokens = Number(payload.usage?.prompt_tokens || 0)
  const completionTokens = Number(payload.usage?.completion_tokens || 0)
  const totalTokens = Number(payload.usage?.total_tokens || promptTokens + completionTokens)
  return { promptTokens, completionTokens, totalTokens }
}

async function callChatCompletion(
  baseUrl: string,
  apiKey: string,
  model: string,
  temperature: number,
  messages: ChatCompletionMessage[],
  timeoutMs: number,
  errorPrefix: string,
): Promise<{ content: string; tokenUsage: AiTokenUsage }> {
  const response = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${apiKey}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      model,
      temperature,
      response_format: { type: 'json_object' },
      messages,
    }),
    signal: AbortSignal.timeout(timeoutMs),
  })

  if (!response.ok) {
    throw new Error(`${errorPrefix} failed with status ${response.status}`)
  }

  const payload = (await response.json()) as RawChatCompletionPayload
  const rawContent = payload.choices?.[0]?.message?.content
  if (!rawContent || !rawContent.trim()) {
    throw new Error('AI provider returned empty content')
  }

  return {
    content: rawContent,
    tokenUsage: extractUsage(payload),
  }
}

export async function requestAiChatJson<T>(
  env: CloudflareEnv,
  options: AiChatJsonOptions,
): Promise<AiChatJsonResult<T>> {
  if (!env.AI_API_KEY) throw new Error('AI_API_KEY is not configured')
  const config = await integrationConfig(env, 'AI')
  const baseUrl = String(config.baseUrl || env.AI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '')
  const model = String(config.model || env.AI_MODEL || options.defaultModel)

  const initialMessages: ChatCompletionMessage[] = [
    { role: 'system', content: options.systemPrompt },
    { role: 'user', content: options.userContent },
  ]

  const first = await callChatCompletion(
    baseUrl,
    env.AI_API_KEY,
    model,
    options.temperature,
    initialMessages,
    options.timeoutMs,
    options.errorPrefix,
  )

  try {
    return {
      data: parseAiJsonContent<T>(first.content),
      tokenUsage: first.tokenUsage,
    }
  } catch (firstError) {
    // One corrective retry when provider ignores json_object format and returns prose
    const retryMessages: ChatCompletionMessage[] = [
      ...initialMessages,
      { role: 'assistant', content: first.content.slice(0, 600) },
      {
        role: 'user',
        content:
          'Phản hồi vừa rồi KHÔNG phải JSON hợp lệ. Hãy trả về DUY NHẤT một đối tượng JSON hợp lệ (bắt đầu bằng "{" và kết thúc bằng "}"), tuyệt đối không kèm lời dẫn, bình luận hay markdown code fence.',
      },
    ]

    const second = await callChatCompletion(
      baseUrl,
      env.AI_API_KEY,
      model,
      Math.min(options.temperature, 0.3),
      retryMessages,
      options.timeoutMs,
      options.errorPrefix,
    )

    const mergedUsage: AiTokenUsage = {
      promptTokens: first.tokenUsage.promptTokens + second.tokenUsage.promptTokens,
      completionTokens: first.tokenUsage.completionTokens + second.tokenUsage.completionTokens,
      totalTokens: first.tokenUsage.totalTokens + second.tokenUsage.totalTokens,
    }

    try {
      return {
        data: parseAiJsonContent<T>(second.content),
        tokenUsage: mergedUsage,
      }
    } catch {
      const detail = firstError instanceof Error ? firstError.message : String(firstError)
      throw new Error(
        `AI không trả về JSON hợp lệ sau 2 lần thử. Lần đầu: ${detail} | Lần thử lại: "${previewText(second.content)}"`,
      )
    }
  }
}
