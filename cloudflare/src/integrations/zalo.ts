export interface ZaloSendResult {
  ok: boolean
  status: number
  messageId: string | null
  errorMessage: string | null
}

interface ZaloGroupMessageResponse {
  error?: number
  message?: string
  message_id?: string
  data?: {
    message_id?: string
  }
}

export async function sendZaloGroupTextMessage(
  accessToken: string,
  groupId: string,
  text: string,
  timeoutMs = 20_000,
): Promise<ZaloSendResult> {
  const response = await fetch('https://openapi.zalo.me/v3.0/oa/group/message', {
    method: 'POST',
    headers: {
      access_token: accessToken,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      recipient: { group_id: groupId },
      message: { text },
    }),
    signal: AbortSignal.timeout(timeoutMs),
  })

  const result = (await response.json().catch(() => ({}))) as ZaloGroupMessageResponse
  const hasApiError = typeof result.error === 'number' && result.error !== 0
  if (!response.ok || hasApiError) {
    return {
      ok: false,
      status: response.status,
      messageId: null,
      errorMessage: result.message || `Zalo send failed with status ${response.status}`,
    }
  }

  return {
    ok: true,
    status: response.status,
    messageId: result.data?.message_id || result.message_id || null,
    errorMessage: null,
  }
}
