import { useCallback, useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import {
  pricingApi,
  seoApi,
  type PriceMonitorSchedule,
  type PriceScanMode,
  type SeoSite,
  type TrackedProduct,
  type TrackedProductDetail,
  type TrackedProductFilter,
} from '../../api'
import { extractApiError } from '../../lib/utils'

export function usePricingPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const [sites, setSites] = useState<SeoSite[]>([])
  const [selectedSiteId, setSelectedSiteId] = useState<number | null>(null)
  const [products, setProducts] = useState<TrackedProduct[]>([])
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<TrackedProductFilter>('all')
  const [schedule, setSchedule] = useState<PriceMonitorSchedule | null>(null)

  const [loading, setLoading] = useState(true)
  const [loadingProducts, setLoadingProducts] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [scanningId, setScanningId] = useState<number | null>(null)
  const [applyingPrice, setApplyingPrice] = useState(false)
  const [savingSchedule, setSavingSchedule] = useState(false)
  const [runningSchedule, setRunningSchedule] = useState(false)

  const [detailOpen, setDetailOpen] = useState(false)
  const [loadingDetail, setLoadingDetail] = useState(false)
  const [detail, setDetail] = useState<TrackedProductDetail | null>(null)

  const loadProductsAndSchedule = useCallback(
    async (siteId: number, opts?: { search?: string; filter?: TrackedProductFilter }) => {
      setLoadingProducts(true)
      try {
        const [prodRes, schedRes] = await Promise.all([
          pricingApi.listProducts({
            siteId,
            search: opts?.search ?? search,
            filter: opts?.filter ?? filter,
          }),
          pricingApi.getSchedule(siteId),
        ])
        setProducts(prodRes.data)
        setSchedule(schedRes.data)
      } catch (err) {
        toast.error(extractApiError(err, 'Không thể tải danh sách sản phẩm theo dõi giá.'))
      } finally {
        setLoadingProducts(false)
      }
    },
    [filter, search],
  )

  const openProductDetail = useCallback(async (productId: number) => {
    setDetailOpen(true)
    setLoadingDetail(true)
    try {
      const { data } = await pricingApi.getProductDetail(productId)
      setDetail(data)
    } catch (err) {
      toast.error(extractApiError(err, 'Không thể tải chi tiết giá sản phẩm.'))
      setDetailOpen(false)
    } finally {
      setLoadingDetail(false)
    }
  }, [])

  useEffect(() => {
    let active = true
    async function loadInitial() {
      try {
        const { data: siteList } = await seoApi.listSites()
        if (!active) return
        const activeSites = siteList.filter((s) => s.status === 'ACTIVE')
        setSites(activeSites)
        const defaultSite = activeSites.find((s) => s.isDefault) ?? activeSites[0] ?? null
        if (defaultSite) {
          setSelectedSiteId(defaultSite.id)
          const [prodRes, schedRes] = await Promise.all([
            pricingApi.listProducts({ siteId: defaultSite.id }),
            pricingApi.getSchedule(defaultSite.id),
          ])
          if (!active) return
          setProducts(prodRes.data)
          setSchedule(schedRes.data)
        }
        const deepLinkId = Number.parseInt(searchParams.get('productId') || '', 10)
        if (Number.isSafeInteger(deepLinkId) && deepLinkId > 0) {
          setDetailOpen(true)
          setLoadingDetail(true)
          try {
            const { data } = await pricingApi.getProductDetail(deepLinkId)
            if (!active) return
            setDetail(data)
          } catch (err) {
            if (active) {
              toast.error(extractApiError(err, 'Không thể mở sản phẩm từ thông báo.'))
              setDetailOpen(false)
            }
          } finally {
            if (active) setLoadingDetail(false)
          }
        }
      } catch (err) {
        if (active) toast.error(extractApiError(err, 'Không thể tải trang Quản lý giá.'))
      } finally {
        if (active) setLoading(false)
      }
    }
    void loadInitial()
    return () => {
      active = false
    }
  }, [searchParams])

  const handleSiteChange = useCallback(
    async (siteId: number) => {
      setSelectedSiteId(siteId)
      await loadProductsAndSchedule(siteId, { search, filter })
    },
    [filter, loadProductsAndSchedule, search],
  )

  const handleFilterChange = useCallback(
    async (nextFilter: TrackedProductFilter) => {
      setFilter(nextFilter)
      if (selectedSiteId) {
        await loadProductsAndSchedule(selectedSiteId, { search, filter: nextFilter })
      }
    },
    [loadProductsAndSchedule, search, selectedSiteId],
  )

  const handleSearchSubmit = useCallback(async () => {
    if (selectedSiteId) {
      await loadProductsAndSchedule(selectedSiteId, { search, filter })
    }
  }, [filter, loadProductsAndSchedule, search, selectedSiteId])

  const handleSyncCatalog = useCallback(async () => {
    if (!selectedSiteId) return
    setSyncing(true)
    try {
      const { data } = await pricingApi.syncProducts(selectedSiteId)
      toast.success(
        `Đã đồng bộ ${data.synced} sản phẩm (${data.created} mới, ${data.updated} cập nhật).`,
      )
      await loadProductsAndSchedule(selectedSiteId, { search, filter })
    } catch (err) {
      toast.error(extractApiError(err, 'Không thể đồng bộ sản phẩm từ WooCommerce.'))
    } finally {
      setSyncing(false)
    }
  }, [filter, loadProductsAndSchedule, search, selectedSiteId])

  const handleToggleMonitor = useCallback(async (product: TrackedProduct, enabled: boolean) => {
    try {
      const { data } = await pricingApi.updateProductSettings(product.id, {
        monitorEnabled: enabled,
      })
      setProducts((prev) => prev.map((p) => (p.id === product.id ? data : p)))
      setDetail((prev) => (prev && prev.product.id === product.id ? { ...prev, product: data } : prev))
      toast.success(enabled ? `Đã bật theo dõi giá cho ${product.name}` : `Đã tắt theo dõi giá cho ${product.name}`)
    } catch (err) {
      toast.error(extractApiError(err, 'Không thể cập nhật trạng thái theo dõi.'))
    }
  }, [])

  const handleScanProduct = useCallback(async (productId: number, scanMode: PriceScanMode) => {
    setScanningId(productId)
    try {
      const { data } = await pricingApi.scanProduct(productId, scanMode)
      setProducts((prev) =>
        prev.map((p) => (p.id === productId ? data.detail.product : p)),
      )
      setDetail((prev) => (prev && prev.product.id === productId ? data.detail : prev))
      toast.success(
        data.alertCreated
          ? 'Đã quét xong và tạo cảnh báo chênh lệch giá mới!'
          : `Đã quét giá xong (${scanMode === 'DEEP' ? 'Quét sâu' : 'Shopping'}).`,
      )
      return data.detail
    } catch (err) {
      toast.error(extractApiError(err, 'Không thể quét giá sản phẩm này.'))
      return null
    } finally {
      setScanningId(null)
    }
  }, [])

  const handleSaveCompetitorLink = useCallback(
    async (trackedProductId: number, competitorDomain: string, productUrl: string) => {
      try {
        await pricingApi.upsertCompetitorLink(trackedProductId, {
          competitorDomain,
          productUrl,
        })
        const { data } = await pricingApi.getProductDetail(trackedProductId)
        setDetail(data)
        toast.success(`Đã lưu URL thủ công cho ${competitorDomain}.`)
        return true
      } catch (err) {
        toast.error(extractApiError(err, 'Không thể lưu URL đối thủ.'))
        return false
      }
    },
    [],
  )

  const handleDeleteCompetitorLink = useCallback(
    async (trackedProductId: number, domain: string) => {
      try {
        await pricingApi.deleteCompetitorLink(trackedProductId, domain)
        const { data } = await pricingApi.getProductDetail(trackedProductId)
        setDetail(data)
        toast.success(`Đã xóa URL đã lưu của ${domain}.`)
      } catch (err) {
        toast.error(extractApiError(err, 'Không thể xóa URL đối thủ.'))
      }
    },
    [],
  )

  const handleApplyPrice = useCallback(
    async (trackedProductId: number, regularPrice: number, salePrice: number | null) => {
      setApplyingPrice(true)
      try {
        const { data } = await pricingApi.applyProductPrice(trackedProductId, {
          regularPrice,
          salePrice,
        })
        setProducts((prev) => prev.map((p) => (p.id === trackedProductId ? data : p)))
        setDetail((prev) =>
          prev && prev.product.id === trackedProductId ? { ...prev, product: data } : prev,
        )
        toast.success('Đã cập nhật giá mới lên WooCommerce thành công!')
        return true
      } catch (err) {
        toast.error(extractApiError(err, 'Không thể cập nhật giá lên WooCommerce.'))
        return false
      } finally {
        setApplyingPrice(false)
      }
    },
    [],
  )

  const handleSaveSchedule = useCallback(
    async (payload: {
      enabled: boolean
      cronExpression: string
      defaultThresholdPct: number
      defaultThresholdVnd: number
      excludeMarketplaces: boolean
      maxProductsPerRun: number
    }) => {
      if (!selectedSiteId) return
      setSavingSchedule(true)
      try {
        const { data } = await pricingApi.saveSchedule({
          siteId: selectedSiteId,
          ...payload,
        })
        setSchedule(data)
        toast.success('Đã lưu lịch quét giá định kỳ.')
      } catch (err) {
        toast.error(extractApiError(err, 'Không thể lưu lịch quét giá định kỳ.'))
      } finally {
        setSavingSchedule(false)
      }
    },
    [selectedSiteId],
  )

  const handleRunScheduleNow = useCallback(async () => {
    if (!selectedSiteId) return
    setRunningSchedule(true)
    try {
      await pricingApi.runScheduleNow(selectedSiteId)
      toast.success('Đã kích hoạt đợt quét giá định kỳ ngay lập tức.')
    } catch (err) {
      toast.error(extractApiError(err, 'Không thể chạy quét giá định kỳ.'))
    } finally {
      setRunningSchedule(false)
    }
  }, [selectedSiteId])

  const closeDetail = useCallback(() => {
    setDetailOpen(false)
    if (searchParams.has('productId')) {
      const next = new URLSearchParams(searchParams)
      next.delete('productId')
      setSearchParams(next, { replace: true })
    }
  }, [searchParams, setSearchParams])

  return {
    sites,
    selectedSiteId,
    products,
    search,
    setSearch,
    filter,
    schedule,
    loading,
    loadingProducts,
    syncing,
    scanningId,
    applyingPrice,
    savingSchedule,
    runningSchedule,
    detailOpen,
    loadingDetail,
    detail,
    openProductDetail,
    closeDetail,
    handleSiteChange,
    handleFilterChange,
    handleSearchSubmit,
    handleSyncCatalog,
    handleToggleMonitor,
    handleScanProduct,
    handleSaveCompetitorLink,
    handleDeleteCompetitorLink,
    handleApplyPrice,
    handleSaveSchedule,
    handleRunScheduleNow,
  }
}
