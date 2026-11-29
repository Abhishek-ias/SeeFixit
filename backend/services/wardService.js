const pool = require("../db/database");
const AppError = require("../utils/AppError");

// ======================================================
// SPATIAL GEOMETRY HELPERS (DAY 113)
// ======================================================

/**
 * Ray-casting point-in-ring check.
 * GeoJSON ring coordinates are [longitude, latitude].
 */
function pointInRing(lat, lng, ring) {
    if (!Array.isArray(ring) || ring.length < 3) return false;
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const xi = Number(ring[i][0]);
        const yi = Number(ring[i][1]);
        const xj = Number(ring[j][0]);
        const yj = Number(ring[j][1]);

        const intersect = ((yi > lat) !== (yj > lat)) &&
            (lng < ((xj - xi) * (lat - yi)) / ((yj - yi) || 1e-12) + xi);
        if (intersect) inside = !inside;
    }
    return inside;
}

/**
 * Checks if a (lat, lng) point falls inside a GeoJSON Polygon or MultiPolygon.
 * Respects interior hole rings (rings[1..n]).
 */
function pointInPolygonGeometry(lat, lng, geometry) {
    if (!geometry || !geometry.type || !Array.isArray(geometry.coordinates)) {
        return false;
    }

    const checkPolygon = (rings) => {
        if (!Array.isArray(rings) || rings.length === 0) return false;
        if (!pointInRing(lat, lng, rings[0])) return false;
        // Exclude if inside any interior hole
        for (let h = 1; h < rings.length; h++) {
            if (pointInRing(lat, lng, rings[h])) return false;
        }
        return true;
    };

    if (geometry.type === "Polygon") {
        return checkPolygon(geometry.coordinates);
    }
    if (geometry.type === "MultiPolygon") {
        return geometry.coordinates.some((polyRings) => checkPolygon(polyRings));
    }
    return false;
}

/**
 * Computes bounding box and centroid from a GeoJSON Polygon or MultiPolygon.
 */
function computeGeometryBounds(geometry) {
    if (!geometry || (geometry.type !== "Polygon" && geometry.type !== "MultiPolygon")) {
        throw new AppError("Unsupported GeoJSON geometry type; expected Polygon or MultiPolygon", 400);
    }

    const points = [];
    if (geometry.type === "Polygon") {
        for (const ring of geometry.coordinates || []) {
            for (const pt of ring) points.push(pt);
        }
    } else {
        for (const poly of geometry.coordinates || []) {
            for (const ring of poly) {
                for (const pt of ring) points.push(pt);
            }
        }
    }

    if (points.length < 3) {
        throw new AppError("Polygon geometry must contain at least 3 coordinate pairs", 400);
    }

    let minLat = Infinity;
    let maxLat = -Infinity;
    let minLng = Infinity;
    let maxLng = -Infinity;

    for (const pt of points) {
        if (!Array.isArray(pt) || pt.length < 2) {
            throw new AppError("Invalid GeoJSON coordinate pair", 400);
        }
        const lng = Number(pt[0]);
        const lat = Number(pt[1]);
        if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
            throw new AppError(`GeoJSON coordinate out of bounds: [${lng}, ${lat}]`, 400);
        }
        if (lat < minLat) minLat = lat;
        if (lat > maxLat) maxLat = lat;
        if (lng < minLng) minLng = lng;
        if (lng > maxLng) maxLng = lng;
    }

    return {
        minLat: Number(minLat.toFixed(6)),
        maxLat: Number(maxLat.toFixed(6)),
        minLng: Number(minLng.toFixed(6)),
        maxLng: Number(maxLng.toFixed(6)),
        centerLat: Number(((minLat + maxLat) / 2).toFixed(6)),
        centerLng: Number(((minLng + maxLng) / 2).toFixed(6))
    };
}

/**
 * Finds the municipal ward matching given GPS coordinates.
 * Uses bounding-box pre-filter followed by exact Point-in-Polygon check when boundary_geojson is stored.
 * Falls back to WARD-100 (General Municipal Jurisdiction) if coordinates lie outside primary wards.
 */
