import type { CloudflareEnv } from './types'

interface ZaloQueueItem {
  executionId: number
  jobId: number
  groupId: string
  retryLimit: number
}

interface QueueMessage {
  body: unknown
  attempts: number
  ack(): void
  retry(options?: { delaySeconds?: number }): void
}

interface QueueBatch {
  messages: readonly QueueMessage[]
}

interface ZaloCredentials {
  accessToken: string
}

function isZaloQueueItem(value: unknown): value is ZaloQueueItem {
  if (!value || typeof value !== 'object') return false
  const item = value as Record<string, unknown>
  return Number.isSafeInteger(item.executionId)
    && Number.isSafeInteger(item.jobId)
    && typeof item.groupId === 'string'
    && item.groupId.length > 0
    && Number.isInteger(item.retryLimit)
    && Number(item.retryLimit) >= 0
    && Number(item.retryLimit) <= 10
}

export async function dispatchExecution(env: CloudflareEnv, executionId: number): Promise<void> {
  const row = await env.DB.prepare(`
    SELECT q.status AS queue_status, e.id, e.execution_id, e.job_id, e.status,
           j.job_type, j.job_config, j.retry_limit
    FROM automation_execution_queue q
    JOIN automation_executions e ON e.id = q.execution_id
    JOIN automation_jobs j ON j.id = e.job_id
    WHERE e.id = ?
  `).bind(executionId).first<{
    queue_status: string
    id: number
    execution_id: string
    job_id: number
    job_type: string
    job_config: string
    retry_limit: number
  }>()
  if (!row) throw new Error(`Execution ${executionId} is missing its queue record or job`)
  if (row.queue_status !== 'PENDING') return

  if (row.job_type === 'SEO_ARTICLE_GENERATION') {
    await env.SEO_WORKFLOW.create({
      id: row.execution_id,
      params: { executionId: row.id },
    })
    await env.DB.prepare(`
      UPDATE automation_execution_queue SET status = 'RUNNING', updated_at = ? WHERE execution_id = ?
    `).bind(new Date().toISOString(), row.id).run()
    return
  }

  if (row.job_type === 'SEO_GSC_OPTIMIZATION') {
    await env.SEO_OPT_WORKFLOW.create({
      id: row.execution_id,
      params: { executionId: row.id },
    })
    await env.DB.prepare(`
      UPDATE automation_execution_queue SET status = 'RUNNING', updated_at = ? WHERE execution_id = ?
    `).bind(new Date().toISOString(), row.id).run()
    return
  }

  if (row.job_type !== 'ZALO_MESSAGING') throw new Error(`Unsupported job type: ${row.job_type}`)
  const config = JSON.parse(row.job_config) as { recipientGroupIds?: string[] }
  const groups = [...new Set((config.recipientGroupIds || []).map(String).filter(Boolean))]
  if (!groups.length) throw new Error('At least one Zalo GMF group_id is required')
  const timestamp = new Date().toISOString()
  await env.DB.batch(groups.map((groupId) => env.DB.prepare(`
    INSERT INTO automation_zalo_recipient_results
      (execution_id, recipient_id, recipient_name, status, created_at, updated_at)
    VALUES (?, ?, ?, 'PENDING', ?, ?)
    ON CONFLICT(execution_id, recipient_id) DO NOTHING
  `).bind(row.id, groupId, groupId, timestamp, timestamp)))

  for (const groupId of groups) {
    await env.ZALO_QUEUE.send({
      executionId: row.id,
      jobId: row.job_id,
      groupId,
      retryLimit: row.retry_limit,
    } satisfies ZaloQueueItem)
  }
  await env.DB.prepare(`
    UPDATE automation_execution_queue SET status = 'RUNNING', updated_at = ? WHERE execution_id = ?
  `).bind(timestamp, row.id).run()
}

async function finalizeExecution(env: CloudflareEnv, executionId: number): Promise<void> {
  const rows = await env.DB.prepare(`
    SELECT status, COUNT(*) AS count
    FROM automation_zalo_recipient_results
    WHERE execution_id = ?
    GROUP BY status
  `).bind(executionId).all<{ status: string; count: number }>()
  const counts = Object.fromEntries(rows.results.map((row) => [row.status, row.count]))
  if ((counts.PENDING || 0) + (counts.RUNNING || 0) > 0) return

  const hasFailedRecipients = (counts.FAILED || 0) > 0
  const status = hasFailedRecipients ? 'FAILED' : 'SUCCESS'
  const now = new Date().toISOString()
  const output = {
    recipients: rows.results.map((row) => ({ status: row.status, count: row.count })),
    deliveryStatus: 'API_ACCEPTED_NOT_DELIVERY_CONFIRMED',
  }
  await env.DB.batch([
    env.DB.prepare(`
      UPDATE automation_executions
      SET status = ?, completed_at = ?, output_summary = ?, error_details = ?, updated_at = ?
      WHERE id = ?
    `).bind(status, now, JSON.stringify(output), hasFailedRecipients ? 'One or more Zalo groups failed' : null, now, executionId),
    env.DB.prepare(`
      UPDATE automation_execution_queue SET status = ?, updated_at = ? WHERE execution_id = ?
    `).bind(hasFailedRecipients ? 'FAILED' : 'COMPLETED', now, executionId),
  ])
}

