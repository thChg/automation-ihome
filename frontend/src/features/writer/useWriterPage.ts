import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import {
  seoApi,
  skillsApi,
  writerApi,
  type AiSkillRecord,
  type CreateDraftsPayload,
  type CreateDraftsResponse,
  type ListDraftsParams,
  type RegenerateDraftPayload,
  type SeoDraftDetail,
  type SeoDraftListItem,
  type SeoDraftStatus,
  type SeoSite,
  type UpdateDraftPayload,
  type WriterPublicationMode,
} from '../../api'
import { extractApiError } from '../../lib/utils'

export type DraftStatusFilter = 'ALL' | SeoDraftStatus

export const WRITER_POLL_INTERVAL_MS = 3_000
export const WRITER_LIST_LIMIT = 50

export const ARTICLE_LENGTH_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: '800-1500 words', label: 'Ngắn gọn (800 – 1.500 từ)' },
  { value: '1500-2500 words', label: 'Tiêu chuẩn SEO (1.500 – 2.500 từ)' },
  { value: '2500-3500 words', label: 'Chuyên sâu (2.500 – 3.500 từ)' },
]

export const WRITING_STYLE_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'professional', label: 'Chuyên nghiệp, tin cậy' },
  { value: 'consultative', label: 'Tư vấn thân thiện, dễ hiểu' },
  { value: 'technical', label: 'Kỹ thuật chuyên sâu' },
  { value: 'persuasive', label: 'Thuyết phục, định hướng chuyển đổi' },
]

export const LANGUAGE_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'vi', label: 'Tiếng Việt' },
  { value: 'en', label: 'Tiếng Anh' },
]

export const DRAFT_STATUS_META: Record<
  SeoDraftStatus,
  { label: string; badgeVariant: 'secondary' | 'info' | 'warning' | 'success' | 'destructive' }
> = {
  QUEUED: { label: 'Đang xếp hàng', badgeVariant: 'secondary' },
  GENERATING: { label: 'Đang viết…', badgeVariant: 'info' },
  READY: { label: 'Chờ duyệt', badgeVariant: 'warning' },
  PUBLISHING: { label: 'Đang đẩy WP…', badgeVariant: 'info' },
  PUBLISHED: { label: 'Đã đẩy WP', badgeVariant: 'success' },
  FAILED: { label: 'Lỗi', badgeVariant: 'destructive' },
}

export const DRAFT_STATUS_FILTER_OPTIONS: ReadonlyArray<{
  value: DraftStatusFilter
  label: string
}> = [
  { value: 'ALL', label: 'Tất cả trạng thái' },
  { value: 'QUEUED', label: 'Đang xếp hàng' },
  { value: 'GENERATING', label: 'Đang viết' },
  { value: 'READY', label: 'Chờ duyệt' },
  { value: 'PUBLISHED', label: 'Đã đẩy WP' },
  { value: 'FAILED', label: 'Lỗi' },
]

export function isDraftInProgress(status: SeoDraftStatus): boolean {
  return status === 'QUEUED' || status === 'GENERATING'
}

function pickDefaultSiteId(sites: SeoSite[]): number | null {
  const activeSites = sites.filter((site) => site.status === 'ACTIVE')
  if (activeSites.length === 0) return null
  const defaultSite = activeSites.find((site) => site.isDefault)
  return defaultSite ? defaultSite.id : activeSites[0].id
}

