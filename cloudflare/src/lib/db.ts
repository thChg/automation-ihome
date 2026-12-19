const JSON_COLUMNS = new Set([
  'config',
  'metadata',
  'input_snapshot',
  'output_summary',
  'schedule_config',
  'job_config',
  'guardrail_issues',
  'top_queries_json',
  'before_json',
  'proposal_json',
  'after_json',
  'token_usage_json',
])

export function serializeRow<T>(row: Record<string, unknown>): T {
  const result: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(row)) {
    const camelKey = key.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase())
    result[camelKey] = JSON_COLUMNS.has(key) && typeof value === 'string' ? JSON.parse(value) : value
  }
  return result as T
}

export function serializeRows<T>(rows: Record<string, unknown>[]): T[] {
  return rows.map((row) => serializeRow<T>(row))
}

export function json(value: unknown): string {
  return JSON.stringify(value ?? {})
}

export function nowIso(): string {
  return new Date().toISOString()
}

export function parseId(value: string | undefined): number | null {
  if (!value || !/^\d+$/.test(value)) return null
  const id = Number(value)
  return Number.isSafeInteger(id) && id > 0 ? id : null
}
