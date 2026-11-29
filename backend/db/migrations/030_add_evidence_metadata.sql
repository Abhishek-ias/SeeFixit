-- ======================================================
-- 030: Add Upload & Cryptographic Metadata to issue_evidence (Phase 14 P0.1)
-- ======================================================

ALTER TABLE issue_evidence
    ADD COLUMN IF NOT EXISTS cloudinary_public_id VARCHAR(255),
    ADD COLUMN IF NOT EXISTS sha256 VARCHAR(64),
    ADD COLUMN IF NOT EXISTS mime_type VARCHAR(50),
    ADD COLUMN IF NOT EXISTS file_size_bytes INTEGER,
    ADD COLUMN IF NOT EXISTS width INTEGER,
    ADD COLUMN IF NOT EXISTS height INTEGER,
    ADD COLUMN IF NOT EXISTS storage_provider VARCHAR(30) DEFAULT 'legacy';
