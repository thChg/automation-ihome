import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import {
  productsApi,
  seoApi,
  skillsApi,
  type AiSkillRecord,
  type CompetitorPriceScanResult,
  type CreateProductDraftInput,
  type ListProductDraftsParams,
  type ProductDraftDetail,
  type ProductDraftStatus,
  type ProductDraftSummary,
  type ProductStockStatus,
  type PublishProductDraftInput,
  type RegenerateProductDraftInput,
  type ScanCompetitorPricesInput,
  type ScrapedProductSource,
  type SeoSite,
  type UpdateProductDraftInput,
  type WooCommerceCategory,
} from '../../api'
import { extractApiError } from '../../lib/utils'
import { getProductStatusLabel } from './product-helpers'

export type ProductStatusFilter = 'ALL' | ProductDraftStatus

export const PRODUCTS_POLL_INTERVAL_MS = 3_000
export const PRODUCTS_LIST_LIMIT = 50

export const PRODUCT_STOCK_STATUS_OPTIONS: ReadonlyArray<{
  value: ProductStockStatus
  label: string
}> = [
  { value: 'instock', label: 'Còn hàng' },
  { value: 'outofstock', label: 'Hết hàng' },
]

export const PRODUCT_STATUS_META: Record<
  ProductDraftStatus,
  { label: string; badgeVariant: 'secondary' | 'info' | 'warning' | 'success' | 'destructive' }
> = {
  QUEUED: { label: getProductStatusLabel('QUEUED'), badgeVariant: 'secondary' },
  GENERATING: { label: getProductStatusLabel('GENERATING'), badgeVariant: 'info' },
  READY: { label: getProductStatusLabel('READY'), badgeVariant: 'warning' },
  PUBLISHING: { label: getProductStatusLabel('PUBLISHING'), badgeVariant: 'info' },
  PUBLISHED: { label: getProductStatusLabel('PUBLISHED'), badgeVariant: 'success' },
  FAILED: { label: getProductStatusLabel('FAILED'), badgeVariant: 'destructive' },
}

export const PRODUCT_STATUS_FILTER_OPTIONS: ReadonlyArray<{
  value: ProductStatusFilter
  label: string
}> = [
  { value: 'ALL', label: 'Tất cả trạng thái' },
  { value: 'QUEUED', label: getProductStatusLabel('QUEUED') },
  { value: 'GENERATING', label: getProductStatusLabel('GENERATING') },
  { value: 'READY', label: getProductStatusLabel('READY') },
  { value: 'PUBLISHING', label: getProductStatusLabel('PUBLISHING') },
  { value: 'PUBLISHED', label: getProductStatusLabel('PUBLISHED') },
  { value: 'FAILED', label: getProductStatusLabel('FAILED') },
]

export function isProductDraftInProgress(status: ProductDraftStatus): boolean {
  return status === 'QUEUED' || status === 'GENERATING' || status === 'PUBLISHING'
}

function pickDefaultSiteId(sites: SeoSite[]): number | null {
  const activeSites = sites.filter((site) => site.status === 'ACTIVE')
  if (activeSites.length === 0) return null
  const wcConnectedDefault = activeSites.find(
    (site) => site.isDefault && site.wcStatus === 'CONNECTED',
  )
  if (wcConnectedDefault) return wcConnectedDefault.id
  const defaultSite = activeSites.find((site) => site.isDefault)
  if (defaultSite) return defaultSite.id
  return activeSites[0].id
}

