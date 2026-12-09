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

function parseValidSiteId(raw: string | null, validIds: Set<number>): number | null {
  if (raw == null) return null
  const trimmed = raw.trim()
  if (!/^\d+$/.test(trimmed)) return null
  const parsed = Number(trimmed)
  if (!Number.isSafeInteger(parsed) || parsed <= 0) return null
  return validIds.has(parsed) ? parsed : null
}

/**
 * Resolves the initial active SEO site ID by priority:
 * valid URL `?siteId=` -> valid stored `siteId` -> default site -> first active site.
 */
export function pickInitialSiteId(
  sites: ReadonlyArray<{ id: number; isDefault?: boolean }>,
  querySiteId: string | null,
  storedSiteId: string | null,
): number | null {
  if (sites.length === 0) return null
  const validIds = new Set(sites.map((site) => site.id))
  const fromQuery = parseValidSiteId(querySiteId, validIds)
  if (fromQuery !== null) return fromQuery
  const fromStorage = parseValidSiteId(storedSiteId, validIds)
  if (fromStorage !== null) return fromStorage
  const defaultSite = sites.find((site) => Boolean(site.isDefault))
  return defaultSite ? defaultSite.id : (sites[0]?.id ?? null)
}

export type SiteWpCredentialsSubmission =
  | { ok: true; shouldSaveWp: boolean }
  | { ok: false; error: string }

/**
 * Determines whether the primary site form submit should also call saveSiteWordPress,
 * or reject incomplete WordPress credentials in both Create and Edit modes.
 */
export function validateSiteWpCredentialsSubmission(params: {
  isEditMode: boolean
  persistedWpUsername?: string | null
  wpSiteUrl: string
  wpUsername: string
  applicationPassword: string
}): SiteWpCredentialsSubmission {
  const wpSiteUrl = params.wpSiteUrl.trim()
  const wpUsername = params.wpUsername.trim()
  const applicationPassword = params.applicationPassword.trim()

  const wantsWpSave = params.isEditMode
    ? Boolean(applicationPassword) || wpUsername !== (params.persistedWpUsername ?? '').trim()
    : Boolean(wpUsername) || Boolean(applicationPassword)

  if (!wantsWpSave) {
    return { ok: true, shouldSaveWp: false }
  }

  if (!wpSiteUrl || !wpUsername || !applicationPassword) {
    return {
      ok: false,
      error: params.isEditMode
        ? 'Để cập nhật kết nối WordPress, vui lòng nhập đầy đủ WordPress Site URL, Username và Application Password'
        : 'Để kết nối WordPress ngay khi tạo, vui lòng nhập đủ WordPress Site URL, Username và Application Password',
    }
  }

  return { ok: true, shouldSaveWp: true }
}
