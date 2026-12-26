import type { SeoWorkflowParams } from '../seo/types'

export interface CloudflareEnv {
  DB: D1Database
  ASSETS: { fetch(request: Request): Promise<Response> }
  ZALO_QUEUE: QueueBinding
  SEO_WORKFLOW: WorkflowBinding<{ executionId: number }>
  SEO_OPT_WORKFLOW: WorkflowBinding<SeoWorkflowParams>
  SEO_DRAFT_WORKFLOW: WorkflowBinding<{ draftIds: number[] }>
  WC_PRODUCT_WORKFLOW: WorkflowBinding<{ draftId: number }>
  PRICE_MONITOR_WORKFLOW: WorkflowBinding<{ siteId: number; trigger: 'SCHEDULED' | 'MANUAL' }>
  JWT_SECRET: string
  INTEGRATION_ENCRYPTION_KEY: string
  GOOGLE_CLIENT_ID?: string
  GOOGLE_CLIENT_SECRET?: string
  GOOGLE_REDIRECT_URI?: string
  ZALO_APP_ID?: string
  ZALO_SECRET_KEY?: string
  ZALO_REDIRECT_URI?: string
  AI_API_KEY?: string
  AI_BASE_URL?: string
  AI_MODEL?: string
  SERPER_API_KEY?: string
  CF_ACCOUNT_ID?: string
  CF_BROWSER_RENDERING_TOKEN?: string
}

export interface QueueBinding {
  send(body: unknown): Promise<void>
}

export interface WorkflowBinding<T = { executionId: number }> {
  create(options: { id: string; params: T }): Promise<unknown>
  get?(id: string): Promise<{
    status(): Promise<{ status: string }>
    terminate?(): Promise<void>
  }>
}

export interface SessionUser {
  id: number
  email: string
  role: string
  status: string
}

export type JsonRecord = Record<string, unknown>
