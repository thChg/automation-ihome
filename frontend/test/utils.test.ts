import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { cn, extractApiError, formatDateVi, formatNumber } from '../src/lib/utils.ts'

describe('cn', () => {
  it('merges conflicting Tailwind utility classes cleanly', () => {
    const hidden = false
    assert.equal(cn('px-2 py-1 text-sm', 'px-4', hidden ? 'hidden' : undefined), 'py-1 text-sm px-4')
  })
})

describe('extractApiError', () => {
  it('joins guardrailIssues when returned by Rank Math validation API', () => {
    const err = {
      response: {
        data: {
          message: 'Guardrail failed',
          guardrailIssues: ['SEO Title quá dài', 'Meta Description cấm dấu &'],
        },
      },
    }
    assert.equal(extractApiError(err, 'Fallback'), 'SEO Title quá dài · Meta Description cấm dấu &')
  })

  it('extracts response.data.message, plain Error.message, and falls back safely', () => {
    assert.equal(extractApiError({ response: { data: { message: 'Email đã tồn tại' } } }, 'Lỗi'), 'Email đã tồn tại')
    assert.equal(extractApiError(new Error('Network down'), 'Lỗi'), 'Network down')
    assert.equal(extractApiError({ unexpected: true }, 'Không thể xử lý'), 'Không thể xử lý')
    assert.equal(extractApiError(null, 'Không thể xử lý'), 'Không thể xử lý')
  })
})

describe('formatNumber & formatDateVi', () => {
  it('formats numbers and nullish values safely', () => {
    assert.equal(formatNumber(12450), '12,450')
    assert.equal(formatNumber(null), '—')
    assert.equal(formatDateVi(null), '—')
    assert.notEqual(formatDateVi('2026-12-05T07:00:00Z'), '—')
  })
})
