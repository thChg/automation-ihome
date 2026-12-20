import type { ProductSourceImage, ProductSpecItem } from '../../../api'

export interface EditableSpecRow {
  id: string
  name: string
  value: string
}

export function makeSpecRowId(index: number): string {
  return `spec-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 6)}`
}

export function normalizeImagesForCompare(images: ProductSourceImage[]): string {
  return JSON.stringify(
    images.map((img) => ({
      id: img.id ?? '',
      sourceUrl: img.sourceUrl ?? '',
      wpMediaId: img.wpMediaId ?? 0,
      altText: (img.altText ?? '').trim(),
      isFeatured: Boolean(img.isFeatured),
    })),
  )
}

export function normalizeSpecsForCompare(specs: ProductSpecItem[]): string {
  return JSON.stringify(
    specs
      .map((item) => ({ name: item.name.trim(), value: item.value.trim() }))
      .filter((item) => item.name || item.value),
  )
}

export function normalizeCategoryIdsForCompare(ids: number[]): string {
  return JSON.stringify([...ids].sort((a, b) => a - b))
}
