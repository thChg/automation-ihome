import {
  BookOpen,
  FileText,
  Globe,
  Layers,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import {
  Badge,
  Button,
  Card,
  CardContent,
  ConfirmDialog,
  EmptyState,
  Input,
  PageHeader,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '../../components/ui'
import { formatDateVi, formatNumber } from '../../lib/utils'
import { SkillBulkImportDialog } from './SkillBulkImportDialog'
import { SkillEditorSheet } from './SkillEditorSheet'
import { SkillPromptPreviewSheet } from './SkillPromptPreviewSheet'
import { TaskSkillBundleTab } from './TaskSkillBundleTab'
import {
  SKILL_HARD_CHAR_LIMIT,
  SKILL_SOFT_TOKEN_WARNING,
  SKILL_TASK_OPTIONS,
  useSkillsPage,
  type SkillScopeFilter,
  type SkillTaskFilter,
  type SkillsPageTab,
} from './useSkillsPage'

const TASK_BADGE_LABELS: Record<string, string> = Object.fromEntries(
  SKILL_TASK_OPTIONS.map((item) => [item.value, item.tabLabel]),
)

export function SkillsPage() {
  const {
    activeSites,
    siteMap,
    skills,
    loading,
    refreshing,
    busyAction,
    activeTab,
    setActiveTab,
    searchQuery,
    setSearchQuery,
    scopeFilter,
    handleScopeFilterChange,
    siteFilter,
    setSiteFilter,
    taskFilter,
    setTaskFilter,
    hasActiveFilters,
    resetLibraryFilters,
    filteredSkills,
    librarySummary,
    bundleSiteId,
    setBundleSiteId,
    selectedBundleSite,
    bundleTaskType,
    setBundleTaskType,
    globalBundleSkills,
    siteBundleSkills,
    bundleStats,
    taskActiveCounts,
    editorOpen,
    setEditorOpen,
    editingSkill,
    createDefaults,
    openCreateSkill,
    openEditSkill,
    importOpen,
    setImportOpen,
    deleteTarget,
    setDeleteTarget,
    previewOpen,
    setPreviewOpen,
    previewLoading,
    previewData,
    previewError,
    openPromptPreview,
    loadPromptPreview,
    refreshAll,
    saveSkill,
    toggleSkillActive,
    confirmDeleteSkill,
    bulkImportSkills,
    moveTaskSkill,
    toggleTaskSkillEnabled,
  } = useSkillsPage()

  const isSavingSkill = busyAction === 'create' || Boolean(busyAction?.startsWith('save-'))
  const isImporting = busyAction === 'bulk-import'
  const isDeleting = Boolean(busyAction?.startsWith('delete-'))

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Quản trị tri thức AI"
        title="Thư viện Skill"
        description="Upload file Markdown (.md), tinh chỉnh luật biên tập theo phạm vi toàn hệ thống hoặc từng website, và sắp xếp Bộ Skill theo từng tác vụ AI."
        actions={
          <>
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
              variant="outline"
              size="sm"
              onClick={() => setImportOpen(true)}
            >
              <Upload className="h-3.5 w-3.5" />
              Upload file .md
            </Button>
            <Button type="button" size="sm" onClick={() => openCreateSkill()}>
              <Plus className="h-3.5 w-3.5" />
              Tạo Skill mới
            </Button>
          </>
        }
      />

      {/* Compact KPI summary */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card>
          <CardContent className="pt-4">
            <p className="text-xs text-muted-foreground">Tổng số Skill</p>
            <p className="mt-1 text-2xl font-semibold text-foreground">{formatNumber(librarySummary.total)}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4">
            <p className="text-xs text-muted-foreground">Đang kích hoạt</p>
            <p className="mt-1 text-2xl font-semibold text-primary">{formatNumber(librarySummary.activeCount)}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4">
            <p className="text-xs text-muted-foreground">Toàn hệ thống</p>
            <p className="mt-1 text-2xl font-semibold text-foreground">{formatNumber(librarySummary.globalCount)}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4">
            <p className="text-xs text-muted-foreground">Riêng theo Website</p>
            <p className="mt-1 text-2xl font-semibold text-foreground">{formatNumber(librarySummary.siteCount)}</p>
          </CardContent>
        </Card>
      </div>

      {/* Main tabs */}
      <Tabs value={activeTab} onValueChange={(value) => setActiveTab(value as SkillsPageTab)}>
        <TabsList>
          <TabsTrigger value="library">
            <BookOpen className="h-4 w-4" />
            Danh sách Skill
            <Badge variant="secondary" className="ml-0.5 px-1.5 py-0 text-[11px] font-mono">
              {skills.length}
            </Badge>
          </TabsTrigger>
          <TabsTrigger value="bundles">
            <Layers className="h-4 w-4" />
            Bộ Skill theo tác vụ
          </TabsTrigger>
        </TabsList>

        {/* Tab 1: Skill Library */}
        <TabsContent value="library" className="space-y-4">
          {/* Filter bar */}
          <Card>
            <CardContent className="pt-5">
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-12">
                <div className="relative xl:col-span-4">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    value={searchQuery}
                    onChange={(event) => setSearchQuery(event.target.value)}
                    placeholder="Tìm theo tên, slug, mô tả, tên file..."
                    className="pl-9"
                    aria-label="Tìm kiếm Skill"
                  />
                </div>

                <div className="xl:col-span-2">
                  <Select
                    value={scopeFilter}
                    onValueChange={(value) => handleScopeFilterChange(value as SkillScopeFilter)}
                  >
                    <SelectTrigger aria-label="Lọc theo phạm vi">
                      <SelectValue placeholder="Phạm vi" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ALL">Tất cả phạm vi</SelectItem>
                      <SelectItem value="GLOBAL">Toàn hệ thống</SelectItem>
                      <SelectItem value="SITE">Riêng theo Website</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="xl:col-span-3">
                  <Select
                    value={siteFilter}
                    onValueChange={setSiteFilter}
                    disabled={scopeFilter === 'GLOBAL' || activeSites.length === 0}
                  >
                    <SelectTrigger aria-label="Lọc theo website">
                      <SelectValue placeholder="Tất cả website" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ALL">Tất cả website</SelectItem>
                      {activeSites.map((site) => (
                        <SelectItem key={site.id} value={String(site.id)}>
                          {site.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="xl:col-span-3">
                  <Select
                    value={taskFilter}
                    onValueChange={(value) => setTaskFilter(value as SkillTaskFilter)}
                  >
                    <SelectTrigger aria-label="Lọc theo tác vụ">
                      <SelectValue placeholder="Tất cả tác vụ" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ALL">Tất cả tác vụ</SelectItem>
                      {SKILL_TASK_OPTIONS.map((task) => (
                        <SelectItem key={task.value} value={task.value}>
                          {task.tabLabel}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              {hasActiveFilters && (
                <div className="mt-3 flex items-center justify-between border-t border-border pt-3 text-xs text-muted-foreground">
                  <span>
                    Hiển thị <strong>{filteredSkills.length}</strong> / {skills.length} Skill phù hợp
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 px-2 text-xs"
                    onClick={resetLibraryFilters}
                  >
                    <X className="h-3.5 w-3.5" />
                    Xóa bộ lọc
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Skills list */}
          {loading ? (
            <Card>
              <CardContent className="space-y-3 pt-5">
                <Skeleton className="h-12 w-full" />
                <Skeleton className="h-16 w-full" />
                <Skeleton className="h-16 w-full" />
                <Skeleton className="h-16 w-full" />
              </CardContent>
            </Card>
          ) : skills.length === 0 ? (
            <EmptyState
              icon={<BookOpen className="h-5 w-5" />}
              title="Thư viện Skill đang trống"
              description="Tải lên file Markdown (.md) sẵn có hoặc tạo Skill mới để hướng dẫn AI viết bài SEO và tối ưu theo chuẩn của bạn."
              action={
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <Button type="button" variant="outline" onClick={() => setImportOpen(true)}>
                    <Upload className="h-4 w-4" />
                    Upload file .md
                  </Button>
                  <Button type="button" onClick={() => openCreateSkill()}>
                    <Plus className="h-4 w-4" />
                    Tạo Skill mới
                  </Button>
                </div>
              }
            />
          ) : filteredSkills.length === 0 ? (
            <EmptyState
              icon={<Search className="h-5 w-5" />}
              title="Không tìm thấy Skill nào khớp bộ lọc"
              description="Thử thay đổi từ khóa tìm kiếm, phạm vi hoặc loại tác vụ để xem lại danh sách Skill."
              action={
                <Button type="button" variant="outline" onClick={resetLibraryFilters}>
                  <X className="h-4 w-4" />
                  Xóa bộ lọc
                </Button>
              }
            />
          ) : (
            <Card className="overflow-hidden">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="min-w-[260px]">Skill</TableHead>
                    <TableHead className="w-[170px]">Phạm vi</TableHead>
                    <TableHead className="min-w-[200px]">Tác vụ gắn</TableHead>
                    <TableHead className="w-[150px]">Dung lượng</TableHead>
                    <TableHead className="w-[100px] text-center">Hoạt động</TableHead>
                    <TableHead className="w-[110px] text-right">Thao tác</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredSkills.map((skill) => {
                    const site = skill.siteId !== null ? siteMap.get(skill.siteId) : null
                    const isToggling = busyAction === `toggle-active-${skill.id}`
                    const isOverHard = skill.contentChars > SKILL_HARD_CHAR_LIMIT
                    const isOverSoft = !isOverHard && skill.estimatedTokens > SKILL_SOFT_TOKEN_WARNING

                    return (
                      <TableRow key={skill.id} className={!skill.isActive ? 'opacity-70' : undefined}>
                        <TableCell>
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                onClick={() => openEditSkill(skill)}
                                className="text-left font-semibold text-foreground hover:text-primary hover:underline cursor-pointer"
                              >
                                {skill.name}
                              </button>
                              <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                                {skill.slug}
                              </span>
                            </div>
                            {skill.description && (
                              <p className="line-clamp-2 max-w-md text-xs text-muted-foreground">
                                {skill.description}
                              </p>
                            )}
                            <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                              {skill.sourceFilename && (
                                <span className="inline-flex items-center gap-1 font-mono">
                                  <FileText className="h-3 w-3" />
                                  {skill.sourceFilename}
                                </span>
                              )}
                              <span>Cập nhật: {formatDateVi(skill.updatedAt, true)}</span>
                            </div>
                          </div>
                        </TableCell>

                        <TableCell>
                          {skill.scope === 'GLOBAL' ? (
                            <Badge variant="info">
                              <Globe className="h-3 w-3" />
                              Toàn hệ thống
                            </Badge>
                          ) : (
                            <Badge variant="default" className="max-w-[160px] truncate">
                              {site ? site.name : `Site #${skill.siteId}`}
                            </Badge>
                          )}
                        </TableCell>

                        <TableCell>
                          {skill.taskBindings.length > 0 ? (
                            <div className="flex flex-wrap gap-1.5">
                              {skill.taskBindings.map((binding) => (
                                <Badge
                                  key={binding.taskType}
                                  variant={binding.isEnabled ? 'secondary' : 'outline'}
                                  className={!binding.isEnabled ? 'line-through opacity-70' : undefined}
                                >
                                  {TASK_BADGE_LABELS[binding.taskType] ?? binding.taskType}
                                </Badge>
                              ))}
                            </div>
                          ) : (
                            <span className="text-xs italic text-muted-foreground">Chưa gắn tác vụ</span>
                          )}
                        </TableCell>

                        <TableCell>
                          <div className="space-y-0.5 font-mono text-xs">
                            <p
                              className={
                                isOverHard
                                  ? 'font-semibold text-red-600 dark:text-red-400'
                                  : isOverSoft
                                    ? 'font-semibold text-amber-700 dark:text-amber-300'
                                    : 'font-medium text-foreground'
                              }
                            >
                              ~{formatNumber(skill.estimatedTokens)} token
                            </p>
                            <p className="text-[11px] text-muted-foreground">
                              {formatNumber(skill.contentChars)} ký tự
                            </p>
                          </div>
                        </TableCell>

                        <TableCell className="text-center">
                          <div className="flex justify-center">
                            <Switch
                              checked={skill.isActive}
                              disabled={isToggling}
                              aria-label={`Bật hoặc tắt Skill ${skill.name}`}
                              onCheckedChange={(checked) => void toggleSkillActive(skill, checked)}
                            />
                          </div>
                        </TableCell>

                        <TableCell className="text-right">
                          <div className="flex items-center justify-end gap-1">
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-sm"
                              aria-label={`Sửa Skill ${skill.name}`}
                              title="Chỉnh sửa"
                              onClick={() => openEditSkill(skill)}
                            >
                              <Pencil className="h-4 w-4" />
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-sm"
                              className="text-muted-foreground hover:text-destructive"
                              aria-label={`Xóa Skill ${skill.name}`}
                              title="Xóa Skill"
                              onClick={() => setDeleteTarget(skill)}
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
            </Card>
          )}
        </TabsContent>

        {/* Tab 2: Task Skill Bundle */}
        <TabsContent value="bundles">
          {loading ? (
            <Card>
              <CardContent className="space-y-4 pt-5">
                <Skeleton className="h-14 w-full" />
                <Skeleton className="h-24 w-full" />
                <Skeleton className="h-40 w-full" />
              </CardContent>
            </Card>
          ) : (
            <TaskSkillBundleTab
              sites={activeSites}
              selectedSiteId={bundleSiteId}
              selectedSite={selectedBundleSite}
              onSelectSiteId={setBundleSiteId}
              taskType={bundleTaskType}
              onSelectTaskType={setBundleTaskType}
              taskActiveCounts={taskActiveCounts}
              globalSkills={globalBundleSkills}
              siteSkills={siteBundleSkills}
              bundleStats={bundleStats}
              busyAction={busyAction}
              onMoveSkill={moveTaskSkill}
              onToggleSkillEnabled={toggleTaskSkillEnabled}
              onEditSkill={openEditSkill}
              onCreateSkill={openCreateSkill}
              onOpenPreview={openPromptPreview}
            />
          )}
        </TabsContent>
      </Tabs>

      {/* Drawers & Dialogs */}
      <SkillEditorSheet
        open={editorOpen}
        onOpenChange={setEditorOpen}
        skill={editingSkill}
        sites={activeSites}
        defaultScope={createDefaults?.scope}
        defaultTaskType={createDefaults?.taskType}
        defaultSiteId={createDefaults?.siteId ?? bundleSiteId}
        saving={isSavingSkill}
        onSave={saveSkill}
      />

      <SkillBulkImportDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        sites={activeSites}
        defaultSiteId={bundleSiteId}
        importing={isImporting}
        onImport={bulkImportSkills}
      />

      <SkillPromptPreviewSheet
        open={previewOpen}
        onOpenChange={setPreviewOpen}
        taskType={bundleTaskType}
        site={selectedBundleSite}
        loading={previewLoading}
        error={previewError}
        preview={previewData}
        onRefresh={() => void loadPromptPreview()}
      />

      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(next) => {
          if (!next) setDeleteTarget(null)
        }}
        title={deleteTarget ? `Xóa Skill "${deleteTarget.name}"?` : 'Xóa Skill?'}
        description="Hành động này sẽ xóa vĩnh viễn nội dung Skill và gỡ bỏ khỏi mọi Bộ Skill tác vụ. Các bản nháp bài viết đã tạo trước đó vẫn giữ nguyên bản lưu lịch sử."
        confirmLabel="Xóa Skill"
        variant="destructive"
        loading={isDeleting}
        onConfirm={confirmDeleteSkill}
      />
    </div>
  )
}
