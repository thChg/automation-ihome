import { Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { requireUser, type AppEnv } from './lib/auth'
import { authRoutes } from './auth/routes'
import { integrationRoutes } from './integrations/routes'
import { jobRoutes } from './jobs/routes'
import { notificationsRoutes } from './notifications/routes'
import { pricingRoutes } from './pricing/routes'
import { userRoutes } from './users/routes'
import { productsRoutes } from './products/routes'
import { seoRoutes } from './seo/routes'
import { skillRoutes } from './skills/routes'
import { writerRoutes } from './writer/routes'

export const api = new Hono<AppEnv>()

api.onError((error, context) => {
  if (error instanceof HTTPException) {
    return context.json({
      message: error.message,
      error: error.status >= 500 ? 'Internal Server Error' : 'Request Error',
      statusCode: error.status,
    }, error.status)
  }
  console.error('Unhandled API error', error)
  return context.json({ message: 'Internal server error', error: 'Internal Server Error', statusCode: 500 }, 500)
})

api.get('/api/health', (context) => context.json({ status: 'ok' }))

api.route('/api/auth', authRoutes)

api.use('/api/users', requireUser)
api.use('/api/users/*', requireUser)
api.use('/api/automation/*', requireUser)

api.route('/api/users', userRoutes)
api.route('/api/automation/seo', seoRoutes)
api.route('/api/automation/skills', skillRoutes)
api.route('/api/automation/writer', writerRoutes)
api.route('/api/automation/products', productsRoutes)
api.route('/api/automation/pricing', pricingRoutes)
api.route('/api/automation/notifications', notificationsRoutes)
api.route('/api/automation/integrations', integrationRoutes)
api.route('/api/automation', jobRoutes)
