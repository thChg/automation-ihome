import { Hono } from 'hono'
import type { AppEnv } from '../lib/auth'
import { STALE_RUN_TIMEOUT_MS } from './run-lock'
import { seoConfigRoutes } from './routes/config'
import { ensurePrimarySeoJob, ensureSeoJobForSite, type PrimarySeoJobRow } from './routes/helpers'
import { seoHistoryRoutes } from './routes/history'
import { seoRunRoutes } from './routes/runs'
import { seoSiteRoutes } from './routes/sites'
import { seoTaskRoutes } from './routes/tasks'

export { ensurePrimarySeoJob, ensureSeoJobForSite, STALE_RUN_TIMEOUT_MS }
export type { PrimarySeoJobRow }

export const seoRoutes = new Hono<AppEnv>()

seoRoutes.route('/', seoSiteRoutes)
seoRoutes.route('/', seoConfigRoutes)
seoRoutes.route('/', seoRunRoutes)
seoRoutes.route('/', seoTaskRoutes)
seoRoutes.route('/', seoHistoryRoutes)
