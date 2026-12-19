import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, it } from 'node:test'
import {
  extractD1Tables,
  extractHonoRoutes,
  generateRepoMap,
  joinRoutePath,
  stripJsoncComments,
} from './gen-repo-map.mjs'

describe('stripJsoncComments', () => {
  it('strips line and block comments without corrupting strings like "/api/*" or URLs', () => {
    const input = `{
      // line comment
      "run_worker_first": ["/api/*", "/oauth/*"], /* inline block */
      "url": "https://ihomestore.vn/test"
    }`
    const parsed = JSON.parse(stripJsoncComments(input))
    assert.deepEqual(parsed.run_worker_first, ['/api/*', '/oauth/*'])
    assert.equal(parsed.url, 'https://ihomestore.vn/test')
  })
})

describe('joinRoutePath', () => {
  it('normalizes root subpaths and slashes cleanly', () => {
    assert.equal(joinRoutePath('/api/users', '/'), '/api/users')
    assert.equal(joinRoutePath('/api/auth', '/login'), '/api/auth/login')
    assert.equal(joinRoutePath('/api/automation/seo/', '/runs/:id/cancel'), '/api/automation/seo/runs/:id/cancel')
  })
})

describe('extractHonoRoutes', () => {
  it('matches only declared Hono router methods and ignores context.get / workflow.get', () => {
    const source = `
      export const userRoutes = new Hono<AppEnv>()
      userRoutes.get('/', async (context) => {
        const u = context.get('user')
        const inst = await context.env.SEO_OPT_WORKFLOW.get('abc')
        return context.json({ u, inst })
      })
      userRoutes.patch('/:id/approve', async () => {})
      userRoutes.delete('/:id', async () => {})
    `
    const routes = extractHonoRoutes(source, '/api/users', 'cloudflare/src/routes/users.ts')
    assert.deepEqual(routes, [
      { method: 'GET', path: '/api/users', file: 'cloudflare/src/routes/users.ts' },
      { method: 'PATCH', path: '/api/users/:id/approve', file: 'cloudflare/src/routes/users.ts' },
      { method: 'DELETE', path: '/api/users/:id', file: 'cloudflare/src/routes/users.ts' },
    ])
  })
})

