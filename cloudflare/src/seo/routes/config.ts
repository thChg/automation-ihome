import { Hono } from 'hono'
import type { AppEnv } from '../../lib/auth'
import { json, nowIso } from '../../lib/db'
import { readJson } from '../../lib/http'
import { calculateNextExecution } from '../../lib/schedule'
import { parseSkillOverride } from '../../skills/types'
import type { JsonRecord } from '../../lib/types'
import { updateSeoSite } from '../sites'
import { parseSeoJobConfig } from '../types'
import {
  ensureSeoJobForSite,
  extractOptionalSiteId,
  formatPrimaryConfigResponse,
  PRIMARY_SEO_JOB_COLUMNS,
  resolveTargetSite,
  type PrimarySeoJobRow,
} from './helpers'

export const seoConfigRoutes = new Hono<AppEnv>()

seoConfigRoutes.get('/config', async (context) => {
  const userId = context.get('user').id
  const site = await resolveTargetSite(context.env, userId, context.req.query('siteId'))
  const job = await ensureSeoJobForSite(context.env, site.id, userId)
  return context.json(formatPrimaryConfigResponse(job, site))
})

seoConfigRoutes.patch('/config', async (context) => {
  const userId = context.get('user').id
  const body = await readJson(context)
  const rawSiteId = extractOptionalSiteId(context.req.query('siteId'), body.siteId)
  let site = await resolveTargetSite(context.env, userId, rawSiteId)
  const job = await ensureSeoJobForSite(context.env, site.id, userId)

  const currentConfig = parseSeoJobConfig(JSON.parse(job.job_config))
  const hasSkillOverrideField = Object.prototype.hasOwnProperty.call(body, 'skillOverride')
  const nextSkillOverride = !hasSkillOverrideField
    ? currentConfig.skillOverride
    : body.skillOverride === null
      ? undefined
      : (parseSkillOverride(body.skillOverride) ?? currentConfig.skillOverride)
  const mergedConfig = parseSeoJobConfig({
    ...currentConfig,
    ...body,
    siteId: site.id,
    skillOverride: nextSkillOverride,
    rules: body.rules && typeof body.rules === 'object' && !Array.isArray(body.rules)
      ? {
        ...currentConfig.rules,
        ...(body.rules as Record<string, unknown>),
      }
      : currentConfig.rules,
  })

  if (typeof body.siteUrl === 'string' && mergedConfig.siteUrl !== site.gscSiteUrl) {
    site = await updateSeoSite(context.env, site.id, { gscSiteUrl: mergedConfig.siteUrl })
  }

  const status = body.status === 'ACTIVE' || body.status === 'DISABLED' ? body.status : job.status
  const scheduleType = typeof body.scheduleType === 'string' && ['DAILY', 'WEEKLY', 'MONTHLY', 'CRON'].includes(body.scheduleType)
    ? body.scheduleType
    : job.schedule_type
  const scheduleConfig = body.scheduleConfig && typeof body.scheduleConfig === 'object' && !Array.isArray(body.scheduleConfig)
    ? (body.scheduleConfig as JsonRecord)
    : (JSON.parse(job.schedule_config) as JsonRecord)
  const nextExecutionAt = calculateNextExecution({
    scheduleType,
    cronExpression: job.cron_expression,
    timezone: job.timezone,
    scheduleConfig,
  })

  const updated = await context.env.DB.prepare(`
    UPDATE automation_jobs
    SET status = ?, schedule_type = ?, schedule_config = ?, job_config = ?, next_execution_at = ?, updated_at = ?
    WHERE id = ?
    RETURNING ${PRIMARY_SEO_JOB_COLUMNS}
  `).bind(
    status,
    scheduleType,
    json(scheduleConfig),
    json(mergedConfig),
    nextExecutionAt,
    nowIso(),
    job.id,
  ).first<PrimarySeoJobRow>()
  if (!updated) throw new Error('Failed to update primary SEO job')
  return context.json(formatPrimaryConfigResponse(updated, site))
})
