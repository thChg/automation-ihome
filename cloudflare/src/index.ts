import { api } from './api'
import { consumeZaloQueue } from './queue'
import { runScheduler } from './scheduler'
import { SeoArticleWorkflow } from './execution'
import { SeoOptimizationRunWorkflow } from './seo/workflow'
import { SeoDraftWorkflow } from './writer/workflow'
import { WcProductWorkflow } from './products/workflow'
import type { CloudflareEnv } from './types'

const worker = {
  async fetch(request: Request, env: CloudflareEnv, context: ExecutionContext): Promise<Response> {
    const url = new URL(request.url)
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      return api.fetch(request, env, context)
    }
    return env.ASSETS.fetch(request)
  },

  async scheduled(controller: { scheduledTime: number }, env: CloudflareEnv, context: ExecutionContext): Promise<void> {
    context.waitUntil(runScheduler(env, new Date(controller.scheduledTime)))
  },

  async queue(batch: { messages: readonly { body: unknown; attempts: number; ack(): void; retry(options?: { delaySeconds?: number }): void }[] }, env: CloudflareEnv): Promise<void> {
    await consumeZaloQueue(batch, env)
  },
}

export { SeoArticleWorkflow, SeoOptimizationRunWorkflow, SeoDraftWorkflow, WcProductWorkflow }
export default worker
