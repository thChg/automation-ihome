# Repository Map (Auto-Generated)

> Generated deterministically by `npm run map` (`scripts/gen-repo-map.mjs`). Do not hand-edit.
> Read this file instead of running repo-wide `find`/`grep` to locate routes, tables, bindings, and modules.

## 1. Cloudflare Bindings & Triggers (`cloudflare/wrangler.jsonc`)

- **Worker:** `ihome-automation` (entry: `cloudflare/src/index.ts`, assets: `../frontend/dist`)
- **D1 Databases:** `DB` (ihome-automation)
- **Workflows:** `SEO_WORKFLOW` (SeoArticleWorkflow), `SEO_OPT_WORKFLOW` (SeoOptimizationRunWorkflow), `SEO_DRAFT_WORKFLOW` (SeoDraftWorkflow), `WC_PRODUCT_WORKFLOW` (WcProductWorkflow)
- **Queues:** `ZALO_QUEUE` (ihome-zalo)
- **Cron Triggers:** `* * * * *`

## 2. Backend API Routes

| Method | Path | Source |
| --- | --- | --- |
| GET | `/api/health` | `cloudflare/src/api.ts` |
| POST | `/api/auth/register` | `cloudflare/src/routes/auth.ts` |
| POST | `/api/auth/login` | `cloudflare/src/routes/auth.ts` |
| GET | `/api/auth/me` | `cloudflare/src/routes/auth.ts` |
| POST | `/api/auth/logout` | `cloudflare/src/routes/auth.ts` |
| GET | `/api/users` | `cloudflare/src/routes/users.ts` |
| PATCH | `/api/users/:id/approve` | `cloudflare/src/routes/users.ts` |
| PATCH | `/api/users/:id/admin` | `cloudflare/src/routes/users.ts` |
| PATCH | `/api/users/:id/reject` | `cloudflare/src/routes/users.ts` |
| DELETE | `/api/users/:id` | `cloudflare/src/routes/users.ts` |
| GET | `/api/automation/seo/sites` | `cloudflare/src/seo/routes.ts` |
| POST | `/api/automation/seo/sites` | `cloudflare/src/seo/routes.ts` |
| PATCH | `/api/automation/seo/sites/:siteId` | `cloudflare/src/seo/routes.ts` |
| POST | `/api/automation/seo/sites/:siteId/wordpress` | `cloudflare/src/seo/routes.ts` |
| POST | `/api/automation/seo/sites/:siteId/woocommerce` | `cloudflare/src/seo/routes.ts` |
| GET | `/api/automation/seo/sites/:siteId/woocommerce/categories` | `cloudflare/src/seo/routes.ts` |
| DELETE | `/api/automation/seo/sites/:siteId` | `cloudflare/src/seo/routes.ts` |
| GET | `/api/automation/seo/config` | `cloudflare/src/seo/routes.ts` |
| PATCH | `/api/automation/seo/config` | `cloudflare/src/seo/routes.ts` |
| POST | `/api/automation/seo/runs` | `cloudflare/src/seo/routes.ts` |
| GET | `/api/automation/seo/overview` | `cloudflare/src/seo/routes.ts` |
| GET | `/api/automation/seo/runs` | `cloudflare/src/seo/routes.ts` |
| GET | `/api/automation/seo/runs/:id` | `cloudflare/src/seo/routes.ts` |
| POST | `/api/automation/seo/runs/:id/cancel` | `cloudflare/src/seo/routes.ts` |
| GET | `/api/automation/seo/tasks/:id/logs` | `cloudflare/src/seo/routes.ts` |
| POST | `/api/automation/seo/tasks/:id/approve` | `cloudflare/src/seo/routes.ts` |
| POST | `/api/automation/seo/tasks/:id/retry` | `cloudflare/src/seo/routes.ts` |
| POST | `/api/automation/seo/tasks/:id/reject` | `cloudflare/src/seo/routes.ts` |
| GET | `/api/automation/seo/history` | `cloudflare/src/seo/routes.ts` |
| POST | `/api/automation/seo/history/:id/rollback` | `cloudflare/src/seo/routes.ts` |
| GET | `/api/automation/seo/tracked-articles` | `cloudflare/src/seo/routes.ts` |
| GET | `/api/automation/skills` | `cloudflare/src/skills/routes.ts` |
| POST | `/api/automation/skills` | `cloudflare/src/skills/routes.ts` |
| POST | `/api/automation/skills/import` | `cloudflare/src/skills/routes.ts` |
| PUT | `/api/automation/skills/task-order` | `cloudflare/src/skills/routes.ts` |
| POST | `/api/automation/skills/preview` | `cloudflare/src/skills/routes.ts` |
| GET | `/api/automation/skills/:id` | `cloudflare/src/skills/routes.ts` |
| PATCH | `/api/automation/skills/:id` | `cloudflare/src/skills/routes.ts` |
| DELETE | `/api/automation/skills/:id` | `cloudflare/src/skills/routes.ts` |
| GET | `/api/automation/writer/drafts` | `cloudflare/src/writer/routes.ts` |
| GET | `/api/automation/writer/drafts/:id` | `cloudflare/src/writer/routes.ts` |
| POST | `/api/automation/writer/drafts` | `cloudflare/src/writer/routes.ts` |
| PATCH | `/api/automation/writer/drafts/:id` | `cloudflare/src/writer/routes.ts` |
| POST | `/api/automation/writer/drafts/:id/regenerate` | `cloudflare/src/writer/routes.ts` |
| POST | `/api/automation/writer/drafts/:id/publish` | `cloudflare/src/writer/routes.ts` |
| DELETE | `/api/automation/writer/drafts/:id` | `cloudflare/src/writer/routes.ts` |
| POST | `/api/automation/products/scrape-url` | `cloudflare/src/products/routes.ts` |
| POST | `/api/automation/products/scan-prices` | `cloudflare/src/products/routes.ts` |
| GET | `/api/automation/products/drafts` | `cloudflare/src/products/routes.ts` |
| GET | `/api/automation/products/drafts/:id` | `cloudflare/src/products/routes.ts` |
| POST | `/api/automation/products/drafts` | `cloudflare/src/products/routes.ts` |
| PATCH | `/api/automation/products/drafts/:id` | `cloudflare/src/products/routes.ts` |
| POST | `/api/automation/products/drafts/:id/regenerate` | `cloudflare/src/products/routes.ts` |
| POST | `/api/automation/products/drafts/:id/publish` | `cloudflare/src/products/routes.ts` |
| DELETE | `/api/automation/products/drafts/:id` | `cloudflare/src/products/routes.ts` |
| GET | `/api/automation/integrations` | `cloudflare/src/routes/integrations.ts` |
| POST | `/api/automation/integrations/:type/wordpress` | `cloudflare/src/routes/integrations.ts` |
| POST | `/api/automation/integrations/:type/ai` | `cloudflare/src/routes/integrations.ts` |
| POST | `/api/automation/integrations/serper` | `cloudflare/src/routes/integrations.ts` |
| PATCH | `/api/automation/integrations/:type/disconnect` | `cloudflare/src/routes/integrations.ts` |
| GET | `/api/automation/integrations/google/authorize` | `cloudflare/src/routes/integrations.ts` |
| GET | `/api/automation/integrations/google/callback` | `cloudflare/src/routes/integrations.ts` |
| GET | `/api/automation/integrations/google/gsc-sites` | `cloudflare/src/routes/integrations.ts` |
| POST | `/api/automation/integrations/google/gsc-property` | `cloudflare/src/routes/integrations.ts` |
| POST | `/api/automation/integrations/google/sheets` | `cloudflare/src/routes/integrations.ts` |
| POST | `/api/automation/integrations/google/preview` | `cloudflare/src/routes/integrations.ts` |
| GET | `/api/automation/integrations/zalo/authorize` | `cloudflare/src/routes/integrations.ts` |
| GET | `/api/automation/integrations/zalo/callback` | `cloudflare/src/routes/integrations.ts` |
| POST | `/api/automation/integrations/zalo` | `cloudflare/src/routes/integrations.ts` |
| GET | `/api/automation/integrations/zalo/groups` | `cloudflare/src/routes/integrations.ts` |
| POST | `/api/automation/integrations/zalo/test` | `cloudflare/src/routes/integrations.ts` |
| POST | `/api/automation/integrations/zalo/refresh` | `cloudflare/src/routes/integrations.ts` |
| POST | `/api/automation/integrations/zalo/test-send` | `cloudflare/src/routes/integrations.ts` |
| GET | `/api/automation/jobs/dashboard` | `cloudflare/src/routes/jobs.ts` |
| GET | `/api/automation/jobs` | `cloudflare/src/routes/jobs.ts` |
| GET | `/api/automation/jobs/:id` | `cloudflare/src/routes/jobs.ts` |
| POST | `/api/automation/jobs` | `cloudflare/src/routes/jobs.ts` |
| PATCH | `/api/automation/jobs/:id` | `cloudflare/src/routes/jobs.ts` |
| PATCH | `/api/automation/jobs/:id/status` | `cloudflare/src/routes/jobs.ts` |
| DELETE | `/api/automation/jobs/:id` | `cloudflare/src/routes/jobs.ts` |
| POST | `/api/automation/jobs/:id/run` | `cloudflare/src/routes/jobs.ts` |
| GET | `/api/automation/executions` | `cloudflare/src/routes/jobs.ts` |
| GET | `/api/automation/executions/:id` | `cloudflare/src/routes/jobs.ts` |
| GET | `/api/automation/executions/:id/logs` | `cloudflare/src/routes/jobs.ts` |

