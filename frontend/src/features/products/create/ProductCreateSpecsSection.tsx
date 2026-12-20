import { ClipboardPaste, Plus, Trash2 } from 'lucide-react'
import { Button, Input, Textarea } from '../../../components/ui'
import type { SpecRow } from './create-helpers'

export interface ProductCreateSpecsSectionProps {
  specs: SpecRow[]
  creating: boolean
  pasteSpecsOpen: boolean
  pasteSpecsText: string
  onTogglePasteOpen: () => void
  onPasteTextChange: (value: string) => void
  onApplyPastedSpecs: () => void
  onAddSpecRow: () => void
  onUpdateSpecRow: (id: string, field: 'name' | 'value', nextVal: string) => void
  onRemoveSpecRow: (id: string) => void
}

export function ProductCreateSpecsSection({
  specs,
  creating,
  pasteSpecsOpen,
  pasteSpecsText,
  onTogglePasteOpen,
  onPasteTextChange,
  onApplyPastedSpecs,
  onAddSpecRow,
  onUpdateSpecRow,
  onRemoveSpecRow,
}: ProductCreateSpecsSectionProps) {
  return (
    <section className="space-y-2.5 rounded-lg border border-border bg-card p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-foreground">
          Bước 3 · Thông số kỹ thuật ({specs.length})
        </h3>
        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={creating}
            onClick={onTogglePasteOpen}
            className="h-7 px-2 text-[11px]"
          >
            <ClipboardPaste className="h-3 w-3" />
            Dán danh sách nhanh
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={creating}
            onClick={onAddSpecRow}
            className="h-7 px-2 text-[11px]"
          >
            <Plus className="h-3 w-3" />
            Thêm thông số
          </Button>
        </div>
      </div>

      {pasteSpecsOpen && (
        <div className="space-y-2 rounded-md border border-dashed border-border bg-muted/25 p-2.5">
          <Textarea
            rows={3}
            value={pasteSpecsText}
            disabled={creating}
            onChange={(event) => onPasteTextChange(event.target.value)}
            placeholder={'Mỗi dòng 1 thông số (dạng "Tên: Giá trị" hoặc copy từ bảng Excel):\nLực hút: 10.000 Pa\nDung lượng pin: 5.200 mAh'}
            className="text-xs"
          />
          <div className="flex justify-end gap-1.5">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={onTogglePasteOpen}
              className="h-7 text-xs"
            >
              Đóng
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={!pasteSpecsText.trim()}
              onClick={onApplyPastedSpecs}
              className="h-7 text-xs"
            >
              Thêm vào bảng
            </Button>
          </div>
        </div>
      )}

      {specs.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          Chưa có thông số kỹ thuật. Bạn có thể lấy từ URL hãng, bấm "Thêm thông số" hoặc
          "Dán danh sách nhanh".
        </p>
      ) : (
        <div className="space-y-1.5">
          {specs.map((row) => (
            <div key={row.id} className="flex items-center gap-1.5">
              <Input
                value={row.name}
                disabled={creating}
                onChange={(event) => onUpdateSpecRow(row.id, 'name', event.target.value)}
                placeholder="Tên thông số"
                className="h-8 text-xs"
              />
              <Input
                value={row.value}
                disabled={creating}
                onChange={(event) => onUpdateSpecRow(row.id, 'value', event.target.value)}
                placeholder="Giá trị"
                className="h-8 text-xs"
              />
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                disabled={creating}
                aria-label="Xóa thông số"
                onClick={() => onRemoveSpecRow(row.id)}
                className="shrink-0 text-muted-foreground hover:text-destructive"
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