async function sendToGroup(env: CloudflareEnv, item: ZaloQueueItem): Promise<void> {
  const timestamp = new Date().toISOString()
  const current = await env.DB.prepare(`
    SELECT status, attempted_at FROM automation_zalo_recipient_results
    WHERE execution_id = ? AND recipient_id = ? LIMIT 1
  `).bind(item.executionId, item.groupId).first<{ status: string; attempted_at: string | null }>()
  if (!current) throw new Error(`Zalo recipient ${item.groupId} was not registered`)
  if (current.status === 'ACCEPTED' || current.status === 'FAILED') return

  const staleBefore = new Date(Date.now() - 2 * 60_000).toISOString()
  const claimed = await env.DB.prepare(`
    UPDATE automation_zalo_recipient_results
    SET status = 'RUNNING', attempted_at = ?, updated_at = ?
    WHERE execution_id = ? AND recipient_id = ?
      AND (status = 'PENDING' OR (status = 'RUNNING' AND attempted_at < ?))
  `).bind(timestamp, timestamp, item.executionId, item.groupId, staleBefore).run()
  if (!claimed.meta.changes) return

  const execution = await env.DB.prepare(`
    SELECT e.status, j.job_config
    FROM automation_executions e JOIN automation_jobs j ON j.id = e.job_id
    WHERE e.id = ?
  `).bind(item.executionId).first<{ status: string; job_config: string }>()
  if (!execution) throw new Error(`Execution ${item.executionId} no longer exists`)
  const config = JSON.parse(execution.job_config) as { messageText?: string; messageType?: string }
  if (config.messageType && config.messageType !== 'TEXT') throw new Error('Only TEXT Zalo messages are supported')
  if (!config.messageText?.trim()) throw new Error('Zalo message text is required')
  const credentials = await env.DB.prepare(`
    SELECT encrypted_credentials FROM automation_integrations
    WHERE integration_type = 'ZALO' AND status = 'CONNECTED' LIMIT 1
  `).first<{ encrypted_credentials: string | null }>()
  if (!credentials?.encrypted_credentials) throw new Error('Zalo integration is not connected')
  const { decryptCredentials } = await import('./integrations')
  const token = await decryptCredentials<ZaloCredentials>(env, credentials.encrypted_credentials)

  const response = await fetch('https://openapi.zalo.me/v3.0/oa/group/message', {
    method: 'POST',
    headers: { access_token: token.accessToken, 'content-type': 'application/json' },
    body: JSON.stringify({
      recipient: { group_id: item.groupId },
      message: { text: config.messageText },
    }),
    signal: AbortSignal.timeout(30_000),
  })
  const result = await response.json() as { data?: { message_id?: string }; message_id?: string; message?: string }
  if (!response.ok) throw new Error(result.message || `Zalo send failed with status ${response.status}`)
  const messageId = result.data?.message_id || result.message_id || null
  await env.DB.prepare(`
    UPDATE automation_zalo_recipient_results
    SET status = 'ACCEPTED', provider_message_id = ?, error_details = NULL, completed_at = ?, updated_at = ?
    WHERE execution_id = ? AND recipient_id = ?
  `).bind(messageId, new Date().toISOString(), new Date().toISOString(), item.executionId, item.groupId).run()
  await env.DB.prepare(`
    UPDATE automation_executions SET status = 'RUNNING', started_at = COALESCE(started_at, ?), updated_at = ?
    WHERE id = ?
  `).bind(new Date().toISOString(), new Date().toISOString(), item.executionId).run()
}

export async function consumeZaloQueue(batch: QueueBatch, env: CloudflareEnv): Promise<void> {
  for (const message of batch.messages) {
    const body = message.body
    if (!isZaloQueueItem(body)) {
      console.error('Dropping malformed Zalo queue message')
      message.ack()
      continue
    }

    const item = body
    try {
      await sendToGroup(env, item)
      await finalizeExecution(env, item.executionId)
      message.ack()
    } catch (error) {
      const description = error instanceof Error ? error.message : 'Zalo send failed'
      console.error(`Zalo queue processing failed for execution ${item.executionId}`, description)
      if (message.attempts > item.retryLimit) {
        const now = new Date().toISOString()
        await env.DB.prepare(`
          UPDATE automation_zalo_recipient_results
          SET status = 'FAILED', error_details = ?, completed_at = ?, updated_at = ?
          WHERE execution_id = ? AND recipient_id = ? AND status != 'ACCEPTED'
        `).bind(description, now, now, item.executionId, item.groupId).run()
        await finalizeExecution(env, item.executionId)
        message.ack()
      } else {
        await env.DB.prepare(`
          UPDATE automation_zalo_recipient_results
          SET status = 'PENDING', error_details = ?, updated_at = ?
          WHERE execution_id = ? AND recipient_id = ? AND status != 'ACCEPTED'
        `).bind(description, new Date().toISOString(), item.executionId, item.groupId).run()
        message.retry({ delaySeconds: Math.min(60, 2 ** message.attempts) })
      }
    }
  }
}
