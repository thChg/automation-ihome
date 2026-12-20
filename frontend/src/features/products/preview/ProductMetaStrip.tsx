import { Cpu, Globe, Layers, Sparkles } from 'lucide-react'
import type { ProductDraftDetail, SeoSite } from '../../../api'
import { Badge } from '../../../components/ui'
import { formatNumber } from '../../../lib/utils'

export interface ProductMetaStripProps {
  draft: ProductDraftDetail
  site: SeoSite | null
}

export function ProductMetaStrip({ draft, site }: ProductMetaStripProps) {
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