function toSummary(detail: ProductDraftDetail): ProductDraftSummary {
  return {
    id: detail.id,
    siteId: detail.siteId,
    siteName: detail.siteName,
    sourceUrl: detail.sourceUrl,
    name: detail.name,
    regularPrice: detail.regularPrice,
    salePrice: detail.salePrice,
    sku: detail.sku,
    categoryIds: detail.categoryIds,
    stockStatus: detail.stockStatus,
    insertInlineImages: detail.insertInlineImages,
    featuredImage: detail.featuredImage,
    skillOverride: detail.skillOverride,
    appliedSkills: detail.appliedSkills,
    slug: detail.slug,
    focusKeyword: detail.focusKeyword,
    seoTitle: detail.seoTitle,
    metaDescription: detail.metaDescription,
    seoKeywords: detail.seoKeywords,
    status: detail.status,
    errorMessage: detail.errorMessage,
    tokenUsage: detail.tokenUsage,
    wcProductId: detail.wcProductId,
    wcProductUrl: detail.wcProductUrl,
    wcStatus: detail.wcStatus,
    workflowInstanceId: detail.workflowInstanceId,
    createdBy: detail.createdBy,
    createdAt: detail.createdAt,
    updatedAt: detail.updatedAt,
    publishedAt: detail.publishedAt,
  }
}

function extractHttpStatus(error: unknown): number | null {
  if (error && typeof error === 'object') {
    const status = (error as { response?: { status?: unknown } }).response?.status
    if (typeof status === 'number') return status
  }
  return null
}

