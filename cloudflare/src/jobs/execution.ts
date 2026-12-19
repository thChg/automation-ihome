import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers'
import { HTTPException } from 'hono/http-exception'
import { requestAiChatJson } from '../lib/ai-client'
import { integrationCredentials, googleAccessToken } from '../integrations/service'
import {
  getSeoSiteById,
  getSiteWordPressCredentials,
  resolveSeoSite,
  type SeoSiteRecord,
  type SiteWordPressCredentials,
} from '../seo/sites'
import { recordTrackedArticle } from '../seo/tracked-articles'
import {
  publishArticleToWordPress,
  renderGeneratedArticleHtml,
  type GeneratedArticle,
} from '../seo/wp-publisher'
import { compileArticleWritingPrompt } from '../skills/compiler'
import {
  assertWithinHardSkillLimit,
  resolveSkillBundle,
  toAppliedSkillSnapshots,
} from '../skills/resolver'
import { parseSkillOverride, type SkillOverride } from '../skills/types'
import type { CloudflareEnv } from '../lib/types'

interface ExecutionRow {
  id: number
  execution_id: string
  job_id: number
  site_id: number | null
  status: string
  job_type: string
  job_config: string
  retry_limit: number
}

interface SeoConfig {
  siteId?: number
  spreadsheetId: string
  sheetName: string
  keywordColumn: string
  statusColumn: string
  titleColumn: string
  urlColumn: string
  batchSize?: number
  promptTemplate?: string
  language?: string
  writingStyle?: string
  articleLength?: string
  publicationMode?: 'DRAFT' | 'PUBLISH'
  internalLinks?: Array<{ label: string; url: string }>
  skillOverride?: SkillOverride
}

async function updateExecution(
  env: CloudflareEnv,
  executionId: number,
  status: 'RUNNING' | 'SUCCESS' | 'FAILED',
  output: unknown,
  error?: string,
): Promise<void> {
  const timestamp = new Date().toISOString()
  await env.DB.prepare(`
    UPDATE automation_executions
    SET status = ?, completed_at = CASE WHEN ? IN ('SUCCESS', 'FAILED') THEN ? ELSE completed_at END,
        output_summary = ?, error_details = ?, updated_at = ?
    WHERE id = ?
  `).bind(status, status, timestamp, JSON.stringify(output ?? {}), error ?? null, timestamp, executionId).run()
  if (status === 'SUCCESS' || status === 'FAILED') {
    await env.DB.prepare(`
      UPDATE automation_execution_queue SET status = ?, updated_at = ? WHERE execution_id = ?
    `).bind(status === 'SUCCESS' ? 'COMPLETED' : 'FAILED', timestamp, executionId).run()
  }
}

async function getExecution(env: CloudflareEnv, executionId: number): Promise<ExecutionRow> {
  const row = await env.DB.prepare(`
    SELECT e.id, e.execution_id, e.job_id, j.site_id, e.status, j.job_type, j.job_config, j.retry_limit
    FROM automation_executions e
    JOIN automation_jobs j ON j.id = e.job_id
    WHERE e.id = ?
  `).bind(executionId).first<ExecutionRow>()
  if (!row) throw new HTTPException(404, { message: 'Execution or job not found' })
  return row
}

function parsePositiveSiteId(value: unknown): number | null {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return value
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
    const parsed = Number(value.trim())
    if (Number.isSafeInteger(parsed) && parsed > 0) return parsed
  }
  return null
}

async function resolveTargetSiteRecord(
  env: CloudflareEnv,
  requestedSiteId: number | null,
): Promise<SeoSiteRecord | null> {
  if (requestedSiteId !== null) {
    const site = await getSeoSiteById(env.DB, requestedSiteId)
    return site && site.status === 'ACTIVE' ? site : null
  }
  try {
    return await resolveSeoSite(env.DB)
  } catch (error) {
    if (error instanceof HTTPException && error.status === 404) {
      return null
    }
    throw error
  }
}

async function resolveTargetSiteAndCredentials(
  env: CloudflareEnv,
  requestedSiteId: number | null,
): Promise<{ site: SeoSiteRecord | null; credentials: SiteWordPressCredentials }> {
  if (requestedSiteId !== null) {
    const site = await getSeoSiteById(env.DB, requestedSiteId)
    if (!site || site.status !== 'ACTIVE') {
      throw new Error(`SEO site ${requestedSiteId} not found or inactive`)
    }
    const credentials = await getSiteWordPressCredentials(env, site.id)
    if (!credentials) {
      throw new Error('WordPress integration is not connected')
    }
    return { site, credentials }
  }

  let site: SeoSiteRecord | null = null
  try {
    site = await resolveSeoSite(env.DB)
  } catch (error) {
    if (!(error instanceof HTTPException && error.status === 404)) {
      throw error
    }
    site = null
  }

  if (site) {
    const siteCredentials = await getSiteWordPressCredentials(env, site.id)
    if (siteCredentials) {
      return { site, credentials: siteCredentials }
    }
  }

  const fallbackCredentials = await integrationCredentials<SiteWordPressCredentials>(env, 'WORDPRESS')
  if (!fallbackCredentials?.siteUrl || !fallbackCredentials.username || !fallbackCredentials.applicationPassword) {
    throw new Error('WordPress integration is not connected')
  }
  return { site, credentials: fallbackCredentials }
}

