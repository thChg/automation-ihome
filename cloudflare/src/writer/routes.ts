import { Hono, type Context } from 'hono'
import { HTTPException } from 'hono/http-exception'
import type { AppEnv } from '../auth'
import { parseId } from '../db'
import { readJson } from '../http'
import type { JsonRecord } from '../types'
import {
  createDrafts,
  deleteDraft,
  getDraftById,
  listDrafts,
  parseDraftStatusFilter,
  parsePositiveIntParam,
  publishDraft,
  regenerateDraft,
  updateDraft,
} from './service'

async function readOptionalJson(context: Context<AppEnv>): Promise<JsonRecord> {
  const raw = await context.req.text()
  if (!raw.trim()) return {}
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new HTTPException(400, { message: 'Dữ liệu JSON không hợp lệ.' })
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new HTTPException(400, { message: 'Request body phải là đối tượng JSON.' })
  }
  return parsed as JsonRecord
}

export const writerRoutes = new Hono<AppEnv>()

writerRoutes.get('/drafts', async (context) => {
  const siteIdRaw = context.req.query('siteId')
  const statusRaw = context.req.query('status')
  const limitRaw = context.req.query('limit')

  const siteId =
    siteIdRaw !== undefined && siteIdRaw.trim() !== ''
      ? parsePositiveIntParam(siteIdRaw, 'siteId')
      : undefined
  const status =
    statusRaw !== undefined && statusRaw.trim() !== ''
      ? parseDraftStatusFilter(statusRaw)
      : undefined
  const limit =
    limitRaw !== undefined && limitRaw.trim() !== ''
      ? parsePositiveIntParam(limitRaw, 'limit')
      : undefined

  const drafts = await listDrafts(context.env.DB, { siteId, status, limit })
  return context.json(drafts)
})

writerRoutes.get('/drafts/:id', async (context) => {
  const id = parseId(context.req.param('id'))
  if (!id) throw new HTTPException(400, { message: 'ID bản nháp không hợp lệ.' })
  const draft = await getDraftById(context.env.DB, id)
  if (!draft) throw new HTTPException(404, { message: 'Không tìm thấy bản nháp bài viết.' })
  return context.json(draft)
})

writerRoutes.post('/drafts', async (context) => {
  const body = await readJson(context)
  const created = await createDrafts(context.env, context.get('user').id, {
    siteId: body.siteId,
    keywords: body.keywords,
    brief: body.brief,
    language: body.language,
    writingStyle: body.writingStyle,
    articleLength: body.articleLength,
    internalLinks: body.internalLinks,
    skillOverride: body.skillOverride,
  })
  return context.json(created, 201)
})

writerRoutes.patch('/drafts/:id', async (context) => {
  const id = parseId(context.req.param('id'))
  if (!id) throw new HTTPException(400, { message: 'ID bản nháp không hợp lệ.' })
  const body = await readJson(context)
  const updated = await updateDraft(context.env.DB, id, {
    seoTitle: body.seoTitle,
    h1: body.h1,
    focusKeyword: body.focusKeyword,
    seoKeywords: body.seoKeywords,
    slug: body.slug,
    metaDescription: body.metaDescription,
    renderedHtml: body.renderedHtml,
  })
  return context.json(updated)
})

writerRoutes.post('/drafts/:id/regenerate', async (context) => {
  const id = parseId(context.req.param('id'))
  if (!id) throw new HTTPException(400, { message: 'ID bản nháp không hợp lệ.' })
  const body = await readOptionalJson(context)
  const updated = await regenerateDraft(context.env, id, {
    brief: body.brief,
    skillOverride: body.skillOverride,
    articleLength: body.articleLength,
    writingStyle: body.writingStyle,
    language: body.language,
    internalLinks: body.internalLinks,
  })
  return context.json(updated)
})

writerRoutes.post('/drafts/:id/publish', async (context) => {
  const id = parseId(context.req.param('id'))
  if (!id) throw new HTTPException(400, { message: 'ID bản nháp không hợp lệ.' })
  const body = await readOptionalJson(context)
  const published = await publishDraft(context.env, id, {
    publicationMode: body.publicationMode,
  })
  return context.json(published)
})

writerRoutes.delete('/drafts/:id', async (context) => {
  const id = parseId(context.req.param('id'))
  if (!id) throw new HTTPException(400, { message: 'ID bản nháp không hợp lệ.' })
  const result = await deleteDraft(context.env.DB, id)
  return context.json(result)
})
