import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Eye,
  Globe,
  Info,
  Layers,
  Pencil,
  Plus,
  ShieldAlert,
  Sparkles,
} from 'lucide-react'
import type { AiSkillRecord, AiSkillScope, AiSkillTaskType, SeoSite } from '../../api'
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
} from '../../components/ui'
import { cn, formatNumber } from '../../lib/utils'
import {
  getSkillTaskBinding,
  SKILL_HARD_CHAR_LIMIT,
  SKILL_SOFT_TOKEN_WARNING,
  SKILL_TASK_OPTIONS,
  type BundleStats,
  type CreateSkillDefaults,
} from './useSkillsPage'

interface TaskSkillBundleTabProps {
  sites: SeoSite[]
  selectedSiteId: number | null
  selectedSite: SeoSite | null
  onSelectSiteId: (siteId: number) => void
  taskType: AiSkillTaskType
  onSelectTaskType: (taskType: AiSkillTaskType) => void
  taskActiveCounts: Record<AiSkillTaskType, number>
  globalSkills: AiSkillRecord[]
  siteSkills: AiSkillRecord[]
  bundleStats: BundleStats
  busyAction: string | null
  onMoveSkill: (scope: AiSkillScope, skillId: number, direction: 'up' | 'down') => Promise<void>
  onToggleSkillEnabled: (scope: AiSkillScope, skillId: number, nextEnabled: boolean) => Promise<void>
  onEditSkill: (skill: AiSkillRecord) => void
  onCreateSkill: (defaults?: CreateSkillDefaults) => void
  onOpenPreview: () => void
}

interface SkillOrderListProps {
  scope: AiSkillScope
  skills: AiSkillRecord[]
  taskType: AiSkillTaskType
  busy: boolean
  onMoveSkill: (scope: AiSkillScope, skillId: number, direction: 'up' | 'down') => Promise<void>
  onToggleSkillEnabled: (scope: AiSkillScope, skillId: number, nextEnabled: boolean) => Promise<void>
  onEditSkill: (skill: AiSkillRecord) => void
}

function SkillOrderList({
  scope,
  skills,
  taskType,
  busy,
  onMoveSkill,
  onToggleSkillEnabled,
  onEditSkill,
}: SkillOrderListProps) {
  return (
    <div className="divide-y divide-border rounded-lg border border-border bg-card">
      {skills.map((skill, index) => {
        const binding = getSkillTaskBinding(skill, taskType)
        const isEnabled = binding?.isEnabled ?? true
        const isEffective = skill.isActive && isEnabled

        return (
          <div
            key={skill.id}
            className={cn(
              'flex flex-col gap-3 px-4 py-3.5 transition-colors sm:flex-row sm:items-center sm:justify-between',
              !isEffective && 'bg-muted/25 opacity-80',
            )}
          >
            <div className="flex min-w-0 flex-1 items-start gap-3">
              <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-muted font-mono text-xs font-semibold text-muted-foreground">
                {index + 1}
              </span>
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onEditSkill(skill)}
                    className="truncate text-left text-sm font-semibold text-foreground hover:text-primary hover:underline cursor-pointer"
                  >
                    {skill.name}
                  </button>
                  <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                    {skill.slug}
                  </span>
                  {!skill.isActive && (
                    <Badge variant="warning">Đang tắt ở thư viện</Badge>
                  )}
                  {skill.isActive && !isEnabled && (
                    <Badge variant="outline">Tạm tắt ở tác vụ này</Badge>
                  )}
                </div>
                {skill.description && (
                  <p className="line-clamp-2 text-xs text-muted-foreground">{skill.description}</p>
                )}
                <p className="font-mono text-[11px] text-muted-foreground">
                  ~{formatNumber(skill.estimatedTokens)} token · {formatNumber(skill.contentChars)} ký tự
                </p>
              </div>
            </div>

            <div className="flex shrink-0 items-center justify-end gap-1.5 sm:pl-3">
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={`Chỉnh sửa ${skill.name}`}
                title="Chỉnh sửa Skill"
                onClick={() => onEditSkill(skill)}
              >
                <Pencil className="h-3.5 w-3.5" />
              </Button>
              <Button
                type="button"
                variant="outline"
                size="icon-sm"
                disabled={busy || index === 0}
                aria-label={`Đưa ${skill.name} lên trước`}
                title="Đưa lên trước"
                onClick={() => void onMoveSkill(scope, skill.id, 'up')}
              >
                <ArrowUp className="h-3.5 w-3.5" />
              </Button>
              <Button
                type="button"
                variant="outline"
                size="icon-sm"
                disabled={busy || index === skills.length - 1}
                aria-label={`Đưa ${skill.name} xuống sau`}
                title="Đưa xuống sau"
                onClick={() => void onMoveSkill(scope, skill.id, 'down')}
              >
                <ArrowDown className="h-3.5 w-3.5" />
              </Button>
              <div className="ml-1.5 flex items-center gap-2 border-l border-border pl-2.5">
                <Switch
                  checked={isEnabled}
                  disabled={busy}
                  aria-label={`Bật hoặc tắt ${skill.name} cho tác vụ này`}
                  onCheckedChange={(checked) => void onToggleSkillEnabled(scope, skill.id, checked)}
                />
              </div>
            </div>
          </div>
        )
      })}
    </div>
  )
}