## 3. D1 Database Tables

| Table | Migration |
| --- | --- |
| `users` | `cloudflare/migrations/0001_initial.sql` |
| `automation_o_auth_states` | `cloudflare/migrations/0001_initial.sql` |
| `automation_integrations` | `cloudflare/migrations/0001_initial.sql` |
| `automation_jobs` | `cloudflare/migrations/0001_initial.sql` |
| `automation_executions` | `cloudflare/migrations/0001_initial.sql` |
| `automation_execution_logs` | `cloudflare/migrations/0001_initial.sql` |
| `automation_execution_queue` | `cloudflare/migrations/0001_initial.sql` |
| `automation_zalo_recipient_results` | `cloudflare/migrations/0001_initial.sql` |
| `system_state` | `cloudflare/migrations/0001_initial.sql` |
| `gsc_daily_site_metrics` | `cloudflare/migrations/0002_seo_optimization.sql` |
| `gsc_url_snapshots` | `cloudflare/migrations/0002_seo_optimization.sql` |
| `seo_optimization_runs` | `cloudflare/migrations/0002_seo_optimization.sql` |
| `seo_url_tasks` | `cloudflare/migrations/0002_seo_optimization.sql` |
| `seo_optimization_history` | `cloudflare/migrations/0002_seo_optimization.sql` |
| `seo_task_logs` | `cloudflare/migrations/0002_seo_optimization.sql` |
| `seo_sites` | `cloudflare/migrations/0003_multi_site.sql` |
| `seo_tracked_articles` | `cloudflare/migrations/0003_multi_site.sql` |
| `ai_skills` | `cloudflare/migrations/0004_ai_skills_and_drafts.sql` |
| `seo_article_drafts` | `cloudflare/migrations/0004_ai_skills_and_drafts.sql` |
| `ai_skill_task_bindings` | `cloudflare/migrations/0005_woocommerce_products.sql` |
| `wc_product_drafts` | `cloudflare/migrations/0005_woocommerce_products.sql` |

