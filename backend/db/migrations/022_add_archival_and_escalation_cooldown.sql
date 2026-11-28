-- ======================================================
-- Migration 022: Archival Retention & SLA Escalation Cooldown
-- Adds regulatory data retention archival columns and alert
-- deduplication cooldown timestamps to civic issues.
-- ======================================================

ALTER TABLE civic_issues
ADD COLUMN IF NOT EXISTS is_archived BOOLEAN NOT NULL DEFAULT FALSE,
ADD COLUMN IF NOT EXISTS archived_at TIMESTAMP WITH TIME ZONE NULL,
ADD COLUMN IF NOT EXISTS last_escalation_alert_at TIMESTAMP WITH TIME ZONE NULL;

CREATE INDEX IF NOT EXISTS idx_civic_issues_archived ON civic_issues(is_archived);
CREATE INDEX IF NOT EXISTS idx_civic_issues_archived_status ON civic_issues(is_archived, status);
CREATE INDEX IF NOT EXISTS idx_civic_issues_last_alert ON civic_issues(last_escalation_alert_at);
