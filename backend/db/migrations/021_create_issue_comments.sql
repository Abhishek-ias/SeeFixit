-- ======================================================
-- Migration 021: Citizen & Authority Discussion Engine
-- Enables public and official field commentary on civic issues,
-- facilitating bidirectional communication between citizens and authorities.
-- ======================================================

CREATE TABLE IF NOT EXISTS issue_comments (
    id SERIAL PRIMARY KEY,
    civic_issue_id INT NOT NULL REFERENCES civic_issues(id) ON DELETE CASCADE,
    user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    comment TEXT NOT NULL,
    is_official_response BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_issue_comments_civic_issue_id ON issue_comments(civic_issue_id);
CREATE INDEX IF NOT EXISTS idx_issue_comments_created_at ON issue_comments(created_at ASC);
CREATE INDEX IF NOT EXISTS idx_issue_comments_user_id ON issue_comments(user_id);
