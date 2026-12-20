import { Plus, Trash2 } from 'lucide-react'
import { Button, Input } from '../../../components/ui'
import type { EditableSpecRow } from './preview-helpers'

export interface ProductPreviewSpecsSectionProps {
  specs: EditableSpecRow[]
  isBusy: boolean
  onAddSpecRow: () => void
  onUpdateSpecRow: (id: string, field: 'name' | 'value', nextValue: string) => void
  onRemoveSpecRow: (id: string) => void
}

export function ProductPreviewSpecsSection({
  specs,
  isBusy,
  onAddSpecRow,
  onUpdateSpecRow,
  onRemoveSpecRow,
}: ProductPreviewSpecsSectionProps) {
  return (
    <section className="space-y-2.5" aria-label="Thông số kỹ thuật">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Thông số kỹ thuật ({specs.length})
        </h3>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={isBusy}
          onClick={onAddSpecRow}
          className="h-7 px-2 text-xs"
        >
          <Plus className="h-3 w-3" />
          Thêm thông số
        </Button>
      </div>

      {specs.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border bg-muted/20 px-3 py-2.5 text-xs text-muted-foreground">
          Chưa có thông số kỹ thuật. Nhấn &ldquo;Thêm thông số&rdquo; để bổ sung bảng thông số
          cho sản phẩm.
        </p>
      ) : (
        <div className="space-y-2 rounded-lg border border-border bg-muted/15 p-3">
          {specs.map((row, index) => (
            <div key={row.id} className="grid grid-cols-[1fr_1.4fr_auto] items-center gap-2">
              <Input
                value={row.name}
                disabled={isBusy}
                onChange={(event) => onUpdateSpecRow(row.id, 'name', event.target.value)}
                placeholder="Tên thông số (VD: Lực hút)"
                aria-label={`Tên thông số ${index + 1}`}
                className="h-8 text-xs"
              />
              <Input
                value={row.value}
                disabled={isBusy}
                onChange={(event) => onUpdateSpecRow(row.id, 'value', event.target.value)}
                placeholder="Giá trị (VD: 10.000 Pa)"
                aria-label={`Giá trị thông số ${index + 1}`}
                className="h-8 text-xs"
              />
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                disabled={isBusy}
                aria-label={`Xóa thông số ${index + 1}`}
                onClick={() => onRemoveSpecRow(row.id)}
                className="text-muted-foreground hover:text-destructive"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}
