ALTER TABLE seo_article_drafts ADD COLUMN featured_media_id INTEGER NULL;
ALTER TABLE seo_article_drafts ADD COLUMN featured_media_url TEXT NULL;
ALTER TABLE seo_article_drafts ADD COLUMN media_json TEXT NOT NULL DEFAULT '[]';
