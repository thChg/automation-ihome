import { HTTPException } from 'hono/http-exception'
import { json, nowIso } from '../lib/db'
import {
  getSeoSiteById,
  getSiteWooCommerceCredentials,
  getSiteWordPressCredentials,
} from '../seo/sites'
import { buildEvergreenSlug } from '../seo/wp-publisher'
import type { CloudflareEnv } from '../lib/types'
import { mapProductDraftRowToDetail, PRODUCT_DRAFT_SELECT_COLUMNS } from './service-mappers'
import type {
  ProductDraftDbRow,
  ProductDraftImage,
  PublishProductDraftInput,
  UploadedProductMedia,
  WcProductDraftDetail,
} from './types'
import {
  ensureDistinctImageAlts,
  insertInlineImagesIntoHtml,
  publishProductToWooCommerce,
  uploadImageToWordPressMedia,
} from './wc-client'

async function loadDraftById(db: D1Database, draftId: number): Promise<WcProductDraftDetail | null> {
  const row = await db
    .prepare(
      `SELECT ${PRODUCT_DRAFT_SELECT_COLUMNS}
       FROM wc_product_drafts d
       LEFT JOIN seo_sites s ON s.id = d.site_id
       WHERE d.id = ?
       LIMIT 1`,
    )
    .bind(draftId)
    .first<ProductDraftDbRow>()

  return row ? mapProductDraftRowToDetail(row) : null
}

function parsePublishMode(
  input: PublishProductDraftInput,
  defaultMode: 'DRAFT' | 'PUBLISH' = 'DRAFT',
): 'DRAFT' | 'PUBLISH' {
  const raw = input.status !== undefined ? input.status : input.publicationMode
  if (raw === undefined || raw === null || raw === '') return defaultMode
  if (typeof raw === 'string') {
    const upper = raw.trim().toUpperCase()
    if (upper === 'DRAFT' || upper === 'PUBLISH') return upper
  }
  throw new HTTPException(400, {
    message: 'Chế độ xuất bản không hợp lệ (chỉ chấp nhận DRAFT hoặc PUBLISH).',
  })
}

