export function normalizeDomain(raw?: string | null): string | null {
  const trimmed = typeof raw === 'string' ? raw.trim() : ''
  if (!trimmed) return null
  const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
  try {
    const parsed = new URL(withProtocol)
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '').replace(/\.+$/, '')
    return host || null
  } catch {
    const cleaned = trimmed
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .replace(/^www\./, '')
      .replace(/[/?#].*$/, '')
      .replace(/:\d+$/, '')
      .replace(/\.+$/, '')
    return cleaned || null
  }
}

export function normalizeDisplayKey(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '')
}

const DOMAIN_ALIASES: Record<string, readonly string[]> = {
  'dienmayxanh.com': ['dienmayxanh', 'dmx'],
  'thegioididong.com': ['thegioididong', 'tgdd'],
  'cellphones.com.vn': ['cellphones', 'cps'],
  'mivietnam.vn': ['mivietnam'],
  'mihanoi.vn': ['mihanoi'],
  'xiaomistorehanoi.com.vn': ['xiaomistorehanoi'],
  'hoanghamobile.com': ['hoanghamobile', 'hoangha'],
  'xlap.vn': ['xlap', 'xlapvietnam'],
  'senbot.vn': ['senbot'],
  'homebot.vn': ['homebot'],
  'dienmaytinphat.com': ['dienmaytinphat', 'tinphat'],
  'meta.vn': ['metavn'],
  'rapido.vn': ['rapido', 'rapidovietnam'],
  'ecovac.vn': ['ecovac', 'ecovacs', 'ecovacsvietnam', 'ecovacsmall'],
  'ecovacs.vn': ['ecovacs', 'ecovacsvietnam', 'ecovacsmall'],
  'ecovacs.com.vn': ['ecovacs', 'ecovacsvietnam', 'ecovacsmall'],
  'ecovacsvietnam.vn': ['ecovacs', 'ecovacsvietnam', 'ecovacsmall'],
  'dreametech.vn': ['dreametech', 'dreamevietnam'],
  'dreametech.com.vn': ['dreametech', 'dreamevietnam'],
  'roborock.com.vn': ['roborock', 'roborockvietnam'],
  'dyson.vn': ['dyson', 'dysonvietnam'],
  'fptshop.com.vn': ['fptshop', 'fpt'],
  'nguyenkim.com': ['nguyenkim'],
  'mediamart.vn': ['mediamart', 'sieuthimediamart'],
  'hc.com.vn': ['dienmayhc', 'sieuthidienmayhc'],
  'gigadigital.vn': ['gigadigital', 'giga'],
  'dienmaycholon.com': ['dienmaycholon'],
  'viettelstore.vn': ['viettelstore'],
  'pico.vn': ['pico'],
  'tineco.com.vn': ['tineco', 'tinecovietnam'],
  'vietnamrobotics.vn': ['vietnamrobotics'],
}

const MARKETPLACE_DOMAINS = ['shopee.vn', 'lazada.vn', 'tiki.vn', 'sendo.vn'] as const
const MARKETPLACE_TOKENS = ['shopee', 'lazada', 'tiki', 'sendo'] as const

const FOREIGN_STORE_KEYWORDS = [
  'middle east',
  'desertcart',
  'ubuy',
  'ebay',
  'aliexpress',
  'amazon.com',
  'amazon.ae',
  'amazon.sa',
  'walmart',
  'bestbuy',
] as const

const FOREIGN_TLD_SUFFIXES = ['.sa', '.ae', '.sg', '.my', '.th', '.id', '.ph', '.jp', '.kr', '.cn', '.us', '.uk'] as const

export function isForeignStore(source: string, link: string): boolean {
  const host = normalizeDomain(link) ?? normalizeDomain(source) ?? ''
  if (host && FOREIGN_TLD_SUFFIXES.some((tld) => host.endsWith(tld))) {
    return true
  }
  const combined = `${source} ${link}`.toLowerCase()
  return FOREIGN_STORE_KEYWORDS.some((kw) => combined.includes(kw))
}

