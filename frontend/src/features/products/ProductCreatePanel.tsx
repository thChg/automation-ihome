import {
  AlertTriangle,
  Check,
  ClipboardPaste,
  ExternalLink,
  Globe,
  Image as ImageIcon,
  Link2,
  Plus,
  Search,
  ShoppingBag,
  Sparkles,
  Star,
  Trash2,
  Upload,
  Wifi,
  WifiOff,
} from 'lucide-react'
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import type {
  AiSkillRecord,
  CompetitorPriceItem,
  CompetitorPriceScanResult,
  CreateProductDraftInput,
  ProductDraftDetail,
  ProductSourceImage,
  ProductSpecItem,
  ProductStockStatus,
  ScanCompetitorPricesInput,
  ScrapedProductSource,
  SeoSite,
  SkillOverride,
  WooCommerceCategory,
} from '../../api'
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Textarea,
} from '../../components/ui'
import { cn } from '../../lib/utils'
import { SkillOverrideSelector } from '../skills'
import {
  formatVnd,
  parseSpecsFromText,
  parseVndInput,
  recalculatePricesFromCompetitors,
  validateProductPricing,
} from './product-helpers'
import { PRODUCT_STOCK_STATUS_OPTIONS } from './useProductsPage'

const MAX_UPLOAD_IMAGE_BYTES = 5 * 1024 * 1024
const DEFAULT_GALLERY_AUTOPICK = 4

export interface ProductCreatePanelProps {
  activeSites: SeoSite[]
  defaultSiteId: number | null
  skills: AiSkillRecord[]
  wcCategoriesBySite: Record<number, WooCommerceCategory[]>
  loadingWcCategoriesSiteId: number | null
  scraping: boolean
  scanningPrices: boolean
  creating: boolean
  onLoadSiteCategories: (siteId: number) => Promise<WooCommerceCategory[]>
  onScrapeUrl: (url: string) => Promise<ScrapedProductSource | null>
  onScanPrices: (params: ScanCompetitorPricesInput) => Promise<CompetitorPriceScanResult | null>
  onCreateDraft: (input: CreateProductDraftInput) => Promise<ProductDraftDetail | null>
}

interface SpecRow {
  id: string
  name: string
  value: string
}

interface LocalProductImage {
  id: string
  sourceUrl?: string
  base64Data?: string
  contentType?: string
  previewUrl: string
  altText: string
  isFeatured: boolean
  inGallery: boolean
}

function makeLocalId(prefix: string, index = 0): string {
  return `${prefix}-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 7)}`
}

function formatPriceForInput(amount: number | null | undefined): string {
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) return ''
  return Math.round(amount)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.')
}