export async function publishProductDraft(
  env: CloudflareEnv,
  draftId: number,
  input: PublishProductDraftInput = {},
): Promise<WcProductDraftDetail> {
  const existing = await loadDraftById(env.DB, draftId)
  if (!existing) {
    throw new HTTPException(404, { message: 'Không tìm thấy bản nháp sản phẩm.' })
  }

  const defaultMode: 'DRAFT' | 'PUBLISH' =
    existing.wcStatus === 'publish' ? 'PUBLISH' : 'DRAFT'
  const publicationMode = parsePublishMode(input, defaultMode)

  if (existing.status !== 'READY' && existing.status !== 'PUBLISHED') {
    throw new HTTPException(409, {
      message: 'Bản nháp chưa sẵn sàng hoặc đang được xử lý, không thể đẩy lên WooCommerce.',
    })
  }

  const site = await getSeoSiteById(env.DB, existing.siteId)
  if (!site || site.status !== 'ACTIVE') {
    throw new HTTPException(404, {
      message: 'Không tìm thấy website SEO đang hoạt động.',
    })
  }

  const [wcCredentials, wpCredentials] = await Promise.all([
    getSiteWooCommerceCredentials(env, site.id),
    getSiteWordPressCredentials(env, site.id),
  ])

  if (!wcCredentials) {
    throw new HTTPException(400, {
      message: 'Website chưa kết nối WooCommerce REST API. Vui lòng cấu hình Consumer Key & Secret trong trang Cấu hình.',
    })
  }

  if (!wpCredentials) {
    throw new HTTPException(400, {
      message: 'Website chưa kết nối WordPress (cần để tải ảnh lên Media Library và đồng bộ Rank Math SEO).',
    })
  }

  if (!existing.name.trim()) {
    throw new HTTPException(400, { message: 'Tên sản phẩm đang trống, không thể đẩy lên WooCommerce.' })
  }

  if (!existing.descriptionHtml.trim()) {
    throw new HTTPException(400, { message: 'Mô tả chi tiết sản phẩm đang trống, không thể đẩy lên WooCommerce.' })
  }

  const previousStatus: 'READY' | 'PUBLISHED' = existing.status
  const previousUpdatedAt = existing.updatedAt
  const lockTimestamp = nowIso()

  // Atomic publish lock with TOCTOU ABA guard
  const lockResult = await env.DB.prepare(
    `UPDATE wc_product_drafts
     SET status = 'PUBLISHING', updated_at = ?
     WHERE id = ? AND status = ? AND updated_at = ?`,
  )
    .bind(lockTimestamp, draftId, previousStatus, previousUpdatedAt)
    .run()

  if (Number(lockResult.meta?.changes || 0) !== 1) {
    throw new HTTPException(409, {
      message: 'Bản nháp đang được đẩy lên WooCommerce hoặc đã bị thay đổi đồng thời.',
    })
  }

  let mediaUploadedInAttempt = false
  let latestSelectedImages: ProductDraftImage[] | null = null
  let latestUploadedMedia: UploadedProductMedia[] | null = null

  try {
    const lockedDraft = await loadDraftById(env.DB, draftId)
    if (!lockedDraft) {
      throw new HTTPException(404, { message: 'Không tìm thấy bản nháp sản phẩm.' })
    }

    const slug =
      lockedDraft.slug.trim() ||
      buildEvergreenSlug(lockedDraft.name, 'san-pham')

    // Order images: featured first, then gallery
    const orderedImages = [...lockedDraft.selectedImages].sort((a, b) => {
      if (Boolean(a.isFeatured) === Boolean(b.isFeatured)) return 0
      return a.isFeatured ? -1 : 1
    })

    const distinctAlts = ensureDistinctImageAlts({
      images: orderedImages,
      productName: lockedDraft.name,
      focusKeyword: lockedDraft.focusKeyword,
      specs: lockedDraft.specs,
    })

    const workingImages: ProductDraftImage[] = orderedImages.map((img, idx) => ({
      ...img,
      altText: distinctAlts[idx] || img.altText,
      isFeatured: idx === 0,
    }))
    const uploadedMedia: UploadedProductMedia[] = []

    for (let idx = 0; idx < orderedImages.length; idx += 1) {
      const img = orderedImages[idx]
      const fallbackAlt = (
        distinctAlts[idx]?.trim() ||
        img.altText?.trim() ||
        `${lockedDraft.name} - ảnh ${idx + 1}`
      ).slice(0, 125)

      if (img.wpMediaId && img.wpMediaUrl) {
        uploadedMedia.push({
          mediaId: img.wpMediaId,
          sourceUrl: img.wpMediaUrl,
          altText: fallbackAlt,
          isFeatured: idx === 0,
          ...(img.sourceUrl ? { originalUrl: img.sourceUrl } : {}),
        })
        workingImages[idx] = {
          ...img,
          altText: fallbackAlt,
          isFeatured: idx === 0,
        }
        continue
      }

      if (!img.base64Data && !img.sourceUrl) continue

      const uploaded = await uploadImageToWordPressMedia({
        wpCredentials,
        sourceUrl: img.sourceUrl,
        base64Data: img.base64Data,
        contentType: img.contentType,
        filenameSlug: slug || lockedDraft.name,
        index: idx + 1,
        altText: fallbackAlt,
      })

      uploadedMedia.push({
        mediaId: uploaded.mediaId,
        sourceUrl: uploaded.sourceUrl,
        altText: uploaded.altText || fallbackAlt,
        isFeatured: idx === 0,
        ...(img.sourceUrl ? { originalUrl: img.sourceUrl } : {}),
      })
      workingImages[idx] = {
        id: img.id,
        ...(img.sourceUrl ? { sourceUrl: img.sourceUrl } : {}),
        altText: uploaded.altText || fallbackAlt,
        isFeatured: idx === 0,
        wpMediaId: uploaded.mediaId,
        wpMediaUrl: uploaded.sourceUrl,
      }
      mediaUploadedInAttempt = true
      latestSelectedImages = workingImages
      latestUploadedMedia = uploadedMedia
    }

    const updatedSelectedImages = workingImages.filter(
      (img) => Boolean(img.wpMediaId || img.base64Data || img.sourceUrl),
    )

    const finalDescriptionHtml =
      lockedDraft.insertInlineImages && uploadedMedia.length > 0
        ? insertInlineImagesIntoHtml(
            lockedDraft.descriptionHtml,
            uploadedMedia.map((m) => ({ sourceUrl: m.sourceUrl, altText: m.altText })),
          )
        : lockedDraft.descriptionHtml

    const published = await publishProductToWooCommerce({
      site,
      wcCredentials,
      wpCredentials,
      name: lockedDraft.name,
      slug,
      shortDescriptionHtml: lockedDraft.shortDescriptionHtml,
      descriptionHtml: finalDescriptionHtml,
      regularPrice: lockedDraft.regularPrice,
      salePrice: lockedDraft.salePrice,
      sku: lockedDraft.sku,
      stockStatus: lockedDraft.stockStatus,
      categoryIds: lockedDraft.categoryIds,
      mediaIds: uploadedMedia.map((m) => m.mediaId),
      specs: lockedDraft.specs,
      publicationMode,
      existingWcProductId: lockedDraft.wcProductId,
      focusKeyword: lockedDraft.focusKeyword,
      seoKeywords: lockedDraft.seoKeywords,
      seoTitle: lockedDraft.seoTitle,
      metaDescription: lockedDraft.metaDescription,
    })

    const wcStatus: 'draft' | 'publish' = published.status === 'publish' ? 'publish' : 'draft'
    const publishedAt = nowIso()

    await env.DB.prepare(
      `UPDATE wc_product_drafts
       SET status = 'PUBLISHED',
           wc_product_id = ?,
           wc_url = ?,
           wc_status = ?,
           slug = ?,
           description_html = ?,
           source_images_json = ?,
           uploaded_media_json = ?,
           error_message = NULL,
           published_at = ?,
           updated_at = ?
       WHERE id = ?`,
    )
      .bind(
        published.id,
        published.url,
        wcStatus,
        slug,
        finalDescriptionHtml,
        json(updatedSelectedImages),
        json(uploadedMedia),
        publishedAt,
        publishedAt,
        draftId,
      )
      .run()

    const refreshed = await loadDraftById(env.DB, draftId)
    if (!refreshed) {
      throw new HTTPException(404, { message: 'Không tìm thấy bản nháp sản phẩm.' })
    }
    return refreshed
  } catch (error) {
    const errorMessage =
      error instanceof HTTPException
        ? error.message
        : error instanceof Error
          ? error.message
          : 'Đẩy sản phẩm lên WooCommerce thất bại.'

    if (mediaUploadedInAttempt && latestSelectedImages && latestUploadedMedia) {
      await env.DB.prepare(
        `UPDATE wc_product_drafts
         SET status = ?,
             error_message = ?,
             source_images_json = ?,
             uploaded_media_json = ?,
             updated_at = ?
         WHERE id = ? AND status = 'PUBLISHING'`,
      )
        .bind(
          previousStatus,
          errorMessage,
          json(latestSelectedImages),
          json(latestUploadedMedia),
          nowIso(),
          draftId,
        )
        .run()
    } else {
      await env.DB.prepare(
        `UPDATE wc_product_drafts
         SET status = ?, error_message = ?, updated_at = ?
         WHERE id = ? AND status = 'PUBLISHING'`,
      )
        .bind(previousStatus, errorMessage, nowIso(), draftId)
        .run()
    }

    if (error instanceof HTTPException) {
      throw error
    }
    throw new HTTPException(502, {
      message: `Không thể đẩy sản phẩm lên WooCommerce: ${errorMessage}`,
    })
  }
}
