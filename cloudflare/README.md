# Cloudflare deployment

The Cloudflare runtime is being introduced alongside the existing NestJS/PostgreSQL deployment. It targets Workers, D1, Cron Triggers, Queues, and Workflows. The Docker deployment remains available during migration and rollback.

## Provision resources

1. Install dependencies with `npm install` in this directory.
2. Create the production D1 database named `ihome-automation` and replace the placeholder `database_id` in `wrangler.jsonc`.
3. Create queues `ihome-zalo` and `ihome-zalo-dlq`.
4. Apply migrations with `npx wrangler d1 migrations apply ihome-automation --remote`.
5. Add secrets with `npx wrangler secret put`: `JWT_SECRET`, `INTEGRATION_ENCRYPTION_KEY`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`, `ZALO_APP_ID`, `ZALO_SECRET_KEY`, `ZALO_REDIRECT_URI`, `AI_API_KEY`, `AI_BASE_URL`, and `AI_MODEL`.
6. Build and deploy with `npm run deploy`.

Use long, random values for `JWT_SECRET` and `INTEGRATION_ENCRYPTION_KEY`. Keep these values in Cloudflare secrets and local `.dev.vars`; do not commit them.

## Local development

`npm run d1:local` initializes the local D1 schema. Copy `.dev.vars.example` to `.dev.vars`, replace the local secret values, and run `npm run dev` to build the frontend and start Wrangler.

## Initial administrator

After registering the first account, promote it with a one-time D1 command:

```sh
npx wrangler d1 execute ihome-automation --remote --command "UPDATE users SET role = 'admin', status = 'active' WHERE email = 'admin@example.com'"
```

Replace the example email with the account you registered. Do not expose D1 credentials or use this update as a public application endpoint.

## Data migration

The migration creates a new SQLite-compatible D1 schema; it does not copy production data. Before switching traffic, export users, jobs, integration credentials, and execution history from PostgreSQL, convert JSONB and timestamps to SQLite-compatible JSON text and ISO timestamps, then import into D1. Preserve existing bcrypt password hashes. Do not copy integration credentials without using the same encryption key or re-encrypting them. Promote the initial admin account before routing users to the new API.

## Scheduling model

Dynamic schedules remain rows in `automation_jobs`. The fixed one-minute Cron Trigger scans due jobs. SEO executions are started as Workflow instances; Zalo work is sent to Queues per recipient group. This has one-minute scheduling resolution rather than the current 15-second database poll.
