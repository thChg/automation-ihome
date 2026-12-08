export const SEO_TITLE_MIN = 35
export const SEO_TITLE_MAX = 60
export const SEO_DESC_MIN = 120
export const SEO_DESC_MAX = 155

export interface SeoMetaDraftValidation {
  titleHasAmp: boolean
  descHasAmp: boolean
  titleValid: boolean
  descValid: boolean
}

export function validateSeoMetaDraft(seoTitle: string, seoDescription: string): SeoMetaDraftValidation {
  const titleHasAmp = seoTitle.includes('&')
  const descHasAmp = seoDescription.includes('&')
  return {
    titleHasAmp,
    descHasAmp,
    titleValid: seoTitle.length >= SEO_TITLE_MIN && seoTitle.length <= SEO_TITLE_MAX && !titleHasAmp,
    descValid: seoDescription.length >= SEO_DESC_MIN && seoDescription.length <= SEO_DESC_MAX && !descHasAmp,
  }
}

export type SeoQuickSettingsValidation =
  | { ok: true; maxUrlsPerRun: number; minConfidenceScore: number }
  | { ok: false; error: string }

export function parseSeoQuickSettings(
  rawMaxUrls: string,
  rawMinConf: string,
): SeoQuickSettingsValidation {
  const maxUrlsTrimmed = rawMaxUrls.trim()
  const minConfTrimmed = rawMinConf.trim()

  if (!maxUrlsTrimmed) {
    return { ok: false, error: 'Vui lòng nhập số URL tối đa mỗi đợt (1–20)' }
  }
  if (!minConfTrimmed) {
    return { ok: false, error: 'Vui lòng nhập ngưỡng tự tin AI (0–100)' }
  }

  const maxUrlsPerRun = Number(maxUrlsTrimmed)
  const minConfidenceScore = Number(minConfTrimmed)

  if (!Number.isInteger(maxUrlsPerRun) || maxUrlsPerRun < 1 || maxUrlsPerRun > 20) {
    return { ok: false, error: 'Số URL tối đa mỗi đợt phải là số nguyên từ 1 đến 20' }
  }
  if (!Number.isInteger(minConfidenceScore) || minConfidenceScore < 0 || minConfidenceScore > 100) {
    return { ok: false, error: 'Ngưỡng tự tin AI phải là số nguyên từ 0 đến 100' }
  }

  return { ok: true, maxUrlsPerRun, minConfidenceScore }
}
