const express = require("express");
const router = express.Router();
const pool = require("../db/database");
const { createReport } = require("../services/issueService");
const logger = require("../utils/logger");

const SERVICES = [
    {
        service_code: "ROAD",
        service_name: "Roads & Potholes",
        description: "Damaged roads, potholes, broken sidewalks, and missing curbs",
        metadata: true,
        type: "realtime",
        group: "infrastructure"
    },
    {
        service_code: "SANITATION",
        service_name: "Sanitation & Waste Management",
        description: "Garbage accumulation, overflowing bins, open dumping, and public cleanliness",
        metadata: true,
        type: "realtime",
        group: "health"
    },
    {
        service_code: "WATER",
        service_name: "Water Supply & Leakage",
        description: "Water pipe bursts, leakages, contaminated supply, and drainage overflows",
        metadata: true,
        type: "realtime",
        group: "utilities"
    },
    {
        service_code: "LIGHTING",
        service_name: "Street Lighting",
        description: "Non-functional streetlights, damaged fixtures, and hazardous wiring",
        metadata: true,
        type: "realtime",
        group: "safety"
    }
];

const SERVICE_ATTRIBUTES = {
    ROAD: [
        { code: "description", datatype: "text", variable: true, required: true, datatype_description: "Specific details and street landmarks of the road defect", order: 1 },
        { code: "media_url", datatype: "string", variable: true, required: false, datatype_description: "Public URL of photo showing road defect or pothole", order: 2 },
        { code: "lat", datatype: "number", variable: true, required: true, datatype_description: "Latitude coordinate between -90 and 90", order: 3 },
        { code: "long", datatype: "number", variable: true, required: true, datatype_description: "Longitude coordinate between -180 and 180", order: 4 }
    ],
    SANITATION: [
        { code: "description", datatype: "text", variable: true, required: true, datatype_description: "Details on garbage overflow, location, and dump volume", order: 1 },
        { code: "media_url", datatype: "string", variable: true, required: false, datatype_description: "Public URL of photo showing garbage condition", order: 2 },
        { code: "lat", datatype: "number", variable: true, required: true, datatype_description: "Latitude coordinate between -90 and 90", order: 3 },
        { code: "long", datatype: "number", variable: true, required: true, datatype_description: "Longitude coordinate between -180 and 180", order: 4 }
    ],
    WATER: [
        { code: "description", datatype: "text", variable: true, required: true, datatype_description: "Description of water pipe burst, leak severity, or supply issue", order: 1 },
        { code: "media_url", datatype: "string", variable: true, required: false, datatype_description: "Public URL of photo showing water leakage", order: 2 },
        { code: "lat", datatype: "number", variable: true, required: true, datatype_description: "Latitude coordinate between -90 and 90", order: 3 },
        { code: "long", datatype: "number", variable: true, required: true, datatype_description: "Longitude coordinate between -180 and 180", order: 4 }
    ],
    LIGHTING: [
        { code: "description", datatype: "text", variable: true, required: true, datatype_description: "Pole number, street name, and nature of lighting defect", order: 1 },
        { code: "media_url", datatype: "string", variable: true, required: false, datatype_description: "Public URL of photo showing street lighting defect", order: 2 },
        { code: "lat", datatype: "number", variable: true, required: true, datatype_description: "Latitude coordinate between -90 and 90", order: 3 },
        { code: "long", datatype: "number", variable: true, required: true, datatype_description: "Longitude coordinate between -180 and 180", order: 4 }
    ]
};

// ── Helpers ──

async function getOrCreateOpen311User({ email, firstName, lastName, phone }) {
    const targetEmail = (email && email.includes("@"))
        ? email.trim().toLowerCase()
        : "open311.gateway@seefixit.gov";

    const userRes = await pool.query("SELECT id FROM users WHERE email = $1 LIMIT 1;", [targetEmail]);
    if (userRes.rows.length > 0) {
        return userRes.rows[0].id;
    }

    const name = [firstName, lastName].filter(Boolean).join(" ").trim() || "Open311 Citizen Submitter";
    const insRes = await pool.query(`
        INSERT INTO users (name, email, password_hash, role)
        VALUES ($1, $2, 'OPEN311_EXTERNAL_USER_NOLOGIN', 'CITIZEN')
        ON CONFLICT (email) DO UPDATE SET name = EXCLUDED.name
        RETURNING id;
    `, [name, targetEmail]);

    return insRes.rows[0].id;
}

/**
 * GET /api/open311/v2/discovery.json (and /discovery)
 * Open311 Service Discovery specification endpoint.
 */
