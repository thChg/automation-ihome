import type { ProductSourceImage, SeoSite } from '../../../api'

export const MAX_UPLOAD_IMAGE_BYTES = 5 * 1024 * 1024
export const DEFAULT_GALLERY_AUTOPICK = 4

export interface SpecRow {
  id: string
  name: string
  value: string
}

export interface LocalProductImage {
  id: string
  sourceUrl?: string
  base64Data?: string
  contentType?: string
  previewUrl: string
  altText: string
  isFeatured: boolean
  inGallery: boolean
}

export function makeLocalId(prefix: string, index = 0): string {
  return `${prefix}-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 7)}`
}

export function extractOwnDomain(site: SeoSite | null): string | undefined {
  if (!site) return undefined
  const raw = site.brandProfile.domain?.trim() || site.wpSiteUrl?.trim() || ''
  if (!raw) return undefined
  try {
    const withProto = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`
    return new URL(withProto).hostname.replace(/^www\./i, '')
  } catch {
    return raw.replace(/^https?:\/\//i, '').replace(/^www\./i, '').split('/')[0] || undefined
  }
}

export function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result)
      } else {
        reject(new Error('Không thể đọc dữ liệu ảnh.'))
      }
    }
    reader.onerror = () => reject(new Error('Không thể đọc tệp ảnh đã chọn.'))
    reader.readAsDataURL(file)
  })
}

export function toPayloadImage(image: LocalProductImage): ProductSourceImage {
  return {
    id: image.id,
    sourceUrl: image.sourceUrl,
    base64Data: image.base64Data,
    contentType: image.contentType,
    altText: image.altText.trim() || undefined,
    isFeatured: image.isFeatured,
  }
}