async function findWardByCoordinates(latitude, longitude) {
    if (!latitude || !longitude || !Number.isFinite(Number(latitude)) || !Number.isFinite(Number(longitude))) {
        return null;
    }

    const lat = Number(latitude);
    const lng = Number(longitude);

    const query = `
        SELECT id, ward_number, name, zone_name, boundary_geojson
        FROM municipal_wards
        WHERE $1 BETWEEN min_lat AND max_lat
          AND $2 BETWEEN min_lng AND max_lng
          AND ward_number != 'WARD-100'
        ORDER BY (max_lat - min_lat) ASC;
    `;

    try {
        const res = await pool.query(query, [lat, lng]);
        for (const row of res.rows) {
            if (row.boundary_geojson) {
                if (pointInPolygonGeometry(lat, lng, row.boundary_geojson)) {
                    return { id: row.id, ward_number: row.ward_number, name: row.name, zone_name: row.zone_name };
                }
            } else {
                return { id: row.id, ward_number: row.ward_number, name: row.name, zone_name: row.zone_name };
            }
        }

        // Fallback default ward
        const fallbackRes = await pool.query(
            "SELECT id, ward_number, name, zone_name FROM municipal_wards WHERE ward_number = 'WARD-100' LIMIT 1;"
        );
        return fallbackRes.rows[0] || null;
    } catch {
        return null;
    }
}

/**
 * Retrieves all registered municipal wards.
 */
async function getAllWards() {
    const query = `
        SELECT
            id,
            ward_number,
            name,
            zone_name,
            min_lat,
            max_lat,
            min_lng,
            max_lng,
            center_lat,
            center_lng,
            population,
            created_at
        FROM municipal_wards
        ORDER BY ward_number ASC;
    `;
    const res = await pool.query(query);
    return res.rows;
}

/**
 * Retrieves detailed grievance metrics and resolution health for a specific ward.
 */
async function getWardAnalytics(wardId) {
    const query = `
        SELECT
            mw.id,
            mw.ward_number,
            mw.name AS ward_name,
            mw.zone_name,
            mw.population,
            mw.center_lat,
            mw.center_lng,
            COUNT(ci.id)::int AS total_issues,
            COUNT(CASE WHEN ci.status IN ('OPEN', 'IN_PROGRESS', 'ON_HOLD', 'REOPENED') THEN 1 END)::int AS active_issues,
            COUNT(CASE WHEN ci.status = 'RESOLVED' THEN 1 END)::int AS resolved_issues,
            COALESCE(SUM(ci.upvote_count), 0)::int AS total_upvotes,
            ROUND(AVG(ci.priority_score), 1) AS avg_priority_score
        FROM municipal_wards mw
        LEFT JOIN civic_issues ci ON mw.id = ci.ward_id
        WHERE mw.id = $1
        GROUP BY mw.id, mw.ward_number, mw.name, mw.zone_name, mw.population, mw.center_lat, mw.center_lng;
    `;
    const res = await pool.query(query, [wardId]);
    return res.rows[0] || null;
}

/**
 * Retrieves paginated civic issues reported within a specific municipal ward.
 */
async function getWardIssues(wardId, { page = 1, limit = 20, status = null } = {}) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
    const offset = (pageNum - 1) * limitNum;

    const conditions = ["ci.ward_id = $1"];
    const params = [wardId];

    if (status) {
        params.push(status.toUpperCase());
        conditions.push(`ci.status = $${params.length}`);
    }

    const whereClause = `WHERE ${conditions.join(" AND ")}`;

    const countQuery = `
        SELECT COUNT(*)::int AS total
        FROM civic_issues ci
        ${whereClause};
    `;

    const dataQuery = `
        SELECT
            ci.id,
            ci.title,
            ci.category,
            ci.status,
            ci.priority_score,
            ci.upvote_count,
            ci.is_escalated,
            ci.escalation_level,
            ci.latitude,
            ci.longitude,
            ci.created_at,
            ci.resolved_at,
            d.name AS department_name,
            COUNT(r.id)::int AS report_count
        FROM civic_issues ci
        LEFT JOIN departments d ON ci.department_id = d.id
        LEFT JOIN reports r ON ci.id = r.civic_issue_id
        ${whereClause}
        GROUP BY ci.id, d.name
        ORDER BY ci.priority_score DESC, ci.created_at DESC
        LIMIT $${params.length + 1} OFFSET $${params.length + 2};
    `;

    const [countRes, dataRes] = await Promise.all([
        pool.query(countQuery, params),
        pool.query(dataQuery, [...params, limitNum, offset])
    ]);

    const total = countRes.rows[0]?.total || 0;
    const totalPages = Math.ceil(total / limitNum);

    return {
        issues: dataRes.rows,
        pagination: {
            page: pageNum,
            limit: limitNum,
            total,
            totalPages
        }
    };
}

/**
 * Exports registered municipal wards as an RFC 7946 compliant GeoJSON FeatureCollection.
 * Includes demographic metadata, active grievance counts, and health status tags.
 */