function extractOwnDomain(site: SeoSite | null): string | undefined {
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

function readFileAsDataUrl(file: File): Promise<string> {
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

function toPayloadImage(image: LocalProductImage): ProductSourceImage {
  return {
    id: image.id,
    sourceUrl: image.sourceUrl,
    base64Data: image.base64Data,
    contentType: image.contentType,
    altText: image.altText.trim() || undefined,
    isFeatured: image.isFeatured,
  }
}

export function ProductCreatePanel({
  activeSites,
  defaultSiteId,
  skills,
  wcCategoriesBySite,
  loadingWcCategoriesSiteId,
  scraping,
  scanningPrices,
  creating,
  onLoadSiteCategories,
  onScrapeUrl,
  onScanPrices,
  onCreateDraft,
}: ProductCreatePanelProps) {
  const [chosenSiteId, setChosenSiteId] = useState<number | null>(null)
  const [sourceUrl, setSourceUrl] = useState('')
  const [name, setName] = useState('')
  const [sku, setSku] = useState('')
  const [stockStatus, setStockStatus] = useState<ProductStockStatus>('instock')
  const [categoryIds, setCategoryIds] = useState<number[]>([])
  const [sourceContent, setSourceContent] = useState('')

  const [referencePrice, setReferencePrice] = useState<number | null>(null)
  const [competitorItems, setCompetitorItems] = useState<CompetitorPriceItem[]>([])
  const [scanMeta, setScanMeta] = useState<{
    query: string
    ownDomainExcluded: string | null
  } | null>(null)
  const [regularPriceText, setRegularPriceText] = useState('')
  const [salePriceText, setSalePriceText] = useState('')

  const [specs, setSpecs] = useState<SpecRow[]>([])
  const [pasteSpecsOpen, setPasteSpecsOpen] = useState(false)
  const [pasteSpecsText, setPasteSpecsText] = useState('')

  const [images, setImages] = useState<LocalProductImage[]>([])
  const [newImageUrl, setNewImageUrl] = useState('')
  const [insertInlineImages, setInsertInlineImages] = useState(true)

  const [skillOverride, setSkillOverride] = useState<SkillOverride>({ mode: 'DEFAULT' })
  const [formError, setFormError] = useState('')

  const lastScrapedTitleRef = useRef('')
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  const effectiveSiteId = useMemo(() => {
    if (chosenSiteId !== null && activeSites.some((site) => site.id === chosenSiteId)) {
      return chosenSiteId
    }
    return defaultSiteId
  }, [activeSites, chosenSiteId, defaultSiteId])

  const selectedSite = useMemo(
    () => activeSites.find((site) => site.id === effectiveSiteId) ?? null,
    [activeSites, effectiveSiteId],
  )

  const siteWcCategories = useMemo(
    () => (effectiveSiteId != null ? (wcCategoriesBySite[effectiveSiteId] ?? []) : []),
    [effectiveSiteId, wcCategoriesBySite],
  )

  const loadingCategories =
    effectiveSiteId != null && loadingWcCategoriesSiteId === effectiveSiteId

  useEffect(() => {
    if (effectiveSiteId != null && selectedSite?.wcStatus === 'CONNECTED') {
      void onLoadSiteCategories(effectiveSiteId)
    }
  }, [effectiveSiteId, onLoadSiteCategories, selectedSite?.wcStatus])

  const parsedRegularPrice = useMemo(() => parseVndInput(regularPriceText), [regularPriceText])
  const parsedSalePrice = useMemo(() => parseVndInput(salePriceText), [salePriceText])

  const pricingError = useMemo(() => {
    if (regularPriceText.trim() && parsedRegularPrice === null) {
      return 'Giá gốc không hợp lệ. Vui lòng chỉ nhập số tiền VNĐ dương.'
    }
    if (salePriceText.trim() && parsedSalePrice === null) {
      return 'Giá bán / khuyến mãi không hợp lệ. Vui lòng chỉ nhập số tiền VNĐ dương.'
    }
    return validateProductPricing(parsedRegularPrice, parsedSalePrice)
  }, [parsedRegularPrice, parsedSalePrice, regularPriceText, salePriceText])

  const competitorSummary = useMemo(
    () => recalculatePricesFromCompetitors(competitorItems, referencePrice),
    [competitorItems, referencePrice],
  )

  const selectedImageCount = useMemo(
    () => images.filter((img) => img.isFeatured || img.inGallery).length,
    [images],
  )

  const busy = creating || scraping || scanningPrices

  function handleSiteChange(nextValue: string) {
    const parsed = Number(nextValue)
    if (Number.isInteger(parsed) && parsed > 0) {
      setChosenSiteId(parsed)
      setCategoryIds([])
      setSkillOverride({ mode: 'DEFAULT' })
      setFormError('')
    }
  }

  function handleToggleCategory(catId: number) {
    setCategoryIds((current) =>
      current.includes(catId) ? current.filter((id) => id !== catId) : [...current, catId],
    )
  }

  async function handleScrapeClick() {
    const result = await onScrapeUrl(sourceUrl)
    if (!result) return

    const scrapedTitle = result.title.trim()
    if (scrapedTitle && (!name.trim() || name.trim() === lastScrapedTitleRef.current)) {
      setName(scrapedTitle)
      lastScrapedTitleRef.current = scrapedTitle
    }

    if (result.sourceContent.trim()) {
      setSourceContent(result.sourceContent)
    }

    if (result.specs.length > 0) {
      setSpecs(
        result.specs.map((item, idx) => ({
          id: makeLocalId('spec', idx),
          name: item.name,
          value: item.value,
        })),
      )
    }

    if (result.images.length > 0) {
      const nextImages: LocalProductImage[] = result.images.map((img, idx) => ({
        id: makeLocalId('img', idx),
        sourceUrl: img.url,
        previewUrl: img.url,
        altText: img.alt?.trim() || scrapedTitle || name.trim(),
        isFeatured: idx === 0,
        inGallery: idx > 0 && idx <= DEFAULT_GALLERY_AUTOPICK,
      }))
      setImages(nextImages)
    }

    if (result.detectedPrice != null && result.detectedPrice > 0) {
      setReferencePrice(result.detectedPrice)
      if (!regularPriceText.trim()) {
        setRegularPriceText(formatPriceForInput(result.detectedPrice))
      }
    }

    setFormError('')
  }

  async function handleScanPricesClick() {
    const targetName = name.trim()
    if (!targetName) {
      toast.error('Vui lòng nhập tên sản phẩm trước khi quét giá đối thủ.')
      return
    }

    const result = await onScanPrices({
      productName: targetName,
      siteId: effectiveSiteId ?? undefined,
      ownDomain: extractOwnDomain(selectedSite),
      referencePrice: referencePrice ?? parsedRegularPrice ?? undefined,
    })
    if (!result) return

    setCompetitorItems(result.items)
    setScanMeta({
      query: result.query,
      ownDomainExcluded: result.ownDomainExcluded,
    })

    const recalc = recalculatePricesFromCompetitors(
      result.items,
      referencePrice ?? parsedRegularPrice,
    )
    const suggestedRegular = result.suggestedRegularPrice ?? recalc.suggestedRegularPrice
    const suggestedSale = result.suggestedSalePrice ?? recalc.suggestedSalePrice

    if (suggestedRegular != null) {
      setRegularPriceText(formatPriceForInput(suggestedRegular))
    }
    if (suggestedSale != null) {
      setSalePriceText(formatPriceForInput(suggestedSale))
    }
  }

  function handleToggleCompetitor(itemId: string) {
    const nextItems = competitorItems.map((item) =>
      item.id === itemId ? { ...item, included: !item.included } : item,
    )
    setCompetitorItems(nextItems)

    const recalc = recalculatePricesFromCompetitors(nextItems, referencePrice)
    setSalePriceText(
      recalc.suggestedSalePrice != null ? formatPriceForInput(recalc.suggestedSalePrice) : '',
    )
    if (recalc.suggestedRegularPrice != null) {
      setRegularPriceText(formatPriceForInput(recalc.suggestedRegularPrice))
    } else if (referencePrice != null) {
      setRegularPriceText(formatPriceForInput(referencePrice))
    }
  }

  function handleAddSpecRow() {
    setSpecs((current) => [
      ...current,
      { id: makeLocalId('spec', current.length), name: '', value: '' },
    ])
  }

  function handleUpdateSpecRow(id: string, field: 'name' | 'value', nextVal: string) {
    setSpecs((current) =>
      current.map((row) => (row.id === id ? { ...row, [field]: nextVal } : row)),
    )
  }

  function handleRemoveSpecRow(id: string) {
    setSpecs((current) => current.filter((row) => row.id !== id))
  }

  function handleApplyPastedSpecs() {
    const parsed = parseSpecsFromText(pasteSpecsText)
    if (parsed.length === 0) {
      toast.error('Không nhận diện được dòng thông số hợp lệ (dùng định dạng "Tên: Giá trị").')
      return
    }
    setSpecs((current) => {
      const existingNames = new Set(current.map((row) => row.name.trim().toLowerCase()))
      const additions: SpecRow[] = []
      parsed.forEach((item, idx) => {
        if (!existingNames.has(item.name.toLowerCase())) {
          existingNames.add(item.name.toLowerCase())
          additions.push({
            id: makeLocalId('spec-paste', idx),
            name: item.name,
            value: item.value,
          })
        }
      })
      return [...current, ...additions]
    })
    setPasteSpecsText('')
    setPasteSpecsOpen(false)
    toast.success(`Đã thêm ${parsed.length} thông số kỹ thuật`)
  }

  function handleAddImageUrl() {
    const trimmed = newImageUrl.trim()
    if (!trimmed) return
    if (!/^https?:\/\//i.test(trimmed)) {
      toast.error('URL ảnh phải bắt đầu bằng http:// hoặc https://')
      return
    }
    setImages((current) => {
      const hasFeatured = current.some((img) => img.isFeatured)
      return [
        ...current,
        {
          id: makeLocalId('img-url', current.length),
          sourceUrl: trimmed,
          previewUrl: trimmed,
          altText: name.trim(),
          isFeatured: !hasFeatured,
          inGallery: hasFeatured,
        },
      ]
    })
    setNewImageUrl('')
  }

  async function handleUploadImageFiles(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? [])
    event.target.value = ''
    if (files.length === 0) return

    const validFiles: File[] = []
    for (const file of files) {
      if (!file.type.startsWith('image/')) {
        toast.error(`Tệp "${file.name}" không phải hình ảnh hợp lệ.`)
        continue
      }
      if (file.size > MAX_UPLOAD_IMAGE_BYTES) {
        toast.error(`Ảnh "${file.name}" vượt quá giới hạn 5 MB.`)
        continue
      }
      validFiles.push(file)
    }

    if (validFiles.length === 0) return

    try {
      const converted = await Promise.all(
        validFiles.map(async (file, idx) => {
          const dataUrl = await readFileAsDataUrl(file)
          return {
            id: makeLocalId('img-upload', idx),
            base64Data: dataUrl,
            contentType: file.type || 'image/jpeg',
            previewUrl: dataUrl,
            altText: name.trim() || file.name.replace(/\.[^.]+$/, ''),
          }
        }),
      )

      setImages((current) => {
        let hasFeatured = current.some((img) => img.isFeatured)
        const additions: LocalProductImage[] = converted.map((item) => {
          const makeFeatured = !hasFeatured
          if (makeFeatured) hasFeatured = true
          return {
            ...item,
            isFeatured: makeFeatured,
            inGallery: !makeFeatured,
          }
        })
        return [...current, ...additions]
      })
      toast.success(`Đã thêm ${converted.length} ảnh tải lên`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể xử lý tệp ảnh tải lên.')
    }
  }

  function handleSetFeaturedImage(imageId: string) {
    setImages((current) =>
      current.map((img) => ({
        ...img,
        isFeatured: img.id === imageId,
      })),
    )
  }

  function handleToggleGalleryImage(imageId: string) {
    setImages((current) =>
      current.map((img) =>
        img.id === imageId ? { ...img, inGallery: !img.inGallery } : img,
      ),
    )
  }

  function handleUpdateImageAlt(imageId: string, nextAlt: string) {
    setImages((current) =>
      current.map((img) => (img.id === imageId ? { ...img, altText: nextAlt } : img)),
    )
  }

  function handleRemoveImage(imageId: string) {
    setImages((current) => {
      const next = current.filter((img) => img.id !== imageId)
      if (next.length > 0 && !next.some((img) => img.isFeatured)) {
        next[0] = { ...next[0], isFeatured: true }
      }
      return next
    })
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    setFormError('')

    if (!effectiveSiteId) {
      setFormError('Vui lòng cấu hình ít nhất một website trước khi tạo bản nháp sản phẩm.')
      return
    }
    if (!name.trim()) {
      setFormError('Vui lòng nhập tên sản phẩm.')
      return
    }
    if (pricingError) {
      setFormError(pricingError)
      return
    }

    const cleanedSpecs: ProductSpecItem[] = specs
      .map((row) => ({ name: row.name.trim(), value: row.value.trim() }))
      .filter((row) => row.name && row.value)

    const featured = images.find((img) => img.isFeatured) ?? null
    const chosenImages = [
      ...(featured ? [featured] : []),
      ...images.filter((img) => !img.isFeatured && img.inGallery),
    ]

    const created = await onCreateDraft({
      siteId: effectiveSiteId,
      name: name.trim(),
      sourceUrl: sourceUrl.trim() || undefined,
      sourceContent: sourceContent.trim() || undefined,
      specs: cleanedSpecs,
      selectedImages: chosenImages.map(toPayloadImage),
      featuredImage: featured ? toPayloadImage(featured) : null,
      competitorPrices: competitorItems,
      regularPrice: parsedRegularPrice,
      salePrice: parsedSalePrice,
      sku: sku.trim() || undefined,
      categoryIds,
      stockStatus,
      insertInlineImages,
      skillOverride,
    })

    if (created) {
      setSourceUrl('')
      setName('')
      setSku('')
      setStockStatus('instock')
      setCategoryIds([])
      setSourceContent('')
      setReferencePrice(null)
      setCompetitorItems([])
      setScanMeta(null)
      setRegularPriceText('')
      setSalePriceText('')
      setSpecs([])
      setPasteSpecsOpen(false)
      setPasteSpecsText('')
      setImages([])
      setNewImageUrl('')
      setFormError('')
      lastScrapedTitleRef.current = ''
    }
  }

  const canSubmit = effectiveSiteId !== null && Boolean(name.trim()) && !pricingError && !creating

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-sm font-semibold">
          <ShoppingBag className="h-4 w-4 text-primary" />
          Tạo sản phẩm WooCommerce chuẩn SEO
        </CardTitle>
      </CardHeader>

      <CardContent>
        <form onSubmit={(event) => void handleSubmit(event)} className="space-y-4">
          {/* Website selector */}
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Label htmlFor="product-site-select" className="text-xs font-medium">
                Website đích
              </Label>
              {selectedSite && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge
                    variant={selectedSite.wpStatus === 'CONNECTED' ? 'success' : 'outline'}
                    className="gap-1 px-2 py-0 text-[10px]"
                  >
                    {selectedSite.wpStatus === 'CONNECTED' ? (
                      <>
                        <Wifi className="h-2.5 w-2.5" />
                        WP
                      </>
                    ) : (
                      <>
                        <WifiOff className="h-2.5 w-2.5" />
                        WP chưa kết nối
                      </>
                    )}
                  </Badge>
                  <Badge
                    variant={selectedSite.wcStatus === 'CONNECTED' ? 'success' : 'warning'}
                    className="gap-1 px-2 py-0 text-[10px]"
                  >
                    {selectedSite.wcStatus === 'CONNECTED' ? (
                      <>
                        <Wifi className="h-2.5 w-2.5" />
                        WC đã kết nối
                      </>
                    ) : (
                      <>
                        <WifiOff className="h-2.5 w-2.5" />
                        WC chưa kết nối
                      </>
                    )}
                  </Badge>
                </div>
              )}
            </div>

            {activeSites.length === 0 ? (
              <div className="rounded-lg border border-dashed border-border bg-muted/30 p-3 text-xs text-muted-foreground">
                Chưa có website đang hoạt động.{' '}
                <Link to="/configuration" className="font-medium text-primary hover:underline">
                  Thêm website tại Cấu hình
                </Link>
              </div>
            ) : (
              <Select
                value={effectiveSiteId ? String(effectiveSiteId) : undefined}
                onValueChange={handleSiteChange}
                disabled={creating}
              >
                <SelectTrigger id="product-site-select" className="w-full">
                  <SelectValue placeholder="Chọn website đích" />
                </SelectTrigger>
                <SelectContent>
                  {activeSites.map((site) => (
                    <SelectItem key={site.id} value={String(site.id)}>
                      <span className="inline-flex items-center gap-1.5">
                        <Globe className="h-3.5 w-3.5 text-muted-foreground" />
                        <span>{site.name}</span>
                        {site.isDefault ? ' (Mặc định)' : ''}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}

            {selectedSite && selectedSite.wcStatus !== 'CONNECTED' && (
              <div className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <p>
                  Website này chưa kết nối WooCommerce API. Bạn vẫn có thể lấy nguồn và để AI viết
                  lại chuẩn SEO ngay, sau đó cấu hình khóa WooCommerce tại{' '}
                  <Link to="/configuration" className="font-semibold underline">
                    Cấu hình
                  </Link>{' '}
                  trước khi đăng sản phẩm.
                </p>
              </div>
            )}
          </div>

          {/* Bước 1 — Lấy nguồn sản phẩm */}
          <section className="space-y-3 rounded-lg border border-border bg-card p-3.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-foreground">
                Bước 1 · Lấy nguồn sản phẩm
              </h3>
              <span className="text-[11px] text-muted-foreground">URL hãng hoặc nhập tay</span>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="product-source-url" className="text-xs">
                URL trang sản phẩm hãng
              </Label>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Input
                  id="product-source-url"
                  type="url"
                  value={sourceUrl}
                  disabled={busy}
                  onChange={(event) => setSourceUrl(event.target.value)}
                  placeholder="https://hangsanxuat.com/san-pham/..."
                  className="flex-1 font-mono text-xs"
                />
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  loading={scraping}
                  disabled={busy || !sourceUrl.trim()}
                  onClick={() => void handleScrapeClick()}
                  className="shrink-0"
                >
                  <Link2 className="h-3.5 w-3.5" />
                  Lấy dữ liệu từ URL
                </Button>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="product-name-input" className="text-xs font-medium">
                Tên sản phẩm <span className="text-destructive">*</span>
              </Label>
              <Input
                id="product-name-input"
                value={name}
                disabled={creating}
                onChange={(event) => {
                  setName(event.target.value)
                  if (formError) setFormError('')
                }}
                placeholder="Ví dụ: Robot hút bụi lau nhà Roborock Q Revo MaxV"
              />
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="product-sku-input" className="text-xs">
                  Mã SKU (tùy chọn)
                </Label>
                <Input
                  id="product-sku-input"
                  value={sku}
                  disabled={creating}
                  onChange={(event) => setSku(event.target.value)}
                  placeholder="VD: RR-QREVO-MAXV"
                  className="font-mono text-xs"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="product-stock-select" className="text-xs">
                  Tình trạng kho
                </Label>
                <Select
                  value={stockStatus}
                  onValueChange={(value) => setStockStatus(value as ProductStockStatus)}
                  disabled={creating}
                >
                  <SelectTrigger id="product-stock-select" className="h-9 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {PRODUCT_STOCK_STATUS_OPTIONS.map((opt) => (
                      <SelectItem key={opt.value} value={opt.value}>
                        {opt.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            {/* WooCommerce Categories */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label className="text-xs">Danh mục WooCommerce</Label>
                {categoryIds.length > 0 && (
                  <span className="text-[11px] font-medium text-primary">
                    Đã chọn {categoryIds.length} danh mục
                  </span>
                )}
              </div>

              {selectedSite?.wcStatus !== 'CONNECTED' ? (
                <p className="text-[11px] text-muted-foreground">
                  Kết nối WooCommerce cho website đích để chọn danh mục sản phẩm tự động.
                </p>
              ) : loadingCategories ? (
                <p className="text-[11px] text-muted-foreground">
                  Đang tải danh mục WooCommerce…
                </p>
              ) : siteWcCategories.length === 0 ? (
                <p className="text-[11px] text-muted-foreground">
                  Chưa tìm thấy danh mục sản phẩm nào trên WooCommerce.
                </p>
              ) : (
                <div className="flex max-h-32 flex-wrap gap-1.5 overflow-y-auto rounded-md border border-border bg-muted/20 p-2">
                  {siteWcCategories.map((cat) => {
                    const selected = categoryIds.includes(cat.id)
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        disabled={creating}
                        onClick={() => handleToggleCategory(cat.id)}
                        className={cn(
                          'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer',
                          selected
                            ? 'border-primary bg-primary text-primary-foreground'
                            : 'border-border bg-card text-foreground hover:bg-muted',
                        )}
                      >
                        {selected && <Check className="h-3 w-3 shrink-0" />}
                        <span>{cat.name}</span>
                      </button>
                    )
                  })}
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="product-source-content" className="text-xs">
                Nội dung mô tả nguồn (từ hãng / nhập thủ công)
              </Label>
              <Textarea
                id="product-source-content"
                rows={4}
                value={sourceContent}
                disabled={creating}
                onChange={(event) => setSourceContent(event.target.value)}
                placeholder="Dán nội dung giới thiệu sản phẩm từ hãng, tính năng nổi bật, bảo hành, điểm khác biệt để AI viết lại chuẩn SEO..."
                className="text-xs"
              />
            </div>
          </section>

          {/* Bước 2 — Quét giá đối thủ Google Shopping & Định giá */}
          <section className="space-y-3 rounded-lg border border-border bg-card p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-foreground">
                Bước 2 · Quét giá đối thủ Google Shopping &amp; Định giá
              </h3>
              <Button
                type="button"
                variant="outline"
                size="sm"
                loading={scanningPrices}
                disabled={busy || !name.trim()}
                onClick={() => void handleScanPricesClick()}
                className="h-7 px-2.5 text-xs"
              >
                <Search className="h-3.5 w-3.5" />
                Quét giá Google Shopping
              </Button>
            </div>

            {competitorItems.length > 0 && (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted/40 px-3 py-2 text-xs">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span>
                      Thấp nhất:{' '}
                      <strong className="font-mono text-primary">
                        {formatVnd(competitorSummary.lowestValidPrice)}
                      </strong>
                    </span>
                    <span>·</span>
                    <span>
                      Cao nhất:{' '}
                      <strong className="font-mono">
                        {formatVnd(competitorSummary.highestValidPrice)}
                      </strong>
                    </span>
                    <span>·</span>
                    <span>
                      Đã chọn{' '}
                      <strong>
                        {competitorSummary.includedCount}/{competitorItems.length}
                      </strong>{' '}
                      shop
                    </span>
                  </div>
                  {scanMeta?.ownDomainExcluded && (
                    <Badge variant="secondary" className="text-[10px]">
                      Đã tự loại: {scanMeta.ownDomainExcluded}
                    </Badge>
                  )}
                </div>

                <div className="max-h-60 overflow-auto rounded-md border border-border">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-9 text-center">Chọn</TableHead>
                        <TableHead className="min-w-[100px]">Shop</TableHead>
                        <TableHead className="min-w-[160px]">Tên sản phẩm</TableHead>
                        <TableHead className="text-right">Giá</TableHead>
                        <TableHead className="min-w-[110px]">Trạng thái</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {competitorItems.map((item) => (
                        <TableRow
                          key={item.id}
                          className={cn(!item.included && 'opacity-60')}
                        >
                          <TableCell className="text-center">
                            <input
                              type="checkbox"
                              checked={item.included}
                              disabled={creating}
                              aria-label={`Chọn giá từ ${item.source}`}
                              onChange={() => handleToggleCompetitor(item.id)}
                              className="h-4 w-4 accent-primary cursor-pointer"
                            />
                          </TableCell>
                          <TableCell className="text-xs font-medium">{item.source}</TableCell>
                          <TableCell className="text-xs">
                            <div className="flex items-start gap-1">
                              <span className="line-clamp-2">{item.title}</span>
                              {item.link && (
                                <a
                                  href={item.link}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  title="Mở trang đối thủ"
                                  className="mt-0.5 shrink-0 text-muted-foreground hover:text-primary"
                                >
                                  <ExternalLink className="h-3 w-3" />
                                </a>
                              )}
                            </div>
                          </TableCell>
                          <TableCell className="whitespace-nowrap text-right font-mono text-xs font-medium">
                            {formatVnd(item.price)}
                          </TableCell>
                          <TableCell>
                            {item.excludedReason ? (
                              <Badge variant="warning" className="text-[10px]">
                                {item.excludedReason}
                              </Badge>
                            ) : item.included ? (
                              <Badge variant="success" className="text-[10px]">
                                Hợp lệ
                              </Badge>
                            ) : (
                              <Badge variant="secondary" className="text-[10px]">
                                Đã bỏ chọn
                              </Badge>
                            )}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="product-regular-price" className="text-xs">
                  Giá gốc / Niêm yết (VNĐ)
                </Label>
                <Input
                  id="product-regular-price"
                  inputMode="numeric"
                  value={regularPriceText}
                  disabled={creating}
                  onChange={(event) => {
                    setRegularPriceText(event.target.value)
                    if (formError) setFormError('')
                  }}
                  placeholder="VD: 19.990.000"
                  className="font-mono text-xs"
                />
                {parsedRegularPrice != null && (
                  <p className="font-mono text-[11px] text-muted-foreground">
                    {formatVnd(parsedRegularPrice)}
                  </p>
                )}
              </div>

              <div className="space-y-1">
                <Label htmlFor="product-sale-price" className="text-xs">
                  Giá bán / Khuyến mãi (VNĐ)
                </Label>
                <Input
                  id="product-sale-price"
                  inputMode="numeric"
                  value={salePriceText}
                  disabled={creating}
                  onChange={(event) => {
                    setSalePriceText(event.target.value)
                    if (formError) setFormError('')
                  }}
                  placeholder="VD: 16.490.000"
                  className="font-mono text-xs"
                />
                {parsedSalePrice != null && (
                  <p className="font-mono text-[11px] text-primary">
                    {formatVnd(parsedSalePrice)}
                  </p>
                )}
              </div>
            </div>

            {pricingError && (
              <p className="text-xs text-destructive">{pricingError}</p>
            )}
          </section>

          {/* Bước 3 — Thông số kỹ thuật */}
          <section className="space-y-2.5 rounded-lg border border-border bg-card p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-foreground">
                Bước 3 · Thông số kỹ thuật ({specs.length})
              </h3>
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={creating}
                  onClick={() => setPasteSpecsOpen((open) => !open)}
                  className="h-7 px-2 text-[11px]"
                >
                  <ClipboardPaste className="h-3 w-3" />
                  Dán danh sách nhanh
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={creating}
                  onClick={handleAddSpecRow}
                  className="h-7 px-2 text-[11px]"
                >
                  <Plus className="h-3 w-3" />
                  Thêm thông số
                </Button>
              </div>
            </div>

            {pasteSpecsOpen && (
              <div className="space-y-2 rounded-md border border-dashed border-border bg-muted/25 p-2.5">
                <Textarea
                  rows={3}
                  value={pasteSpecsText}
                  disabled={creating}
                  onChange={(event) => setPasteSpecsText(event.target.value)}
                  placeholder={'Mỗi dòng 1 thông số (dạng "Tên: Giá trị" hoặc copy từ bảng Excel):\nLực hút: 10.000 Pa\nDung lượng pin: 5.200 mAh'}
                  className="text-xs"
                />
                <div className="flex justify-end gap-1.5">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setPasteSpecsOpen(false)}
                    className="h-7 text-xs"
                  >
                    Đóng
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    disabled={!pasteSpecsText.trim()}
                    onClick={handleApplyPastedSpecs}
                    className="h-7 text-xs"
                  >
                    Thêm vào bảng
                  </Button>
                </div>
              </div>
            )}

            {specs.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                Chưa có thông số kỹ thuật. Bạn có thể lấy từ URL hãng, bấm "Thêm thông số" hoặc
                "Dán danh sách nhanh".
              </p>
            ) : (
              <div className="space-y-1.5">
                {specs.map((row) => (
                  <div key={row.id} className="flex items-center gap-1.5">
                    <Input
                      value={row.name}
                      disabled={creating}
                      onChange={(event) => handleUpdateSpecRow(row.id, 'name', event.target.value)}
                      placeholder="Tên thông số"
                      className="h-8 text-xs"
                    />
                    <Input
                      value={row.value}
                      disabled={creating}
                      onChange={(event) => handleUpdateSpecRow(row.id, 'value', event.target.value)}
                      placeholder="Giá trị"
                      className="h-8 text-xs"
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      disabled={creating}
                      aria-label="Xóa thông số"
                      onClick={() => handleRemoveSpecRow(row.id)}
                      className="shrink-0 text-muted-foreground hover:text-destructive"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Bước 4 — Hình ảnh sản phẩm SEO */}
          <section className="space-y-3 rounded-lg border border-border bg-card p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-foreground">
                  Bước 4 · Hình ảnh sản phẩm SEO
                </h3>
                <Badge variant="secondary" className="text-[10px]">
                  Đã chọn {selectedImageCount}/{images.length}
                </Badge>
              </div>
              <div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  onChange={(event) => void handleUploadImageFiles(event)}
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={creating}
                  onClick={() => fileInputRef.current?.click()}
                  className="h-7 px-2.5 text-[11px]"
                >
                  <Upload className="h-3 w-3" />
                  Tải ảnh từ máy (≤ 5MB)
                </Button>
              </div>
            </div>

            <div className="flex flex-col gap-2 sm:flex-row">
              <Input
                value={newImageUrl}
                disabled={creating}
                onChange={(event) => setNewImageUrl(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    handleAddImageUrl()
                  }
                }}
                placeholder="Dán URL hình ảnh (https://...)"
                className="h-8 flex-1 font-mono text-xs"
              />
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={creating || !newImageUrl.trim()}
                onClick={handleAddImageUrl}
                className="h-8 shrink-0 text-xs"
              >
                <Plus className="h-3.5 w-3.5" />
                Thêm ảnh URL
              </Button>
            </div>

            {images.length === 0 ? (
              <div className="flex items-center gap-2 rounded-md border border-dashed border-border bg-muted/20 px-3 py-3 text-xs text-muted-foreground">
                <ImageIcon className="h-4 w-4 shrink-0" />
                <span>
                  Chưa có ảnh sản phẩm. Lấy từ URL hãng, thêm URL ảnh hoặc tải trực tiếp từ máy.
                </span>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {images.map((img) => {
                  const isChosen = img.isFeatured || img.inGallery
                  return (
                    <div
                      key={img.id}
                      className={cn(
                        'flex flex-col gap-2 rounded-lg border p-2 transition-colors',
                        img.isFeatured
                          ? 'border-primary bg-primary/5'
                          : img.inGallery
                            ? 'border-primary/40 bg-card'
                            : 'border-border bg-muted/20 opacity-75',
                      )}
                    >
                      <div className="flex items-start gap-2.5">
                        <img
                          src={img.previewUrl}
                          alt={img.altText || 'Ảnh sản phẩm'}
                          className="h-16 w-16 shrink-0 rounded-md border border-border bg-background object-cover"
                          loading="lazy"
                        />
                        <div className="min-w-0 flex-1 space-y-1.5">
                          <div className="flex items-center justify-between gap-1">
                            <button
                              type="button"
                              disabled={creating}
                              onClick={() => handleSetFeaturedImage(img.id)}
                              className={cn(
                                'inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium transition-colors cursor-pointer',
                                img.isFeatured
                                  ? 'bg-primary text-primary-foreground'
                                  : 'bg-muted text-muted-foreground hover:text-foreground',
                              )}
                            >
                              <Star className="h-3 w-3" />
                              Ảnh đại diện
                            </button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-sm"
                              disabled={creating}
                              aria-label="Xóa ảnh"
                              onClick={() => handleRemoveImage(img.id)}
                              className="h-6 w-6 text-muted-foreground hover:text-destructive"
                            >
                              <Trash2 className="h-3 w-3" />
                            </Button>
                          </div>

                          <label className="inline-flex items-center gap-1.5 text-[11px] text-foreground cursor-pointer">
                            <input
                              type="checkbox"
                              checked={img.inGallery}
                              disabled={creating}
                              onChange={() => handleToggleGalleryImage(img.id)}
                              className="h-3.5 w-3.5 accent-primary cursor-pointer"
                            />
                            <span>Đưa vào Gallery</span>
                          </label>
                        </div>
                      </div>

                      {isChosen && (
                        <Input
                          value={img.altText}
                          disabled={creating}
                          onChange={(event) => handleUpdateImageAlt(img.id, event.target.value)}
                          placeholder="Thẻ ALT tiếng Việt chuẩn SEO..."
                          className="h-7 text-[11px]"
                        />
                      )}
                    </div>
                  )
                })}
              </div>
            )}

            <div className="flex items-center justify-between gap-3 rounded-md border border-border/70 bg-muted/25 px-3 py-2">
              <div className="space-y-0.5">
                <Label htmlFor="product-inline-images-switch" className="text-xs font-medium">
                  Tự động chèn ảnh vào giữa các mục H2 khi đăng
                </Label>
                <p className="text-[11px] text-muted-foreground">
                  Hệ thống sẽ tải ảnh lên WordPress Media và xen kẽ vào mô tả chi tiết chuẩn SEO.
                </p>
              </div>
              <Switch
                id="product-inline-images-switch"
                checked={insertInlineImages}
                disabled={creating}
                onCheckedChange={setInsertInlineImages}
              />
            </div>
          </section>

          {/* Bước 5 — Chọn AI Skills */}
          <SkillOverrideSelector
            taskType="WOOCOMMERCE_PRODUCT_WRITING"
            siteId={effectiveSiteId}
            value={skillOverride}
            onChange={setSkillOverride}
            skills={skills}
            disabled={creating}
            compact
          />

          {formError && (
            <p className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {formError}
            </p>
          )}

          <Button type="submit" className="w-full" loading={creating} disabled={!canSubmit}>
            <Sparkles className="h-4 w-4" />
            Tạo bản nháp &amp; AI viết lại chuẩn SEO
          </Button>
        </form>
      </CardContent>
    </Card>
  )
}
