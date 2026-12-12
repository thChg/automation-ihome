import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Code2,
  Cpu,
  ExternalLink,
  Eye,
  FileEdit,
  Globe,
  Image as ImageIcon,
  Layers,
  Loader2,
  Package,
  Plus,
  RefreshCw,
  Save,
  Send,
  Sparkles,
  Star,
  Store,
  Trash2,
  WifiOff,
  XCircle,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import type {
  ProductDraftDetail,
  ProductPublicationMode,
  ProductSpecItem,
  ProductStockStatus,
  PublishProductDraftInput,
  SeoSite,
  UpdateProductDraftInput,
  WooCommerceCategory,
} from '../../api'
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  ConfirmDialog,
  EmptyState,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
} from '../../components/ui'
import { cn, formatDateVi, formatNumber } from '../../lib/utils'
import {
  evaluateRankMathPreflight,
  sanitizePreviewHtml,
  WRITER_META_DESC_MAX,
  WRITER_META_DESC_MIN,
  WRITER_SEO_TITLE_MAX,
  WRITER_SEO_TITLE_MIN,
  type RankMathCheckItem,
} from '../writer/writer-helpers'
import { formatVnd, parseVndInput, validateProductPricing } from './product-helpers'
import {
  isProductDraftInProgress,
  PRODUCT_STATUS_META,
  PRODUCT_STOCK_STATUS_OPTIONS,
} from './useProductsPage'

export interface ProductPreviewPaneProps {
  draft: ProductDraftDetail | null
  draftRevision: number
  site: SeoSite | null
  wcCategories: WooCommerceCategory[]
  loading: boolean
  saving: boolean
  publishing: boolean
  deleting: boolean
  onSave: (
    draftId: number,
    payload: UpdateProductDraftInput,
    options?: { silentToast?: boolean },
  ) => Promise<ProductDraftDetail | null>
  onPublish: (
    draftId: number,
    input?: PublishProductDraftInput,
  ) => Promise<ProductDraftDetail | null>
  onOpenRegenerate: () => void
  onDelete: (draftId: number) => Promise<boolean>
  onDirtyChange: (dirty: boolean) => void
}

interface EditableSpecRow {
  id: string
  name: string
  value: string
}

function makeSpecRowId(index: number): string {
  return `spec-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 6)}`
}

function formatPriceForInput(amount: number | null | undefined): string {
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) return ''
  return Math.round(amount)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.')
}

function parseCommaKeywords(raw: string): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const part of raw.split(',')) {
    const trimmed = part.normalize('NFC').trim()
    if (!trimmed) continue
    const key = trimmed.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    result.push(trimmed)
  }
  return result
}

function serializeCommaKeywords(keywords: string[]): string {
  return keywords.join(', ')
}

function countRoughWords(html: string): number {
  const text = html
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!text) return 0
  return text.split(' ').length
}

function stripHtmlText(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .normalize('NFC')
    .trim()
}

function normalizeSpecsForCompare(specs: ProductSpecItem[]): string {
  return JSON.stringify(
    specs
      .map((item) => ({ name: item.name.trim(), value: item.value.trim() }))
      .filter((item) => item.name || item.value),
  )
}

function normalizeCategoryIdsForCompare(ids: number[]): string {
  return JSON.stringify([...ids].sort((a, b) => a - b))
}

interface ProductMetaStripProps {
  draft: ProductDraftDetail
  site: SeoSite | null
}

function ProductMetaStrip({ draft, site }: ProductMetaStripProps) {
  const siteLabel = draft.siteName || site?.name || `Site #${draft.siteId}`
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-xs">
      <Badge variant="outline" className="gap-1 text-[11px]">
        <Globe className="h-3 w-3" />
        {siteLabel}
      </Badge>

      {draft.appliedSkills.length === 0 ? (
        <Badge variant="secondary" className="gap-1 text-[11px]">
          <Sparkles className="h-3 w-3 opacity-75" />
          Luật mặc định hệ thống
        </Badge>
      ) : (
        draft.appliedSkills.map((skill) => (
          <Badge
            key={skill.id}
            variant={skill.scope === 'SITE' ? 'default' : 'secondary'}
            className="gap-1 text-[11px]"
          >
            {skill.scope === 'GLOBAL' ? (
              <Globe className="h-3 w-3 opacity-75" />
            ) : (
              <Layers className="h-3 w-3 opacity-75" />
            )}
            {skill.name}
          </Badge>
        ))
      )}

      {draft.tokenUsage && (
        <Badge
          variant="outline"
          className="gap-1 font-mono text-[11px]"
          title={`Prompt: ${formatNumber(draft.tokenUsage.promptTokens)} · Completion: ${formatNumber(draft.tokenUsage.completionTokens)}`}
        >
          <Cpu className="h-3 w-3" />
          {formatNumber(draft.tokenUsage.totalTokens)} token
        </Badge>
      )}
    </div>
  )
}

interface ProductPreviewEditorProps {
  draft: ProductDraftDetail
  site: SeoSite | null
  wcCategories: WooCommerceCategory[]
  saving: boolean
  publishing: boolean
  deleting: boolean
  onSave: ProductPreviewPaneProps['onSave']
  onPublish: ProductPreviewPaneProps['onPublish']
  onOpenRegenerate: () => void
  onRequestDelete: () => void
  onDirtyChange: (dirty: boolean) => void
}