## 4. Frontend Routes (`frontend/src/App.tsx`)

| Route | Component / Redirect |
| --- | --- |
| `/login` | `<PublicOnlyRoute><LoginScreen /></PublicOnlyRoute>` |
| `/register` | `<PublicOnlyRoute><RegisterScreen /></PublicOnlyRoute>` |
| `/` | `<AutomationPage />` |
| `/writer` | `<WriterPage />` |
| `/products` | `<ProductsPage />` |
| `/seo` | `<SeoDashboardPage />` |
| `/skills` | `<SkillsPage />` |
| `/automation/jobs` | `<Navigate to="/" replace />` |
| `/configuration` | `<AutomationIntegrationsPage />` |
| `/automation/integrations` | `<Navigate to="/configuration" replace />` |
| `/users` | `<AdminRoute><UsersPage /></AdminRoute>` |
| `/profile` | `<ProfilePage />` |
| `/automation` | `<Navigate to="/" replace />` |

## 5. Backend Source Modules (`cloudflare/src/`)

- `cloudflare/src/`: `ai-client.ts`, `api.ts`, `auth.ts`, `db.ts`, `execution.ts`, `http.ts`, `index.ts`, `integrations.ts`, `queue.ts`, `schedule.ts`, `scheduler.ts`, `types.ts`, `zalo.ts`
- `cloudflare/src/products/`: `pricing.ts`, `routes.ts`, `scraper.ts`, `service.ts`, `types.ts`, `wc-client.ts`, `workflow.ts`
- `cloudflare/src/routes/`: `auth.ts`, `integrations.ts`, `jobs.ts`, `users.ts`
- `cloudflare/src/seo/`: `ai.ts`, `apply.ts`, `gsc.ts`, `guardrails.ts`, `impact.ts`, `progress.ts`, `routes.ts`, `run-lock.ts`, `sites.ts`, `tracked-articles.ts`, `types.ts`, `workflow.ts`, `wp-adapter.ts`, `wp-publisher.ts`
- `cloudflare/src/skills/`: `compiler.ts`, `parser.ts`, `resolver.ts`, `routes.ts`, `service.ts`, `types.ts`
- `cloudflare/src/writer/`: `routes.ts`, `service.ts`, `workflow.ts`

