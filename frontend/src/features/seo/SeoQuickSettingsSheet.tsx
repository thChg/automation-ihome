import type { FormEvent } from 'react'
import type { SeoConfigResponse, SkillOverride } from '../../api'
import {
  Button,
  Input,
  Label,
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  Switch,
} from '../../components/ui'
import { formatDateVi } from '../../lib/utils'
import { SkillOverrideSelector } from '../skills'

interface SeoQuickSettingsSheetProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  siteId: number | null
  configRes: SeoConfigResponse | null
  zaloGroups: Array<{ groupId: string; name: string }>
  draftAutoApply: boolean
  setDraftAutoApply: (val: boolean) => void
  draftMaxUrls: string
  setDraftMaxUrls: (val: string) => void
  draftMinConf: string
  setDraftMinConf: (val: string) => void
  draftZaloIds: string[]
  setDraftZaloIds: (updater: (prev: string[]) => string[]) => void
  draftSkillOverride: SkillOverride
  setDraftSkillOverride: (val: SkillOverride) => void
  saving: boolean
  onSubmit: (event: FormEvent) => void
}

export function SeoQuickSettingsSheet({
  open,
  onOpenChange,
  siteId,
  configRes,
  zaloGroups,
  draftAutoApply,
  setDraftAutoApply,
  draftMaxUrls,
  setDraftMaxUrls,
  draftMinConf,
  setDraftMinConf,
  draftZaloIds,
  setDraftZaloIds,
  draftSkillOverride,
  setDraftSkillOverride,
  saving,
  onSubmit,
}: SeoQuickSettingsSheetProps) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent>
        <SheetHeader>
          <SheetTitle>Cài đặt Job SEO chính</SheetTitle>
          <SheetDescription>
            Lịch kế tiếp: {formatDateVi(configRes?.nextExecutionAt, true)} ({configRes?.timezone || 'Asia/Ho_Chi_Minh'})
          </SheetDescription>
        </SheetHeader>
        <SheetBody>
          <form id="seo-settings-form" className="space-y-5" onSubmit={onSubmit}>
            <div className="flex items-center justify-between gap-4 rounded-lg border border-border bg-muted/30 p-3.5">
              <div>
                <p className="text-sm font-medium text-foreground">Tự động áp dụng SEO Meta</p>
                <p className="text-xs text-muted-foreground">
                  Chỉ có hiệu lực khi tắt Dry-Run và đề xuất đạt 100% Guardrail
                </p>
              </div>
              <Switch checked={draftAutoApply} onCheckedChange={setDraftAutoApply} />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="seo-max-urls">Số URL tối đa / đợt (1–20)</Label>
                <Input
                  id="seo-max-urls"
                  type="number"
                  required
                  min={1}
                  max={20}
                  step={1}
                  value={draftMaxUrls}
                  onChange={(e) => setDraftMaxUrls(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="seo-min-conf">Ngưỡng tự tin AI (0–100)</Label>
                <Input
                  id="seo-min-conf"
                  type="number"
                  required
                  min={0}
                  max={100}
                  step={1}
                  value={draftMinConf}
                  onChange={(e) => setDraftMinConf(e.target.value)}
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label>Bộ Skill AI cho luồng tối ưu GSC</Label>
              <SkillOverrideSelector
                taskType="SEO_AUDIT_OPTIMIZE"
                siteId={siteId ?? configRes?.siteId ?? null}
                value={draftSkillOverride}
                onChange={setDraftSkillOverride}
                disabled={saving}
                compact
              />
            </div>

            <div className="space-y-2.5">
              <Label>Nhóm Zalo OA nhận báo cáo tóm tắt</Label>
              {zaloGroups.length === 0 ? (
                <p className="rounded-lg border border-dashed border-border p-3 text-xs text-muted-foreground">
                  Chưa kết nối Zalo OA hoặc chưa tải được danh sách nhóm GMF.
                </p>
              ) : (
                <div className="space-y-2">
                  {zaloGroups.map((group) => {
                    const checked = draftZaloIds.includes(group.groupId)
                    return (
                      <label
                        key={group.groupId}
                        className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-border bg-card p-2.5 text-xs hover:bg-muted/40"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) =>
                            setDraftZaloIds((prev) =>
                              e.target.checked
                                ? [...prev, group.groupId]
                                : prev.filter((id) => id !== group.groupId),
                            )
                          }
                          className="h-4 w-4 accent-[#72a440]"
                        />
                        <div className="min-w-0">
                          <p className="truncate font-medium text-foreground">{group.name}</p>
                          <p className="truncate font-mono text-[11px] text-muted-foreground">{group.groupId}</p>
                        </div>
                      </label>
                    )
                  })}
                </div>
              )}
            </div>
          </form>
        </SheetBody>
        <SheetFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Hủy</Button>
          <Button type="submit" form="seo-settings-form" loading={saving}>
            Lưu cài đặt
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
}
