-- Migration 026: Before-and-After Remediation Audit and Citizen Dispute Photographic Proof
-- Extends civic issues and evidence tracking with visual audit sign-off and dispute evidence proof.

-- Add dispute evidence URL and before/after verification fields to civic_issues
ALTER TABLE civic_issues
    ADD COLUMN IF NOT EXISTS dispute_evidence_url VARCHAR(500),
    ADD COLUMN IF NOT EXISTS before_after_verified BOOLEAN DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS verified_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS verified_at TIMESTAMP WITH TIME ZONE;

-- Add evidence_type column to issue_evidence if not present
ALTER TABLE issue_evidence
    ADD COLUMN IF NOT EXISTS evidence_type VARCHAR(50) DEFAULT 'RESOLUTION_PROOF';
