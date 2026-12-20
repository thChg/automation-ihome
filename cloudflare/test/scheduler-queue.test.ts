import { afterEach, describe, expect, it, vi } from 'vitest'
import { encryptCredentials } from '../src/integrations/service'
import { consumeZaloQueue, dispatchExecution } from '../src/integrations/queue'
import { runScheduler } from '../src/jobs/scheduler'
import type { CloudflareEnv } from '../src/lib/types'
import { createTestD1 } from './helpers/d1-sqlite'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('runScheduler', () => {
  it('enqueues due ACTIVE jobs idempotently, updates next_execution_at, and dispatches workflows/queues', async () => {
    const { db, sqlite } = createTestD1()
    const seoWorkflowCreate = vi.fn(async () => ({ id: 'wf-article' }))
    const seoOptWorkflowCreate = vi.fn(async () => ({ id: 'wf-seo' }))
    const zaloSend = vi.fn(async () => {})

    const env = {
      DB: db,
      SEO_WORKFLOW: { create: seoWorkflowCreate },
      SEO_OPT_WORKFLOW: { create: seoOptWorkflowCreate },
      ZALO_QUEUE: { send: zaloSend },
    } as unknown as CloudflareEnv

    const now = new Date('2026-12-08T02:05:00.000Z')
    const dueTime = '2026-12-08T02:00:00.000Z'
    const futureTime = '2026-12-09T02:00:00.000Z'

    sqlite.prepare(`
      INSERT INTO automation_jobs (id, name, job_type, status, schedule_type, timezone, schedule_config, job_config, created_by, next_execution_at)
      VALUES
        (1, 'Due Article', 'SEO_ARTICLE_GENERATION', 'ACTIVE', 'DAILY', 'Asia/Ho_Chi_Minh', '{"hour":9,"minute":0}', '{"spreadsheetId":"s1"}', 1, ?),
        (2, 'Due SEO', 'SEO_GSC_OPTIMIZATION', 'ACTIVE', 'DAILY', 'Asia/Ho_Chi_Minh', '{"hour":9,"minute":0}', '{"siteUrl":"sc-domain:ihomestore.vn"}', 1, ?),
        (3, 'Due Zalo', 'ZALO_MESSAGING', 'ACTIVE', 'DAILY', 'Asia/Ho_Chi_Minh', '{"hour":9,"minute":0}', '{"recipientGroupIds":["g1","g2"],"messageText":"Hi"}', 1, ?),
        (4, 'Disabled Job', 'ZALO_MESSAGING', 'DISABLED', 'DAILY', 'Asia/Ho_Chi_Minh', '{"hour":9,"minute":0}', '{"recipientGroupIds":["g1"],"messageText":"Hi"}', 1, ?),
        (5, 'Future Job', 'ZALO_MESSAGING', 'ACTIVE', 'DAILY', 'Asia/Ho_Chi_Minh', '{"hour":9,"minute":0}', '{"recipientGroupIds":["g1"],"messageText":"Hi"}', 1, ?)
    `).run(dueTime, dueTime, dueTime, dueTime, futureTime)

    await runScheduler(env, now)

    expect(seoWorkflowCreate).toHaveBeenCalledTimes(1)
    expect(seoOptWorkflowCreate).toHaveBeenCalledTimes(1)
    expect(zaloSend).toHaveBeenCalledTimes(2)

    const executions = sqlite.prepare('SELECT job_id, trigger_type, status FROM automation_executions ORDER BY job_id').all() as Array<{
      job_id: number
      trigger_type: string
      status: string
    }>
    expect(executions).toEqual([
      { job_id: 1, trigger_type: 'SCHEDULED', status: 'PENDING' },
      { job_id: 2, trigger_type: 'SCHEDULED', status: 'PENDING' },
      { job_id: 3, trigger_type: 'SCHEDULED', status: 'PENDING' },
    ])

    const job1 = sqlite.prepare('SELECT last_execution_at, next_execution_at FROM automation_jobs WHERE id = 1').get() as {
      last_execution_at: string
      next_execution_at: string
    }
    expect(job1.last_execution_at).toBe(now.toISOString())
    expect(job1.next_execution_at).toBe('2026-12-09T02:00:00.000Z')

    // Re-running at same timestamp must not duplicate or re-dispatch
    await runScheduler(env, now)
    expect(seoWorkflowCreate).toHaveBeenCalledTimes(1)
    expect(seoOptWorkflowCreate).toHaveBeenCalledTimes(1)
    expect(zaloSend).toHaveBeenCalledTimes(2)
  })
})

