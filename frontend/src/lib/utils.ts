import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs))
}

export function extractApiError(error: unknown, fallback: string): string {
  if (error && typeof error === 'object') {
    const response = (error as { response?: { data?: { message?: unknown; guardrailIssues?: unknown } } }).response
    const data = response?.data
    if (Array.isArray(data?.guardrailIssues) && data.guardrailIssues.length > 0) {
      const joined = data.guardrailIssues
        .map((item) => String(item ?? '').trim())
        .filter(Boolean)
        .join(' · ')
      if (joined) return joined
    }
    if (typeof data?.message === 'string' && data.message.trim()) {
      return data.message.trim()
    }
  }
  if (error instanceof Error && error.message.trim()) {
    return error.message.trim()
  }
  return fallback
}

export function formatNumber(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  return value.toLocaleString('en-US')
}

export function formatDateVi(iso: string | null | undefined, withTime = false): string {
  if (!iso) return '—'
  const dt = new Date(iso)
  if (Number.isNaN(dt.getTime())) return '—'
  return withTime ? dt.toLocaleString('vi-VN') : dt.toLocaleDateString('vi-VN')
}
