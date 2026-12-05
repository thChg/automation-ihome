import { useState } from 'react'
import type { SeoUrlTask } from '../../api'

interface SeoDiffModalProps {
  task: SeoUrlTask
  busy: boolean
  error: string
  onClose: () => void
  onApprove: (overrides: {
    seoTitle: string
    seoDescription: string
    applyFaq: boolean
    replaceExistingFaq: boolean
    faqHtml: string
  }) => void
  onReject: () => void
}

export function SeoDiffModal({ task, busy, error, onClose, onApprove, onReject }: SeoDiffModalProps) {
  const before = task.beforeJson
  const proposal = task.proposalJson
  const isProduct = task.postType === 'product' || before?.postType === 'product'
  const hasFlatsome = Boolean(before?.hasFlatsomeShortcodes)
  const hasExistingFaq = Boolean(task.hasExistingFaq || before?.hasExistingFaq)

  const [seoTitle, setSeoTitle] = useState(proposal?.new_rank_math_title || '')
  const [seoDescription, setSeoDescription] = useState(proposal?.new_rank_math_description || '')
  const [faqHtml, setFaqHtml] = useState(proposal?.suggested_faq_html || '')
  const [applyFaq, setApplyFaq] = useState(
    !isProduct && !hasFlatsome && Boolean(proposal?.suggested_faq_html) && !hasExistingFaq,
  )
  const [replaceExistingFaq, setReplaceExistingFaq] = useState(false)

  const titleHasAmp = seoTitle.includes('&')
  const descHasAmp = seoDescription.includes('&')
  const canEditFaq = !isProduct && !hasFlatsome && Boolean(faqHtml.trim())
  const wpOrigin = (() => {
    try {
      return new URL(task.url).origin
    } catch {
      return 'https://ihomestore.vn'
    }
  })()
  const wpAdminEditUrl = task.wpPostId ? `${wpOrigin}/wp-admin/post.php?post=${task.wpPostId}&action=edit` : null

  return (
    <div className="job-modal-backdrop" role="presentation" onMouseDown={onClose}>
      <section
        className="job-modal seo-diff-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Chi tiết đề xuất SEO"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="seo-modal-header">
          <div>
            <p className="eyebrow">
              {task.issueType} · {task.postType || 'unknown'} · Tự tin {task.confidenceScore ?? '-'}%
            </p>
            <h2>{task.url}</h2>
          </div>
          <button type="button" onClick={onClose} aria-label="Đóng">
            ×
          </button>
        </header>

        {error && <p className="automation-error" role="alert">{error}</p>}

        {task.guardrailIssues.length > 0 && (
          <div className="seo-warning-box">
            <strong>Cảnh báo Guardrail ({task.guardrailIssues.length}):</strong>
            <ul>
              {task.guardrailIssues.map((issue) => (
                <li key={issue}>{issue}</li>
              ))}
            </ul>
          </div>
        )}

        {proposal?.reason && (
          <div className="seo-reason-box">
            <strong>Lý do AI đề xuất:</strong> {proposal.reason}
          </div>
        )}

        <div className="seo-diff-grid">
          <div className="seo-diff-col">
            <h3>Trước tối ưu (Hiện tại trên WP)</h3>
            <div className="seo-field-readonly">
              <label>Post Title (H1 — không tự sửa)</label>
              <p>{before?.title || '—'}</p>
            </div>
            <div className="seo-field-readonly">
              <label>Primary Focus Keyword</label>
              <p><code>{before?.rankMath?.focusKeyword || '(Chưa có)'}</code></p>
            </div>
            <div className="seo-field-readonly">
              <label>Rank Math SEO Title</label>
              <p>{before?.rankMath?.seoTitle || '(Dùng mặc định)'}</p>
            </div>
            <div className="seo-field-readonly">
              <label>Rank Math Meta Description</label>
              <p>{before?.rankMath?.description || '(Chưa có)'}</p>
            </div>
          </div>

          <div className="seo-diff-col">
            <h3>Sau tối ưu (Chỉnh nhanh trước khi duyệt)</h3>
            <label className="seo-edit-field">
              <span>
                SEO Title mới{' '}
                <em className={seoTitle.length < 35 || seoTitle.length > 60 || titleHasAmp ? 'seo-count-bad' : 'seo-count-ok'}>
                  ({seoTitle.length}/60 ký tự{titleHasAmp ? ' · cấm dấu &' : ''})
                </em>
              </span>
              <input value={seoTitle} onChange={(e) => setSeoTitle(e.target.value)} />
            </label>

            <label className="seo-edit-field">
              <span>
                Meta Description mới{' '}
                <em className={seoDescription.length < 120 || seoDescription.length > 155 || descHasAmp ? 'seo-count-bad' : 'seo-count-ok'}>
                  ({seoDescription.length}/155 ký tự{descHasAmp ? ' · CẤM dùng dấu &' : ''})
                </em>
              </span>
              <textarea rows={3} value={seoDescription} onChange={(e) => setSeoDescription(e.target.value)} />
            </label>

            {isProduct && (
              <p className="seo-lock-note">Sản phẩm WooCommerce bị khóa chỉ sửa Rank Math Meta để bảo vệ giao diện bán hàng.</p>
            )}
            {!isProduct && hasFlatsome && (
              <p className="seo-lock-note">Bài viết dùng Flatsome UX Builder — khóa chỉ sửa Rank Math Meta.</p>
            )}

            {!isProduct && !hasFlatsome && (
              <div className="seo-faq-editor">
                <label className="seo-checkbox-row">
                  <input
                    type="checkbox"
                    checked={applyFaq}
                    disabled={!canEditFaq}
                    onChange={(e) => setApplyFaq(e.target.checked)}
                  />
                  <span>Áp dụng khối FAQ vào cuối bài viết</span>
                </label>

                {hasExistingFaq && (
                  <label className="seo-checkbox-row seo-warn-check">
                    <input
                      type="checkbox"
                      checked={replaceExistingFaq}
                      disabled={!applyFaq}
                      onChange={(e) => setReplaceExistingFaq(e.target.checked)}
                    />
                    <span>Bài đã có mục FAQ — thay thế mục FAQ hiện có (mặc định chỉ cập nhật Meta)</span>
                  </label>
                )}

                <label className="seo-edit-field">
                  <span>FAQ HTML đề xuất</span>
                  <textarea
                    rows={4}
                    value={faqHtml}
                    placeholder="<h2>Câu hỏi thường gặp</h2>..."
                    onChange={(e) => setFaqHtml(e.target.value)}
                  />
                </label>
              </div>
            )}
          </div>
        </div>

        {proposal && proposal.content_recommendations.length > 0 && (
          <div className="seo-checklist-box">
            <div className="seo-checklist-head">
              <strong>Gợi ý chỉnh sửa nội dung thủ công (không tự ghi đè thân bài)</strong>
              {wpAdminEditUrl && (
                <a href={wpAdminEditUrl} target="_blank" rel="noreferrer">
                  Mở bài trong wp-admin ↗
                </a>
              )}
            </div>
            <ul>
              {proposal.content_recommendations.map((rec) => (
                <li key={rec}>{rec}</li>
              ))}
            </ul>
          </div>
        )}

        {task.topQueriesJson.length > 0 && (
          <div className="seo-queries-box">
            <strong>Top từ khóa GSC (28 ngày)</strong>
            <div className="seo-queries-chips">
              {task.topQueriesJson.slice(0, 10).map((q) => (
                <span key={q.query} className="seo-query-chip">
                  {q.query} ({q.clicks} clicks · #{q.position.toFixed(1)})
                </span>
              ))}
            </div>
          </div>
        )}

        <footer className="seo-modal-footer">
          <button type="button" className="seo-btn-secondary" onClick={onClose} disabled={busy}>
            Đóng
          </button>
          {task.status !== 'APPLIED' && (
            <>
              <button type="button" className="seo-btn-danger" onClick={onReject} disabled={busy}>
                Từ chối (Skip)
              </button>
              <button
                type="button"
                className="seo-btn-primary"
                disabled={busy}
                onClick={() =>
                  onApprove({
                    seoTitle,
                    seoDescription,
                    applyFaq: canEditFaq && applyFaq && (!hasExistingFaq || replaceExistingFaq),
                    replaceExistingFaq,
                    faqHtml,
                  })
                }
              >
                {busy ? 'Đang áp dụng...' : 'Approve & Apply lên WordPress'}
              </button>
            </>
          )}
        </footer>
      </section>
    </div>
  )
}
