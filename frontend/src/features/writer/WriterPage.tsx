import { BookOpen, Plus, RefreshCw } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Button,
  PageHeader,
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '../../components/ui'
import { buttonVariants } from '../../components/ui/button-variants'
import { useWriterPage } from './useWriterPage'
import { WriterCreateCard } from './WriterCreateCard'
import { WriterDraftList } from './WriterDraftList'
import { WriterPreviewPane } from './WriterPreviewPane'
import { WriterRegenerateDialog } from './WriterRegenerateDialog'

export function WriterPage() {
  const [createSheetOpen, setCreateSheetOpen] = useState(false)
  const {
    activeSites,
    wpCategoriesBySite,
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
    isPolling,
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
  } = useWriterPage()

  const selectedSite = selectedDraft ? siteMap.get(selectedDraft.siteId) ?? null : null

  return (
    <div className="space-y-4">
      <PageHeader
        eyebrow="Biên tập nội dung AI"
        title="Viết bài SEO trực tiếp"
        description="Duyệt bản nháp nhanh, kiểm tra SEO Rank Math gọn theo tab và hẹn giờ đẩy lên WordPress."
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
            <Button
              type="button"
              size="sm"
              onClick={() => setCreateSheetOpen(true)}
            >
              <Plus className="h-3.5 w-3.5" />
              Tạo bài SEO mới
            </Button>
          </>
        }
      />

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[290px_minmax(0,1fr)] xl:grid-cols-[310px_minmax(0,1fr)]">
        {/* Left column: Compact sticky recent drafts list */}
        <div className="lg:sticky lg:top-4">
          <WriterDraftList
            drafts={drafts}
            activeSites={activeSites}
            siteMap={siteMap}
            loading={loadingInitial}
            isPolling={isPolling}
            selectedDraftId={selectedDraftId}
            filterSiteId={filterSiteId}
            filterStatus={filterStatus}
            hasActiveFilters={hasActiveFilters}
            onSelectDraft={selectDraft}
            onFilterSiteChange={handleFilterSiteChange}
            onFilterStatusChange={handleFilterStatusChange}
            onResetFilters={resetFilters}
          />
        </div>

        {/* Right column: Spacious tabbed Rank Math Preview & Editor */}
        <div className="min-w-0">
          <WriterPreviewPane
            draft={selectedDraft}
            draftRevision={draftRevision}
            site={selectedSite}
            wpCategories={selectedDraft ? wpCategoriesBySite[selectedDraft.siteId] ?? [] : []}
            loading={loadingDetail || (loadingInitial && selectedDraftId !== null)}
            saving={saving}
            publishing={publishing}
            deleting={deleting}
            onSave={saveDraft}
            onPublish={publishDraft}
            onOpenRegenerate={() => setRegenerateDialogOpen(true)}
            onDelete={deleteDraft}
            onDirtyChange={setEditorDirty}
          />
        </div>
      </div>

      {/* Slide-over Drawer for creating new SEO drafts */}
      <Sheet open={createSheetOpen} onOpenChange={setCreateSheetOpen}>
        <SheetContent side="right" className="w-full sm:max-w-xl">
          <SheetHeader>
            <SheetTitle>Tạo bài SEO mới</SheetTitle>
            <SheetDescription>
              Nhập 1 từ khóa hoặc dán nhiều dòng, chọn Bộ Skill và chuyên mục WordPress để AI bắt đầu viết bài.
            </SheetDescription>
          </SheetHeader>
          <SheetBody className="p-4">
            <WriterCreateCard
              activeSites={activeSites}
              wpCategoriesBySite={wpCategoriesBySite}
              defaultSiteId={defaultSiteId}
              skills={skills}
              creating={creating}
              onCreateDrafts={async (payload) => {
                const res = await createDrafts(payload)
                if (res) {
                  setCreateSheetOpen(false)
                }
                return res
              }}
            />
          </SheetBody>
        </SheetContent>
      </Sheet>

      <WriterRegenerateDialog
        open={regenerateDialogOpen}
        onOpenChange={setRegenerateDialogOpen}
        draft={selectedDraft}
        skills={skills}
        submitting={regenerating}
        onSubmit={regenerateDraft}
      />
    </div>
  )
}
