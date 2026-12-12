import { BookOpen, RefreshCw } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Button, PageHeader } from '../../components/ui'
import { buttonVariants } from '../../components/ui/button-variants'
import { useWriterPage } from './useWriterPage'
import { WriterCreateCard } from './WriterCreateCard'
import { WriterDraftList } from './WriterDraftList'
import { WriterPreviewPane } from './WriterPreviewPane'
import { WriterRegenerateDialog } from './WriterRegenerateDialog'

export function WriterPage() {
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
    <div className="space-y-6">
      <PageHeader
        eyebrow="Biên tập nội dung AI"
        title="Viết bài SEO trực tiếp"
        description="Nhập 1 từ khóa hoặc dán nhiều dòng, áp dụng Bộ Skill của website, kiểm tra chuẩn Rank Math trực tiếp và đẩy bài lên WordPress."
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

      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[380px_minmax(0,1fr)]">
        {/* Left column: Create card + Recent drafts list */}
        <div className="space-y-4">
          <WriterCreateCard
            activeSites={activeSites}
            defaultSiteId={defaultSiteId}
            skills={skills}
            creating={creating}
            onCreateDrafts={createDrafts}
          />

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

        {/* Right column: Rank Math Preview & Editor */}
        <div className="min-w-0">
          <WriterPreviewPane
            draft={selectedDraft}
            draftRevision={draftRevision}
            site={selectedSite}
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
