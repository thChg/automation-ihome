import { integrationConfig } from './integrations'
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

export function stripJsonCodeFence(raw: string): string {
  const trimmed = raw.trim()
  const match = trimmed.match(/^```(?:json)?\s*\n?([\s\S]*?)\n?```$/i)
  return match ? match[1].trim() : trimmed
}

export async function requestAiChatJson<T>(
  env: CloudflareEnv,
  options: AiChatJsonOptions,
): Promise<AiChatJsonResult<T>> {
  if (!env.AI_API_KEY) throw new Error('AI_API_KEY is not configured')
  const config = await integrationConfig(env, 'AI')
  const baseUrl = String(config.baseUrl || env.AI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '')
  const model = String(config.model || env.AI_MODEL || options.defaultModel)

  const response = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${env.AI_API_KEY}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      model,
      temperature: options.temperature,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: options.systemPrompt },
        { role: 'user', content: options.userContent },
      ],
    }),
    signal: AbortSignal.timeout(options.timeoutMs),
  })

  if (!response.ok) {
    throw new Error(`${options.errorPrefix} failed with status ${response.status}`)
  }

  const payload = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>
    usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number }
  }
  const rawContent = payload.choices?.[0]?.message?.content
  if (!rawContent) throw new Error('AI provider returned empty content')

  const data = JSON.parse(stripJsonCodeFence(rawContent)) as T
  const promptTokens = Number(payload.usage?.prompt_tokens || 0)
  const completionTokens = Number(payload.usage?.completion_tokens || 0)
  const totalTokens = Number(payload.usage?.total_tokens || promptTokens + completionTokens)

  return {
    data,
    tokenUsage: { promptTokens, completionTokens, totalTokens },
  }
}