export function TaskSkillBundleTab({
  sites,
  selectedSiteId,
  selectedSite,
  onSelectSiteId,
  taskType,
  onSelectTaskType,
  taskActiveCounts,
  globalSkills,
  siteSkills,
  bundleStats,
  busyAction,
  onMoveSkill,
  onToggleSkillEnabled,
  onEditSkill,
  onCreateSkill,
  onOpenPreview,
}: TaskSkillBundleTabProps) {
  const activeTaskOption = SKILL_TASK_OPTIONS.find((item) => item.value === taskType) ?? SKILL_TASK_OPTIONS[0]
  const progressPct = Math.min(100, Math.round((bundleStats.totalChars / SKILL_HARD_CHAR_LIMIT) * 100))
  const isGlobalBusy = busyAction === 'reorder-GLOBAL'
  const isSiteBusy = busyAction === 'reorder-SITE'

  return (
    <div className="space-y-5">
      {/* Top control bar: Site selector + Preview prompt */}
      <Card>
        <CardContent className="flex flex-col gap-4 pt-5 lg:flex-row lg:items-end lg:justify-between">
          <div className="flex flex-1 flex-col gap-1.5 sm:max-w-sm">
            <label htmlFor="bundle-site-select" className="text-xs font-medium text-foreground">
              Website mô phỏng Bộ Skill
            </label>
            {sites.length > 0 ? (
              <Select
                value={selectedSiteId !== null ? String(selectedSiteId) : String(sites[0].id)}
                onValueChange={(value) => onSelectSiteId(Number(value))}
              >
                <SelectTrigger id="bundle-site-select">
                  <SelectValue placeholder="Chọn website" />
                </SelectTrigger>
                <SelectContent>
                  {sites.map((site) => (
                    <SelectItem key={site.id} value={String(site.id)}>
                      {site.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <p className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
                Chưa có website SEO nào — chỉ hiển thị khối Toàn hệ thống.
              </p>
            )}
            <p className="text-[11px] text-muted-foreground">
              Thứ tự nạp vào AI luôn là: <strong>Khối 1 (Toàn hệ thống)</strong> → <strong>Khối 2 (Website đang chọn)</strong>.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" onClick={onOpenPreview}>
              <Eye className="h-4 w-4" />
              Xem trước Prompt ghép
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* 3 Task sub-tabs */}
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Chọn tác vụ AI">
        {SKILL_TASK_OPTIONS.map((option) => {
          const isSelected = option.value === taskType
          const count = taskActiveCounts[option.value] ?? 0
          return (
            <button
              key={option.value}
              type="button"
              role="tab"
              aria-selected={isSelected}
              onClick={() => onSelectTaskType(option.value)}
              className={cn(
                'inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-sm font-medium transition-colors cursor-pointer',
                isSelected
                  ? 'border-primary bg-primary/10 text-foreground shadow-2xs'
                  : 'border-border bg-card text-muted-foreground hover:bg-muted/60 hover:text-foreground',
              )}
            >
              <span>{option.tabLabel}</span>
              {option.comingSoon && (
                <Badge variant="outline" className="px-1.5 py-0 text-[10px]">
                  Sắp ra mắt
                </Badge>
              )}
              <Badge variant={isSelected ? 'default' : 'secondary'} className="px-1.5 py-0 text-[11px] font-mono">
                {count}
              </Badge>
            </button>
          )
        })}
      </div>

      {activeTaskOption.comingSoon && (
        <div className="flex items-start gap-2.5 rounded-xl border border-sky-200 bg-sky-50/80 px-4 py-3 text-xs text-sky-800 dark:border-sky-900/70 dark:bg-sky-950/40 dark:text-sky-300">
          <Info className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            Luồng tự động <strong>Nghiên cứu đối thủ</strong> dự kiến triển khai ở Đợt 2. Bạn có thể nạp sẵn file Skill và sắp xếp thứ tự trước tại đây.
          </span>
        </div>
      )}

      {/* Token budget meter */}
      <Card
        className={cn(
          bundleStats.exceedsHardLimit
            ? 'border-red-300 dark:border-red-900/80'
            : bundleStats.exceedsSoftWarning
              ? 'border-amber-300 dark:border-amber-900/80'
              : undefined,
        )}
      >
        <CardContent className="space-y-3 pt-5">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-2">
              <Sparkles className="h-4 w-4 text-primary" />
              <span className="text-sm font-semibold text-foreground">
                Ước tính dung lượng Bộ Skill — {activeTaskOption.tabLabel}
              </span>
              <Badge variant="secondary">
                {bundleStats.activeSkillCount}/{bundleStats.totalSkillCount} Skill đang bật
              </Badge>
            </div>
            <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
              <span
                className={cn(
                  'font-semibold',
                  bundleStats.exceedsHardLimit
                    ? 'text-red-600 dark:text-red-400'
                    : bundleStats.exceedsSoftWarning
                      ? 'text-amber-700 dark:text-amber-300'
                      : 'text-foreground',
                )}
              >
                ~{formatNumber(bundleStats.estimatedTokens)} token
              </span>
              <span className="text-muted-foreground">·</span>
              <span className="text-muted-foreground">
                {formatNumber(bundleStats.totalChars)} / {formatNumber(SKILL_HARD_CHAR_LIMIT)} ký tự
              </span>
            </div>
          </div>

          <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
            <div
              className={cn(
                'h-full rounded-full transition-all duration-300',
                bundleStats.exceedsHardLimit
                  ? 'bg-destructive'
                  : bundleStats.exceedsSoftWarning
                    ? 'bg-amber-500'
                    : 'bg-primary',
              )}
              style={{ width: `${progressPct}%` }}
            />
          </div>

          {bundleStats.exceedsHardLimit && (
            <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 dark:border-red-900/70 dark:bg-red-950/50 dark:text-red-300">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                <strong>Vượt giới hạn cứng {formatNumber(SKILL_HARD_CHAR_LIMIT)} ký tự!</strong> Hệ thống vẫn cho phép lưu thay đổi, nhưng sẽ từ chối chạy AI cho tác vụ này cho đến khi bạn tắt bớt hoặc rút gọn Skill xuống ≤ {formatNumber(SKILL_HARD_CHAR_LIMIT)} ký tự.
              </span>
            </div>
          )}

          {!bundleStats.exceedsHardLimit && bundleStats.exceedsSoftWarning && (
            <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-800 dark:border-amber-900/70 dark:bg-amber-950/50 dark:text-amber-300">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                <strong>Cảnh báo dung lượng cao:</strong> Bộ Skill đang vượt {formatNumber(SKILL_SOFT_TOKEN_WARNING)} token ước tính. Nên tinh gọn nội dung hoặc tắt bớt Skill trùng lặp để tối ưu chi phí và độ chính xác của AI.
              </span>
            </div>
          )}

          {bundleStats.activeSkillCount === 0 && (
            <p className="text-xs text-muted-foreground">
              Hiện chưa có Skill nào đang hoạt động cho tác vụ này — khi chạy, AI sẽ tự động sử dụng prompt mặc định của hệ thống.
            </p>
          )}
        </CardContent>
      </Card>

      {/* Block 1: GLOBAL skills */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-sky-100 text-xs font-bold text-sky-700 dark:bg-sky-950 dark:text-sky-300">
                1
              </span>
              <div>
                <CardTitle className="flex items-center gap-2 text-base">
                  <Globe className="h-4 w-4 text-sky-600 dark:text-sky-400" />
                  Khối 1 — Skill Toàn hệ thống
                </CardTitle>
                <CardDescription>
                  Luôn được nạp trước tiên làm nền tảng chung cho mọi website.
                </CardDescription>
              </div>
            </div>
            <Badge variant="info">{globalSkills.length} Skill</Badge>
          </div>

          <div className="mt-3 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50/85 px-3.5 py-2.5 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <span>
              <strong>Lưu ý phạm vi ảnh hưởng:</strong> Mọi thay đổi thứ tự hoặc bật/tắt Skill trong khối Toàn hệ thống sẽ áp dụng đồng thời cho <strong>tất cả website</strong>. Nếu chỉ muốn tùy chỉnh cho riêng 1 website hoặc 1 lần chạy, hãy dùng chế độ <em>Tùy chọn Skill riêng</em> tại nơi chạy.
            </span>
          </div>
        </CardHeader>

        <CardContent>
          {globalSkills.length > 0 ? (
            <SkillOrderList
              scope="GLOBAL"
              skills={globalSkills}
              taskType={taskType}
              busy={isGlobalBusy}
              onMoveSkill={onMoveSkill}
              onToggleSkillEnabled={onToggleSkillEnabled}
              onEditSkill={onEditSkill}
            />
          ) : (
            <EmptyState
              icon={<Globe className="h-5 w-5" />}
              title="Chưa có Skill Toàn hệ thống cho tác vụ này"
              description="Tạo hoặc chỉnh sửa một Skill phạm vi Toàn hệ thống và tick chọn tác vụ này để nạp tự động cho mọi website."
              action={
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => onCreateSkill({ scope: 'GLOBAL', taskType })}
                >
                  <Plus className="h-3.5 w-3.5" />
                  Tạo Skill mới
                </Button>
              }
              className="py-8"
            />
          )}
        </CardContent>
      </Card>

      {/* Execution flow connector */}
      <div className="flex items-center justify-center gap-2 text-xs text-muted-foreground">
        <span className="h-px flex-1 bg-border" />
        <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1 font-medium">
          <ArrowDown className="h-3.5 w-3.5 text-primary" />
          Nạp tiếp Skill riêng của Website để tinh chỉnh / bổ sung luật phía trên
        </span>
        <span className="h-px flex-1 bg-border" />
      </div>

      {/* Block 2: SITE-specific skills */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-primary/15 text-xs font-bold text-primary">
                2
              </span>
              <div>
                <CardTitle className="flex items-center gap-2 text-base">
                  <Layers className="h-4 w-4 text-primary" />
                  Khối 2 — Skill riêng của {selectedSite ? selectedSite.name : 'Website đang chọn'}
                </CardTitle>
                <CardDescription>
                  Chỉ áp dụng cho website này và nằm sau Khối 1 để ưu tiên giọng văn, sản phẩm và quy định riêng.
                </CardDescription>
              </div>
            </div>
            <Badge variant="default">{siteSkills.length} Skill</Badge>
          </div>
        </CardHeader>

        <CardContent>
          {!selectedSite ? (
            <EmptyState
              icon={<Layers className="h-5 w-5" />}
              title="Chưa có website nào được chọn"
              description="Hãy cấu hình ít nhất một website trong mục SEO & GSC để quản lý Bộ Skill riêng cho từng website."
              className="py-8"
            />
          ) : siteSkills.length > 0 ? (
            <SkillOrderList
              scope="SITE"
              skills={siteSkills}
              taskType={taskType}
              busy={isSiteBusy}
              onMoveSkill={onMoveSkill}
              onToggleSkillEnabled={onToggleSkillEnabled}
              onEditSkill={onEditSkill}
            />
          ) : (
            <EmptyState
              icon={<Layers className="h-5 w-5" />}
              title={`Chưa có Skill riêng cho ${selectedSite.name} ở tác vụ này`}
              description="Bạn có thể tạo Skill phạm vi Riêng một Website và gắn vào tác vụ này để tinh chỉnh văn phong hoặc quy định riêng cho website."
              action={
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => onCreateSkill({ scope: 'SITE', taskType, siteId: selectedSite.id })}
                >
                  <Plus className="h-3.5 w-3.5" />
                  Tạo Skill riêng cho Website
                </Button>
              }
              className="py-8"
            />
          )}
        </CardContent>
      </Card>
    </div>
  )
}