async function getWardsGeoJson() {
    const query = `
        SELECT
            mw.id,
            mw.ward_number,
            mw.name,
            mw.zone_name,
            mw.population,
            mw.min_lat,
            mw.max_lat,
            mw.min_lng,
            mw.max_lng,
            mw.center_lat,
            mw.center_lng,
            mw.boundary_geojson,
            COUNT(ci.id)::int AS total_issues,
            COUNT(CASE WHEN ci.status IN ('OPEN', 'IN_PROGRESS', 'ON_HOLD', 'REOPENED') THEN 1 END)::int AS active_issues,
            COUNT(CASE WHEN ci.status = 'RESOLVED' THEN 1 END)::int AS resolved_issues,
            COUNT(CASE WHEN ci.is_escalated = TRUE AND ci.status != 'RESOLVED' THEN 1 END)::int AS escalated_issues,
            COALESCE(SUM(ci.upvote_count), 0)::int AS total_upvotes
        FROM municipal_wards mw
        LEFT JOIN civic_issues ci ON mw.id = ci.ward_id
        GROUP BY mw.id
        ORDER BY mw.ward_number ASC;
    `;

    const res = await pool.query(query);
    const features = res.rows.map((w) => {
        const minLat = Number(w.min_lat);
        const maxLat = Number(w.max_lat);
        const minLng = Number(w.min_lng);
        const maxLng = Number(w.max_lng);

        // Construct 5-point closed polygon GeoJSON ring: [lng, lat]
        const coordinates = [[
            [minLng, minLat],
            [maxLng, minLat],
            [maxLng, maxLat],
            [minLng, maxLat],
            [minLng, minLat]
        ]];

        const resolutionRate = w.total_issues > 0
            ? Math.round((w.resolved_issues / w.total_issues) * 100)
            : 100;

        let healthTier = "OPTIMAL";
        if (w.escalated_issues >= 2 || w.active_issues >= 15) {
            healthTier = "CRITICAL_BACKLOG";
        } else if (w.active_issues >= 8) {
            healthTier = "NEEDS_ATTENTION";
        }

        return {
            type: "Feature",
            id: w.id,
            geometry: w.boundary_geojson || {
                type: "Polygon",
                coordinates
            },
            properties: {
                wardId: w.id,
                wardNumber: w.ward_number,
                name: w.name,
                zone: w.zone_name,
                population: w.population || 0,
                center: {
                    latitude: Number(w.center_lat) || ((minLat + maxLat) / 2),
                    longitude: Number(w.center_lng) || ((minLng + maxLng) / 2)
                },
                metrics: {
                    totalIssues: w.total_issues,
                    activeIssues: w.active_issues,
                    resolvedIssues: w.resolved_issues,
                    escalatedIssues: w.escalated_issues,
                    totalUpvotes: w.total_upvotes,
                    resolutionRate
                },
                healthTier
            }
        };
    });

    return {
        type: "FeatureCollection",
        metadata: {
            platform: "SeeFixit Municipal GIS",
            generatedAt: new Date().toISOString(),
            totalWards: features.length
        },
        features
    };
}

/**
 * Imports an RFC 7946 GeoJSON FeatureCollection of municipal ward boundaries.
 * Upserts wards into `municipal_wards` with exact polygon geometry and computed bounds.
 * Optionally re-assigns unassigned or fallback (WARD-100) civic_issues into the imported wards.
 */
