import { Label } from '../../components/ui'
import { cn } from '../../lib/utils'

interface SeoMetaReadonlyFieldProps {
  label: string
  value: string
  mono?: boolean
  relaxed?: boolean
  variant?: 'card' | 'muted'
}

export function SeoMetaReadonlyField({
  label,
  value,
  mono = false,
  relaxed = false,
  variant = 'card',
}: SeoMetaReadonlyFieldProps) {
  return (
    <div className="space-y-1">
      <Label className="text-muted-foreground">{label}</Label>
      <p
        className={cn(
          'rounded-md border border-border px-3 py-2 text-xs text-foreground',
          variant === 'muted' ? 'bg-muted/20 font-medium' : 'bg-card',
          mono && 'font-mono',
          relaxed && 'leading-relaxed',
        )}
      >
        {value}
      </p>
    </div>
  )
}
