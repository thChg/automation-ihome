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
