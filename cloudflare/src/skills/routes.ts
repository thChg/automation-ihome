import { Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import type { AppEnv } from '../lib/auth'
import { parseId } from '../lib/db'
import { readJson } from '../lib/http'
import {
  createSkill,
  deleteSkill,
  getSkillById,
  importSkills,
  listSkills,
  parsePositiveInt,
  parseSkillScope,
  parseSkillTaskType,
  previewTaskPrompt,
  reorderTaskSkills,
  updateSkill,
} from './service'

function parseOptionalBoolQuery(raw: string | undefined, paramName: string): boolean | undefined {
  if (raw === undefined || raw.trim() === '') return undefined
  const normalized = raw.trim().toLowerCase()
  if (normalized === 'true' || normalized === '1') return true
  if (normalized === 'false' || normalized === '0') return false
  throw new HTTPException(400, { message: `Tham số ${paramName} không hợp lệ.` })
}

export const skillRoutes = new Hono<AppEnv>()

skillRoutes.get('/', async (context) => {
  const scopeRaw = context.req.query('scope')
  const siteIdRaw = context.req.query('siteId')
  const taskTypeRaw = context.req.query('taskType')
  const activeOnlyRaw = context.req.query('activeOnly')
  const includeGlobalRaw = context.req.query('includeGlobal')

  const scope = scopeRaw && scopeRaw.trim() !== '' ? parseSkillScope(scopeRaw.trim()) : undefined
  const siteId = siteIdRaw && siteIdRaw.trim() !== '' ? parsePositiveInt(siteIdRaw, 'siteId') : undefined
  const taskType = taskTypeRaw && taskTypeRaw.trim() !== '' ? parseSkillTaskType(taskTypeRaw.trim()) : undefined
  const activeOnly = parseOptionalBoolQuery(activeOnlyRaw, 'activeOnly')
  const includeGlobal = parseOptionalBoolQuery(includeGlobalRaw, 'includeGlobal')

  const items = await listSkills(context.env.DB, {
    scope,
    siteId,
    includeGlobal,
    taskType,
    activeOnly,
  })
  return context.json(items)
})

skillRoutes.post('/', async (context) => {
  const body = await readJson(context)
  const created = await createSkill(context.env.DB, context.get('user').id, {
    name: body.name,
    description: body.description,
    slug: body.slug,
    contentMd: body.contentMd,
    sourceFilename: body.sourceFilename,
    scope: body.scope,
    siteId: body.siteId,
    isActive: body.isActive,
    taskTypes: body.taskTypes,
  })
  return context.json(created, 201)
})

skillRoutes.post('/import', async (context) => {
  const body = await readJson(context)
  const result = await importSkills(context.env.DB, context.get('user').id, {
    files: body.files,
    scope: body.scope,
    siteId: body.siteId,
    taskTypes: body.taskTypes,
    conflictStrategy: body.conflictStrategy,
    isActive: body.isActive,
  })
  return context.json(result)
})

skillRoutes.put('/task-order', async (context) => {
  const body = await readJson(context)
  const result = await reorderTaskSkills(context.env.DB, {
    taskType: body.taskType,
    scope: body.scope,
    siteId: body.siteId,
    items: body.items,
  })
  return context.json(result)
})

skillRoutes.post('/preview', async (context) => {
  const body = await readJson(context)
  const result = await previewTaskPrompt(context.env.DB, {
    taskType: body.taskType,
    siteId: body.siteId,
    skillOverride: body.skillOverride,
  })
  return context.json(result)
})

skillRoutes.get('/:id', async (context) => {
  const id = parseId(context.req.param('id'))
  if (!id) throw new HTTPException(400, { message: 'ID Skill không hợp lệ.' })
  const skill = await getSkillById(context.env.DB, id)
  if (!skill) throw new HTTPException(404, { message: 'Không tìm thấy Skill.' })
  return context.json(skill)
})

skillRoutes.patch('/:id', async (context) => {
  const id = parseId(context.req.param('id'))
  if (!id) throw new HTTPException(400, { message: 'ID Skill không hợp lệ.' })
  const body = await readJson(context)
  const updated = await updateSkill(context.env.DB, id, {
    name: body.name,
    description: body.description,
    slug: body.slug,
    contentMd: body.contentMd,
    sourceFilename: body.sourceFilename,
    scope: body.scope,
    siteId: body.siteId,
    isActive: body.isActive,
    taskTypes: body.taskTypes,
  })
  return context.json(updated)
})

skillRoutes.delete('/:id', async (context) => {
  const id = parseId(context.req.param('id'))
  if (!id) throw new HTTPException(400, { message: 'ID Skill không hợp lệ.' })
  const result = await deleteSkill(context.env.DB, id)
  return context.json(result)
})