describe('generateRepoMap & CLI --check', () => {
  it('produces deterministic markdown containing real API routes, D1 tables, workflows, and UI routes', () => {
    const first = generateRepoMap(process.cwd())
    const second = generateRepoMap(process.cwd())
    assert.equal(first, second)

    assert.match(first, /GET \| `\/api\/health`/)
    assert.match(first, /POST \| `\/api\/auth\/login`/)
    assert.match(first, /POST \| `\/api\/automation\/seo\/runs\/:id\/cancel`/)
    assert.match(first, /`users`/)
    assert.match(first, /`seo_sites`/)
    assert.match(first, /`seo_tracked_articles`/)
    assert.doesNotMatch(first, /`seo_tracked_articles_new`/)
    assert.match(first, /`seo_optimization_runs`/)
    assert.match(first, /`SEO_OPT_WORKFLOW`/)
    assert.match(first, /`\/seo`/)
    assert.match(first, /`\/configuration`/)
  })

  it('exits non-zero under --check when docs/REPO_MAP.md is stale', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'repo-map-check-'))
    try {
      fs.mkdirSync(path.join(tmpDir, 'docs'), { recursive: true })
      fs.mkdirSync(path.join(tmpDir, 'cloudflare/src/routes'), { recursive: true })
      fs.mkdirSync(path.join(tmpDir, 'cloudflare/migrations'), { recursive: true })
      fs.mkdirSync(path.join(tmpDir, 'frontend/src/features'), { recursive: true })
      fs.writeFileSync(
        path.join(tmpDir, 'cloudflare/wrangler.jsonc'),
        JSON.stringify({ name: 'test', d1_databases: [], queues: { producers: [] }, workflows: [], triggers: { crons: [] } }),
      )
      fs.writeFileSync(path.join(tmpDir, 'cloudflare/src/api.ts'), "export const api = new Hono()\napi.get('/api/health', () => {})\n")
      fs.writeFileSync(path.join(tmpDir, 'frontend/src/App.tsx'), '<Route path="/" element={<Home />} />\n')
      fs.writeFileSync(path.join(tmpDir, 'docs/REPO_MAP.md'), '# Stale map\n')

      assert.throws(() => {
        execFileSync(process.execPath, [path.resolve('scripts/gen-repo-map.mjs'), '--check'], {
          cwd: tmpDir,
          stdio: 'pipe',
        })
      })
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it('extractD1Tables and generateRepoMap exclude dropped or renamed transient rebuild tables', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'repo-map-d1-'))
    try {
      fs.mkdirSync(path.join(tmpDir, 'cloudflare/migrations'), { recursive: true })
      fs.mkdirSync(path.join(tmpDir, 'cloudflare/src'), { recursive: true })
      fs.mkdirSync(path.join(tmpDir, 'frontend/src/api'), { recursive: true })
      fs.mkdirSync(path.join(tmpDir, 'frontend/src/features'), { recursive: true })
      fs.writeFileSync(
        path.join(tmpDir, 'cloudflare/migrations/0002_seo_optimization.sql'),
        'CREATE TABLE IF NOT EXISTS seo_tracked_articles (id INTEGER PRIMARY KEY);\n',
      )
      fs.writeFileSync(
        path.join(tmpDir, 'cloudflare/migrations/0003_multi_site.sql'),
        [
          'CREATE TABLE IF NOT EXISTS seo_sites (id INTEGER PRIMARY KEY);',
          'CREATE TABLE seo_tracked_articles_new (id INTEGER PRIMARY KEY);',
          'DROP TABLE seo_tracked_articles;',
          'ALTER TABLE seo_tracked_articles_new RENAME TO seo_tracked_articles;',
        ].join('\n'),
      )

      const tables = extractD1Tables(tmpDir)
      assert.deepEqual(tables.map((t) => t.table), ['seo_sites', 'seo_tracked_articles'])

      const map = generateRepoMap(tmpDir)
      assert.match(map, /`seo_sites`/)
      assert.match(map, /`seo_tracked_articles`/)
      assert.doesNotMatch(map, /seo_tracked_articles_new/)
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it('recursively resolves nested Hono .route() mounts into the generated API route table', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'repo-map-nested-'))
    try {
      fs.mkdirSync(path.join(tmpDir, 'cloudflare/src/seo/routes'), { recursive: true })
      fs.mkdirSync(path.join(tmpDir, 'cloudflare/migrations'), { recursive: true })
      fs.mkdirSync(path.join(tmpDir, 'frontend/src/api'), { recursive: true })
      fs.mkdirSync(path.join(tmpDir, 'frontend/src/features'), { recursive: true })
      fs.writeFileSync(
        path.join(tmpDir, 'cloudflare/src/api.ts'),
        [
          "import { Hono } from 'hono'",
          "import { seoRoutes } from './seo/routes'",
          'export const api = new Hono()',
          "api.route('/api/automation/seo', seoRoutes)",
        ].join('\n'),
      )
      fs.writeFileSync(
        path.join(tmpDir, 'cloudflare/src/seo/routes.ts'),
        [
          "import { Hono } from 'hono'",
          "import { seoSiteRoutes } from './routes/sites'",
          'export const seoRoutes = new Hono()',
          "seoRoutes.route('/sites', seoSiteRoutes)",
        ].join('\n'),
      )
      fs.writeFileSync(
        path.join(tmpDir, 'cloudflare/src/seo/routes/sites.ts'),
        [
          "import { Hono } from 'hono'",
          'export const seoSiteRoutes = new Hono()',
          "seoSiteRoutes.get('/', () => {})",
          "seoSiteRoutes.post('/:siteId/wordpress', () => {})",
        ].join('\n'),
      )

      const map = generateRepoMap(tmpDir)
      assert.match(map, /\| GET \| `\/api\/automation\/seo\/sites` \| `cloudflare\/src\/seo\/routes\/sites\.ts` \|/)
      assert.match(map, /\| POST \| `\/api\/automation\/seo\/sites\/:siteId\/wordpress` \| `cloudflare\/src\/seo\/routes\/sites\.ts` \|/)
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })
})
