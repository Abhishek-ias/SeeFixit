-- Migration 025: Municipal Field Crew, Contractors, and Remediation Quality Tracking
-- Provides infrastructure contractor directory, job assignment metadata, and rework tracking.

CREATE TABLE IF NOT EXISTS contractors (
    id SERIAL PRIMARY KEY,
    name VARCHAR(150) NOT NULL,
    agency_code VARCHAR(50) UNIQUE NOT NULL,
    department_id INTEGER REFERENCES departments(id) ON DELETE SET NULL,
    tier VARCHAR(30) DEFAULT 'TIER_1_PRIME' CHECK (tier IN ('TIER_1_PRIME', 'TIER_2_STANDARD', 'PROBATIONARY')),
    contact_person VARCHAR(100),
    contact_phone VARCHAR(50),
    contact_email VARCHAR(100),
    max_active_capacity INTEGER DEFAULT 15,
    is_active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- Add contractor and crew assignment columns to civic_issues
ALTER TABLE civic_issues
    ADD COLUMN IF NOT EXISTS contractor_id INTEGER REFERENCES contractors(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS assigned_crew_name VARCHAR(150),
    ADD COLUMN IF NOT EXISTS remediation_notes TEXT,
    ADD COLUMN IF NOT EXISTS remediation_cost NUMERIC(12, 2);

-- Seed default municipal contractors for standard pilot departments
INSERT INTO contractors (name, agency_code, department_id, tier, contact_person, contact_phone, contact_email, max_active_capacity)
SELECT 'Apex City Infrastructure & Paving Ltd', 'APEX-INFRA-01', id, 'TIER_1_PRIME', 'Er. Rajesh Kumar', '+91 98765 43210', 'ops@apexinfra.city', 25
FROM departments WHERE name ILIKE '%road%' OR name ILIKE '%transport%'
ON CONFLICT (agency_code) DO NOTHING;

INSERT INTO contractors (name, agency_code, department_id, tier, contact_person, contact_phone, contact_email, max_active_capacity)
SELECT 'Jal Suraksha Pipe & Hydrology Works', 'JAL-PIPE-02', id, 'TIER_1_PRIME', 'Anil Deshmukh', '+91 98765 43211', 'dispatch@jalsuraksha.org', 20
FROM departments WHERE name ILIKE '%water%'
ON CONFLICT (agency_code) DO NOTHING;

INSERT INTO contractors (name, agency_code, department_id, tier, contact_person, contact_phone, contact_email, max_active_capacity)
SELECT 'GreenClean Municipal Waste Logistics', 'GREEN-CLEAN-03', id, 'TIER_2_STANDARD', 'Priya Sharma', '+91 98765 43212', 'fleet@greenclean.city', 30
FROM departments WHERE name ILIKE '%sanit%' OR name ILIKE '%health%'
ON CONFLICT (agency_code) DO NOTHING;

INSERT INTO contractors (name, agency_code, department_id, tier, contact_person, contact_phone, contact_email, max_active_capacity)
SELECT 'BrightGrid Electricals & Luminaire Works', 'BRIGHT-GRID-04', id, 'TIER_1_PRIME', 'Vikram Patel', '+91 98765 43213', 'control@brightgrid.city', 20
FROM departments WHERE name ILIKE '%light%' OR name ILIKE '%electric%'
ON CONFLICT (agency_code) DO NOTHING;