export function useProductsPage() {
  const [sites, setSites] = useState<SeoSite[]>([])
  const [skills, setSkills] = useState<AiSkillRecord[]>([])
  const [drafts, setDrafts] = useState<ProductDraftSummary[]>([])
  const [loadingInitial, setLoadingInitial] = useState(true)
  const [refreshing, setRefreshing] = useState(false)

  const [filterSiteId, setFilterSiteId] = useState<string>('ALL')
  const [filterStatus, setFilterStatus] = useState<ProductStatusFilter>('ALL')

  const [selectedDraftId, setSelectedDraftId] = useState<number | null>(null)
  const [selectedDraft, setSelectedDraft] = useState<ProductDraftDetail | null>(null)
  const [draftRevision, setDraftRevision] = useState(0)
  const [loadingDetail, setLoadingDetail] = useState(false)

  const [wcCategoriesBySite, setWcCategoriesBySite] = useState<
    Record<number, WooCommerceCategory[]>
  >({})
  const [loadingWcCategoriesSiteId, setLoadingWcCategoriesSiteId] = useState<number | null>(null)

  const [scraping, setScraping] = useState(false)
  const [scanningPrices, setScanningPrices] = useState(false)
  const [creating, setCreating] = useState(false)
  const [saving, setSaving] = useState(false)
  const [publishing, setPublishing] = useState(false)
  const [regenerating, setRegenerating] = useState(false)
  const [deleting, setDeleting] = useState(false)

  const [regenerateDialogOpen, setRegenerateDialogOpen] = useState(false)

  const mountedRef = useRef(true)
  const listSeqRef = useRef(0)
  const detailSeqRef = useRef(0)
  const categoriesSeqBySiteRef = useRef<Record<number, number>>({})
  const pollInFlightRef = useRef(false)
  const draftsRef = useRef<ProductDraftSummary[]>([])
  const sitesRef = useRef<SeoSite[]>([])
  const wcCategoriesRef = useRef<Record<number, WooCommerceCategory[]>>({})
  const selectedDraftIdRef = useRef<number | null>(null)
  const selectedDraftRef = useRef<ProductDraftDetail | null>(null)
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
    sitesRef.current = sites
  }, [sites])

  useEffect(() => {
    wcCategoriesRef.current = wcCategoriesBySite
  }, [wcCategoriesBySite])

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
    (
      nextSiteFilter = filterSiteId,
      nextStatusFilter = filterStatus,
    ): ListProductDraftsParams => {
      const params: ListProductDraftsParams = { limit: PRODUCTS_LIST_LIMIT }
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

  const loadSiteWcCategories = useCallback(
    async (
      siteId: number,
      options?: { force?: boolean; silent?: boolean },
    ): Promise<WooCommerceCategory[]> => {
      const site = sitesRef.current.find((item) => item.id === siteId)
      if (!site || site.wcStatus !== 'CONNECTED') {
        return []
      }
      if (!options?.force && wcCategoriesRef.current[siteId] !== undefined) {
        return wcCategoriesRef.current[siteId]
      }

      const seq = (categoriesSeqBySiteRef.current[siteId] ?? 0) + 1
      categoriesSeqBySiteRef.current[siteId] = seq
      setLoadingWcCategoriesSiteId(siteId)
      try {
        const { data } = await seoApi.listSiteWooCommerceCategories(siteId)
        if (!mountedRef.current || categoriesSeqBySiteRef.current[siteId] !== seq) {
          return wcCategoriesRef.current[siteId] ?? []
        }
        const categories = Array.isArray(data.categories) ? data.categories : []
        setWcCategoriesBySite((current) => ({
          ...current,
          [siteId]: categories,
        }))
        return categories
      } catch (err) {
        if (!mountedRef.current || categoriesSeqBySiteRef.current[siteId] !== seq) {
          return []
        }
        if (!options?.silent) {
          toast.error(
            extractApiError(err, 'Không thể tải danh mục sản phẩm WooCommerce của website.'),
          )
        }
        return []
      } finally {
        if (mountedRef.current && categoriesSeqBySiteRef.current[siteId] === seq) {
          setLoadingWcCategoriesSiteId((current) => (current === siteId ? null : current))
        }
      }
    },
    [],
  )

  const loadDraftDetail = useCallback(
    async (draftId: number, options?: { silent?: boolean }) => {
      const seq = ++detailSeqRef.current
      if (!options?.silent) {
        setLoadingDetail(true)
      }
      try {
        const { data } = await productsApi.getProductDraft(draftId)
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
        void loadSiteWcCategories(data.siteId, { silent: true })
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
          toast.error(extractApiError(err, 'Không thể tải chi tiết bản nháp sản phẩm.'))
        }
        return null
      } finally {
        if (mountedRef.current && detailSeqRef.current === seq) {
          setLoadingDetail(false)
        }
      }
    },
    [loadSiteWcCategories],
  )

  // Initial page load
  useEffect(() => {
    let active = true
    const seq = ++listSeqRef.current

    async function loadInitial() {
      try {
        const [sitesRes, skillsRes, draftsRes] = await Promise.all([
          seoApi.listSites(),
          skillsApi.list({ activeOnly: true }),
          productsApi.listProductDrafts({ limit: PRODUCTS_LIST_LIMIT }),
        ])
        if (!active) return
        setSites(sitesRes.data)
        sitesRef.current = sitesRes.data
        setSkills(skillsRes.data)

        const initialSiteId = pickDefaultSiteId(sitesRes.data)
        if (initialSiteId != null) {
          void loadSiteWcCategories(initialSiteId, { silent: true })
        }

        if (listSeqRef.current !== seq) return
        setDrafts(draftsRes.data)

        const firstDraft = draftsRes.data[0]
        if (firstDraft && selectedDraftIdRef.current === null) {
          setSelectedDraftId(firstDraft.id)
          selectedDraftIdRef.current = firstDraft.id
          void loadDraftDetail(firstDraft.id)
        }
      } catch (err) {
        if (!active) return
        toast.error(extractApiError(err, 'Không thể tải dữ liệu trang Tạo sản phẩm WooCommerce.'))
      } finally {
        if (active) setLoadingInitial(false)
      }
    }

    void loadInitial()
    return () => {
      active = false
    }
  }, [loadDraftDetail, loadSiteWcCategories])

  const fetchDraftsList = useCallback(async (params: ListProductDraftsParams) => {
    const seq = ++listSeqRef.current
    try {
      const { data } = await productsApi.listProductDrafts(params)
      if (!mountedRef.current || listSeqRef.current !== seq) return null
      setDrafts(data)
      return data
    } catch (err) {
      if (!mountedRef.current || listSeqRef.current !== seq) return null
      toast.error(extractApiError(err, 'Không thể tải danh sách bản nháp sản phẩm.'))
      return null
    }
  }, [])

  const handleFilterSiteChange = useCallback(
    (nextSiteId: string) => {
      setFilterSiteId(nextSiteId)
      void fetchDraftsList(buildFilterParams(nextSiteId, filterStatus))
    },
    [buildFilterParams, fetchDraftsList, filterStatus],
  )

  const handleFilterStatusChange = useCallback(
    (nextStatus: ProductStatusFilter) => {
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

  const handleSelectDraft = useCallback(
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

  // Polling: 3s interval while any draft in list or selected draft is QUEUED / GENERATING / PUBLISHING.
  const hasPollingTargets = useMemo(() => {
    const anyInList = drafts.some((draft) => isProductDraftInProgress(draft.status))
    const selectedInProgress =
      selectedDraft !== null && isProductDraftInProgress(selectedDraft.status)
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
          const { data: latestList } = await productsApi.listProductDrafts(params)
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
              (!editorDirtyRef.current || isProductDraftInProgress(previousStatus))
            ) {
              const detail = await loadDraftDetail(currentSelectedId, { silent: true })
              if (
                active &&
                mountedRef.current &&
                detail &&
                selectedDraftIdRef.current === currentSelectedId &&
                isProductDraftInProgress(previousStatus)
              ) {
                if (detail.status === 'READY') {
                  toast.success(`AI đã viết xong sản phẩm "${detail.name}"`)
                } else if (detail.status === 'PUBLISHED') {
                  toast.success(`Đã đăng sản phẩm "${detail.name}" lên WooCommerce`)
                } else if (detail.status === 'FAILED') {
                  toast.error(`Xử lý sản phẩm "${detail.name}" thất bại`)
                }
              }
            }
          } else if (previousStatus !== null && isProductDraftInProgress(previousStatus)) {
            const detailSeqBefore = detailSeqRef.current
            const { data: detail } = await productsApi.getProductDraft(currentSelectedId)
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
                toast.success(`AI đã viết xong sản phẩm "${detail.name}"`)
              } else if (detail.status === 'PUBLISHED') {
                toast.success(`Đã đăng sản phẩm "${detail.name}" lên WooCommerce`)
              } else if (detail.status === 'FAILED') {
                toast.error(`Xử lý sản phẩm "${detail.name}" thất bại`)
              }
            }
          }
        } catch {
          // Silent retry on next poll tick
        } finally {
          pollInFlightRef.current = false
        }
      })()
    }, PRODUCTS_POLL_INTERVAL_MS)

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
        productsApi.listProductDrafts(params),
      ])
      if (!mountedRef.current) return
      setSites(sitesRes.data)
      sitesRef.current = sitesRes.data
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
          (statusChanged &&
            (!editorDirtyRef.current || isProductDraftInProgress(currentSelected.status))) ||
          !editorDirtyRef.current
        ) {
          await loadDraftDetail(currentSelectedId, { silent: true })
        }
      }
    } catch (err) {
      if (!mountedRef.current) return
      toast.error(extractApiError(err, 'Không thể làm mới dữ liệu sản phẩm.'))
    } finally {
      if (mountedRef.current) setRefreshing(false)
    }
  }, [buildFilterParams, loadDraftDetail])

  const handleScrapeUrl = useCallback(async (url: string): Promise<ScrapedProductSource | null> => {
    const trimmed = url.trim()
    if (!trimmed) {
      toast.error('Vui lòng nhập URL trang sản phẩm của hãng.')
      return null
    }
    setScraping(true)
    try {
      const { data } = await productsApi.scrapeProductUrl(trimmed)
      if (!mountedRef.current) return null
      toast.success(
        `Đã lấy dữ liệu từ URL (${data.specs.length} thông số, ${data.images.length} ảnh ứng viên)`,
      )
      return data
    } catch (err) {
      if (!mountedRef.current) return null
      toast.error(
        extractApiError(
          err,
          'Không thể đọc dữ liệu từ URL này. Bạn có thể dán nội dung mô tả và ảnh thủ công.',
        ),
      )
      return null
    } finally {
      if (mountedRef.current) setScraping(false)
    }
  }, [])

  const handleScanPrices = useCallback(
    async (params: ScanCompetitorPricesInput): Promise<CompetitorPriceScanResult | null> => {
      const trimmedName = params.productName.trim()
      if (!trimmedName) {
        toast.error('Vui lòng nhập tên sản phẩm trước khi quét giá Google Shopping.')
        return null
      }
      setScanningPrices(true)
      try {
        const { data } = await productsApi.scanCompetitorPrices({
          ...params,
          productName: trimmedName,
        })
        if (!mountedRef.current) return null
        const includedCount = data.items.filter((item) => item.included).length
        if (data.items.length === 0) {
          toast.warning('Không tìm thấy kết quả giá đối thủ phù hợp trên Google Shopping.')
        } else {
          toast.success(
            `Đã quét ${data.items.length} kết quả giá đối thủ (${includedCount} shop hợp lệ)`,
          )
        }
        if (data.warnings.length > 0) {
          toast.warning(data.warnings.join(' · '))
        }
        return data
      } catch (err) {
        if (!mountedRef.current) return null
        const rawMessage = extractApiError(err, 'Không thể quét giá đối thủ Google Shopping.')
        const normalized = rawMessage.toLowerCase()
        if (normalized.includes('serper') || normalized.includes('api key')) {
          toast.error(
            'Chưa cấu hình khóa API Serper.dev. Vui lòng thiết lập tại mục Cấu hình (/configuration) rồi thử lại.',
          )
        } else {
          toast.error(rawMessage)
        }
        return null
      } finally {
        if (mountedRef.current) setScanningPrices(false)
      }
    },
    [],
  )

  const handleCreateDraft = useCallback(
    async (input: CreateProductDraftInput): Promise<ProductDraftDetail | null> => {
      setCreating(true)
      try {
        const { data } = await productsApi.createProductDraft(input)
        if (!mountedRef.current) return null

        toast.success(`Đã tạo bản nháp "${data.name}" và đưa vào hàng chờ AI viết chuẩn SEO`)

        const nextStatusFilter: ProductStatusFilter =
          filterStatus !== 'ALL' && filterStatus !== data.status ? 'ALL' : filterStatus
        const nextSiteFilter =
          filterSiteId !== 'ALL' && Number(filterSiteId) !== input.siteId ? 'ALL' : filterSiteId

        if (nextStatusFilter !== filterStatus) setFilterStatus(nextStatusFilter)
        if (nextSiteFilter !== filterSiteId) setFilterSiteId(nextSiteFilter)

        const refreshed = await fetchDraftsList(buildFilterParams(nextSiteFilter, nextStatusFilter))
        if (!refreshed) {
          const summary = toSummary(data)
          setDrafts((current) => [summary, ...current.filter((item) => item.id !== data.id)])
        }

        setSelectedDraftId(data.id)
        selectedDraftIdRef.current = data.id
        setSelectedDraft(data)
        selectedDraftRef.current = data
        setDraftRevision((rev) => rev + 1)
        editorDirtyRef.current = false

        return data
      } catch (err) {
        if (!mountedRef.current) return null
        toast.error(extractApiError(err, 'Không thể tạo bản nháp sản phẩm WooCommerce.'))
        return null
      } finally {
        if (mountedRef.current) setCreating(false)
      }
    },
    [buildFilterParams, fetchDraftsList, filterSiteId, filterStatus],
  )

  const handleSaveDraft = useCallback(
    async (
      draftId: number,
      input: UpdateProductDraftInput,
      options?: { silentToast?: boolean },
    ): Promise<ProductDraftDetail | null> => {
      setSaving(true)
      try {
        const { data } = await productsApi.updateProductDraft(draftId, input)
        if (!mountedRef.current) return null

        if (selectedDraftIdRef.current === draftId) {
          setSelectedDraft(data)
          selectedDraftRef.current = data
          setDraftRevision((rev) => rev + 1)
          editorDirtyRef.current = false
        }
        setDrafts((current) =>
          current.map((item) => (item.id === draftId ? toSummary(data) : item)),
        )
        if (!options?.silentToast) {
          toast.success('Đã lưu thay đổi bản nháp sản phẩm')
        }
        return data
      } catch (err) {
        if (!mountedRef.current) return null
        toast.error(extractApiError(err, 'Không thể lưu chỉnh sửa bản nháp sản phẩm.'))
        return null
      } finally {
        if (mountedRef.current) setSaving(false)
      }
    },
    [],
  )

  const handleRegenerateDraft = useCallback(
    async (
      draftId: number,
      input?: RegenerateProductDraftInput,
    ): Promise<ProductDraftDetail | null> => {
      setRegenerating(true)
      try {
        const { data } = await productsApi.regenerateProductDraft(draftId, input)
        if (!mountedRef.current) return null

        if (selectedDraftIdRef.current === draftId) {
          setSelectedDraft(data)
          selectedDraftRef.current = data
          setDraftRevision((rev) => rev + 1)
          editorDirtyRef.current = false
        }
        setDrafts((current) =>
          current.map((item) => (item.id === draftId ? toSummary(data) : item)),
        )
        setRegenerateDialogOpen(false)
        toast.success(`Đã đưa sản phẩm "${data.name}" vào hàng chờ AI viết lại`)
        return data
      } catch (err) {
        if (!mountedRef.current) return null
        toast.error(extractApiError(err, 'Không thể kích hoạt viết lại nội dung sản phẩm.'))
        return null
      } finally {
        if (mountedRef.current) setRegenerating(false)
      }
    },
    [],
  )

  const handlePublishDraft = useCallback(
    async (
      draftId: number,
      input?: PublishProductDraftInput,
    ): Promise<ProductDraftDetail | null> => {
      setPublishing(true)
      try {
        const { data } = await productsApi.publishProductDraft(draftId, input)
        if (!mountedRef.current) return null

        if (selectedDraftIdRef.current === draftId) {
          setSelectedDraft(data)
          selectedDraftRef.current = data
          setDraftRevision((rev) => rev + 1)
          editorDirtyRef.current = false
        }
        setDrafts((current) =>
          current.map((item) => (item.id === draftId ? toSummary(data) : item)),
        )

        const isPublic =
          input?.status === 'publish' ||
          input?.publicationMode === 'PUBLISH' ||
          data.wcStatus === 'publish'
        const successBase = isPublic
          ? 'Đã xuất bản sản phẩm công khai lên WooCommerce'
          : 'Đã đẩy bản nháp sản phẩm lên WooCommerce thành công'
        toast.success(
          data.wcProductUrl ? `${successBase} (${data.wcProductUrl})` : successBase,
        )
        return data
      } catch (err) {
        if (!mountedRef.current) return null
        const httpStatus = extractHttpStatus(err)
        if (httpStatus === 409) {
          toast.error(
            extractApiError(
              err,
              'Slug hoặc mã SKU đã tồn tại trên WooCommerce. Vui lòng đổi slug/SKU rồi thử lại.',
            ),
          )
        } else {
          toast.error(extractApiError(err, 'Không thể đẩy sản phẩm lên WooCommerce.'))
        }
        return null
      } finally {
        if (mountedRef.current) setPublishing(false)
      }
    },
    [],
  )

  const handleDeleteDraft = useCallback(
    async (draftId: number): Promise<boolean> => {
      setDeleting(true)
      try {
        await productsApi.deleteProductDraft(draftId)
        if (!mountedRef.current) return false

        listSeqRef.current += 1
        setDrafts((current) => current.filter((item) => item.id !== draftId))
        toast.success('Đã xóa bản nháp sản phẩm')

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
        toast.error(extractApiError(err, 'Không thể xóa bản nháp sản phẩm.'))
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
    handleSelectDraft,
    setEditorDirty,
    wcCategoriesBySite,
    loadingWcCategoriesSiteId,
    loadSiteWcCategories,
    isPolling: hasPollingTargets,
    scraping,
    scanningPrices,
    creating,
    saving,
    publishing,
    regenerating,
    deleting,
    regenerateDialogOpen,
    setRegenerateDialogOpen,
    refreshAll,
    handleScrapeUrl,
    handleScanPrices,
    handleCreateDraft,
    handleSaveDraft,
    handleRegenerateDraft,
    handlePublishDraft,
    handleDeleteDraft,
  }
}
