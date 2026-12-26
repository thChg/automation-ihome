import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'

type BindValue = string | number | null | Uint8Array

function normalizeBind(value: unknown): BindValue {
  if (value === undefined || value === null) return null
  if (typeof value === 'boolean') return value ? 1 : 0
  if (typeof value === 'number' || typeof value === 'string' || value instanceof Uint8Array) return value
  return String(value)
}

export function createTestD1(): { db: D1Database; sqlite: DatabaseSync } {
  const sqlite = new DatabaseSync(':memory:')
  const migrationsDir = path.resolve(import.meta.dirname, '../../migrations')
  for (const file of [
    '0001_initial.sql',
    '0002_seo_optimization.sql',
    '0003_multi_site.sql',
    '0004_ai_skills_and_drafts.sql',
    '0005_woocommerce_products.sql',
    '0006_writer_media.sql',
    '0007_writer_categories.sql',
    '0008_writer_schedule.sql',
    '0009_market_price_research.sql',
  ]) {
    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8')
    sqlite.exec(sql)
  }

  sqlite.prepare(`
    INSERT INTO users (id, email, password_hash, role, status)
    VALUES (1, 'admin@ihomestore.vn', 'hash', 'admin', 'active')
  `).run()

  function makePrepared(query: string, boundArgs: BindValue[] = []) {
    const stmt = {
      _query: query,
      _args: boundArgs,
      bind(...args: unknown[]) {
        return makePrepared(query, args.map(normalizeBind))
      },
      async first<T = Record<string, unknown>>(column?: string): Promise<T | null> {
        const row = sqlite.prepare(query).get(...boundArgs) as Record<string, unknown> | undefined
        if (!row) return null
        if (column) return (row[column] as T) ?? null
        return { ...row } as T
      },
      async all<T = Record<string, unknown>>(): Promise<{ results: T[]; success: boolean; meta: Record<string, unknown> }> {
        const rows = sqlite.prepare(query).all(...boundArgs) as Record<string, unknown>[]
        return { results: rows.map((r) => ({ ...r }) as T), success: true, meta: { changes: 0 } }
      },
      async run(): Promise<{ success: boolean; meta: { changes: number; last_row_id: number } }> {
        const info = sqlite.prepare(query).run(...boundArgs)
        return {
          success: true,
          meta: { changes: Number(info.changes || 0), last_row_id: Number(info.lastInsertRowid || 0) },
        }
      },
    }
    return stmt
  }

  const db = {
    prepare(query: string) {
      return makePrepared(query)
    },
    async batch(statements: Array<{ _query: string; _args: BindValue[] }>) {
      const results = []
      sqlite.exec('BEGIN')
      try {
        for (const stmt of statements) {
          const isSelect = /^\s*SELECT\b/i.test(stmt._query) || /\bRETURNING\b/i.test(stmt._query)
          if (isSelect) {
            const rows = sqlite.prepare(stmt._query).all(...stmt._args) as Record<string, unknown>[]
            results.push({ results: rows.map((r) => ({ ...r })), success: true, meta: { changes: rows.length } })
          } else {
            const info = sqlite.prepare(stmt._query).run(...stmt._args)
            results.push({ results: [], success: true, meta: { changes: Number(info.changes || 0), last_row_id: Number(info.lastInsertRowid || 0) } })
          }
        }
        sqlite.exec('COMMIT')
      } catch (err) {
        sqlite.exec('ROLLBACK')
        throw err
      }
      return results
    },
    async exec(sql: string) {
      sqlite.exec(sql)
      return { count: 1, duration: 1 }
    },
  } as unknown as D1Database

  return { db, sqlite }
}
