-- ======================================================
-- Migration 020: Municipal Outbound Webhook Integration Hub
-- Enables real-time event dispatching to external municipal ticketing,
-- emergency response, and state monitoring platforms.
-- ======================================================

CREATE TABLE IF NOT EXISTS municipal_webhooks (
    id SERIAL PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    target_url TEXT NOT NULL,
    secret_key VARCHAR(255) NOT NULL,
    events TEXT[] NOT NULL DEFAULT ARRAY['ISSUE_CREATED', 'ISSUE_ESCALATED', 'ISSUE_RESOLVED'],
    is_active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS webhook_deliveries (
    id SERIAL PRIMARY KEY,
    webhook_id INT NOT NULL REFERENCES municipal_webhooks(id) ON DELETE CASCADE,
    event VARCHAR(50) NOT NULL,
    payload JSONB NOT NULL,
    response_status INT,
    response_body TEXT,
    attempt_count INT DEFAULT 1,
    success BOOLEAN DEFAULT FALSE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_municipal_webhooks_active ON municipal_webhooks(is_active);
CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_webhook_id ON webhook_deliveries(webhook_id);
CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_created_at ON webhook_deliveries(created_at DESC);
