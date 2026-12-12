import { AlertTriangle, Check, Copy, RefreshCw, ShieldAlert, Sparkles } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import type { AiSkillTaskType, PreviewSkillsResponse, SeoSite } from '../../api'
import {
  Badge,
  Button,
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  Skeleton,
} from '../../components/ui'
import { formatNumber } from '../../lib/utils'
import { SKILL_TASK_OPTIONS } from './useSkillsPage'

interface SkillPromptPreviewSheetProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  taskType: AiSkillTaskType
  site: SeoSite | null
  loading: boolean
  error: string
  preview: PreviewSkillsResponse | null
  onRefresh: () => void
}

export function SkillPromptPreviewSheet({
  open,
  onOpenChange,
  taskType,
  site,
  loading,
  error,
  preview,
  onRefresh,
}: SkillPromptPreviewSheetProps) {
  const [copied, setCopied] = useState(false)
  const taskOption = SKILL_TASK_OPTIONS.find((item) => item.value === taskType)

  async function handleCopyPrompt() {
    if (!preview?.compiledPrompt) return
    try {
      await navigator.clipboard.writeText(preview.compiledPrompt)
      setCopied(true)
      toast.success('Đã sao chép Prompt ghép vào bộ nhớ tạm')
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      toast.error('Không thể sao chép tự động, vui lòng bôi đen và copy thủ công.')
    }
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="sm:max-w-3xl">
        <SheetHeader>
          <SheetTitle className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-primary" />
            Xem trước Prompt ghép
          </SheetTitle>
          <SheetDescription>
            Tác vụ: <strong>{taskOption?.tabLabel ?? taskType}</strong> · Website:{' '}
            <strong>{site ? site.name : 'Chỉ Skill Toàn hệ thống'}</strong>
          </SheetDescription>
        </SheetHeader>

        <SheetBody className="space-y-4">
          {loading ? (
            <div className="space-y-3">
              <div className="grid grid-cols-3 gap-3">
                <Skeleton className="h-16 w-full" />
                <Skeleton className="h-16 w-full" />
                <Skeleton className="h-16 w-full" />
              </div>
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-80 w-full" />
            </div>
          ) : error ? (
            <div className="flex flex-col items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-700 dark:border-red-900/70 dark:bg-red-950/50 dark:text-red-300">
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{error}</span>
              </div>
              <Button type="button" variant="outline" size="sm" onClick={onRefresh}>
                <RefreshCw className="h-3.5 w-3.5" />
                Thử biên dịch lại
              </Button>
            </div>
          ) : preview ? (
            <>
              {/* Stats summary */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="rounded-lg border border-border bg-muted/30 px-3.5 py-2.5">
                  <p className="text-[11px] text-muted-foreground">Skill áp dụng</p>
                  <p className="mt-0.5 text-base font-semibold text-foreground">
                    {preview.resolvedSkills.length} Skill
                  </p>
                  {preview.usedFallback && (
                    <Badge variant="secondary" className="mt-1 text-[10px]">
                      Đang dùng Prompt mặc định
                    </Badge>
                  )}
                </div>

                <div className="rounded-lg border border-border bg-muted/30 px-3.5 py-2.5">
                  <p className="text-[11px] text-muted-foreground">Dung lượng Bộ Skill</p>
                  <p className="mt-0.5 font-mono text-base font-semibold text-foreground">
                    ~{formatNumber(preview.estimatedTokens)} token
                  </p>
                  <p className="font-mono text-[11px] text-muted-foreground">
                    {formatNumber(preview.totalChars)} ký tự Skill
                  </p>
                </div>

                <div className="rounded-lg border border-border bg-muted/30 px-3.5 py-2.5">
                  <p className="text-[11px] text-muted-foreground">Tổng System Prompt</p>
                  <p className="mt-0.5 font-mono text-base font-semibold text-foreground">
                    {formatNumber(preview.compiledPrompt.length)} ký tự
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    Đã gồm System Core &amp; Guardrails
                  </p>
                </div>
              </div>

              {/* Warnings */}
              {preview.warnings.length > 0 && (
                <div
                  className={
                    preview.exceedsHardLimit
                      ? 'space-y-1.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-3 text-xs text-red-700 dark:border-red-900/70 dark:bg-red-950/50 dark:text-red-300'
                      : 'space-y-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-3 text-xs text-amber-800 dark:border-amber-900/70 dark:bg-amber-950/50 dark:text-amber-300'
                  }
                >
                  {preview.warnings.map((warning, index) => (
                    <div key={`${index}-${warning.slice(0, 24)}`} className="flex items-start gap-2">
                      {preview.exceedsHardLimit ? (
                        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                      ) : (
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                      )}
                      <span>{warning}</span>
                    </div>
                  ))}
                </div>
              )}

              {/* Resolved skills order */}
              {preview.resolvedSkills.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-xs font-medium text-foreground">
                    Thứ tự nạp Skill thực tế vào AI:
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {preview.resolvedSkills.map((skill, index) => (
                      <Badge
                        key={skill.id}
                        variant={skill.scope === 'GLOBAL' ? 'info' : 'default'}
                        className="text-xs"
                      >
                        [{index + 1}] {skill.name} (
                        {skill.scope === 'GLOBAL' ? 'Toàn hệ thống' : 'Website'})
                      </Badge>
                    ))}
                  </div>
                </div>
              )}

              {/* Compiled Prompt */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-foreground">
                    System Prompt đầy đủ gửi cho AI Provider
                  </p>
                  <Button type="button" variant="outline" size="sm" onClick={() => void handleCopyPrompt()}>
                    {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                    {copied ? 'Đã sao chép' : 'Sao chép Prompt'}
                  </Button>
                </div>

                <pre className="max-h-[55vh] overflow-auto whitespace-pre-wrap break-words rounded-xl border border-border bg-muted/40 p-4 font-mono text-xs leading-relaxed text-foreground">
                  {preview.compiledPrompt}
                </pre>
              </div>
            </>
          ) : null}
        </SheetBody>

        <SheetFooter>
          <Button type="button" variant="outline" loading={loading} onClick={onRefresh}>
            <RefreshCw className="h-3.5 w-3.5" />
            Biên dịch lại
          </Button>
          <Button type="button" onClick={() => onOpenChange(false)}>
            Đóng
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
}