function ProductPreviewEditor({
  draft,
  site,
  wcCategories,
  saving,
  publishing,
  deleting,
  onSave,
  onPublish,
  onOpenRegenerate,
  onRequestDelete,
  onDirtyChange,
}: ProductPreviewEditorProps) {
  const [name, setName] = useState(draft.name)
  const [sku, setSku] = useState(draft.sku)
  const [stockStatus, setStockStatus] = useState<ProductStockStatus>(draft.stockStatus)
  const [regularPriceText, setRegularPriceText] = useState(() =>
    formatPriceForInput(draft.regularPrice),
  )
  const [salePriceText, setSalePriceText] = useState(() => formatPriceForInput(draft.salePrice))
  const [categoryIds, setCategoryIds] = useState<number[]>(draft.categoryIds)

  const [focusKeyword, setFocusKeyword] = useState(draft.focusKeyword)
  const [seoTitle, setSeoTitle] = useState(draft.seoTitle)
  const [metaDescription, setMetaDescription] = useState(draft.metaDescription)
  const [slug, setSlug] = useState(draft.slug)
  const [secondaryKeywordsText, setSecondaryKeywordsText] = useState(() =>
    serializeCommaKeywords(draft.seoKeywords),
  )

  const [shortDescriptionHtml, setShortDescriptionHtml] = useState(draft.shortDescriptionHtml)
  const [shortDescTab, setShortDescTab] = useState<'preview' | 'html'>('preview')
  const [descriptionHtml, setDescriptionHtml] = useState(draft.descriptionHtml)
  const [descTab, setDescTab] = useState<'preview' | 'html'>('preview')

  const [specs, setSpecs] = useState<EditableSpecRow[]>(() =>
    draft.specs.map((item, idx) => ({
      id: `init-spec-${idx}`,
      name: item.name,
      value: item.value,
    })),
  )
  const [insertInlineImages, setInsertInlineImages] = useState(draft.insertInlineImages)

  const [publicationMode, setPublicationMode] = useState<ProductPublicationMode>(() =>
    draft.wcStatus === 'publish' ? 'PUBLISH' : 'DRAFT',
  )
  const [publishConfirmOpen, setPublishConfirmOpen] = useState(false)

  const parsedRegularPrice = useMemo(() => parseVndInput(regularPriceText), [regularPriceText])
  const parsedSalePrice = useMemo(() => parseVndInput(salePriceText), [salePriceText])

  const pricingError = useMemo(() => {
    if (regularPriceText.trim() && parsedRegularPrice === null) {
      return 'Giá gốc không hợp lệ. Vui lòng chỉ nhập số tiền VNĐ dương.'
    }
    if (salePriceText.trim() && parsedSalePrice === null) {
      return 'Giá ưu đãi không hợp lệ. Vui lòng chỉ nhập số tiền VNĐ dương.'
    }
    return validateProductPricing(parsedRegularPrice, parsedSalePrice)
  }, [parsedRegularPrice, parsedSalePrice, regularPriceText, salePriceText])

  const initialSecondaryText = useMemo(
    () => serializeCommaKeywords(draft.seoKeywords),
    [draft.seoKeywords],
  )
  const initialSpecsSignature = useMemo(
    () => normalizeSpecsForCompare(draft.specs),
    [draft.specs],
  )
  const currentSpecsSignature = useMemo(() => normalizeSpecsForCompare(specs), [specs])
  const initialCategorySignature = useMemo(
    () => normalizeCategoryIdsForCompare(draft.categoryIds),
    [draft.categoryIds],
  )
  const currentCategorySignature = useMemo(
    () => normalizeCategoryIdsForCompare(categoryIds),
    [categoryIds],
  )

  const isDirty = useMemo(() => {
    return (
      name !== draft.name ||
      sku !== draft.sku ||
      stockStatus !== draft.stockStatus ||
      parsedRegularPrice !== draft.regularPrice ||
      parsedSalePrice !== draft.salePrice ||
      currentCategorySignature !== initialCategorySignature ||
      focusKeyword !== draft.focusKeyword ||
      seoTitle !== draft.seoTitle ||
      metaDescription !== draft.metaDescription ||
      slug !== draft.slug ||
      secondaryKeywordsText !== initialSecondaryText ||
      shortDescriptionHtml !== draft.shortDescriptionHtml ||
      descriptionHtml !== draft.descriptionHtml ||
      currentSpecsSignature !== initialSpecsSignature ||
      insertInlineImages !== draft.insertInlineImages
    )
  }, [
    currentCategorySignature,
    currentSpecsSignature,
    descriptionHtml,
    draft.descriptionHtml,
    draft.focusKeyword,
    draft.insertInlineImages,
    draft.metaDescription,
    draft.name,
    draft.regularPrice,
    draft.salePrice,
    draft.seoTitle,
    draft.shortDescriptionHtml,
    draft.sku,
    draft.slug,
    draft.stockStatus,
    focusKeyword,
    initialCategorySignature,
    initialSecondaryText,
    initialSpecsSignature,
    insertInlineImages,
    metaDescription,
    name,
    parsedRegularPrice,
    parsedSalePrice,
    secondaryKeywordsText,
    seoTitle,
    shortDescriptionHtml,
    sku,
    slug,
    stockStatus,
  ])

  useEffect(() => {
    onDirtyChange(isDirty)
  }, [isDirty, onDirtyChange])

  const preflightChecks = useMemo<RankMathCheckItem[]>(() => {
    const base = evaluateRankMathPreflight({
      h1: name,
      seoTitle,
      metaDescription,
      focusKeyword,
      slug,
    })

    const plainDesc = stripHtmlText(descriptionHtml)
    const descWords = countRoughWords(descriptionHtml)
    const kwNormalized = focusKeyword.normalize('NFC').trim().toLowerCase()
    const descHasKeyword =
      kwNormalized.length > 0 && plainDesc.toLowerCase().includes(kwNormalized)
    const descHasH2 = /<h2\b/i.test(descriptionHtml)
    const descOk = descWords >= 300 && descHasKeyword && descHasH2
    const descDetail = !plainDesc
      ? 'Chưa có nội dung mô tả chi tiết'
      : !descHasKeyword
        ? `${formatNumber(descWords)} từ — Chưa chứa Focus Keyword trong nội dung`
        : !descHasH2
          ? `${formatNumber(descWords)} từ — Nên có ít nhất 1 thẻ tiêu đề H2`
          : descWords < 300
            ? `${formatNumber(descWords)} từ (nên từ 300 từ trở lên)`
            : `${formatNumber(descWords)} từ · Có H2 & Focus Keyword`

    return [
      ...base,
      {
        key: 'description_html',
        label: 'Mô tả chi tiết chuẩn SEO',
        ok: descOk,
        detail: descDetail,
      },
    ]
  }, [descriptionHtml, focusKeyword, metaDescription, name, seoTitle, slug])

  const passedCount = preflightChecks.filter((item) => item.ok).length
  const allChecksPassed = passedCount === preflightChecks.length

  const sanitizedShortDescHtml = useMemo(
    () => sanitizePreviewHtml(shortDescriptionHtml),
    [shortDescriptionHtml],
  )
  const sanitizedDescHtml = useMemo(
    () => sanitizePreviewHtml(descriptionHtml),
    [descriptionHtml],
  )
  const descWordCount = useMemo(() => countRoughWords(descriptionHtml), [descriptionHtml])

  const uploadedMediaByUrl = useMemo(() => {
    const map = new Map<string, number>()
    for (const media of draft.uploadedMedia) {
      if (media.originalUrl) map.set(media.originalUrl, media.mediaId)
      if (media.sourceUrl) map.set(media.sourceUrl, media.mediaId)
    }
    return map
  }, [draft.uploadedMedia])

  const statusMeta = PRODUCT_STATUS_META[draft.status]
  const wcConnected = site ? site.wcStatus === 'CONNECTED' : true
  const isBusy =
    saving ||
    publishing ||
    deleting ||
    draft.status === 'GENERATING' ||
    draft.status === 'PUBLISHING'
  const isAlreadyPublishedLive = draft.wcStatus === 'publish'
  const isRevertingLiveToDraft = isAlreadyPublishedLive && publicationMode === 'DRAFT'
  const hasValidationError = Boolean(pricingError) || !name.trim()

  function handleToggleCategory(catId: number) {
    setCategoryIds((current) =>
      current.includes(catId) ? current.filter((id) => id !== catId) : [...current, catId],
    )
  }

  function handleAddSpecRow() {
    setSpecs((current) => [...current, { id: makeSpecRowId(current.length), name: '', value: '' }])
  }

  function handleUpdateSpecRow(id: string, field: 'name' | 'value', nextValue: string) {
    setSpecs((current) =>
      current.map((row) => (row.id === id ? { ...row, [field]: nextValue } : row)),
    )
  }

  function handleRemoveSpecRow(id: string) {
    setSpecs((current) => current.filter((row) => row.id !== id))
  }

  function buildUpdatePayload(): UpdateProductDraftInput {
    const cleanedSpecs: ProductSpecItem[] = specs
      .map((row) => ({ name: row.name.trim(), value: row.value.trim() }))
      .filter((row) => row.name && row.value)

    return {
      name: name.trim(),
      sku: sku.trim(),
      stockStatus,
      regularPrice: parsedRegularPrice,
      salePrice: parsedSalePrice,
      categoryIds,
      focusKeyword: focusKeyword.trim(),
      seoTitle: seoTitle.trim(),
      metaDescription: metaDescription.trim(),
      slug: slug.trim(),
      seoKeywords: parseCommaKeywords(secondaryKeywordsText),
      shortDescriptionHtml,
      descriptionHtml,
      specs: cleanedSpecs,
      insertInlineImages,
    }
  }

  async function handleSaveClick() {
    if (hasValidationError) return
    await onSave(draft.id, buildUpdatePayload())
  }

  async function executePublish(mode: ProductPublicationMode) {
    if (hasValidationError) return
    if (isDirty) {
      const saved = await onSave(draft.id, buildUpdatePayload(), { silentToast: true })
      if (!saved) return
    }
    await onPublish(draft.id, { publicationMode: mode })
  }

  function handlePublishClick() {
    if (hasValidationError) return
    if (publicationMode === 'PUBLISH' || isRevertingLiveToDraft) {
      setPublishConfirmOpen(true)
      return
    }
    void executePublish('DRAFT')
  }

  const seoTitleLen = seoTitle.normalize('NFC').trim().length
  const metaDescLen = metaDescription.normalize('NFC').trim().length

  return (
    <Card className="overflow-hidden">
      {/* Header */}
      <CardHeader className="space-y-3 border-b border-border bg-muted/20 pb-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={statusMeta.badgeVariant}>{statusMeta.label}</Badge>
              {isDirty && (
                <Badge variant="warning" className="gap-1">
                  <FileEdit className="h-3 w-3" />
                  Có thay đổi chưa lưu
                </Badge>
              )}
              <span className="font-mono text-[11px] text-muted-foreground">
                #{draft.id} · Cập nhật {formatDateVi(draft.updatedAt, true)}
              </span>
            </div>
            <h2 className="text-base font-semibold leading-snug text-foreground">{draft.name}</h2>
          </div>
        </div>

        <ProductMetaStrip draft={draft} site={site} />

        {/* Failed error alert when editing a previously generated draft */}
        {draft.status === 'FAILED' && (
          <div
            role="alert"
            className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2.5 text-xs text-destructive"
          >
            <div className="flex items-start gap-2 min-w-0 flex-1">
              <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <div className="space-y-0.5">
                <p className="font-semibold">Thao tác trước đó gặp lỗi</p>
                <p className="leading-relaxed">
                  {draft.errorMessage || 'Đã xảy ra lỗi không xác định. Bạn có thể chỉnh sửa rồi thử lại.'}
                </p>
              </div>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isBusy}
              onClick={onOpenRegenerate}
              className="shrink-0"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Viết lại với AI
            </Button>
          </div>
        )}

        {/* Warnings banner from AI / scrape / publish */}
        {draft.warnings.length > 0 && (
          <div className="flex items-start gap-2 rounded-lg border border-amber-300/70 bg-amber-50/70 px-3 py-2 text-xs text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/35 dark:text-amber-200">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
            <div className="space-y-0.5">
              <p className="font-semibold">Lưu ý từ hệ thống ({draft.warnings.length})</p>
              <ul className="list-disc pl-4 space-y-0.5">
                {draft.warnings.map((warning, idx) => (
                  <li key={idx}>{warning}</li>
                ))}
              </ul>
            </div>
          </div>
        )}

        {/* WooCommerce Published Banner */}
        {(draft.status === 'PUBLISHED' || draft.wcProductId != null || draft.wcProductUrl) && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50/80 px-3 py-2 text-xs text-emerald-800 dark:border-emerald-900/70 dark:bg-emerald-950/40 dark:text-emerald-200">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <span className="font-medium">
                {draft.wcStatus === 'publish'
                  ? 'Sản phẩm đang công khai trên WooCommerce'
                  : 'Sản phẩm đã lưu dưới dạng Nháp trên WooCommerce'}
              </span>
              {draft.wcProductId != null && (
                <Badge variant="outline" className="gap-1 font-mono text-[10px]">
                  <Store className="h-2.5 w-2.5" />
                  WC #{draft.wcProductId}
                </Badge>
              )}
              {draft.wcStatus && (
                <Badge
                  variant={draft.wcStatus === 'publish' ? 'success' : 'secondary'}
                  className="text-[10px]"
                >
                  {draft.wcStatus === 'publish' ? 'Công khai' : 'Bản nháp'}
                </Badge>
              )}
            </div>
            {draft.wcProductUrl && (
              <a
                href={draft.wcProductUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex shrink-0 items-center gap-1 font-semibold underline underline-offset-2 hover:opacity-80"
              >
                Mở trên WooCommerce
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            )}
          </div>
        )}
      </CardHeader>

      <CardContent className="space-y-6 pt-5">
        {/* Live Rank Math Pre-Flight Bar */}
        <section
          aria-label="Kiểm tra chuẩn Rank Math"
          className={cn(
            'space-y-2.5 rounded-lg border p-3.5',
            allChecksPassed
              ? 'border-emerald-200 bg-emerald-50/50 dark:border-emerald-900/60 dark:bg-emerald-950/25'
              : 'border-amber-200 bg-amber-50/50 dark:border-amber-900/60 dark:bg-amber-950/25',
          )}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {allChecksPassed ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400" />
              )}
              <span className="text-xs font-semibold text-foreground">
                Kiểm tra chuẩn Rank Math trực tiếp
              </span>
            </div>
            <Badge variant={allChecksPassed ? 'success' : 'warning'}>
              {passedCount}/{preflightChecks.length} tiêu chí đạt chuẩn
            </Badge>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {preflightChecks.map((item) => (
              <div
                key={item.key}
                className="flex items-start gap-2 rounded-md border border-border/70 bg-card/85 px-2.5 py-2 text-xs"
              >
                {item.ok ? (
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                ) : (
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                )}
                <div className="min-w-0">
                  <p className="font-medium leading-tight text-foreground">{item.label}</p>
                  <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">
                    {item.detail}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Product Info & Pricing */}
        <section className="space-y-3" aria-label="Thông tin sản phẩm và giá bán">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Thông tin sản phẩm &amp; Giá bán
          </h3>

          <div className="space-y-1.5">
            <Label htmlFor="preview-product-name" className="text-xs font-medium">
              Tên sản phẩm (H1 / WooCommerce Title) <span className="text-destructive">*</span>
            </Label>
            <Input
              id="preview-product-name"
              value={name}
              disabled={isBusy}
              onChange={(event) => setName(event.target.value)}
              placeholder="Tên sản phẩm hiển thị trên trang bán hàng"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-1.5">
              <Label htmlFor="preview-product-sku" className="text-xs font-medium">
                Mã SKU
              </Label>
              <Input
                id="preview-product-sku"
                value={sku}
                disabled={isBusy}
                onChange={(event) => setSku(event.target.value)}
                placeholder="VD: RR-QREVO-MAXV"
                className="font-mono text-xs"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="preview-stock-status" className="text-xs font-medium">
                Tình trạng kho
              </Label>
              <Select
                value={stockStatus}
                onValueChange={(next) => setStockStatus(next as ProductStockStatus)}
                disabled={isBusy}
              >
                <SelectTrigger id="preview-stock-status" className="h-9 text-xs">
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

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-1">
                <Label htmlFor="preview-regular-price" className="text-xs font-medium">
                  Giá gốc (VNĐ)
                </Label>
                {parsedRegularPrice != null && (
                  <span className="font-mono text-[10px] text-muted-foreground">
                    {formatVnd(parsedRegularPrice)}
                  </span>
                )}
              </div>
              <Input
                id="preview-regular-price"
                value={regularPriceText}
                disabled={isBusy}
                onChange={(event) => setRegularPriceText(event.target.value)}
                placeholder="VD: 15.990.000"
                className="font-mono text-xs"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-1">
                <Label htmlFor="preview-sale-price" className="text-xs font-medium">
                  Giá ưu đãi (VNĐ)
                </Label>
                {parsedSalePrice != null && (
                  <span className="font-mono text-[10px] text-primary">
                    {formatVnd(parsedSalePrice)}
                  </span>
                )}
              </div>
              <Input
                id="preview-sale-price"
                value={salePriceText}
                disabled={isBusy}
                onChange={(event) => setSalePriceText(event.target.value)}
                placeholder="VD: 13.490.000"
                className="font-mono text-xs"
              />
            </div>
          </div>

          {pricingError && (
            <p className="flex items-center gap-1.5 text-xs font-medium text-destructive">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              {pricingError}
            </p>
          )}

          {/* WooCommerce Categories */}
          {wcCategories.length > 0 && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label className="text-xs font-medium">Danh mục WooCommerce</Label>
                {categoryIds.length > 0 && (
                  <span className="text-[11px] font-medium text-primary">
                    Đã chọn {categoryIds.length} danh mục
                  </span>
                )}
              </div>
              <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto rounded-lg border border-border bg-muted/20 p-2">
                {wcCategories.map((cat) => {
                  const selected = categoryIds.includes(cat.id)
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleToggleCategory(cat.id)}
                      className={cn(
                        'inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-60',
                        selected
                          ? 'border-primary bg-primary/15 text-primary'
                          : 'border-border bg-card text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {selected && <Check className="h-3 w-3" />}
                      {cat.name}
                    </button>
                  )
                })}
              </div>
            </div>
          )}
        </section>

        {/* Editable SEO Metadata Fields */}
        <section className="space-y-3" aria-label="Thông tin SEO Rank Math">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Cấu hình SEO Rank Math
          </h3>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="preview-focus-keyword" className="text-xs font-medium">
                Focus Keyword chính
              </Label>
              <Input
                id="preview-focus-keyword"
                value={focusKeyword}
                disabled={isBusy}
                onChange={(event) => setFocusKeyword(event.target.value)}
                placeholder="Từ khóa trọng tâm Rank Math"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="preview-slug" className="text-xs font-medium">
                URL Slug (evergreen)
              </Label>
              <Input
                id="preview-slug"
                value={slug}
                disabled={isBusy}
                onChange={(event) => setSlug(event.target.value)}
                placeholder="vi-du-ten-san-pham"
                className="font-mono text-xs"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="preview-seo-title" className="text-xs font-medium">
                  SEO Title (Rank Math)
                </Label>
                <span
                  className={cn(
                    'font-mono text-[11px]',
                    seoTitleLen >= WRITER_SEO_TITLE_MIN &&
                      seoTitleLen <= WRITER_SEO_TITLE_MAX &&
                      !seoTitle.includes('&')
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-amber-600 dark:text-amber-400',
                  )}
                >
                  {seoTitleLen}/{WRITER_SEO_TITLE_MIN}–{WRITER_SEO_TITLE_MAX}
                </span>
              </div>
              <Input
                id="preview-seo-title"
                value={seoTitle}
                disabled={isBusy}
                onChange={(event) => setSeoTitle(event.target.value)}
                placeholder="Tiêu đề SEO hiển thị trên Google (45–60 ký tự)"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="preview-secondary-keywords" className="text-xs font-medium">
                  Từ khóa phụ
                </Label>
                <span className="text-[11px] text-muted-foreground">Phân cách bằng dấu phẩy</span>
              </div>
              <Input
                id="preview-secondary-keywords"
                value={secondaryKeywordsText}
                disabled={isBusy}
                onChange={(event) => setSecondaryKeywordsText(event.target.value)}
                placeholder="từ khóa phụ 1, từ khóa phụ 2"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="preview-meta-desc" className="text-xs font-medium">
                Meta Description
              </Label>
              <span
                className={cn(
                  'font-mono text-[11px]',
                  metaDescLen >= WRITER_META_DESC_MIN &&
                    metaDescLen <= WRITER_META_DESC_MAX &&
                    !metaDescription.includes('&')
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-amber-600 dark:text-amber-400',
                )}
              >
                {metaDescLen}/{WRITER_META_DESC_MIN}–{WRITER_META_DESC_MAX}
              </span>
            </div>
            <Textarea
              id="preview-meta-desc"
              rows={2}
              value={metaDescription}
              disabled={isBusy}
              onChange={(event) => setMetaDescription(event.target.value)}
              placeholder="Mô tả ngắn hấp dẫn 130–155 ký tự, không chứa ký tự &"
            />
          </div>
        </section>

        {/* Short Description */}
        <section className="space-y-2" aria-label="Mô tả ngắn sản phẩm">
          <Tabs
            value={shortDescTab}
            onValueChange={(next) => setShortDescTab(next as 'preview' | 'html')}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Mô tả ngắn (Short Description)
              </Label>
              <TabsList>
                <TabsTrigger value="preview" className="gap-1.5 text-xs">
                  <Eye className="h-3.5 w-3.5" />
                  Xem trước
                </TabsTrigger>
                <TabsTrigger value="html" className="gap-1.5 text-xs">
                  <Code2 className="h-3.5 w-3.5" />
                  Chỉnh sửa HTML
                </TabsTrigger>
              </TabsList>
            </div>

            <TabsContent value="preview" className="mt-2">
              <div className="rounded-lg border border-border bg-background/60 p-4">
                {sanitizedShortDescHtml.trim() ? (
                  <div
                    className={cn(
                      'text-sm leading-relaxed text-foreground/95',
                      '[&_p]:my-1.5',
                      '[&_ul]:my-2 [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:space-y-1',
                      '[&_ol]:my-2 [&_ol]:list-decimal [&_ol]:pl-5 [&_ol]:space-y-1',
                      '[&_li]:leading-relaxed',
                      '[&_strong]:font-semibold',
                    )}
                    dangerouslySetInnerHTML={{ __html: sanitizedShortDescHtml }}
                  />
                ) : (
                  <p className="text-xs text-muted-foreground">Chưa có mô tả ngắn.</p>
                )}
              </div>
            </TabsContent>

            <TabsContent value="html" className="mt-2">
              <Textarea
                value={shortDescriptionHtml}
                disabled={isBusy}
                onChange={(event) => setShortDescriptionHtml(event.target.value)}
                rows={5}
                aria-label="HTML mô tả ngắn sản phẩm"
                className="font-mono text-xs leading-relaxed"
                placeholder="<ul><li>Điểm nổi bật 1</li><li>Điểm nổi bật 2</li></ul>"
              />
            </TabsContent>
          </Tabs>
        </section>

        {/* Full Description Tabs */}
        <section className="space-y-2" aria-label="Mô tả chi tiết sản phẩm">
          <Tabs
            value={descTab}
            onValueChange={(next) => setDescTab(next as 'preview' | 'html')}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <Label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Mô tả chi tiết sản phẩm
                </Label>
                <span className="font-mono text-[11px] text-muted-foreground">
                  ~{formatNumber(descWordCount)} từ · {formatNumber(descriptionHtml.length)} ký tự
                  HTML
                </span>
              </div>
              <TabsList>
                <TabsTrigger value="preview" className="gap-1.5 text-xs">
                  <Eye className="h-3.5 w-3.5" />
                  Xem trước
                </TabsTrigger>
                <TabsTrigger value="html" className="gap-1.5 text-xs">
                  <Code2 className="h-3.5 w-3.5" />
                  Chỉnh sửa HTML
                </TabsTrigger>
              </TabsList>
            </div>

            <TabsContent value="preview" className="mt-2">
              <div className="rounded-lg border border-border bg-background/60 p-5 sm:p-6">
                {name.trim() && (
                  <h1 className="mb-4 border-b border-border pb-3 text-xl font-bold leading-tight text-foreground sm:text-2xl">
                    {name.trim()}
                  </h1>
                )}

                {sanitizedDescHtml.trim() ? (
                  <article
                    className={cn(
                      'text-sm leading-relaxed text-foreground/95',
                      '[&_h2]:mt-6 [&_h2]:mb-2.5 [&_h2]:text-lg [&_h2]:font-bold [&_h2]:text-foreground',
                      '[&_h3]:mt-4 [&_h3]:mb-2 [&_h3]:text-base [&_h3]:font-semibold [&_h3]:text-foreground',
                      '[&_h4]:mt-3 [&_h4]:mb-1.5 [&_h4]:text-sm [&_h4]:font-semibold [&_h4]:text-foreground',
                      '[&_p]:my-2.5',
                      '[&_ul]:my-3 [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:space-y-1',
                      '[&_ol]:my-3 [&_ol]:list-decimal [&_ol]:pl-5 [&_ol]:space-y-1',
                      '[&_li]:leading-relaxed',
                      '[&_a]:text-primary [&_a]:underline [&_a]:underline-offset-2 hover:[&_a]:opacity-80',
                      '[&_blockquote]:my-3 [&_blockquote]:border-l-2 [&_blockquote]:border-primary/60 [&_blockquote]:bg-muted/40 [&_blockquote]:px-3.5 [&_blockquote]:py-2 [&_blockquote]:italic [&_blockquote]:text-muted-foreground',
                      '[&_table]:my-4 [&_table]:w-full [&_table]:border-collapse [&_table]:text-xs [&_table]:overflow-x-auto',
                      '[&_th]:border [&_th]:border-border [&_th]:bg-muted/60 [&_th]:px-3 [&_th]:py-2 [&_th]:text-left [&_th]:font-semibold',
                      '[&_td]:border [&_td]:border-border [&_td]:px-3 [&_td]:py-2 [&_td]:align-top',
                      '[&_hr]:my-4 [&_hr]:border-border',
                      '[&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-xs',
                      '[&_pre]:my-3 [&_pre]:overflow-x-auto [&_pre]:rounded-md [&_pre]:bg-muted [&_pre]:p-3 [&_pre]:font-mono [&_pre]:text-xs',
                    )}
                    dangerouslySetInnerHTML={{ __html: sanitizedDescHtml }}
                  />
                ) : (
                  <p className="text-sm text-muted-foreground">
                    Chưa có nội dung mô tả chi tiết để xem trước.
                  </p>
                )}
              </div>
            </TabsContent>

            <TabsContent value="html" className="mt-2">
              <Textarea
                value={descriptionHtml}
                disabled={isBusy}
                onChange={(event) => setDescriptionHtml(event.target.value)}
                rows={18}
                aria-label="Nội dung HTML mô tả chi tiết sản phẩm"
                className="min-h-[380px] font-mono text-xs leading-relaxed"
                placeholder="<h2>Tổng quan sản phẩm</h2><p>Nội dung mô tả chi tiết...</p>"
              />
            </TabsContent>
          </Tabs>
        </section>

        {/* Editable Technical Specs */}
        <section className="space-y-2.5" aria-label="Thông số kỹ thuật">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Thông số kỹ thuật ({specs.length})
            </h3>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isBusy}
              onClick={handleAddSpecRow}
              className="h-7 px-2 text-xs"
            >
              <Plus className="h-3 w-3" />
              Thêm thông số
            </Button>
          </div>

          {specs.length === 0 ? (
            <p className="rounded-lg border border-dashed border-border bg-muted/20 px-3 py-2.5 text-xs text-muted-foreground">
              Chưa có thông số kỹ thuật. Nhấn &ldquo;Thêm thông số&rdquo; để bổ sung bảng thông số
              cho sản phẩm.
            </p>
          ) : (
            <div className="space-y-2 rounded-lg border border-border bg-muted/15 p-3">
              {specs.map((row, index) => (
                <div key={row.id} className="grid grid-cols-[1fr_1.4fr_auto] items-center gap-2">
                  <Input
                    value={row.name}
                    disabled={isBusy}
                    onChange={(event) => handleUpdateSpecRow(row.id, 'name', event.target.value)}
                    placeholder="Tên thông số (VD: Lực hút)"
                    aria-label={`Tên thông số ${index + 1}`}
                    className="h-8 text-xs"
                  />
                  <Input
                    value={row.value}
                    disabled={isBusy}
                    onChange={(event) => handleUpdateSpecRow(row.id, 'value', event.target.value)}
                    placeholder="Giá trị (VD: 10.000 Pa)"
                    aria-label={`Giá trị thông số ${index + 1}`}
                    className="h-8 text-xs"
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    disabled={isBusy}
                    aria-label={`Xóa thông số ${index + 1}`}
                    onClick={() => handleRemoveSpecRow(row.id)}
                    className="text-muted-foreground hover:text-destructive"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Selected Images Summary & Inline Images Switch */}
        <section className="space-y-3" aria-label="Hình ảnh sản phẩm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              <ImageIcon className="h-3.5 w-3.5" />
              Hình ảnh sản phẩm ({draft.selectedImages.length})
            </h3>
            <label className="inline-flex items-center gap-2 text-xs text-foreground cursor-pointer">
              <Switch
                checked={insertInlineImages}
                disabled={isBusy}
                onCheckedChange={setInsertInlineImages}
              />
              <span>Tự động chèn ảnh vào giữa các mục H2 khi đăng</span>
            </label>
          </div>

          {draft.selectedImages.length === 0 ? (
            <p className="rounded-lg border border-dashed border-border bg-muted/20 px-3 py-2.5 text-xs text-muted-foreground">
              Bản nháp chưa có ảnh đính kèm.
            </p>
          ) : (
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4">
              {draft.selectedImages.map((img, idx) => {
                const previewSrc = img.wpMediaUrl || img.base64Data || img.sourceUrl || ''
                const wpMediaId =
                  img.wpMediaId ??
                  (img.sourceUrl ? uploadedMediaByUrl.get(img.sourceUrl) : undefined)
                const isFeatured =
                  Boolean(img.isFeatured) ||
                  (draft.featuredImage?.sourceUrl != null &&
                    img.sourceUrl === draft.featuredImage.sourceUrl)

                return (
                  <div
                    key={img.id || `${img.sourceUrl || 'img'}-${idx}`}
                    className="overflow-hidden rounded-lg border border-border bg-card"
                  >
                    <div className="relative aspect-square bg-muted/40">
                      {previewSrc ? (
                        <img
                          src={previewSrc}
                          alt={img.altText || draft.name}
                          className="h-full w-full object-cover"
                          loading="lazy"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-muted-foreground">
                          <ImageIcon className="h-6 w-6" />
                        </div>
                      )}
                      <div className="absolute top-1.5 left-1.5 flex flex-wrap gap-1">
                        {isFeatured && (
                          <Badge variant="default" className="gap-0.5 px-1.5 py-0 text-[10px]">
                            <Star className="h-2.5 w-2.5 fill-current" />
                            Ảnh đại diện
                          </Badge>
                        )}
                        {wpMediaId != null && (
                          <Badge variant="success" className="px-1.5 py-0 text-[10px]">
                            WP #{wpMediaId}
                          </Badge>
                        )}
                      </div>
                    </div>
                    {img.altText && (
                      <p
                        className="truncate border-t border-border px-2 py-1 text-[10px] text-muted-foreground"
                        title={img.altText}
                      >
                        {img.altText}
                      </p>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </section>

        {/* WooCommerce disconnected warning */}
        {!wcConnected && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs text-amber-800 dark:border-amber-900/70 dark:bg-amber-950/35 dark:text-amber-300">
            <span className="inline-flex items-center gap-1.5">
              <WifiOff className="h-3.5 w-3.5 shrink-0" />
              Website này chưa kết nối WooCommerce API nên tạm thời chưa thể đẩy sản phẩm trực tiếp.
            </span>
            <Link to="/configuration" className="font-semibold underline underline-offset-2">
              Cấu hình tại Tích hợp
            </Link>
          </div>
        )}

        {/* Warning when switching an already-published WooCommerce product back to DRAFT */}
        {isRevertingLiveToDraft && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50/85 px-3 py-2 text-xs text-amber-900 dark:border-amber-800/80 dark:bg-amber-950/45 dark:text-amber-200"
          >
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
            <span>
              Cảnh báo: Sản phẩm này đang công khai trên WooCommerce. Lưu ở chế độ Nháp sẽ gỡ sản
              phẩm khỏi trang bán hàng.
            </span>
          </div>
        )}

        {/* Footer Action Bar */}
        <div className="flex flex-col gap-3 border-t border-border pt-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={isBusy}
              onClick={onRequestDelete}
              className="text-destructive hover:bg-destructive/10 hover:text-destructive"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Xóa
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isBusy}
              onClick={onOpenRegenerate}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Viết lại với AI
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              loading={saving}
              disabled={!isDirty || isBusy || hasValidationError}
              onClick={() => void handleSaveClick()}
            >
              <Save className="h-3.5 w-3.5" />
              Lưu thay đổi
            </Button>

            <div className="flex flex-wrap items-center gap-2">
              <Select
                value={publicationMode}
                onValueChange={(next) => setPublicationMode(next as ProductPublicationMode)}
                disabled={isBusy || !wcConnected}
              >
                <SelectTrigger
                  className="h-9 w-[210px] text-xs"
                  aria-label="Chế độ đẩy WooCommerce"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="DRAFT">Lưu nháp WooCommerce</SelectItem>
                  <SelectItem value="PUBLISH">Đăng công khai ngay</SelectItem>
                </SelectContent>
              </Select>

              <Button
                type="button"
                size="sm"
                loading={publishing}
                disabled={isBusy || !wcConnected || hasValidationError}
                onClick={handlePublishClick}
              >
                <Send className="h-3.5 w-3.5" />
                {draft.wcProductId != null ? 'Cập nhật WooCommerce' : 'Đẩy lên WooCommerce'}
              </Button>
            </div>
          </div>
        </div>
      </CardContent>

      {/* ConfirmDialog for PUBLISH mode or reverting live product to DRAFT */}
      <ConfirmDialog
        open={publishConfirmOpen}
        onOpenChange={setPublishConfirmOpen}
        title={
          isRevertingLiveToDraft
            ? 'Xác nhận chuyển sản phẩm đang công khai về Nháp?'
            : isAlreadyPublishedLive
              ? 'Xác nhận cập nhật sản phẩm đang công khai trên WooCommerce?'
              : 'Xác nhận đăng sản phẩm công khai lên WooCommerce?'
        }
        description={
          isRevertingLiveToDraft
            ? `Sản phẩm "${name.trim() || draft.name}"${draft.wcProductId ? ` (WC #${draft.wcProductId})` : ''} đang hiển thị công khai trên ${site?.name || draft.siteName || 'WooCommerce'}. Lưu ở chế độ Nháp sẽ gỡ sản phẩm khỏi trang bán hàng${isDirty ? ' (các chỉnh sửa chưa lưu sẽ được tự động lưu trước khi cập nhật)' : ''}.`
            : isAlreadyPublishedLive
              ? `Sản phẩm "${name.trim() || draft.name}"${draft.wcProductId ? ` (WC #${draft.wcProductId})` : ''} hiện đang hiển thị công khai trên ${site?.name || draft.siteName || 'WooCommerce'}. Thay đổi sẽ được cập nhật trực tiếp ở chế độ Công khai${isDirty ? ' (các chỉnh sửa chưa lưu sẽ được tự động lưu trước khi cập nhật)' : ''}.`
              : `Sản phẩm "${name.trim() || draft.name}" sẽ được đăng công khai ngay lên gian hàng ${site?.name || draft.siteName || 'WooCommerce'}${isDirty ? ' (các chỉnh sửa chưa lưu sẽ được tự động lưu trước khi đăng)' : ''}.`
        }
        confirmLabel={
          isRevertingLiveToDraft
            ? 'Chuyển về Nháp'
            : isAlreadyPublishedLive
              ? 'Cập nhật công khai'
              : 'Đăng công khai ngay'
        }
        variant={isRevertingLiveToDraft ? 'destructive' : 'default'}
        loading={publishing || saving}
        onConfirm={async () => {
          await executePublish(publicationMode)
          setPublishConfirmOpen(false)
        }}
      />
    </Card>
  )
}

export function ProductPreviewPane({
  draft,
  draftRevision,
  site,
  wcCategories,
  loading,
  saving,
  publishing,
  deleting,
  onSave,
  onPublish,
  onOpenRegenerate,
  onDelete,
  onDirtyChange,
}: ProductPreviewPaneProps) {
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false)

  if (loading && !draft) {
    return (
      <Card>
        <CardContent className="space-y-4 pt-6">
          <Skeleton className="h-7 w-2/3" />
          <Skeleton className="h-24 w-full" />
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
          <Skeleton className="h-64 w-full" />
        </CardContent>
      </Card>
    )
  }

  if (!draft) {
    return (
      <Card>
        <CardContent className="py-12">
          <EmptyState
            icon={<Package className="h-6 w-6" />}
            title="Chọn một bản nháp sản phẩm để xem trước & đẩy lên WooCommerce"
            description="Lấy dữ liệu từ URL hãng hoặc nhập thông tin sản phẩm ở cột bên trái để AI viết lại chuẩn SEO, hoặc chọn bản nháp sẵn có để chỉnh sửa và đăng bán."
          />
        </CardContent>
      </Card>
    )
  }

  const statusMeta = PRODUCT_STATUS_META[draft.status]
  const deleteDisabled =
    deleting || draft.status === 'GENERATING' || draft.status === 'PUBLISHING'
  const showDedicatedFailedCard =
    draft.status === 'FAILED' && !draft.descriptionHtml.trim() && !draft.shortDescriptionHtml.trim()

  return (
    <>
      {isProductDraftInProgress(draft.status) ? (
        <Card>
          <CardHeader className="space-y-3 border-b border-border bg-muted/20 pb-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Badge variant={statusMeta.badgeVariant} className="gap-1">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  {statusMeta.label}
                </Badge>
                <span className="font-mono text-[11px] text-muted-foreground">#{draft.id}</span>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={deleteDisabled}
                onClick={() => setDeleteConfirmOpen(true)}
                className="text-destructive hover:bg-destructive/10 hover:text-destructive"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Xóa
              </Button>
            </div>
            <h2 className="text-base font-semibold text-foreground">{draft.name}</h2>
            <ProductMetaStrip draft={draft} site={site} />
          </CardHeader>

          <CardContent className="flex flex-col items-center justify-center gap-3 py-16 text-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-primary/15 text-primary">
              <Loader2 className="h-6 w-6 animate-spin" />
            </span>
            <div className="max-w-md space-y-1">
              <p className="text-sm font-semibold text-foreground">
                {draft.status === 'PUBLISHING'
                  ? 'Đang tải ảnh & đăng lên WooCommerce...'
                  : draft.status === 'QUEUED'
                    ? 'Bản nháp đang chờ trong hàng đợi AI...'
                    : 'AI đang viết lại nội dung sản phẩm chuẩn SEO...'}
              </p>
              <p className="text-xs text-muted-foreground">
                {draft.status === 'PUBLISHING'
                  ? 'Hệ thống đang tải hình ảnh lên WordPress Media và đồng bộ thông tin sản phẩm với WooCommerce. Trang sẽ tự cập nhật mỗi 3 giây.'
                  : 'Quá trình thường mất 20–60 giây. Trang sẽ tự động cập nhật mỗi 3 giây ngay khi nội dung sản phẩm sẵn sàng.'}
              </p>
            </div>
          </CardContent>
        </Card>
      ) : showDedicatedFailedCard ? (
        <Card>
          <CardHeader className="space-y-3 border-b border-border bg-muted/20 pb-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Badge variant="destructive" className="gap-1">
                  <XCircle className="h-3 w-3" />
                  Thất bại
                </Badge>
                <span className="font-mono text-[11px] text-muted-foreground">#{draft.id}</span>
              </div>
            </div>
            <h2 className="text-base font-semibold text-foreground">{draft.name}</h2>
            <ProductMetaStrip draft={draft} site={site} />
          </CardHeader>

          <CardContent className="space-y-4 pt-5">
            <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive">
              <p className="font-semibold">Không thể tạo nội dung sản phẩm</p>
              <p className="mt-1 text-xs leading-relaxed">
                {draft.errorMessage || 'Đã xảy ra lỗi không xác định khi gọi AI.'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" size="sm" onClick={onOpenRegenerate}>
                <RefreshCw className="h-3.5 w-3.5" />
                Viết lại với AI
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={deleting}
                onClick={() => setDeleteConfirmOpen(true)}
                className="text-destructive hover:text-destructive"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Xóa bản nháp
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : (
        <ProductPreviewEditor
          key={`${draft.id}-${draftRevision}`}
          draft={draft}
          site={site}
          wcCategories={wcCategories}
          saving={saving}
          publishing={publishing}
          deleting={deleting}
          onSave={onSave}
          onPublish={onPublish}
          onOpenRegenerate={onOpenRegenerate}
          onRequestDelete={() => setDeleteConfirmOpen(true)}
          onDirtyChange={onDirtyChange}
        />
      )}

      {/* ConfirmDialog for deleting draft */}
      <ConfirmDialog
        open={deleteConfirmOpen}
        onOpenChange={setDeleteConfirmOpen}
        title="Xác nhận xóa bản nháp sản phẩm?"
        description={`Bản nháp "${draft.name}" sẽ bị xóa khỏi hệ thống.${draft.wcProductId ? ' Sản phẩm đã đăng trên WooCommerce sẽ không bị xóa.' : ''}`}
        confirmLabel="Xóa bản nháp"
        variant="destructive"
        loading={deleting}
        onConfirm={async () => {
          const ok = await onDelete(draft.id)
          if (ok) {
            setDeleteConfirmOpen(false)
          }
        }}
      />
    </>
  )
}
