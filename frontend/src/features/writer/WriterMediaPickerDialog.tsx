import { Image as ImageIcon, Loader2, Search } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { writerApi, type WordPressMediaCandidate } from '../../api'
import { extractApiError } from '../../lib/utils'
import {
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
} from '../../components/ui'
import { cn } from '../../lib/utils'

interface WriterMediaPickerDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  siteId: number | null
  initialQuery?: string
  selectedMediaId: number | null
  onSelect: (media: WordPressMediaCandidate) => void
}

export function WriterMediaPickerDialog({
  open,
  onOpenChange,
  siteId,
  initialQuery = '',
  selectedMediaId,
  onSelect,
}: WriterMediaPickerDialogProps) {
  const [query, setQuery] = useState(initialQuery)
  const [items, setItems] = useState<WordPressMediaCandidate[]>([])
  const [loading, setLoading] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')

  useEffect(() => {
    if (!open || !siteId) return
    let active = true
    async function loadInitial() {
      setLoading(true)
      setErrorMessage('')
      try {
        const res = await writerApi.listMedia(siteId!, initialQuery)
        if (active) setItems(res.data.items)
      } catch (error) {
        if (active) {
          const msg = extractApiError(error, 'Không thể tải thư viện WordPress Media.')
          setErrorMessage(msg)
        }
      } finally {
        if (active) setLoading(false)
      }
    }
    void loadInitial()
    return () => {
      active = false
    }
  }, [initialQuery, open, siteId])

  async function handleSearch() {
    if (!siteId) return
    setLoading(true)
    setErrorMessage('')
    try {
      const res = await writerApi.listMedia(siteId, query)
      setItems(res.data.items)
    } catch (error) {
      const msg = extractApiError(error, 'Không thể tìm ảnh trong WordPress Media.')
      setErrorMessage(msg)
      toast.error(msg)
    } finally {
      setLoading(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[85vh] flex flex-col">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ImageIcon className="h-4 w-4 text-primary" />
            Chọn ảnh từ WordPress Media
          </DialogTitle>
          <DialogDescription>
            Chọn ảnh đại diện (Featured Image) có sẵn trên thư viện Media của website WordPress.
          </DialogDescription>
        </DialogHeader>

        <DialogBody className="space-y-4">
        <div className="flex items-center gap-2">
          <Input
            value={query}
            disabled={loading}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Tìm theo tên ảnh, tiêu đề hoặc alt text…"
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                void handleSearch()
              }
            }}
          />
          <Button type="button" variant="outline" loading={loading} onClick={() => void handleSearch()}>
            <Search className="h-4 w-4" />
            Tìm
          </Button>
        </div>

        {errorMessage && (
          <p className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {errorMessage}
          </p>
        )}

        <div className="min-h-[220px]">
          {loading ? (
            <div className="flex flex-col items-center justify-center gap-2 py-12 text-xs text-muted-foreground">
              <Loader2 className="h-5 w-5 animate-spin text-primary" />
              Đang tải ảnh từ WordPress Media…
            </div>
          ) : items.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border bg-muted/20 px-4 py-10 text-center text-xs text-muted-foreground">
              Không tìm thấy ảnh phù hợp trong WordPress Media.
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
              {items.map((media) => {
                const isSelected = selectedMediaId === media.id
                return (
                  <button
                    key={media.id}
                    type="button"
                    onClick={() => {
                      onSelect(media)
                      onOpenChange(false)
                    }}
                    className={cn(
                      'group overflow-hidden rounded-lg border text-left transition-colors cursor-pointer',
                      isSelected
                        ? 'border-primary ring-2 ring-primary/30'
                        : 'border-border hover:border-primary/60',
                    )}
                  >
                    <div className="aspect-square w-full overflow-hidden bg-muted">
                      <img
                        src={media.url}
                        alt={media.altText || media.title || media.filename}
                        loading="lazy"
                        className="h-full w-full object-cover transition-transform group-hover:scale-105"
                      />
                    </div>
                    <div className="p-2 space-y-0.5">
                      <p className="truncate text-[11px] font-medium text-foreground">
                        {media.title || media.filename || `#${media.id}`}
                      </p>
                      <p className="truncate font-mono text-[10px] text-muted-foreground">
                        ID #{media.id}
                        {media.width && media.height ? ` · ${media.width}×${media.height}` : ''}
                      </p>
                    </div>
                  </button>
                )
              })}
            </div>
          )}
        </div>
        </DialogBody>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Đóng
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
