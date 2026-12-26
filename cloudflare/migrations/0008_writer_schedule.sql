ALTER TABLE seo_article_drafts ADD COLUMN scheduled_at TEXT;
ALTER TABLE seo_article_drafts ADD COLUMN auto_publish_scheduled INTEGER NOT NULL DEFAULT 0;