function columnLetter(index: number): string {
  let value = index + 1
  let letter = ''
  while (value > 0) {
    const remainder = (value - 1) % 26
    letter = String.fromCharCode(65 + remainder) + letter
    value = Math.floor((value - 1) / 26)
  }
  return letter
}

function requireOk(response: Response, description: string): void {
  if (!response.ok) throw new Error(`${description} failed with status ${response.status}`)
}

async function readSheet(env: CloudflareEnv, config: SeoConfig): Promise<string[][]> {
  const google = await integrationCredentials<{ refreshToken: string }>(env, 'GOOGLE')
  if (!google?.refreshToken) throw new Error('Google integration is not connected')
  const accessToken = await googleAccessToken(env, google.refreshToken)
  const range = `${config.sheetName}!A:Z`
  const response = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(config.spreadsheetId)}/values/${encodeURIComponent(range)}`,
    { headers: { authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(30_000) },
  )
  requireOk(response, 'Google Sheets read')
  const result = await response.json() as { values?: Array<Array<string | number | boolean | null>> }
  return (result.values || []).map((row) => row.map((value) => String(value ?? '')))
}

async function updateSheet(
  env: CloudflareEnv,
  config: SeoConfig,
  accessToken: string,
  updates: Array<{ range: string; values: unknown[][] }>,
): Promise<void> {
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(config.spreadsheetId)}/values:batchUpdate`
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${accessToken}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      valueInputOption: 'USER_ENTERED',
      data: updates.map((update) => ({ range: `${config.sheetName}!${update.range}`, majorDimension: 'ROWS', values: update.values })),
    }),
    signal: AbortSignal.timeout(30_000),
  })
  requireOk(response, 'Google Sheets update')
}

async function generateArticle(
  env: CloudflareEnv,
  systemPrompt: string,
  userContent: string,
): Promise<GeneratedArticle> {
  const { data: article } = await requestAiChatJson<GeneratedArticle>(env, {
    systemPrompt,
    userContent,
    defaultModel: 'gpt-6-luna',
    temperature: 0.7,
    timeoutMs: 120_000,
    errorPrefix: 'AI provider request',
  })
  if (!article.seoTitle || !article.h1 || !article.introduction || !article.conclusion || !article.metaDescription) {
    throw new Error('AI provider response is missing required SEO fields')
  }
  if (!Array.isArray(article.sections) || !Array.isArray(article.seoKeywords)) {
    throw new Error('AI provider response has invalid sections or keywords')
  }
  return article
}

