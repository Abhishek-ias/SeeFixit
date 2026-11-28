const { test, after, before } = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");
const app = require("../server");
const pool = require("../db/database");
const { getPublicIssueTracking } = require("../services/issueService");
const { getWardsGeoJson } = require("../services/wardService");

let testIssueId = null;
let testContractorId = null;
let testUserId = null;
let testDeptId = 1;

before(async () => {
    // 1. Fetch default department
    const deptRes = await pool.query("SELECT id FROM departments LIMIT 1;");
    testDeptId = deptRes.rows[0]?.id || 1;

    // 2. Fetch or create a test user
    const userRes = await pool.query("SELECT id, name FROM users WHERE role = 'ADMIN' LIMIT 1;");
    if (userRes.rows.length > 0) {
        testUserId = userRes.rows[0].id;
    } else {
        const insUser = await pool.query(`
            INSERT INTO users (name, email, password_hash, role)
            VALUES ('Senior Inspector Test', 'senior.inspector.test@seefixit.gov', 'hashed_pass', 'ADMIN')
            RETURNING id;
        `);
        testUserId = insUser.rows[0].id;
    }

    // 3. Fetch or create a test contractor
    const contRes = await pool.query("SELECT id, name FROM contractors LIMIT 1;");
    if (contRes.rows.length > 0) {
        testContractorId = contRes.rows[0].id;
    } else {
        const insCont = await pool.query(`
            INSERT INTO contractors (name, agency_code, department_id, tier, contact_person)
            VALUES ('National Rapid Paving Ltd', 'TEST-CONT-106', $1, 'TIER_1_PRIME', 'Er. Test Lead')
            RETURNING id;
        `, [testDeptId]);
        testContractorId = insCont.rows[0].id;
    }

    // 4. Create an issue with contractor, crew, verification, and dispute
    const insIssue = await pool.query(`
        INSERT INTO civic_issues (
            title, category, status, priority_score, latitude, longitude,
            department_id, contractor_id, assigned_crew_name,
            before_after_verified, verified_by_user_id, verified_at,
            is_disputed, dispute_reason, dispute_evidence_url, disputed_at,
            created_at, resolved_at
        ) VALUES (
            'Day 106 GIS Test: Manhole Cover Rework',
            'ROADS',
            'RESOLVED',
            75,
            12.971600,
            77.594600,
            $1,
            $2,
            'Alpha Inspection Squad #4',
            TRUE,
            $3,
            NOW() - INTERVAL '1 hour',
            TRUE,
            'Asphalt perimeter around manhole is cracking within 24h',
            'https://storage.seefixit.city/evidence/dispute_manhole_crack.jpg',
            NOW() - INTERVAL '30 minutes',
            NOW() - INTERVAL '48 hours',
            NOW() - INTERVAL '2 hours'
        ) RETURNING id;
    `, [testDeptId, testContractorId, testUserId]);
    testIssueId = insIssue.rows[0].id;

    // Add status history record
    await pool.query(`
        INSERT INTO issue_status_history (civic_issue_id, status, changed_by, note)
        VALUES ($1, 'RESOLVED', $2, 'Resolved and signed off by senior inspector');
    `, [testIssueId, testUserId]);
});

after(async () => {
    if (testIssueId) {
        await pool.query("DELETE FROM issue_status_history WHERE civic_issue_id = $1;", [testIssueId]);
        await pool.query("DELETE FROM issue_comments WHERE civic_issue_id = $1;", [testIssueId]);
        await pool.query("DELETE FROM issue_evidence WHERE civic_issue_id = $1;", [testIssueId]);
        await pool.query("DELETE FROM resolution_feedback WHERE civic_issue_id = $1;", [testIssueId]);
        await pool.query("DELETE FROM reports WHERE civic_issue_id = $1;", [testIssueId]);
        await pool.query("DELETE FROM civic_issues WHERE id = $1;", [testIssueId]);
    }
});

// ==========================================================
// 1. PUBLIC WARD GEOJSON ENDPOINT TESTS
// ==========================================================