describe('dispatchExecution & consumeZaloQueue', () => {
  it('validates missing groups and skips non-PENDING queue records', async () => {
    const { db, sqlite } = createTestD1()
    const env = { DB: db, ZALO_QUEUE: { send: vi.fn() } } as unknown as CloudflareEnv
    const now = new Date().toISOString()

    sqlite.prepare(`
      INSERT INTO automation_jobs (id, name, job_type, status, schedule_type, timezone, schedule_config, job_config, created_by, next_execution_at)
      VALUES (1, 'Empty Zalo', 'ZALO_MESSAGING', 'ACTIVE', 'DAILY', 'Asia/Ho_Chi_Minh', '{}', '{"recipientGroupIds":[]}', 1, ?)
    `).run(now)
    sqlite.prepare(`
      INSERT INTO automation_executions (id, execution_id, job_id, status, trigger_type, input_snapshot)
      VALUES (1, 'e-1', 1, 'PENDING', 'MANUAL', '{}')
    `).run()
    sqlite.prepare(`
      INSERT INTO automation_execution_queue (execution_id, status, available_at, idempotency_key)
      VALUES (1, 'PENDING', ?, 'e-1')
    `).run(now)

    await expect(dispatchExecution(env, 1)).rejects.toThrow('At least one Zalo GMF group_id is required')

    sqlite.prepare(`UPDATE automation_execution_queue SET status = 'RUNNING' WHERE execution_id = 1`).run()
    await expect(dispatchExecution(env, 1)).resolves.toBeUndefined()
  })

  it('processes Zalo queue messages, acks on success, retries on transient errors, and marks FAILED after retryLimit', async () => {
    const { db, sqlite } = createTestD1()
    const env = {
      DB: db,
      INTEGRATION_ENCRYPTION_KEY: 'enc-key-zalo',
      ZALO_QUEUE: { send: vi.fn(async () => {}) },
    } as unknown as CloudflareEnv

    const encryptedZalo = await encryptCredentials(env, { accessToken: 'zalo-tok' })
    sqlite.prepare(`
      INSERT INTO automation_integrations (integration_type, name, status, config, encrypted_credentials, created_by)
      VALUES ('ZALO', 'Zalo OA', 'CONNECTED', '{}', ?, 1)
    `).run(encryptedZalo)

    const now = new Date().toISOString()
    sqlite.prepare(`
      INSERT INTO automation_jobs (id, name, job_type, status, schedule_type, timezone, schedule_config, job_config, retry_limit, created_by, next_execution_at)
      VALUES (1, 'Zalo Notify', 'ZALO_MESSAGING', 'ACTIVE', 'DAILY', 'Asia/Ho_Chi_Minh', '{}', '{"recipientGroupIds":["g1","g2"],"messageText":"Hello GMF"}', 1, 1, ?)
    `).run(now)
    sqlite.prepare(`
      INSERT INTO automation_executions (id, execution_id, job_id, status, trigger_type, input_snapshot)
      VALUES (10, 'e-zalo-10', 1, 'PENDING', 'MANUAL', '{}')
    `).run()
    sqlite.prepare(`
      INSERT INTO automation_execution_queue (execution_id, status, available_at, idempotency_key)
      VALUES (10, 'PENDING', ?, 'e-zalo-10')
    `).run(now)

    await dispatchExecution(env, 10)

    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ data: { message_id: 'msg-g1' } }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ message: 'Rate limited' }), {
          status: 503,
          headers: { 'content-type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ message: 'Permanent failure' }), {
          status: 500,
          headers: { 'content-type': 'application/json' },
        }),
      )

    const malformedAck = vi.fn()
    const g1Ack = vi.fn()
    const g2RetryAttempt1 = vi.fn()
    const g2AckAttempt2 = vi.fn()

    await consumeZaloQueue(
      {
        messages: [
          { body: { bad: true }, attempts: 1, ack: malformedAck, retry: vi.fn() },
          {
            body: { executionId: 10, jobId: 1, groupId: 'g1', retryLimit: 1 },
            attempts: 1,
            ack: g1Ack,
            retry: vi.fn(),
          },
          {
            body: { executionId: 10, jobId: 1, groupId: 'g2', retryLimit: 1 },
            attempts: 1,
            ack: vi.fn(),
            retry: g2RetryAttempt1,
          },
        ],
      },
      env,
    )

    expect(malformedAck).toHaveBeenCalledTimes(1)
    expect(g1Ack).toHaveBeenCalledTimes(1)
    expect(g2RetryAttempt1).toHaveBeenCalledWith({ delaySeconds: 2 })

    // Execution must still be RUNNING while g2 is PENDING
    const midExec = sqlite.prepare('SELECT status FROM automation_executions WHERE id = 10').get() as { status: string }
    expect(midExec.status).toBe('RUNNING')

    // Second attempt for g2 exceeds retryLimit (attempts 2 > 1) -> marks FAILED and finalizes execution
    await consumeZaloQueue(
      {
        messages: [
          {
            body: { executionId: 10, jobId: 1, groupId: 'g2', retryLimit: 1 },
            attempts: 2,
            ack: g2AckAttempt2,
            retry: vi.fn(),
          },
        ],
      },
      env,
    )

    expect(g2AckAttempt2).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledTimes(3)

    const finalExec = sqlite.prepare('SELECT status, error_details FROM automation_executions WHERE id = 10').get() as {
      status: string
      error_details: string
    }
    expect(finalExec.status).toBe('FAILED')
    expect(finalExec.error_details).toBe('One or more Zalo groups failed')

    const g1Result = sqlite.prepare(`SELECT status, provider_message_id FROM automation_zalo_recipient_results WHERE execution_id = 10 AND recipient_id = 'g1'`).get() as {
      status: string
      provider_message_id: string
    }
    expect(g1Result).toEqual({ status: 'ACCEPTED', provider_message_id: 'msg-g1' })
  })

  it('treats HTTP 200 Zalo API error payload (error !== 0) as retryable failure', async () => {
    const { db, sqlite } = createTestD1()
    const env = {
      DB: db,
      INTEGRATION_ENCRYPTION_KEY: 'enc-key-zalo-2',
      ZALO_QUEUE: { send: vi.fn(async () => {}) },
    } as unknown as CloudflareEnv

    const encryptedZalo = await encryptCredentials(env, { accessToken: 'zalo-tok' })
    sqlite.prepare(`
      INSERT INTO automation_integrations (integration_type, name, status, config, encrypted_credentials, created_by)
      VALUES ('ZALO', 'Zalo OA', 'CONNECTED', '{}', ?, 1)
    `).run(encryptedZalo)

    const now = new Date().toISOString()
    sqlite.prepare(`
      INSERT INTO automation_jobs (id, name, job_type, status, schedule_type, timezone, schedule_config, job_config, retry_limit, created_by, next_execution_at)
      VALUES (1, 'Zalo Notify', 'ZALO_MESSAGING', 'ACTIVE', 'DAILY', 'Asia/Ho_Chi_Minh', '{}', '{"recipientGroupIds":["g1"],"messageText":"Hello"}', 0, 1, ?)
    `).run(now)
    sqlite.prepare(`
      INSERT INTO automation_executions (id, execution_id, job_id, status, trigger_type, input_snapshot)
      VALUES (11, 'e-zalo-11', 1, 'PENDING', 'MANUAL', '{}')
    `).run()
    sqlite.prepare(`
      INSERT INTO automation_execution_queue (execution_id, status, available_at, idempotency_key)
      VALUES (11, 'PENDING', ?, 'e-zalo-11')
    `).run(now)

    await dispatchExecution(env, 11)

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ error: -216, message: 'Access token is invalid' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    )

    const ack = vi.fn()
    await consumeZaloQueue(
      {
        messages: [{ body: { executionId: 11, jobId: 1, groupId: 'g1', retryLimit: 0 }, attempts: 1, ack, retry: vi.fn() }],
      },
      env,
    )

    expect(ack).toHaveBeenCalledTimes(1)
    const recipient = sqlite.prepare(`SELECT status, error_details FROM automation_zalo_recipient_results WHERE execution_id = 11`).get() as {
      status: string
      error_details: string
    }
    expect(recipient.status).toBe('FAILED')
    expect(recipient.error_details).toContain('Access token is invalid')
  })
})
