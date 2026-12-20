import { BookOpen, RefreshCw } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Button, PageHeader } from '../../components/ui'
import { buttonVariants } from '../../components/ui/button-variants'
import { ProductCreatePanel } from './ProductCreatePanel'
import { ProductDraftList } from './ProductDraftList'
import { ProductPreviewPane } from './ProductPreviewPane'
import { ProductRegenerateDialog } from './ProductRegenerateDialog'
import { useProductsPage } from './useProductsPage'

export function ProductsPage() {
  const {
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
    isPolling,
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
  } = useProductsPage()

  const selectedSite = selectedDraft ? (siteMap.get(selectedDraft.siteId) ?? null) : null
  const selectedSiteCategories = selectedDraft
    ? (wcCategoriesBySite[selectedDraft.siteId] ?? [])
    : []

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Thương mại điện tử AI"
        title="Tạo sản phẩm WooCommerce"
        description="Lấy thông tin sản phẩm từ URL hãng, quét giá đối thủ Google Shopping, để AI viết lại nội dung chuẩn SEO Rank Math và đẩy trực tiếp lên WooCommerce."
        actions={
          <>
            <Link to="/skills" className={buttonVariants({ variant: 'outline', size: 'sm' })}>
              <BookOpen className="h-3.5 w-3.5" />
              Thư viện Skill
            </Link>
            <Button
              type="button"
              variant="outline"
              size="sm"
              loading={refreshing}
              onClick={() => void refreshAll()}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Làm mới
            </Button>
          </>
        }
      />

      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[440px_minmax(0,1fr)]">
        {/* Left column: Create panel + Draft list */}
        <div className="space-y-4">
          <ProductCreatePanel
            activeSites={activeSites}
            defaultSiteId={defaultSiteId}
            skills={skills}
            wcCategoriesBySite={wcCategoriesBySite}
            loadingWcCategoriesSiteId={loadingWcCategoriesSiteId}
            scraping={scraping}
            scanningPrices={scanningPrices}
            creating={creating}
            onLoadSiteCategories={loadSiteWcCategories}
            onScrapeUrl={handleScrapeUrl}
            onScanPrices={handleScanPrices}
            onCreateDraft={handleCreateDraft}
          />

          <ProductDraftList
            drafts={drafts}
            activeSites={activeSites}
            siteMap={siteMap}
            loading={loadingInitial}
            isPolling={isPolling}
            deleting={deleting}
            selectedDraftId={selectedDraftId}
            filterSiteId={filterSiteId}
            filterStatus={filterStatus}
            hasActiveFilters={hasActiveFilters}
            onSelectDraft={handleSelectDraft}
            onDeleteDraft={handleDeleteDraft}
            onFilterSiteChange={handleFilterSiteChange}
            onFilterStatusChange={handleFilterStatusChange}
            onResetFilters={resetFilters}
          />
        </div>

        {/* Right column: Product Preview, Rank Math Pre-Flight & WooCommerce Publish */}
        <div className="min-w-0">
          <ProductPreviewPane
            draft={selectedDraft}
            draftRevision={draftRevision}
            site={selectedSite}
            wcCategories={selectedSiteCategories}
            loading={loadingDetail || (loadingInitial && selectedDraftId !== null)}
            saving={saving}
            publishing={publishing}
            deleting={deleting}
            onSave={handleSaveDraft}
            onPublish={handlePublishDraft}
            onOpenRegenerate={() => setRegenerateDialogOpen(true)}
            onDelete={handleDeleteDraft}
            onDirtyChange={setEditorDirty}
          />
        </div>
      </div>

      <ProductRegenerateDialog
        open={regenerateDialogOpen}
        onOpenChange={setRegenerateDialogOpen}
        draft={selectedDraft}
        skills={skills}
        submitting={regenerating}
        onSubmit={handleRegenerateDraft}
      />
    </div>
  )
}