function handleDiscovery(req, res) {
    return res.status(200).json({
        discovery: {
            specification: "http://wiki.open311.org/GeoReport_v2",
            url: "https://seefixit.city/api/open311/v2",
            type: "production",
            contact: "support@seefixit.city",
            key_service: "Municipal API access keys available from Municipal Administration",
            endpoints: [
                {
                    specification: "http://wiki.open311.org/GeoReport_v2",
                    url: "/api/open311/v2",
                    changeset: "2026-11-29T00:00:00Z",
                    type: "production",
                    formats: ["application/json"]
                }
            ]
        }
    });
}
router.get("/discovery.json", handleDiscovery);
router.get("/discovery", handleDiscovery);

/**
 * GET /api/open311/v2/services.json (and /services)
 * List available civic issue categories in Open311 GeoReport v2 format.
 */
function handleServices(req, res) {
    return res.status(200).json(SERVICES);
}
router.get("/services.json", handleServices);
router.get("/services", handleServices);

/**
 * GET /api/open311/v2/services/:service_code.json (and /services/:service_code)
 * Service definition detailing required attributes for a service code.
 */
function handleServiceDefinition(req, res) {
    const rawCode = (req.params.service_code || "").replace(/\.json$/i, "").toUpperCase();
    const service = SERVICES.find(s => s.service_code === rawCode);

    if (!service) {
        return res.status(404).json([
            { code: 404, description: `Service code '${rawCode}' not found. Valid codes: ROAD, SANITATION, WATER, LIGHTING` }
        ]);
    }

    return res.status(200).json({
        service_code: service.service_code,
        service_name: service.service_name,
        description: service.description,
        attributes: SERVICE_ATTRIBUTES[service.service_code] || []
    });
}
router.get("/services/:service_code.json", handleServiceDefinition);
router.get("/services/:service_code", handleServiceDefinition);

/**
 * GET /api/open311/v2/requests.json (and /requests)
 * List public civic issue service requests in Open311 GeoReport v2 format.
 */
async function handleGetRequests(req, res, next) {
    try {
        const { service_code, status, limit = 50 } = req.query;
        let query = `
            SELECT
                ci.id AS service_request_id,
                CASE WHEN ci.status = 'RESOLVED' THEN 'closed' ELSE 'open' END AS status,
                ci.status AS extended_status,
                ci.category AS service_code,
                ci.title,
                (SELECT description FROM reports WHERE civic_issue_id = ci.id AND description IS NOT NULL ORDER BY id ASC LIMIT 1) AS description,
                ci.latitude AS lat,
                ci.longitude AS long,
                d.name AS agency_responsible,
                ci.created_at AS requested_datetime,
                ci.updated_at AS updated_datetime,
                (SELECT image FROM reports WHERE civic_issue_id = ci.id AND image IS NOT NULL LIMIT 1) AS media_url
            FROM civic_issues ci
            JOIN departments d ON ci.department_id = d.id
        `;
        const params = [];
        const whereClauses = [];

        if (service_code) {
            params.push(service_code.toUpperCase());
            whereClauses.push(`ci.category = $${params.length}`);
        }

        if (status) {
            if (status.toLowerCase() === "open") {
                whereClauses.push(`ci.status != 'RESOLVED'`);
            } else if (status.toLowerCase() === "closed") {
                whereClauses.push(`ci.status = 'RESOLVED'`);
            }
        }

        if (whereClauses.length > 0) {
            query += " WHERE " + whereClauses.join(" AND ");
        }

        query += ` ORDER BY ci.created_at DESC LIMIT $${params.length + 1}`;
        params.push(Math.min(parseInt(limit, 10) || 50, 100));

        const result = await pool.query(query, params);
        return res.status(200).json(result.rows);
    } catch (err) {
        next(err);
    }
}
router.get("/requests.json", handleGetRequests);
router.get("/requests", handleGetRequests);

/**
 * POST /api/open311/v2/requests.json (and /requests)
 * Submit a new civic issue service request in Open311 GeoReport v2 format.
 */
