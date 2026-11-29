-- ======================================================
-- 028: Add GeoJSON Polygon Boundary Storage to Municipal Wards (Day 113)
-- ======================================================

ALTER TABLE municipal_wards
    ADD COLUMN IF NOT EXISTS boundary_geojson JSONB;
