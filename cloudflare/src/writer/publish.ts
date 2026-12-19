import { HTTPException } from 'hono/http-exception'
import { nowIso } from '../lib/db'
import { getSeoSiteById, getSiteWordPressCredentials } from '../seo/sites'
import { recordTrackedArticle } from '../seo/tracked-articles'
import { buildEvergreenSlug, publishArticleToWordPress } from '../seo/wp-publisher'
import type { CloudflareEnv } from '../lib/types'
import { DRAFT_SELECT_COLUMNS, mapDraftRowToDetail } from './mappers'
import type { DraftDbRow, PublishDraftInput, SeoDraftDetail } from './types'

async function loadDraftById(db: D1Database, draftId: number): Promise<SeoDraftDetail | null> {
  const row = await db
    .prepare(
      `SELECT ${DRAFT_SELECT_COLUMNS}
       FROM seo_article_drafts d
       LEFT JOIN seo_sites s ON s.id = d.site_id
       WHERE d.id = ?
       LIMIT 1`,
    )
    .bind(draftId)
    .first<DraftDbRow>()

  return row ? mapDraftRowToDetail(row) : null
}

export async function publishDraft(
  env: CloudflareEnv,
  draftId: number,
  input: PublishDraftInput = {},
): Promise<SeoDraftDetail> {
  let publicationMode: 'DRAFT' | 'PUBLISH' | 'FUTURE' = 'DRAFT'
  if (input.publicationMode !== undefined && input.publicationMode !== null) {
    if (
      input.publicationMode !== 'DRAFT' &&
      input.publicationMode !== 'PUBLISH' &&
      input.publicationMode !== 'FUTURE'
    ) {
      throw new HTTPException(400, {
        message: 'Chế độ xuất bản không hợp lệ (chỉ chấp nhận DRAFT, PUBLISH hoặc FUTURE).',
      })
    }
    publicationMode = input.publicationMode
  }

  let scheduledAtIso: string | null = null
  if (publicationMode === 'FUTURE') {
    if (typeof input.scheduledAt !== 'string' || !input.scheduledAt.trim()) {
      throw new HTTPException(400, {
        message: 'Vui lòng chọn ngày giờ hẹn đăng bài (scheduledAt).',
      })
    }
    const parsedDate = new Date(input.scheduledAt.trim())
    if (Number.isNaN(parsedDate.getTime())) {
      throw new HTTPException(400, {
        message: 'Thời gian hẹn đăng bài không hợp lệ.',
      })
    }
    if (parsedDate.getTime() <= Date.now() + 30_000) {
      throw new HTTPException(400, {
        message: 'Thời gian hẹn đăng bài phải ở trong tương lai.',
      })
    }
    scheduledAtIso = parsedDate.toISOString()
  }

  const existing = await loadDraftById(env.DB, draftId)
  if (!existing) {
    throw new HTTPException(404, { message: 'Không tìm thấy bản nháp bài viết.' })
  }

  if (existing.status !== 'READY' && existing.status !== 'PUBLISHED') {
    throw new HTTPException(409, {
      message: 'Bản nháp đang được xử lý hoặc chưa sẵn sàng để đẩy lên WordPress.',
    })
  }

  const site = await getSeoSiteById(env.DB, existing.siteId)
  if (!site || site.status !== 'ACTIVE') {
    throw new HTTPException(404, {
      message: 'Không tìm thấy website SEO đang hoạt động.',
    })
  }

  if (site.wpStatus !== 'CONNECTED') {
    throw new HTTPException(400, {
      message: 'Website chưa kết nối WordPress. Vui lòng kết nối WordPress trước khi đẩy bài.',
    })
  }

  const previousStatus: 'READY' | 'PUBLISHED' = existing.status

  const lockResult = await env.DB.prepare(
    `UPDATE seo_article_drafts
     SET status = 'PUBLISHING', updated_at = ?
     WHERE id = ? AND status = ?`,
  )
    .bind(nowIso(), draftId, previousStatus)
    .run()

  if (Number(lockResult.meta?.changes || 0) !== 1) {
    throw new HTTPException(409, {
      message: 'Bản nháp đang được đẩy lên WordPress hoặc trạng thái đã thay đổi.',
    })
  }

  try {
    const lockedDraft = await loadDraftById(env.DB, draftId)
    if (!lockedDraft) {
      throw new HTTPException(404, { message: 'Không tìm thấy bản nháp bài viết.' })
    }

    const credentials = await getSiteWordPressCredentials(env, site.id)
    if (!credentials) {
      throw new HTTPException(400, {
        message: 'Website chưa kết nối WordPress. Vui lòng kết nối WordPress trước khi đẩy bài.',
      })
    }

    const title = (lockedDraft.h1 || lockedDraft.seoTitle || lockedDraft.keyword).trim()
    const seoTitle = (lockedDraft.seoTitle || title).trim()
    const metaDescription = (lockedDraft.metaDescription || '').trim()
    const focusKeyword = (lockedDraft.focusKeyword || lockedDraft.keyword).trim()
    const seoKeywords = lockedDraft.seoKeywords
    const contentHtml = lockedDraft.renderedHtml.trim()

    if (!contentHtml) {
      throw new HTTPException(400, {
        message: 'Nội dung HTML của bản nháp đang trống, không thể đẩy lên WordPress.',
      })
    }

    const slug =
      lockedDraft.slug.trim() ||
      buildEvergreenSlug(title, site.brandProfile.slugPrefix || 'bai-viet')

    const published = await publishArticleToWordPress({
      site,
      credentials,
      title,
      seoTitle,
      metaDescription,
      focusKeyword,
      seoKeywords,
      contentHtml,
      slug,
      publicationMode,
      scheduledAt: scheduledAtIso,
      existingWpPostId: lockedDraft.wpPostId,
      featuredMediaId: lockedDraft.featuredMediaId,
      conflictMode: 'CONFLICT_409',
    })

    const wpStatus: 'draft' | 'publish' | 'future' =
      publicationMode === 'PUBLISH'
        ? 'publish'
        : publicationMode === 'FUTURE'
          ? 'future'
          : 'draft'
    const publishedAt = nowIso()

    await env.DB.prepare(
      `UPDATE seo_article_drafts
       SET status = 'PUBLISHED',
           wp_post_id = ?,
           wp_url = ?,
           wp_status = ?,
           slug = ?,
           error_message = NULL,
           published_at = ?,
           updated_at = ?
       WHERE id = ?`,
    )
      .bind(
        published.id,
        published.url,
        wpStatus,
        slug,
        publishedAt,
        publishedAt,
        draftId,
      )
      .run()

    try {
      await recordTrackedArticle(env.DB, {
        siteId: site.id,
        executionId: null,
        wpPostId: published.id,
        url: published.url,
        title: seoTitle,
        focusKeyword,
        wpStatus: wpStatus === 'future' ? 'draft' : wpStatus,
      })
    } catch (trackError) {
      console.warn(
        'Could not record tracked SEO article for writer draft:',
        trackError instanceof Error ? trackError.message : String(trackError),
      )
    }

    const refreshed = await loadDraftById(env.DB, draftId)
    if (!refreshed) {
      throw new HTTPException(404, { message: 'Không tìm thấy bản nháp bài viết.' })
    }
    return refreshed
  } catch (error) {
    await env.DB.prepare(
      `UPDATE seo_article_drafts
       SET status = ?, updated_at = ?
       WHERE id = ? AND status = 'PUBLISHING'`,
    )
      .bind(previousStatus, nowIso(), draftId)
      .run()

    if (error instanceof HTTPException) {
      throw error
    }
    const message = error instanceof Error ? error.message : 'Đẩy bài lên WordPress thất bại.'
    throw new HTTPException(502, {
      message: `Không thể đẩy bài lên WordPress: ${message}`,
    })
  }
}
