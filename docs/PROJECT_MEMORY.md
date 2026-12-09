# Project Memory

## 1. Project Overview & Architecture

iHome Automation runs on a unified Cloudflare-native stack serving both the API and the React frontend:

- **Backend (`cloudflare/`):** Cloudflare Workers (Hono + TypeScript), Cloudflare D1 (`migrations/0001_initial.sql`, `migrations/0002_seo_optimization.sql`, `migrations/0003_multi_site.sql`), Cloudflare Workflows (`SeoArticleWorkflow`, `SeoOptimizationRunWorkflow`), Cloudflare Queues (`ihome-zalo` + `ihome-zalo-dlq`), and Cron Triggers (`* * * * *`).
- **Frontend (`frontend/`):** React 19 + Vite 8 + TypeScript 7 + Tailwind CSS v4 (`@tailwindcss/vite`) + shadcn/ui (Radix UI) + Lucide Icons + Sonner Toast + Recharts + Be Vietnam Pro typography (`#72a440` primary accent), built into `frontend/dist` and served directly via Cloudflare Static Assets.
- **Legacy removal:** The legacy NestJS + PostgreSQL + Docker Compose `backend/` directory was removed once all runtime features moved to `cloudflare/`.

## 2. Core Features Implemented

- **Auth & RBAC:** HTTP-only JWT cookie sessions (`ihome_session`), public registration (`pending` accounts requiring admin approval), single-admin management (`/users`), and profile/password management (`/profile`).
- **Automation Jobs & Integrations:** Scheduled and manual jobs (`SEO_ARTICLE_GENERATION`, `SEO_GSC_OPTIMIZATION`, `ZALO_MESSAGING`) with integrations for Google (Search Console + Sheets OAuth), WordPress (REST / MCP adapter), AI Provider (OpenAI-compatible), and Zalo Official Account (GMF group messaging).
- **Closed-Loop GSC SEO Optimization (`/seo`):** 56-day GSC trend analytics, opportunity classification (`LOW_CTR`, `QUICK_WIN`, `DECAY`), smart GSC date anchoring, Rank Math guardrails (char limits, `&` blocking, WooCommerce/Flatsome `META_ONLY` locks), Dry-Run & Auto-Apply modes, Workflow Live Monitor (5-step real-time stepper & error visibility), Diff approval dialog, 1-Click Rollback, tracked AI articles, and 28-day impact evaluation.
- **Multi-Site SEO Architecture (`seo_sites`):** Supports managing multiple WordPress websites under a shared workspace (shared Google OAuth, AI Provider, and Zalo OA). Each site stores isolated `gsc_site_url`, AES-GCM encrypted WordPress credentials, and `brand_profile` guardrails (`brandName`, `allowedHotlines`, `enabledPostTypes`, `excludedUrlPrefixes`, `slugPrefix`, `mcpNamespace`), with `site_id`-scoped GSC data, optimization runs (per-site workflow lock), history, tracked AI articles, and `SEO_ARTICLE_GENERATION` / `SEO_GSC_OPTIMIZATION` automation jobs.

## 3. Local Development & Verification

- Initialize local D1 (`0001` + `0002` + `0003`): `npm run d1:local` (or run `npm --prefix cloudflare run d1:local:0003` / `d1:remote:0003` for incremental migration)
- Start local server (builds frontend + runs Wrangler on `http://localhost:8787`): `npm --prefix cloudflare run dev`
- Backend verification: `npm --prefix cloudflare test && npm --prefix cloudflare run typecheck`
- Frontend verification: `node --test frontend/test/*.test.ts && npm --prefix frontend run lint && npm --prefix frontend run build`
- Deploy: `npm --prefix cloudflare run deploy`
