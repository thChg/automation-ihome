import { normalizeDisplayKey } from './competitor-aliases'

const NEGATIVE_PATH_PATTERNS = [
  '/tin-tuc',
  '/blog',
  '/sforum',
  '/news',
  '/article',
  '/review',
  '/danh-gia',
  '/tu-van',
  '/huong-dan',
  '/hoi-dap',
  '/faq',
  '/danh-muc',
  '/category',
  '/categories',
  '/tag/',
  '/tags/',
  '/search',
  '/tim-kiem',
  '/phu-kien',
  '/linh-kien',
  '/khuyen-mai',
  '/so-sanh',
] as const

const POSITIVE_PATH_PATTERNS = ['/san-pham/', '/product/', '/products/', '/p/', '/sp/'] as const

const NEGATIVE_TITLE_TOKENS = [
  'phukien',
  'linhkien',
  'khanlau',
  'tuirac',
  'loiloc',
  'mangloc',
  'choicanh',
  'nuoclau',
  'danhgia',
  'sosanh',
  'huongdan',
  'review',
  'tintuc',
  'cu99',
  'likenew',
] as const

function tokenizeProductQuery(text: string): string[] {
  const clean = text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, ' ')
    .trim()

  const stopwords = new Set([
    'robot',
    'hut',
    'bui',
    'lau',
    'nha',
    'thong',
    'minh',
    'chinh',
    'hang',
    'gia',
    're',
    'moi',
    'may',
  ])

  const tokens = clean.split(/\s+/).filter((t) => t.length >= 2 && !stopwords.has(t))
  return Array.from(new Set(tokens))
}

export function scoreCandidateProductUrl(
  rawUrl: string,
  title: string,
  productName: string,
): number {
  let pathLower = rawUrl.toLowerCase()
  try {
    const parsed = new URL(rawUrl)
    pathLower = `${parsed.pathname}${parsed.search}`.toLowerCase()
  } catch {
    // keep raw lowercased URL
  }

  let score = 0

  if (NEGATIVE_PATH_PATTERNS.some((p) => pathLower.includes(p))) {
    score -= 40
  }
  if (POSITIVE_PATH_PATTERNS.some((p) => pathLower.includes(p))) {
    score += 20
  }
  if (/\.html?(?:$|\?)/i.test(pathLower)) {
    score += 10
  }
  if (pathLower === '/' || pathLower.length < 3) {
    score -= 50
  }

  const titleKey = normalizeDisplayKey(title)
  const urlKey = normalizeDisplayKey(pathLower)
  if (NEGATIVE_TITLE_TOKENS.some((tok) => titleKey.includes(tok))) {
    score -= 30
  }

  const tokens = tokenizeProductQuery(productName)
  if (tokens.length > 0) {
    let urlMatches = 0
    let titleMatches = 0
    for (const token of tokens) {
      if (urlKey.includes(token)) urlMatches += 1
      if (titleKey.includes(token)) titleMatches += 1
    }
    score += (urlMatches / tokens.length) * 35
    score += (titleMatches / tokens.length) * 25
  }

  return Math.round(score)
}
