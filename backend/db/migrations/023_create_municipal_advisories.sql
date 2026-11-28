-- ======================================================
-- Migration 023: Municipal Emergency Public Advisories
-- Allows city authorities and municipal commissioners to broadcast
-- urgent public advisories, weather/monsoon alerts, water shutdown
-- notices, and road closure bulletins to citizens.
-- ======================================================

CREATE TABLE IF NOT EXISTS municipal_advisories (
    id SERIAL PRIMARY KEY,
    title VARCHAR(255) NOT NULL,
    message TEXT NOT NULL,
    severity VARCHAR(50) NOT NULL DEFAULT 'INFO', -- 'INFO', 'WARNING', 'EMERGENCY'
    ward_id INT NULL REFERENCES municipal_wards(id) ON DELETE SET NULL,
    category VARCHAR(50) NULL, -- 'ROAD', 'WATER', 'SANITATION', 'LIGHTING', 'WEATHER', 'GENERAL'
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    starts_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    expires_at TIMESTAMP WITH TIME ZONE NULL,
    created_by INT NOT NULL REFERENCES users(id),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_advisories_active ON municipal_advisories(is_active);
CREATE INDEX IF NOT EXISTS idx_advisories_severity ON municipal_advisories(severity);
CREATE INDEX IF NOT EXISTS idx_advisories_ward ON municipal_advisories(ward_id);
CREATE INDEX IF NOT EXISTS idx_advisories_active_expires ON municipal_advisories(is_active, expires_at);