test("GET /api/public/wards/geojson returns HTTP 200 with RFC 7946 GeoJSON and proper headers", async () => {
    const res = await request(app)
        .get("/api/public/wards/geojson")
        .expect(200);

    assert.ok(res.headers["content-type"].includes("application/geo+json"));
    assert.ok(res.headers["cache-control"].includes("max-age=60"));

    const body = res.body;
    assert.equal(body.type, "FeatureCollection");
    assert.ok(Array.isArray(body.features));
    assert.ok(body.features.length >= 1, "Should have at least 1 municipal ward feature");

    body.features.forEach((f) => {
        assert.equal(f.type, "Feature");
        assert.equal(f.geometry.type, "Polygon");
        assert.ok(Array.isArray(f.geometry.coordinates));

        // RFC 7946 closed ring check: 5 coordinates for box, first === last
        const ring = f.geometry.coordinates[0];
        assert.equal(ring.length, 5, "Bounding box polygon must have 5 coordinates");
        assert.deepEqual(ring[0], ring[4], "Polygon ring must be closed (coord[0] === coord[4])");

        // Validate properties
        assert.ok(f.properties.wardNumber);
        assert.ok(f.properties.name);
        assert.ok(
            ["OPTIMAL", "NEEDS_ATTENTION", "CRITICAL_BACKLOG"].includes(f.properties.healthTier),
            `Invalid healthTier: ${f.properties.healthTier}`
        );
        assert.ok(f.properties.metrics);
        assert.ok(typeof f.properties.metrics.resolutionRate === "number");
    });
});

test("wardService.getWardsGeoJson direct call matches RFC 7946 spec", async () => {
    const geojson = await getWardsGeoJson();
    assert.equal(geojson.type, "FeatureCollection");
    assert.equal(geojson.metadata.platform, "SeeFixit Municipal GIS");
    assert.ok(geojson.features.length > 0);
});

// ==========================================================
// 2. PUBLIC CROSS-AGENCY CONFLICT HOTSPOTS TESTS
// ==========================================================

test("GET /api/public/gis/cross-agency-clusters returns HTTP 200 with cluster metrics", async () => {
    const res = await request(app)
        .get("/api/public/gis/cross-agency-clusters?radius=200&days=90")
        .expect(200);

    assert.equal(res.body.success, true);
    assert.ok(typeof res.body.data.totalClusters === "number");
    assert.ok(Array.isArray(res.body.data.clusters));

    if (res.body.data.clusters.length > 0) {
        const c = res.body.data.clusters[0];
        assert.ok(c.id);
        assert.ok(c.center);
        assert.ok(Number.isFinite(c.center.latitude));
        assert.ok(Number.isFinite(c.center.longitude));
        assert.ok(typeof c.radiusMeters === "number");
        assert.ok(typeof c.jointPriorityScore === "number");
        assert.ok(Array.isArray(c.departments));
        assert.ok(c.directive);
    }
});

// ==========================================================
// 3. PUBLIC TRACKER ENHANCED DATA TESTS
// ==========================================================

test("GET /api/public/issues/:id returns contractor, inspection verification, and dispute proof", async () => {
    const res = await request(app)
        .get(`/api/public/issues/${testIssueId}`)
        .expect(200);

    assert.equal(res.body.success, true);
    const data = res.body.data;

    // Contractor & Crew
    assert.ok(data.assigned_contractor_name);
    assert.equal(data.assigned_crew_name, "Alpha Inspection Squad #4");

    // Senior Inspector Verification
    assert.equal(data.before_after_verified, true);
    assert.ok(data.verified_at);
    assert.ok(data.verified_by_name);

    // Citizen Dispute Appeal
    assert.equal(data.is_disputed, true);
    assert.equal(data.dispute_reason, "Asphalt perimeter around manhole is cracking within 24h");
    assert.equal(data.dispute_evidence_url, "https://storage.seefixit.city/evidence/dispute_manhole_crack.jpg");
    assert.ok(data.disputed_at);

    // SLA status
    assert.ok(data.sla_status);
});

test("getPublicIssueTracking direct service call returns full audit metadata", async () => {
    const tracking = await getPublicIssueTracking(testIssueId);
    assert.equal(tracking.id, testIssueId);
    assert.equal(tracking.assigned_crew_name, "Alpha Inspection Squad #4");
    assert.equal(tracking.before_after_verified, true);
    assert.equal(tracking.is_disputed, true);
});
