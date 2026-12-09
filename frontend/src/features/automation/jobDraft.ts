export type JobDraft = {
  siteId: string
  name: string
  jobType: 'SEO_ARTICLE_GENERATION' | 'ZALO_MESSAGING'
  scheduleType: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'CRON'
  cronExpression: string
  hour: string
  minute: string
  spreadsheetId: string
  sheetName: string
  keywordColumn: string
  statusColumn: string
  titleColumn: string
  urlColumn: string
  publicationMode: 'DRAFT' | 'PUBLISH'
  recipientGroupIds: string
  messageText: string
}

export function emptyJobDraft(): JobDraft {
  return {
    siteId: '',
    name: '',
    jobType: 'SEO_ARTICLE_GENERATION',
    scheduleType: 'DAILY',
    cronExpression: '',
    hour: '9',
    minute: '0',
    spreadsheetId: '',
    sheetName: '',
    keywordColumn: 'Keyword',
    statusColumn: 'Status',
    titleColumn: 'Title',
    urlColumn: 'URL',
    publicationMode: 'DRAFT',
    recipientGroupIds: '',
    messageText: '',
  }
}

export function resolveDefaultJobSiteId(
  currentSiteId: string,
  sites: ReadonlyArray<{ id: number; isDefault?: boolean }>,
): string {
  if (currentSiteId.trim()) return currentSiteId
  const defaultSite = sites.find((site) => site.isDefault) ?? sites[0]
  return defaultSite ? String(defaultSite.id) : ''
}