## 6. Frontend API & Feature Modules (`frontend/src/`)

- `frontend/src/api/`: `auth.api.ts`, `automation.api.ts`, `client.ts`, `endpoints.ts`, `health.api.ts`, `index.ts`, `products.api.ts`, `seo.api.ts`, `skills.api.ts`, `users.api.ts`, `writer.api.ts`
- `frontend/src/features/auth/`: `LoginScreen.tsx`, `RegisterScreen.tsx`, `index.ts`
- `frontend/src/features/automation/`: `AutomationIntegrationsPage.tsx`, `AutomationJobsPage.tsx`, `AutomationPage.tsx`, `JobDraftForm.tsx`, `index.ts`, `jobDraft.ts`
- `frontend/src/features/automation/integrations/`: `AiIntegrationSheet.tsx`, `GoogleIntegrationSheet.tsx`, `SerperIntegrationSheet.tsx`, `WordPressIntegrationSheet.tsx`, `ZaloIntegrationSheet.tsx`
- `frontend/src/features/products/`: `ProductCreatePanel.tsx`, `ProductDraftList.tsx`, `ProductPreviewPane.tsx`, `ProductRegenerateDialog.tsx`, `ProductsPage.tsx`, `index.ts`, `product-helpers.ts`, `useProductsPage.ts`
- `frontend/src/features/profile/`: `ProfilePage.tsx`, `index.ts`
- `frontend/src/features/seo/`: `SeoDashboardPage.tsx`, `SeoDiffModal.tsx`, `SeoHistoryDiffModal.tsx`, `SeoHistoryTable.tsx`, `SeoKpiCards.tsx`, `SeoMetaReadonlyField.tsx`, `SeoQuickSettingsSheet.tsx`, `SeoRunMonitor.tsx`, `SeoSiteManagerSheet.tsx`, `SeoTaskLogsSheet.tsx`, `SeoTasksTable.tsx`, `SeoTrackedArticlesTable.tsx`, `SeoTrendChart.tsx`, `index.ts`, `seo-validation.ts`, `useSeoDashboard.ts`
- `frontend/src/features/skills/`: `SkillBulkImportDialog.tsx`, `SkillEditorSheet.tsx`, `SkillOverrideSelector.tsx`, `SkillPromptPreviewSheet.tsx`, `SkillsPage.tsx`, `TaskSkillBundleTab.tsx`, `index.ts`, `skill-helpers.ts`, `useSkillsPage.ts`
- `frontend/src/features/users/`: `UsersPage.tsx`, `index.ts`
- `frontend/src/features/writer/`: `WriterCreateCard.tsx`, `WriterDraftList.tsx`, `WriterPage.tsx`, `WriterPreviewPane.tsx`, `WriterRegenerateDialog.tsx`, `index.ts`, `useWriterPage.ts`, `writer-helpers.ts`