async function handlePostRequest(req, res, next) {
    try {
        const body = req.body || {};
        const query = req.query || {};

        const service_code = (body.service_code || query.service_code || "").trim().toUpperCase();
        const latVal = body.lat ?? body.latitude ?? query.lat ?? query.latitude;
        const longVal = body.long ?? body.longitude ?? query.long ?? query.longitude;
        const description = (body.description || query.description || "").trim();
        const address_string = (body.address_string || body.address || query.address_string || "").trim();
        const email = body.email || query.email || "";
        const first_name = body.first_name || query.first_name || "";
        const last_name = body.last_name || query.last_name || "";
        const phone = body.phone || query.phone || "";
        const media_url = body.media_url || query.media_url || null;

        // Validation 1: Service code
        const service = SERVICES.find(s => s.service_code === service_code);
        if (!service) {
            return res.status(400).json([
                {
                    code: 400,
                    description: "service_code is missing or invalid. Allowed: ROAD, SANITATION, WATER, LIGHTING"
                }
            ]);
        }

        // Validation 2: Coordinates
        const latitude = Number(latVal);
        const longitude = Number(longVal);
        if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
            !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
            return res.status(400).json([
                {
                    code: 400,
                    description: "Valid lat (-90 to 90) and long (-180 to 180) are required."
                }
            ]);
        }

        // Validation 3: Description length
        if (!description || description.length < 10) {
            return res.status(400).json([
                {
                    code: 400,
                    description: "description is required and must be at least 10 characters long."
                }
            ]);
        }

        // Resolve user account for Open311 submitter
        const userId = await getOrCreateOpen311User({ email, firstName: first_name, lastName: last_name, phone });

        // Synthesize title from service & description or address
        const title = address_string
            ? `${service.service_name} at ${address_string.slice(0, 40)}`
            : `${service.service_name}: ${description.slice(0, 45)}…`;

        // Create report & maintain physical civic_issue separation via issueService
        const report = await createReport(
            userId,
            title,
            description,
            service_code,
            latitude,
            longitude,
            media_url,
            null
        );

        logger.info(`[Open311] Created service request #${report.civic_issue_id} via Open311 API from user #${userId}`);

        // Open311 GeoReport v2 specification standard response format: array of requests
        return res.status(201).json([
            {
                service_request_id: String(report.civic_issue_id),
                service_notice: "Service request received and registered into municipal dispatch pipeline.",
                account_id: null
            }
        ]);
    } catch (err) {
        next(err);
    }
}
router.post("/requests.json", handlePostRequest);
router.post("/requests", handlePostRequest);

/**
 * GET /api/open311/v2/requests/:service_request_id.json (and /requests/:service_request_id)
 * Query a specific service request by ID in Open311 GeoReport v2 format.
 */
async function handleGetSingleRequest(req, res, next) {
    try {
        const rawId = (req.params.service_request_id || "").replace(/\.json$/i, "");
        const requestId = parseInt(rawId, 10);

        if (!Number.isInteger(requestId) || requestId <= 0) {
            return res.status(400).json([
                { code: 400, description: "Invalid service_request_id. Must be a positive integer." }
            ]);
        }

        const query = `
            SELECT
                ci.id AS service_request_id,
                CASE WHEN ci.status = 'RESOLVED' THEN 'closed' ELSE 'open' END AS status,
                ci.status AS extended_status,
                ci.category AS service_code,
                s.service_name,
                ci.title,
                (SELECT description FROM reports WHERE civic_issue_id = ci.id AND description IS NOT NULL ORDER BY id ASC LIMIT 1) AS description,
                ci.latitude AS lat,
                ci.longitude AS long,
                ci.priority_score,
                d.name AS agency_responsible,
                ci.assigned_crew_name,
                ci.created_at AS requested_datetime,
                ci.updated_at AS updated_datetime,
                ci.resolved_at AS expected_datetime,
                (SELECT image FROM reports WHERE civic_issue_id = ci.id AND image IS NOT NULL LIMIT 1) AS media_url,
                (SELECT COUNT(*)::int FROM reports WHERE civic_issue_id = ci.id) AS report_count
            FROM civic_issues ci
            JOIN departments d ON ci.department_id = d.id
            LEFT JOIN (
                VALUES
                    ('ROAD', 'Roads & Potholes'),
                    ('SANITATION', 'Sanitation & Waste Management'),
                    ('WATER', 'Water Supply & Leakage'),
                    ('LIGHTING', 'Street Lighting')
            ) AS s(service_code, service_name) ON ci.category = s.service_code
            WHERE ci.id = $1;
        `;

        const result = await pool.query(query, [requestId]);
        if (result.rows.length === 0) {
            return res.status(404).json([
                { code: 404, description: `Service request #${requestId} not found.` }
            ]);
        }

        const row = result.rows[0];
        return res.status(200).json([
            {
                service_request_id: String(row.service_request_id),
                status: row.status,
                status_notes: `Current status is ${row.extended_status}. Managed by ${row.agency_responsible}.`,
                service_name: row.service_name || row.service_code,
                service_code: row.service_code,
                description: row.description,
                agency_responsible: row.agency_responsible,
                service_notice: row.assigned_crew_name ? `Field crew '${row.assigned_crew_name}' assigned` : null,
                requested_datetime: row.requested_datetime,
                updated_datetime: row.updated_datetime,
                expected_datetime: row.expected_datetime,
                lat: row.lat,
                long: row.long,
                media_url: row.media_url,
                report_count: row.report_count
            }
        ]);
    } catch (err) {
        next(err);
    }
}
router.get("/requests/:service_request_id.json", handleGetSingleRequest);
router.get("/requests/:service_request_id", handleGetSingleRequest);

router.SERVICES = SERVICES;
router.SERVICE_ATTRIBUTES = SERVICE_ATTRIBUTES;

module.exports = router;