export class SeoArticleWorkflow extends WorkflowEntrypoint<CloudflareEnv, { executionId: number }> {
  async run(event: WorkflowEvent<{ executionId: number }>, step: WorkflowStep): Promise<void> {
    const execution = await step.do('load-execution', () => getExecution(this.env, event.payload.executionId))
    const config = JSON.parse(execution.job_config) as SeoConfig
    const requestedSiteId = parsePositiveSiteId(execution.site_id) ?? parsePositiveSiteId(config.siteId)
    const retryOptions = {
      retries: {
        limit: execution.retry_limit,
        delay: '2 seconds' as const,
        backoff: 'exponential' as const,
      },
    }
    await step.do('mark-execution-running', () => updateExecution(this.env, execution.id, 'RUNNING', {}))

    try {
      const rows = await step.do('read-google-sheet', retryOptions, () => readSheet(this.env, config))
      if (rows.length < 2) {
        await step.do('mark-execution-empty', () => updateExecution(this.env, execution.id, 'SUCCESS', { processed: 0, reason: 'No keyword rows found' }))
        return
      }

      const headers = (rows[0] as unknown[]).map((value) => String(value ?? '').trim())
      const findColumn = (name: string) => headers.findIndex((header) => header.toLowerCase() === name.trim().toLowerCase())
      const keywordIndex = findColumn(config.keywordColumn)
      const statusIndex = findColumn(config.statusColumn)
      const titleIndex = findColumn(config.titleColumn)
      const urlIndex = findColumn(config.urlColumn)
      if ([keywordIndex, statusIndex, titleIndex, urlIndex].includes(-1)) {
        throw new Error('Configured SEO column mapping was not found in the spreadsheet')
      }

      const compiledSkills = await step.do('resolve-article-skills', async () => {
        const site = await resolveTargetSiteRecord(this.env, requestedSiteId)
        const skillOverride = parseSkillOverride(config.skillOverride)
        const bundle = await resolveSkillBundle(this.env.DB, {
          taskType: 'SEO_ARTICLE_WRITING',
          siteId: site?.id ?? requestedSiteId,
          override: skillOverride,
        })
        assertWithinHardSkillLimit(bundle)
        const compiled = compileArticleWritingPrompt(
          site?.brandProfile ?? null,
          bundle,
          config.promptTemplate,
        )
        return {
          systemPrompt: compiled.systemPrompt,
          appliedSkills: toAppliedSkillSnapshots(bundle),
        }
      })

      const maxRows = Math.min(Math.max(config.batchSize || 5, 1), 50)
      const created: Array<{ keyword: string; url: string }> = []
      let processed = 0

      for (let index = 1; index < rows.length && processed < maxRows; index++) {
        const row = rows[index] as unknown[]
        const keyword = String(row[keywordIndex] ?? '').trim()
        const status = String(row[statusIndex] ?? '').trim().toUpperCase()
        if (!keyword || status !== 'PENDING') continue
        const sheetRow = index + 1

        const post = await step.do(`process-row-${sheetRow}`, retryOptions, async () => {
          const google = await integrationCredentials<{ refreshToken: string }>(this.env, 'GOOGLE')
          if (!google?.refreshToken) throw new Error('Google integration is not connected')
          const accessToken = await googleAccessToken(this.env, google.refreshToken)

          await updateSheet(this.env, config, accessToken, [{
            range: `${columnLetter(statusIndex)}${sheetRow}`,
            values: [['PROCESSING']],
          }])
          try {
            const internalLinksHint = Array.isArray(config.internalLinks) && config.internalLinks.length
              ? `\nNaturally weave in these internal links where relevant: ${config.internalLinks.map((l) => `${l.label} (${l.url})`).join('; ')}`
              : ''
            const userContent = `Keyword: ${keyword}\nLanguage: ${config.language || 'vi'}\nWriting style: ${config.writingStyle || 'professional'}\nArticle length: ${config.articleLength || '1500-2500 words'}${internalLinksHint}\nRequirements: seoTitle <= 60 chars containing the keyword; metaDescription 135-155 chars containing the keyword without '&'; include focusKeyword equal to the primary keyword.\nReturn JSON with seoTitle,h1,focusKeyword,sections,introduction,conclusion,metaDescription,seoKeywords,faq.`
            const article = await generateArticle(this.env, compiledSkills.systemPrompt, userContent)
            const targetSite = await resolveTargetSiteAndCredentials(this.env, requestedSiteId)

            const rawSlugPrefix = targetSite.site?.brandProfile.slugPrefix?.trim() || 'ihome'
            const slugPrefix = rawSlugPrefix.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'ihome'
            const slug = `${slugPrefix}-${execution.execution_id}-${sheetRow}`.toLowerCase().replace(/[^a-z0-9-]/g, '-')

            const contentHtml = renderGeneratedArticleHtml(article, {
              internalLinks: config.internalLinks,
              brandName: targetSite.site ? targetSite.site.brandProfile.brandName.trim() : 'iHome Store',
            })
            const focusKeyword = (article.focusKeyword || keyword).trim()
            const result = await publishArticleToWordPress({
              site: targetSite.site,
              credentials: targetSite.credentials,
              title: article.h1 || article.seoTitle,
              seoTitle: article.seoTitle,
              metaDescription: article.metaDescription,
              focusKeyword,
              seoKeywords: article.seoKeywords,
              contentHtml,
              slug,
              publicationMode: config.publicationMode === 'PUBLISH' ? 'PUBLISH' : 'DRAFT',
              conflictMode: 'UPSERT_BY_SLUG',
            })
            try {
              await recordTrackedArticle(this.env.DB, {
                siteId: targetSite.site?.id ?? null,
                executionId: execution.id,
                wpPostId: result.id,
                url: result.url,
                title: article.seoTitle,
                focusKeyword,
                wpStatus: config.publicationMode === 'PUBLISH' ? 'publish' : 'draft',
              })
            } catch (trackError) {
              console.warn('Could not record tracked SEO article:', trackError instanceof Error ? trackError.message : String(trackError))
            }
            await updateSheet(this.env, config, accessToken, [
              { range: `${columnLetter(statusIndex)}${sheetRow}`, values: [['DONE']] },
              { range: `${columnLetter(titleIndex)}${sheetRow}`, values: [[article.seoTitle]] },
              { range: `${columnLetter(urlIndex)}${sheetRow}`, values: [[result.url]] },
            ])
            return { keyword, url: result.url }
          } catch (error) {
            await updateSheet(this.env, config, accessToken, [{
              range: `${columnLetter(statusIndex)}${sheetRow}`,
              values: [['FAILED']],
            }])
            throw error
          }
        })
        created.push(post)
        processed++
      }

      await step.do('mark-execution-success', () => updateExecution(this.env, execution.id, 'SUCCESS', {
        processed,
        created,
        appliedSkills: compiledSkills.appliedSkills,
      }))
    } catch (error) {
      const message = error instanceof Error ? error.message : 'SEO execution failed'
      await step.do('mark-execution-failed', () => updateExecution(this.env, execution.id, 'FAILED', {}, message))
      throw error
    }
  }
}