function toListItem(detail: SeoDraftDetail): SeoDraftListItem {
  return {
    id: detail.id,
    siteId: detail.siteId,
    siteName: detail.siteName,
    keyword: detail.keyword,
    brief: detail.brief,
    language: detail.language,
    writingStyle: detail.writingStyle,
    articleLength: detail.articleLength,
    internalLinks: detail.internalLinks,
    skillOverride: detail.skillOverride,
    appliedSkills: detail.appliedSkills,
    seoTitle: detail.seoTitle,
    h1: detail.h1,
    focusKeyword: detail.focusKeyword,
    seoKeywords: detail.seoKeywords,
    metaDescription: detail.metaDescription,
    slug: detail.slug,
    status: detail.status,
    errorMessage: detail.errorMessage,
    tokenUsage: detail.tokenUsage,
    wpPostId: detail.wpPostId,
    wpUrl: detail.wpUrl,
    wpStatus: detail.wpStatus,
    workflowInstanceId: detail.workflowInstanceId,
    createdBy: detail.createdBy,
    createdAt: detail.createdAt,
    updatedAt: detail.updatedAt,
    publishedAt: detail.publishedAt,
  }
}

export function useWriterPage() {
  const [sites, setSites] = useState<SeoSite[]>([])
  const [skills, setSkills] = useState<AiSkillRecord[]>([])
  const [drafts, setDrafts] = useState<SeoDraftListItem[]>([])
  const [loadingInitial, setLoadingInitial] = useState(true)
  const [refreshing, setRefreshing] = useState(false)

  const [filterSiteId, setFilterSiteId] = useState<string>('ALL')
  const [filterStatus, setFilterStatus] = useState<DraftStatusFilter>('ALL')

  const [selectedDraftId, setSelectedDraftId] = useState<number | null>(null)
  const [selectedDraft, setSelectedDraft] = useState<SeoDraftDetail | null>(null)
  const [draftRevision, setDraftRevision] = useState(0)
  const [loadingDetail, setLoadingDetail] = useState(false)

  const [creating, setCreating] = useState(false)
  const [saving, setSaving] = useState(false)
  const [publishing, setPublishing] = useState(false)
  const [regenerating, setRegenerating] = useState(false)
  const [deleting, setDeleting] = useState(false)

  const [regenerateDialogOpen, setRegenerateDialogOpen] = useState(false)

  const mountedRef = useRef(true)
  const listSeqRef = useRef(0)
  const detailSeqRef = useRef(0)
  const pollInFlightRef = useRef(false)
  const draftsRef = useRef<SeoDraftListItem[]>([])
  const selectedDraftIdRef = useRef<number | null>(null)
  const selectedDraftRef = useRef<SeoDraftDetail | null>(null)
  const editorDirtyRef = useRef(false)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    draftsRef.current = drafts
  }, [drafts])

  useEffect(() => {
    selectedDraftIdRef.current = selectedDraftId
  }, [selectedDraftId])

  useEffect(() => {
    selectedDraftRef.current = selectedDraft
  }, [selectedDraft])

  const activeSites = useMemo(
    () => sites.filter((site) => site.status === 'ACTIVE'),
    [sites],
  )

  const defaultSiteId = useMemo(() => pickDefaultSiteId(sites), [sites])

  const siteMap = useMemo(() => {
    const map = new Map<number, SeoSite>()
    for (const site of sites) {
      map.set(site.id, site)
    }
    return map
  }, [sites])

  const buildFilterParams = useCallback(
    (nextSiteFilter = filterSiteId, nextStatusFilter = filterStatus): ListDraftsParams => {
      const params: ListDraftsParams = { limit: WRITER_LIST_LIMIT }
      if (nextSiteFilter !== 'ALL') {
        const parsed = Number(nextSiteFilter)
        if (Number.isInteger(parsed) && parsed > 0) {
          params.siteId = parsed
        }
      }
      if (nextStatusFilter !== 'ALL') {
        params.status = nextStatusFilter
      }
      return params
    },
    [filterSiteId, filterStatus],
  )

  const loadDraftDetail = useCallback(async (draftId: number, options?: { silent?: boolean }) => {
    const seq = ++detailSeqRef.current
    if (!options?.silent) {
      setLoadingDetail(true)
    }
    try {
      const { data } = await writerApi.getDraft(draftId)
      if (
        !mountedRef.current ||
        detailSeqRef.current !== seq ||
        selectedDraftIdRef.current !== draftId
      ) {
        return null
      }
      setSelectedDraft(data)
      selectedDraftRef.current = data
      setDraftRevision((rev) => rev + 1)
      editorDirtyRef.current = false
      return data
    } catch (err) {
      if (
        !mountedRef.current ||
        detailSeqRef.current !== seq ||
        selectedDraftIdRef.current !== draftId
      ) {
        return null
      }
      if (!options?.silent) {
        toast.error(extractApiError(err, 'Không thể tải chi tiết bản nháp.'))
      }
      return null
    } finally {
      if (mountedRef.current && detailSeqRef.current === seq && !options?.silent) {
        setLoadingDetail(false)
      }
    }
  }, [])

  // Initial page load
  useEffect(() => {
    let active = true
    const seq = ++listSeqRef.current

    async function loadInitial() {
      try {
        const [sitesRes, skillsRes, draftsRes] = await Promise.all([
          seoApi.listSites(),
          skillsApi.list({ activeOnly: true }),
          writerApi.listDrafts({ limit: WRITER_LIST_LIMIT }),
        ])
        if (!active || listSeqRef.current !== seq) return
        setSites(sitesRes.data)
        setSkills(skillsRes.data)
        setDrafts(draftsRes.data)

        const firstDraft = draftsRes.data[0]
        if (firstDraft) {
          setSelectedDraftId(firstDraft.id)
          selectedDraftIdRef.current = firstDraft.id
          void loadDraftDetail(firstDraft.id)
        }
      } catch (err) {
        if (!active) return
        toast.error(extractApiError(err, 'Không thể tải dữ liệu trang Viết bài SEO.'))
      } finally {
        if (active) setLoadingInitial(false)
      }
    }

    void loadInitial()
    return () => {
      active = false
    }
  }, [loadDraftDetail])

  const fetchDraftsList = useCallback(
    async (params: ListDraftsParams) => {
      const seq = ++listSeqRef.current
      try {
        const { data } = await writerApi.listDrafts(params)
        if (!mountedRef.current || listSeqRef.current !== seq) return null
        setDrafts(data)
        return data
      } catch (err) {
        if (!mountedRef.current || listSeqRef.current !== seq) return null
        toast.error(extractApiError(err, 'Không thể tải danh sách bản nháp.'))
        return null
      }
    },
    [],
  )

  const handleFilterSiteChange = useCallback(
    (nextSiteId: string) => {
      setFilterSiteId(nextSiteId)
      void fetchDraftsList(buildFilterParams(nextSiteId, filterStatus))
    },
    [buildFilterParams, fetchDraftsList, filterStatus],
  )

  const handleFilterStatusChange = useCallback(
    (nextStatus: DraftStatusFilter) => {
      setFilterStatus(nextStatus)
      void fetchDraftsList(buildFilterParams(filterSiteId, nextStatus))
    },
    [buildFilterParams, fetchDraftsList, filterSiteId],
  )

  const resetFilters = useCallback(() => {
    setFilterSiteId('ALL')
    setFilterStatus('ALL')
    void fetchDraftsList(buildFilterParams('ALL', 'ALL'))
  }, [buildFilterParams, fetchDraftsList])

  const selectDraft = useCallback(
    (draftId: number) => {
      if (selectedDraftIdRef.current === draftId && selectedDraftRef.current?.id === draftId) {
        return
      }
      setSelectedDraftId(draftId)
      selectedDraftIdRef.current = draftId
      void loadDraftDetail(draftId)
    },
    [loadDraftDetail],
  )

  const setEditorDirty = useCallback((dirty: boolean) => {
    editorDirtyRef.current = dirty
  }, [])

  // Polling: 3s interval ONLY while at least one draft is QUEUED or GENERATING.
  // Never wipes dirty local edits: only reloads selectedDraft when its server status transitions.
  const hasPollingTargets = useMemo(() => {
    const anyInList = drafts.some((draft) => isDraftInProgress(draft.status))
    const selectedInProgress = selectedDraft !== null && isDraftInProgress(selectedDraft.status)
    return anyInList || selectedInProgress
  }, [drafts, selectedDraft])

  useEffect(() => {
    if (!hasPollingTargets) return
    let active = true

    const timerId = window.setInterval(() => {
      if (!active || pollInFlightRef.current) return
      pollInFlightRef.current = true

      const params = buildFilterParams()
      const pollSeq = listSeqRef.current
      const currentSelectedId = selectedDraftIdRef.current
      const currentSelected = selectedDraftRef.current

      void (async () => {
        try {
          const { data: latestList } = await writerApi.listDrafts(params)
          if (!active || !mountedRef.current || listSeqRef.current !== pollSeq) return
          setDrafts(latestList)

          if (currentSelectedId == null || selectedDraftIdRef.current !== currentSelectedId) return

          const matchedInList = latestList.find((item) => item.id === currentSelectedId)
          const previousStatus =
            currentSelected?.id === currentSelectedId ? currentSelected.status : null

          if (matchedInList) {
            if (
              previousStatus !== null &&
              matchedInList.status !== previousStatus &&
              (!editorDirtyRef.current || isDraftInProgress(previousStatus))
            ) {
              const detail = await loadDraftDetail(currentSelectedId, { silent: true })
              if (
                active &&
                mountedRef.current &&
                detail &&
                selectedDraftIdRef.current === currentSelectedId &&
                isDraftInProgress(previousStatus)
              ) {
                if (detail.status === 'READY') {
                  toast.success(`AI đã viết xong bài "${detail.keyword}"`)
                } else if (detail.status === 'FAILED') {
                  toast.error(`Viết bài "${detail.keyword}" thất bại`)
                }
              }
            }
          } else if (previousStatus !== null && isDraftInProgress(previousStatus)) {
            const detailSeqBefore = detailSeqRef.current
            const { data: detail } = await writerApi.getDraft(currentSelectedId)
            if (
              !active ||
              !mountedRef.current ||
              selectedDraftIdRef.current !== currentSelectedId ||
              detailSeqRef.current !== detailSeqBefore
            ) {
              return
            }
            if (detail.status !== previousStatus) {
              setSelectedDraft(detail)
              selectedDraftRef.current = detail
              setDraftRevision((rev) => rev + 1)
              editorDirtyRef.current = false
              if (detail.status === 'READY') {
                toast.success(`AI đã viết xong bài "${detail.keyword}"`)
              } else if (detail.status === 'FAILED') {
                toast.error(`Viết bài "${detail.keyword}" thất bại`)
              }
            }
          }
        } catch {
          // Silent retry on next poll tick
        } finally {
          pollInFlightRef.current = false
        }
      })()
    }, WRITER_POLL_INTERVAL_MS)

    return () => {
      active = false
      window.clearInterval(timerId)
    }
  }, [buildFilterParams, hasPollingTargets, loadDraftDetail])

  const refreshAll = useCallback(async () => {
    setRefreshing(true)
    const seq = ++listSeqRef.current
    try {
      const params = buildFilterParams()
      const [sitesRes, skillsRes, draftsRes] = await Promise.all([
        seoApi.listSites(),
        skillsApi.list({ activeOnly: true }),
        writerApi.listDrafts(params),
      ])
      if (!mountedRef.current) return
      setSites(sitesRes.data)
      setSkills(skillsRes.data)
      if (listSeqRef.current === seq) {
        setDrafts(draftsRes.data)
      }

      const currentSelectedId = selectedDraftIdRef.current
      const currentSelected = selectedDraftRef.current
      if (currentSelectedId != null) {
        const matched = draftsRes.data.find((item) => item.id === currentSelectedId)
        const statusChanged =
          matched !== undefined &&
          currentSelected !== null &&
          matched.status !== currentSelected.status
        if (
          (statusChanged && (!editorDirtyRef.current || isDraftInProgress(currentSelected.status))) ||
          !editorDirtyRef.current
        ) {
          await loadDraftDetail(currentSelectedId, { silent: true })
        }
      }
    } catch (err) {
      if (!mountedRef.current) return
      toast.error(extractApiError(err, 'Không thể làm mới dữ liệu.'))
    } finally {
      if (mountedRef.current) setRefreshing(false)
    }
  }, [buildFilterParams, loadDraftDetail])

  const createDrafts = useCallback(
    async (payload: CreateDraftsPayload): Promise<CreateDraftsResponse | null> => {
      setCreating(true)
      try {
        const { data } = await writerApi.createDrafts(payload)
        if (!mountedRef.current) return null

        const count = data.drafts.length
        toast.success(
          count > 1
            ? `Đã xếp hàng viết ${count} bài SEO bằng AI`
            : `Đã xếp hàng viết bài "${data.drafts[0]?.keyword ?? ''}" bằng AI`,
        )
        if (data.warnings.length > 0) {
          toast.warning(data.warnings.join(' · '))
        }

        // Refresh list (if filters hide the newly created site/status, reset status filter so user sees them)
        const nextStatusFilter: DraftStatusFilter =
          filterStatus !== 'ALL' && filterStatus !== 'QUEUED' ? 'ALL' : filterStatus
        const nextSiteFilter =
          filterSiteId !== 'ALL' && Number(filterSiteId) !== payload.siteId ? 'ALL' : filterSiteId

        if (nextStatusFilter !== filterStatus) setFilterStatus(nextStatusFilter)
        if (nextSiteFilter !== filterSiteId) setFilterSiteId(nextSiteFilter)

        const refreshed = await fetchDraftsList(buildFilterParams(nextSiteFilter, nextStatusFilter))
        const firstCreated = data.drafts[0]
        if (firstCreated) {
          if (!refreshed) {
            setDrafts((current) => [
              ...data.drafts,
              ...current.filter((item) => !data.drafts.some((d) => d.id === item.id)),
            ])
          }
          setSelectedDraftId(firstCreated.id)
          selectedDraftIdRef.current = firstCreated.id
          await loadDraftDetail(firstCreated.id)
        }

        return data
      } catch (err) {
        if (!mountedRef.current) return null
        toast.error(extractApiError(err, 'Không thể tạo bản nháp bài viết SEO.'))
        return null
      } finally {
        if (mountedRef.current) setCreating(false)
      }
    },
    [buildFilterParams, fetchDraftsList, filterSiteId, filterStatus, loadDraftDetail],
  )

  const saveDraft = useCallback(
    async (draftId: number, payload: UpdateDraftPayload, options?: { silentToast?: boolean }) => {
      setSaving(true)
      try {
        const { data } = await writerApi.updateDraft(draftId, payload)
        if (!mountedRef.current) return null

        if (selectedDraftIdRef.current === draftId) {
          setSelectedDraft(data)
          selectedDraftRef.current = data
          setDraftRevision((rev) => rev + 1)
          editorDirtyRef.current = false
        }
        setDrafts((current) =>
          current.map((item) => (item.id === draftId ? toListItem(data) : item)),
        )
        if (!options?.silentToast) {
          toast.success('Đã lưu thay đổi bản nháp')
        }
        return data
      } catch (err) {
        if (!mountedRef.current) return null
        toast.error(extractApiError(err, 'Không thể lưu chỉnh sửa bản nháp.'))
        return null
      } finally {
        if (mountedRef.current) setSaving(false)
      }
    },
    [],
  )

  const regenerateDraft = useCallback(
    async (draftId: number, payload: RegenerateDraftPayload) => {
      setRegenerating(true)
      try {
        const { data } = await writerApi.regenerateDraft(draftId, payload)
        if (!mountedRef.current) return null

        if (selectedDraftIdRef.current === draftId) {
          setSelectedDraft(data)
          selectedDraftRef.current = data
          setDraftRevision((rev) => rev + 1)
          editorDirtyRef.current = false
        }
        setDrafts((current) =>
          current.map((item) => (item.id === draftId ? toListItem(data) : item)),
        )
        setRegenerateDialogOpen(false)
        toast.success(`Đã đưa bài "${data.keyword}" vào hàng chờ viết lại`)
        return data
      } catch (err) {
        if (!mountedRef.current) return null
        toast.error(extractApiError(err, 'Không thể kích hoạt viết lại bản nháp.'))
        return null
      } finally {
        if (mountedRef.current) setRegenerating(false)
      }
    },
    [],
  )

  const publishDraft = useCallback(
    async (draftId: number, mode: WriterPublicationMode) => {
      setPublishing(true)
      try {
        const { data } = await writerApi.publishDraft(draftId, { publicationMode: mode })
        if (!mountedRef.current) return null

        if (selectedDraftIdRef.current === draftId) {
          setSelectedDraft(data)
          selectedDraftRef.current = data
          setDraftRevision((rev) => rev + 1)
          editorDirtyRef.current = false
        }
        setDrafts((current) =>
          current.map((item) => (item.id === draftId ? toListItem(data) : item)),
        )
        toast.success(
          mode === 'PUBLISH'
            ? 'Đã xuất bản bài viết lên WordPress'
            : 'Đã đẩy bản nháp lên WordPress thành công',
        )
        return data
      } catch (err) {
        if (!mountedRef.current) return null
        toast.error(extractApiError(err, 'Không thể đẩy bài viết lên WordPress.'))
        return null
      } finally {
        if (mountedRef.current) setPublishing(false)
      }
    },
    [],
  )

  const deleteDraft = useCallback(
    async (draftId: number): Promise<boolean> => {
      setDeleting(true)
      try {
        await writerApi.deleteDraft(draftId)
        if (!mountedRef.current) return false

        listSeqRef.current += 1
        setDrafts((current) => current.filter((item) => item.id !== draftId))
        toast.success('Đã xóa bản nháp')

        if (selectedDraftIdRef.current === draftId) {
          const next = draftsRef.current.find((item) => item.id !== draftId) ?? null
          if (next) {
            setSelectedDraftId(next.id)
            selectedDraftIdRef.current = next.id
            void loadDraftDetail(next.id)
          } else {
            detailSeqRef.current += 1
            setLoadingDetail(false)
            setSelectedDraftId(null)
            selectedDraftIdRef.current = null
            setSelectedDraft(null)
            selectedDraftRef.current = null
            editorDirtyRef.current = false
          }
        }
        return true
      } catch (err) {
        if (!mountedRef.current) return false
        toast.error(extractApiError(err, 'Không thể xóa bản nháp.'))
        return false
      } finally {
        if (mountedRef.current) setDeleting(false)
      }
    },
    [loadDraftDetail],
  )

  const hasActiveFilters = filterSiteId !== 'ALL' || filterStatus !== 'ALL'

  return {
    sites,
    activeSites,
    defaultSiteId,
    siteMap,
    skills,
    drafts,
    loadingInitial,
    refreshing,
    filterSiteId,
    filterStatus,
    hasActiveFilters,
    handleFilterSiteChange,
    handleFilterStatusChange,
    resetFilters,
    selectedDraftId,
    selectedDraft,
    draftRevision,
    loadingDetail,
    selectDraft,
    setEditorDirty,
    isPolling: hasPollingTargets,
    creating,
    saving,
    publishing,
    regenerating,
    deleting,
    regenerateDialogOpen,
    setRegenerateDialogOpen,
    refreshAll,
    createDrafts,
    saveDraft,
    regenerateDraft,
    publishDraft,
    deleteDraft,
  }
}
