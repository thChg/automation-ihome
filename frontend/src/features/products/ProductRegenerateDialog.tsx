import { RefreshCw } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import type {
  AiSkillRecord,
  ProductDraftDetail,
  RegenerateProductDraftInput,
  SkillOverride,
} from '../../api'
import {
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Label,
  Textarea,
} from '../../components/ui'
import { SkillOverrideSelector } from '../skills'

export interface ProductRegenerateDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  draft: ProductDraftDetail | null
  skills: AiSkillRecord[]
  submitting: boolean
  onSubmit: (draftId: number, payload: RegenerateProductDraftInput) => Promise<unknown>
}

interface RegenerateFormBodyProps {
  draft: ProductDraftDetail
  skills: AiSkillRecord[]
  submitting: boolean
  onCancel: () => void
  onSubmit: (draftId: number, payload: RegenerateProductDraftInput) => Promise<unknown>
}

function RegenerateFormBody({
  draft,
  skills,
  submitting,
  onCancel,
  onSubmit,
}: RegenerateFormBodyProps) {
  const [instruction, setInstruction] = useState(draft.regenerateInstruction ?? '')
  const [skillOverride, setSkillOverride] = useState<SkillOverride>(draft.skillOverride)

  async function handleFormSubmit(event: FormEvent) {
    event.preventDefault()
    await onSubmit(draft.id, {
      instruction: instruction.trim() || undefined,
      skillOverride,
    })
  }

  return (
    <form
      onSubmit={(event) => void handleFormSubmit(event)}
      className="flex flex-1 flex-col overflow-hidden"
    >
      <DialogBody className="space-y-4">
        <div className="rounded-lg border border-border bg-muted/30 px-3 py-2 text-xs">
          <span className="text-muted-foreground">Sản phẩm: </span>
          <span className="font-semibold text-foreground">{draft.name}</span>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="product-regen-instruction" className="text-xs font-medium">
            Yêu cầu bổ sung khi viết lại (tùy chọn)
          </Label>
          <Textarea
            id="product-regen-instruction"
            rows={4}
            value={instruction}
            disabled={submitting}
            onChange={(event) => setInstruction(event.target.value)}
            placeholder="Ví dụ: Nhấn mạnh hơn vào khả năng tự giặt giẻ nước nóng, viết giọng văn tư vấn thực tế hơn, bổ sung phần so sánh nhu cầu gia đình có thú cưng..."
          />
        </div>

        <SkillOverrideSelector
          taskType="WOOCOMMERCE_PRODUCT_WRITING"
          siteId={draft.siteId}
          value={skillOverride}
          onChange={setSkillOverride}
          skills={skills}
          disabled={submitting}
          compact
        />
      </DialogBody>

      <DialogFooter>
        <Button type="button" variant="outline" disabled={submitting} onClick={onCancel}>
          Hủy
        </Button>
        <Button type="submit" loading={submitting}>
          <RefreshCw className="h-3.5 w-3.5" />
          Viết lại sản phẩm
        </Button>
      </DialogFooter>
    </form>
  )
}

export function ProductRegenerateDialog({
  open,
  onOpenChange,
  draft,
  skills,
  submitting,
  onSubmit,
}: ProductRegenerateDialogProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!submitting) onOpenChange(next)
      }}
    >
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>Viết lại nội dung sản phẩm bằng AI</DialogTitle>
          <DialogDescription>
            Thêm hướng dẫn chỉnh sửa hoặc đổi Bộ Skill áp dụng rồi đưa bản nháp sản phẩm vào hàng
            chờ AI biên tập lại chuẩn SEO.
          </DialogDescription>
        </DialogHeader>
        {draft && (
          <RegenerateFormBody
            key={`${draft.id}:${draft.updatedAt}:${open ? 'open' : 'closed'}`}
            draft={draft}
            skills={skills}
            submitting={submitting}
            onCancel={() => onOpenChange(false)}
            onSubmit={onSubmit}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}