async function importWardsGeoJson(featureCollection, { reassignUnassigned = true } = {}) {
    if (!featureCollection || featureCollection.type !== "FeatureCollection" || !Array.isArray(featureCollection.features)) {
        throw new AppError("Invalid GeoJSON payload: expected a FeatureCollection with a features array", 400);
    }

    if (featureCollection.features.length === 0) {
        throw new AppError("GeoJSON FeatureCollection must contain at least one feature", 400);
    }

    const client = await pool.connect();
    let importedCount = 0;
    let updatedCount = 0;
    let skippedCount = 0;
    const importedWards = [];
    const errors = [];

    try {
        await client.query("BEGIN");

        for (let idx = 0; idx < featureCollection.features.length; idx++) {
            const feature = featureCollection.features[idx];
            if (!feature || feature.type !== "Feature" || !feature.geometry) {
                skippedCount++;
                errors.push({ index: idx, reason: "Missing Feature type or geometry" });
                continue;
            }

            const props = feature.properties || {};
            const wardNumber = String(props.wardNumber || props.ward_number || props.code || feature.id || "").trim();
            const name = String(props.name || props.wardName || props.ward_name || "").trim();
            const zoneName = String(props.zone || props.zone_name || props.zoneName || "Municipal Zone").trim();
            const population = Number.isFinite(Number(props.population)) ? Math.max(0, parseInt(props.population, 10)) : 45000;

            if (!wardNumber || !name) {
                skippedCount++;
                errors.push({ index: idx, reason: "Missing required wardNumber or name in feature properties" });
                continue;
            }
            if (wardNumber.length > 20) {
                skippedCount++;
                errors.push({ index: idx, wardNumber, reason: "wardNumber exceeds maximum length of 20 characters" });
                continue;
            }

            let bounds;
            try {
                bounds = computeGeometryBounds(feature.geometry);
            } catch (geomErr) {
                skippedCount++;
                errors.push({ index: idx, wardNumber, reason: geomErr.message });
                continue;
            }

            const existingRes = await client.query(
                "SELECT id FROM municipal_wards WHERE ward_number = $1 LIMIT 1;",
                [wardNumber]
            );
            const isUpdate = existingRes.rows.length > 0;

            const upsertQuery = `
                INSERT INTO municipal_wards (
                    ward_number, name, zone_name,
                    min_lat, max_lat, min_lng, max_lng,
                    center_lat, center_lng, population, boundary_geojson
                )
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb)
                ON CONFLICT (ward_number) DO UPDATE SET
                    name = EXCLUDED.name,
                    zone_name = EXCLUDED.zone_name,
                    min_lat = EXCLUDED.min_lat,
                    max_lat = EXCLUDED.max_lat,
                    min_lng = EXCLUDED.min_lng,
                    max_lng = EXCLUDED.max_lng,
                    center_lat = EXCLUDED.center_lat,
                    center_lng = EXCLUDED.center_lng,
                    population = EXCLUDED.population,
                    boundary_geojson = EXCLUDED.boundary_geojson
                RETURNING id, ward_number, name, zone_name, min_lat, max_lat, min_lng, max_lng, center_lat, center_lng, population;
            `;

            const upsertRes = await client.query(upsertQuery, [
                wardNumber,
                name,
                zoneName,
                bounds.minLat,
                bounds.maxLat,
                bounds.minLng,
                bounds.maxLng,
                bounds.centerLat,
                bounds.centerLng,
                population,
                JSON.stringify(feature.geometry)
            ]);

            if (isUpdate) updatedCount++;
            else importedCount++;

            importedWards.push(upsertRes.rows[0]);
        }

        let reassignedIssuesCount = 0;
        if (reassignUnassigned && importedWards.length > 0) {
            const fallbackRes = await client.query(
                "SELECT id FROM municipal_wards WHERE ward_number = 'WARD-100' LIMIT 1;"
            );
            const fallbackId = fallbackRes.rows[0]?.id || null;

            const candidatesRes = await client.query(`
                SELECT id, latitude, longitude
                FROM civic_issues
                WHERE latitude IS NOT NULL
                  AND longitude IS NOT NULL
                  AND (ward_id IS NULL ${fallbackId ? "OR ward_id = $1" : ""});
            `, fallbackId ? [fallbackId] : []);

            for (const issue of candidatesRes.rows) {
                const lat = Number(issue.latitude);
                const lng = Number(issue.longitude);
                for (const w of importedWards) {
                    if (
                        lat >= Number(w.min_lat) && lat <= Number(w.max_lat) &&
                        lng >= Number(w.min_lng) && lng <= Number(w.max_lng)
                    ) {
                        const geomRow = await client.query(
                            "SELECT boundary_geojson FROM municipal_wards WHERE id = $1;",
                            [w.id]
                        );
                        const geom = geomRow.rows[0]?.boundary_geojson;
                        if (!geom || pointInPolygonGeometry(lat, lng, geom)) {
                            await client.query(
                                "UPDATE civic_issues SET ward_id = $1 WHERE id = $2;",
                                [w.id, issue.id]
                            );
                            reassignedIssuesCount++;
                            break;
                        }
                    }
                }
            }
        }

        await client.query("COMMIT");

        return {
            importedCount,
            updatedCount,
            skippedCount,
            reassignedIssuesCount,
            wards: importedWards,
            errors
        };
    } catch (err) {
        try { await client.query("ROLLBACK"); } catch {}
        throw err;
    } finally {
        client.release();
    }
}

module.exports = {
    findWardByCoordinates,
    getAllWards,
    getWardAnalytics,
    getWardIssues,
    getWardsGeoJson,
    importWardsGeoJson,
    pointInRing,
    pointInPolygonGeometry,
    computeGeometryBounds
};