export function isMarketplaceSource(source: string, link: string): boolean {
  const host = normalizeDomain(link)
  if (host && MARKETPLACE_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`))) {
    return true
  }
  const sourceHost = normalizeDomain(source)
  if (sourceHost && MARKETPLACE_DOMAINS.some((d) => sourceHost === d || sourceHost.endsWith(`.${d}`))) {
    return true
  }
  const key = normalizeDisplayKey(source)
  if (!key) return false
  return MARKETPLACE_TOKENS.some((tok) => key === tok || key.startsWith(tok))
}

function getDomainAliases(domain: string): string[] {
  const known = DOMAIN_ALIASES[domain]
  const primaryLabel = domain.split('.')[0] ?? ''
  const normalizedLabel = normalizeDisplayKey(primaryLabel)
  const set = new Set<string>(known ? [...known] : [])
  if (normalizedLabel.length >= 4) {
    set.add(normalizedLabel)
  }
  return [...set]
}

export function matchStoreToCompetitorDomain(
  source: string,
  link: string,
  configuredDomains: readonly string[],
): string | null {
  if (configuredDomains.length === 0) return null

  // Exclude foreign stores from matching domestic competitor aliases (e.g. "Ecovacs Middle East")
  if (isForeignStore(source, link)) return null

  const normalizedList = configuredDomains
    .map((d) => normalizeDomain(d))
    .filter((d): d is string => Boolean(d))

  const linkHost = normalizeDomain(link)
  if (linkHost) {
    const exact = normalizedList.find((d) => linkHost === d || linkHost.endsWith(`.${d}`))
    if (exact) return exact
  }

  const sourceHost = normalizeDomain(source)
  if (sourceHost) {
    const exactSource = normalizedList.find((d) => sourceHost === d || sourceHost.endsWith(`.${d}`))
    if (exactSource) return exactSource
  }

  const sourceKey = normalizeDisplayKey(source)
  if (!sourceKey) return null

  for (const domain of normalizedList) {
    const aliases = getDomainAliases(domain)
    if (
      aliases.some((alias) => {
        if (!alias) return false
        if (sourceKey === alias) return true
        // Require alias length >= 4 for prefix/substring match to avoid false positives (e.g. "hc", "cps")
        return alias.length >= 4 && sourceKey.includes(alias)
      })
    ) {
      return domain
    }
  }

  return null
}

export function matchesOwnStore(
  source: string,
  link: string,
  ownDomain: string | null,
  ownBrandName?: string | null,
): boolean {
  const normOwn = normalizeDomain(ownDomain)
  if (normOwn) {
    const linkHost = normalizeDomain(link)
    if (linkHost && (linkHost === normOwn || linkHost.endsWith(`.${normOwn}`))) {
      return true
    }
    const sourceHost = normalizeDomain(source)
    if (sourceHost && (sourceHost === normOwn || sourceHost.endsWith(`.${normOwn}`))) {
      return true
    }
    const escapedOwn = normOwn.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const domainBoundaryRe = new RegExp(
      `(?:^|[^a-z0-9.-])(?:[a-z0-9-]+\\.)*${escapedOwn}(?:$|[^a-z0-9.-])`,
      'i',
    )
    if (domainBoundaryRe.test(source.trim())) {
      return true
    }
  }

  const sourceKey = normalizeDisplayKey(source)
  if (!sourceKey) return false

  if (ownBrandName) {
    const brandKey = normalizeDisplayKey(ownBrandName)
    if (brandKey.length >= 4 && (sourceKey === brandKey || sourceKey.includes(brandKey))) {
      return true
    }
  }

  if (normOwn) {
    const sourceLooksLikeDomain = /\.[a-z]{2,}$/i.test(source.trim())
    if (!sourceLooksLikeDomain) {
      const labelKey = normalizeDisplayKey(normOwn.split('.')[0] ?? '')
      if (labelKey.length >= 5 && (sourceKey === labelKey || sourceKey.includes(labelKey))) {
        return true
      }
    }
  }

  return false
}
