import {
  AlertTriangle,
  Check,
  Globe,
  Layers,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import {
  skillsApi,
  type AiSkillRecord,
  type AiSkillTaskType,
  type SkillOverride,
} from '../../api'
import { Badge, Button, Skeleton } from '../../components/ui'
import { cn, extractApiError, formatNumber } from '../../lib/utils'
import { estimateClientSkillTokens, TASK_TYPE_LABELS } from './skill-helpers'
import {
  getSkillTaskBinding,
  SKILL_HARD_CHAR_LIMIT,
  SKILL_SOFT_TOKEN_WARNING,
} from './useSkillsPage'

export interface SkillOverrideSelectorProps {
  taskType: AiSkillTaskType
  siteId: number | null
  value: SkillOverride
  onChange: (next: SkillOverride) => void
  disabled?: boolean
  skills?: AiSkillRecord[]
  compact?: boolean
  className?: string
}

function sortSkillsForTask(skills: AiSkillRecord[], taskType: AiSkillTaskType): AiSkillRecord[] {
  return [...skills].sort((a, b) => {
    const scopeA = a.scope === 'GLOBAL' ? 0 : 1
    const scopeB = b.scope === 'GLOBAL' ? 0 : 1
    if (scopeA !== scopeB) return scopeA - scopeB

    const bindingA = getSkillTaskBinding(a, taskType)
    const bindingB = getSkillTaskBinding(b, taskType)
    const boundA = bindingA?.isEnabled ? 0 : 1
    const boundB = bindingB?.isEnabled ? 0 : 1
    if (boundA !== boundB) return boundA - boundB

    const orderA = bindingA?.sortOrder ?? 100
    const orderB = bindingB?.sortOrder ?? 100
    if (orderA !== orderB) return orderA - orderB

    return a.id - b.id
  })
}

export function SkillOverrideSelector({
  taskType,
  siteId,
  value,
  onChange,
  disabled = false,
  skills: externalSkills,
  compact = false,
  className,
}: SkillOverrideSelectorProps) {
  const requestKey = siteId != null ? `site:${siteId}` : 'global'
  const [fetchState, setFetchState] = useState<{
    key: string
    skills: AiSkillRecord[]
    error: string
  }>({ key: '', skills: [], error: '' })

  useEffect(() => {
    if (externalSkills !== undefined) return
    let active = true

    async function loadSkills() {
      try {
        const { data } = await skillsApi.list(
          siteId != null
            ? { siteId, includeGlobal: true, activeOnly: true }
            : { scope: 'GLOBAL', activeOnly: true },
        )
        if (!active) return
        setFetchState({ key: requestKey, skills: data, error: '' })
      } catch (err) {
        if (!active) return
        setFetchState({
          key: requestKey,
          skills: [],
          error: extractApiError(err, 'Không thể tải danh sách Skill.'),
        })
      }
    }

    void loadSkills()
    return () => {
      active = false
    }
  }, [externalSkills, requestKey, siteId])

  const loading = externalSkills === undefined && fetchState.key !== requestKey
  const loadError =
    externalSkills === undefined && fetchState.key === requestKey ? fetchState.error : ''

  const availableSkills = useMemo(() => {
    const source = externalSkills ?? fetchState.skills
    const eligible = source.filter((skill) => {
      if (!skill.isActive) return false
      if (skill.scope === 'GLOBAL') return true
      return siteId != null && skill.siteId === siteId
    })
    return sortSkillsForTask(eligible, taskType)
  }, [externalSkills, fetchState.skills, siteId, taskType])

  const defaultSkills = useMemo(() => {
    return availableSkills.filter((skill) => {
      const binding = getSkillTaskBinding(skill, taskType)
      return Boolean(binding && binding.isEnabled)
    })
  }, [availableSkills, taskType])

  const selectedCustomIds = useMemo(() => {
    if (value.mode !== 'CUSTOM') return new Set<number>()
    const validIds = new Set(availableSkills.map((skill) => skill.id))
    return new Set((value.skillIds ?? []).filter((id) => validIds.has(id)))
  }, [availableSkills, value.mode, value.skillIds])

  const effectiveSkills = useMemo(() => {
    if (value.mode === 'DEFAULT') return defaultSkills
    return availableSkills.filter((skill) => selectedCustomIds.has(skill.id))
  }, [availableSkills, defaultSkills, selectedCustomIds, value.mode])

  const stats = useMemo(() => {
    const totalChars = effectiveSkills.reduce((sum, skill) => sum + skill.contentChars, 0)
    const estimatedTokens = estimateClientSkillTokens(totalChars)
    return {
      totalChars,
      estimatedTokens,
      exceedsSoftWarning: estimatedTokens > SKILL_SOFT_TOKEN_WARNING,
      exceedsHardLimit: totalChars > SKILL_HARD_CHAR_LIMIT,
    }
  }, [effectiveSkills])

  function handleSwitchToCustom() {
    onChange({
      mode: 'CUSTOM',
      skillIds: defaultSkills.map((skill) => skill.id),
    })
  }

  function handleSwitchToDefault() {
    onChange({ mode: 'DEFAULT' })
  }

  function handleToggleSkill(skillId: number) {
    const nextSet = new Set(selectedCustomIds)
    if (nextSet.has(skillId)) {
      nextSet.delete(skillId)
    } else {
      nextSet.add(skillId)
    }
    const orderedIds = availableSkills
      .filter((skill) => nextSet.has(skill.id))
      .map((skill) => skill.id)
    onChange({ mode: 'CUSTOM', skillIds: orderedIds })
  }

  const isCustom = value.mode === 'CUSTOM'
  const globalAvailable = availableSkills.filter((skill) => skill.scope === 'GLOBAL')
  const siteAvailable = availableSkills.filter((skill) => skill.scope === 'SITE')

  return (
    <div
      className={cn(
        'rounded-lg border border-border bg-muted/25',
        compact ? 'p-3 space-y-2.5' : 'p-3.5 space-y-3',
        className,
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <Sparkles className="h-3.5 w-3.5 shrink-0 text-primary" />
          <span className="text-xs font-semibold text-foreground">
            Bộ Skill áp dụng
          </span>
          <Badge variant={isCustom ? 'info' : 'secondary'} className="text-[10px] px-2 py-0">
            {isCustom ? `Tùy chỉnh (${effectiveSkills.length})` : `Mặc định (${defaultSkills.length})`}
          </Badge>
        </div>

        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={disabled || loading}
          onClick={isCustom ? handleSwitchToDefault : handleSwitchToCustom}
          className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
        >
          <SlidersHorizontal className="h-3 w-3" />
          {isCustom ? 'Dùng mặc định' : 'Tùy chỉnh Skill'}
        </Button>
      </div>

      {loading ? (
        <div className="space-y-1.5">
          <Skeleton className="h-5 w-full" />
          <Skeleton className="h-5 w-2/3" />
        </div>
      ) : loadError ? (
        <p className="text-xs text-destructive">{loadError}</p>
      ) : !isCustom ? (
        defaultSkills.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            Chưa có Skill mặc định nào gắn cho tác vụ{' '}
            <span className="font-medium text-foreground">{TASK_TYPE_LABELS[taskType]}</span>. AI sẽ
            dùng hướng dẫn mặc định của hệ thống.
          </p>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {defaultSkills.map((skill) => (
              <Badge
                key={skill.id}
                variant={skill.scope === 'SITE' ? 'default' : 'secondary'}
                className="max-w-full gap-1 text-[11px]"
                title={skill.description || skill.name}
              >
                {skill.scope === 'GLOBAL' ? (
                  <Globe className="h-3 w-3 shrink-0 opacity-75" />
                ) : (
                  <Layers className="h-3 w-3 shrink-0 opacity-75" />
                )}
                <span className="truncate">{skill.name}</span>
              </Badge>
            ))}
          </div>
        )
      ) : (
        <div className="space-y-2.5">
          {availableSkills.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              Không có Skill đang hoạt động nào khả dụng cho website này.
            </p>
          ) : (
            <>
              <div className="max-h-48 space-y-2 overflow-y-auto pr-1">
                {globalAvailable.length > 0 && (
                  <div className="space-y-1">
                    <p className="text-[11px] font-medium text-muted-foreground">
                      Toàn hệ thống ({globalAvailable.length})
                    </p>
                    <div className="space-y-1">
                      {globalAvailable.map((skill) => {
                        const checked = selectedCustomIds.has(skill.id)
                        const isBound = Boolean(getSkillTaskBinding(skill, taskType)?.isEnabled)
                        return (
                          <label
                            key={skill.id}
                            className={cn(
                              'flex items-start gap-2 rounded-md border px-2.5 py-1.5 text-xs transition-colors',
                              disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer',
                              checked
                                ? 'border-primary/40 bg-primary/8 text-foreground'
                                : 'border-border bg-card text-muted-foreground hover:bg-muted/50',
                            )}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={disabled}
                              onChange={() => handleToggleSkill(skill.id)}
                              className="sr-only"
                            />
                            <span
                              className={cn(
                                'mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors',
                                checked
                                  ? 'border-primary bg-primary text-primary-foreground'
                                  : 'border-input bg-background',
                              )}
                            >
                              {checked && <Check className="h-3 w-3" />}
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="flex flex-wrap items-center gap-1.5">
                                <span className="font-medium text-foreground">{skill.name}</span>
                                {isBound && (
                                  <span className="rounded bg-muted px-1 py-0.5 text-[10px] text-muted-foreground">
                                    Mặc định
                                  </span>
                                )}
                              </span>
                              <span className="block font-mono text-[10px] text-muted-foreground">
                                ~{formatNumber(skill.estimatedTokens)} token
                              </span>
                            </span>
                          </label>
                        )
                      })}
                    </div>
                  </div>
                )}

                {siteAvailable.length > 0 && (
                  <div className="space-y-1">
                    <p className="text-[11px] font-medium text-muted-foreground">
                      Riêng theo website ({siteAvailable.length})
                    </p>
                    <div className="space-y-1">
                      {siteAvailable.map((skill) => {
                        const checked = selectedCustomIds.has(skill.id)
                        const isBound = Boolean(getSkillTaskBinding(skill, taskType)?.isEnabled)
                        return (
                          <label
                            key={skill.id}
                            className={cn(
                              'flex items-start gap-2 rounded-md border px-2.5 py-1.5 text-xs transition-colors',
                              disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer',
                              checked
                                ? 'border-primary/40 bg-primary/8 text-foreground'
                                : 'border-border bg-card text-muted-foreground hover:bg-muted/50',
                            )}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={disabled}
                              onChange={() => handleToggleSkill(skill.id)}
                              className="sr-only"
                            />
                            <span
                              className={cn(
                                'mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors',
                                checked
                                  ? 'border-primary bg-primary text-primary-foreground'
                                  : 'border-input bg-background',
                              )}
                            >
                              {checked && <Check className="h-3 w-3" />}
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="flex flex-wrap items-center gap-1.5">
                                <span className="font-medium text-foreground">{skill.name}</span>
                                {isBound && (
                                  <span className="rounded bg-muted px-1 py-0.5 text-[10px] text-muted-foreground">
                                    Mặc định
                                  </span>
                                )}
                              </span>
                              <span className="block font-mono text-[10px] text-muted-foreground">
                                ~{formatNumber(skill.estimatedTokens)} token
                              </span>
                            </span>
                          </label>
                        )
                      })}
                    </div>
                  </div>
                )}
              </div>

              {effectiveSkills.length === 0 && (
                <p className="rounded-md border border-dashed border-border bg-background/60 px-2.5 py-1.5 text-[11px] text-muted-foreground">
                  Đang không chọn Skill nào — AI sẽ dùng luật biên tập mặc định của hệ thống.
                </p>
              )}
            </>
          )}
        </div>
      )}

      {!loading && effectiveSkills.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-2 text-[11px] text-muted-foreground">
          <span className="font-mono">
            ~{formatNumber(stats.estimatedTokens)} token ({formatNumber(stats.totalChars)} ký tự)
          </span>
          {stats.exceedsHardLimit ? (
            <span className="inline-flex items-center gap-1 font-medium text-destructive">
              <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
              Vượt mốc cứng 80.000 ký tự
            </span>
          ) : stats.exceedsSoftWarning ? (
            <span className="inline-flex items-center gap-1 font-medium text-amber-600 dark:text-amber-400">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              Vượt 6.000 token ước tính
            </span>
          ) : null}
        </div>
      )}
    </div>
  )
}
