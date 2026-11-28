-- ======================================================
-- Migration 024: Citizen Resolution Appeal & Dispute Tracking
-- Adds dispute status, timestamps, and adjudication fields to civic_issues.
-- ======================================================

ALTER TABLE civic_issues
ADD COLUMN IF NOT EXISTS is_disputed BOOLEAN NOT NULL DEFAULT FALSE,
ADD COLUMN IF NOT EXISTS disputed_at TIMESTAMP WITH TIME ZONE NULL,
ADD COLUMN IF NOT EXISTS dispute_reason TEXT NULL,
ADD COLUMN IF NOT EXISTS dispute_adjudication JSONB NULL;

CREATE INDEX IF NOT EXISTS idx_civic_issues_is_disputed ON civic_issues(is_disputed);
