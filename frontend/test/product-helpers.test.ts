import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  formatSpecsToText,
  formatVnd,
  getProductStatusLabel,
  parseSpecsFromText,
  parseVndInput,
  recalculatePricesFromCompetitors,
  validateProductPricing,
} from '../src/features/products/product-helpers.ts'
import type { CompetitorPriceItem, ProductDraftStatus } from '../src/api/products.api.ts'

describe('formatVnd', () => {
  it('formats positive integers with Vietnamese dot grouping and ₫ suffix', () => {
    assert.equal(formatVnd(18900000), '18.900.000 ₫')
    assert.equal(formatVnd(550000), '550.000 ₫')
    assert.equal(formatVnd(990), '990 ₫')
  })

  it('rounds fractional numbers and returns em-dash for null, undefined, or non-finite values', () => {
    assert.equal(formatVnd(1250000.6), '1.250.001 ₫')
    assert.equal(formatVnd(null), '—')
    assert.equal(formatVnd(undefined), '—')
    assert.equal(formatVnd(Number.NaN), '—')
    assert.equal(formatVnd(Number.POSITIVE_INFINITY), '—')
  })
})

describe('parseVndInput', () => {
  it('parses dot-grouped, comma-grouped, plain digits, and currency-suffixed VND strings', () => {
    assert.equal(parseVndInput('18.900.000'), 18900000)
    assert.equal(parseVndInput('18900000'), 18900000)
    assert.equal(parseVndInput('18,900,000 ₫'), 18900000)
    assert.equal(parseVndInput('  7.490.000 VNĐ  '), 7490000)
    assert.equal(parseVndInput('12 500 000 đ'), 12500000)
  })

  it('returns null for empty, invalid, zero, or negative inputs', () => {
    assert.equal(parseVndInput(''), null)
    assert.equal(parseVndInput('   '), null)
    assert.equal(parseVndInput('abc'), null)
    assert.equal(parseVndInput('-1500000'), null)
    assert.equal(parseVndInput('0'), null)
  })
})

describe('recalculatePricesFromCompetitors', () => {
  const sampleItems: CompetitorPriceItem[] = [
    {
      id: 'shop-1',
      title: 'Roborock Qrevo Curv',
      source: 'CellphoneS',
      link: 'https://cellphones.com.vn/p1',
      price: 18500000,
      rawPrice: '18.500.000 ₫',
      included: true,
    },
    {
      id: 'shop-2',
      title: 'Roborock Qrevo Curv Chính Hãng',
      source: 'DienMayXanh',
      link: 'https://dienmayxanh.com/p2',
      price: 21900000,
      rawPrice: '21.900.000 ₫',
      included: true,
    },
    {
      id: 'shop-3',
      title: 'Khăn lau Roborock Qrevo Curv',
      source: 'Shopee',
      link: 'https://shopee.vn/p3',
      price: 150000,
      rawPrice: '150.000 ₫',
      included: false,
      excludedReason: 'Phụ kiện / linh kiện thay thế',
    },
  ]

  it('calculates min, max, suggested sale and regular prices from included items only', () => {
    const result = recalculatePricesFromCompetitors(sampleItems)
    assert.deepEqual(result, {
      lowestValidPrice: 18500000,
      highestValidPrice: 21900000,
      suggestedSalePrice: 18500000,
      suggestedRegularPrice: 21900000,
      includedCount: 2,
    })
  })

  it('uses referencePrice when it is higher than highestValidPrice', () => {
    const result = recalculatePricesFromCompetitors(sampleItems, 24900000)
    assert.deepEqual(result, {
      lowestValidPrice: 18500000,
      highestValidPrice: 21900000,
      suggestedSalePrice: 18500000,
      suggestedRegularPrice: 24900000,
      includedCount: 2,
    })
  })

  it('recalculates accurately when user toggles checkboxes on/off', () => {
    const toggled = sampleItems.map((item) =>
      item.id === 'shop-1' ? { ...item, included: false } : item,
    )
    const result = recalculatePricesFromCompetitors(toggled)
    assert.deepEqual(result, {
      lowestValidPrice: 21900000,
      highestValidPrice: 21900000,
      suggestedSalePrice: 21900000,
      suggestedRegularPrice: 21900000,
      includedCount: 1,
    })
  })

  it('returns nulls and includedCount 0 when all items are unchecked', () => {
    const allExcluded = sampleItems.map((item) => ({ ...item, included: false }))
    const result = recalculatePricesFromCompetitors(allExcluded, 24900000)
    assert.deepEqual(result, {
      lowestValidPrice: null,
      highestValidPrice: null,
      suggestedSalePrice: null,
      suggestedRegularPrice: null,
      includedCount: 0,
    })
  })
})

describe('validateProductPricing', () => {
  it('returns null for valid pricing combinations', () => {
    assert.equal(validateProductPricing(null, null), null)
    assert.equal(validateProductPricing(18900000, null), null)
    assert.equal(validateProductPricing(18900000, 15900000), null)
    assert.equal(validateProductPricing(18900000, 18900000), null)
  })

  it('returns Vietnamese error when salePrice is set without regularPrice', () => {
    const err = validateProductPricing(null, 15900000)
    assert.ok(typeof err === 'string' && err.length > 0)
  })

  it('returns Vietnamese error when salePrice exceeds regularPrice', () => {
    const err = validateProductPricing(15000000, 18000000)
    assert.ok(typeof err === 'string' && err.length > 0)
  })

  it('returns Vietnamese error for negative or non-finite values', () => {
    assert.ok(validateProductPricing(-1000, null))
    assert.ok(validateProductPricing(18000000, -500))
    assert.ok(validateProductPricing(Number.NaN, null))
    assert.ok(validateProductPricing(18000000, Number.POSITIVE_INFINITY))
  })
})

describe('parseSpecsFromText and formatSpecsToText', () => {
  it('parses colon-separated and tab-separated specs, ignores blank/invalid lines, and deduplicates', () => {
    const raw = [
      'Lực hút: 12.000 Pa',
      'Dung lượng pin\t5.200 mAh',
      '  ',
      'Dòng không có dấu phân cách',
      'Kích thước： 350 x 350 x 96 mm',
      'Lực hút: 99.000 Pa',
      'Độ ồn: 62 dB (chế độ tiêu chuẩn: 55 dB)',
    ].join('\n')

    const parsed = parseSpecsFromText(raw)
    assert.deepEqual(parsed, [
      { name: 'Lực hút', value: '12.000 Pa' },
      { name: 'Dung lượng pin', value: '5.200 mAh' },
      { name: 'Kích thước', value: '350 x 350 x 96 mm' },
      { name: 'Độ ồn', value: '62 dB (chế độ tiêu chuẩn: 55 dB)' },
    ])

    const formatted = formatSpecsToText(parsed)
    assert.equal(
      formatted,
      [
        'Lực hút: 12.000 Pa',
        'Dung lượng pin: 5.200 mAh',
        'Kích thước: 350 x 350 x 96 mm',
        'Độ ồn: 62 dB (chế độ tiêu chuẩn: 55 dB)',
      ].join('\n'),
    )
  })
})

describe('getProductStatusLabel', () => {
  it('returns non-empty Vietnamese labels for every ProductDraftStatus', () => {
    const statuses: ProductDraftStatus[] = [
      'QUEUED',
      'GENERATING',
      'READY',
      'PUBLISHING',
      'PUBLISHED',
      'FAILED',
    ]
    for (const status of statuses) {
      const label = getProductStatusLabel(status)
      assert.equal(typeof label, 'string')
      assert.ok(label.length > 0)
    }
  })
})
