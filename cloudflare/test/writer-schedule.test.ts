import { describe, expect, it, vi } from 'vitest'
import { parseScheduledAtInput, parseScheduleIntervalHoursInput } from '../src/writer/mappers'
import { createDrafts } from '../src/writer/service'
import type { CloudflareEnv } from '../src/lib/types'
import { createTestD1 } from './helpers/d1-sqlite'

function createMockEnv(db: D1Database): CloudflareEnv {
  return {
    DB: db,
    SEO_DRAFT_WORKFLOW: {
      create: vi.fn(async ({ id }: { id: string }) => ({ id })),
    },
  } as unknown as CloudflareEnv
}

async function seedSite(db: D1Database): Promise<number> {
  const res = await db
    .prepare(
      `INSERT INTO seo_sites (name, slug, gsc_site_url, wp_site_url, wp_status, status, is_default, created_by)
       VALUES ('iHome Store', 'ihomestore', 'sc-domain:ihomestore.vn', 'https://ihomestore.vn', 'CONNECTED', 'ACTIVE', 1, 1)`,
    )
    .run()
  return Number(res.meta.last_row_id)
}

describe('schedule input parsers', () => {
  it('accepts valid future ISO dates and rejects past/invalid values', () => {
    const futureIso = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString()
    expect(parseScheduledAtInput(futureIso)).toBe(futureIso)
    expect(parseScheduledAtInput(undefined)).toBeNull()
    expect(parseScheduledAtInput('')).toBeNull()

    const pastIso = new Date(Date.now() - 60_000).toISOString()
    expect(() => parseScheduledAtInput(pastIso)).toThrow()
    expect(() => parseScheduledAtInput('not-a-date')).toThrow()
  })

  it('validates scheduleIntervalHours range', () => {
    expect(parseScheduleIntervalHoursInput(undefined)).toBe(24)
    expect(parseScheduleIntervalHoursInput(0)).toBe(0)
    expect(parseScheduleIntervalHoursInput(12)).toBe(12)
    expect(() => parseScheduleIntervalHoursInput(-1)).toThrow()
    expect(() => parseScheduleIntervalHoursInput(1000)).toThrow()
  })
})

describe('createDrafts pre-creation schedule staggering', () => {
  it('staggers scheduledAt across batch keywords by scheduleIntervalHours', async () => {
    const { db } = createTestD1()
    const siteId = await seedSite(db)
    const env = createMockEnv(db)
    const startMs = Date.now() + 24 * 60 * 60 * 1000
    const startIso = new Date(startMs).toISOString()

    const res = await createDrafts(env, 1, {
      siteId,
      keywords: ['bài một', 'bài hai', 'bài ba'],
      scheduledAt: startIso,
      scheduleIntervalHours: 24,
      autoPublishScheduled: true,
    })

    expect(res.drafts).toHaveLength(3)
    expect(res.drafts[0]?.scheduledAt).toBe(new Date(startMs).toISOString())
    expect(res.drafts[1]?.scheduledAt).toBe(new Date(startMs + 24 * 3600_000).toISOString())
    expect(res.drafts[2]?.scheduledAt).toBe(new Date(startMs + 48 * 3600_000).toISOString())
    expect(res.drafts.every((d) => d.autoPublishScheduled)).toBe(true)
  })

  it('forces autoPublishScheduled=false when no scheduledAt is provided', async () => {
    const { db } = createTestD1()
    const siteId = await seedSite(db)
    const env = createMockEnv(db)

    const res = await createDrafts(env, 1, {
      siteId,
      keywords: ['bài không hẹn giờ'],
      autoPublishScheduled: true,
    })

    expect(res.drafts[0]?.scheduledAt).toBeNull()
    expect(res.drafts[0]?.autoPublishScheduled).toBe(false)
  })
})
