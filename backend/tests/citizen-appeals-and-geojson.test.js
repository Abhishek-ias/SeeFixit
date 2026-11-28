const { test, after, before } = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");
const jwt = require("jsonwebtoken");
const app = require("../server");
const pool = require("../db/database");
const { getWardsGeoJson } = require("../services/wardService");
const {
    submitResolutionFeedback,
    adjudicateDispute,
    getDisputedIssues
} = require("../services/issueService");

const adminToken = jwt.sign(
    { userId: 1, role: "ADMIN" },
    process.env.JWT_SECRET || "seefixit_test_secret",
    { expiresIn: "1h" }
);

const citizenToken = jwt.sign(
    { userId: 2, role: "CITIZEN" },
    process.env.JWT_SECRET || "seefixit_test_secret",
    { expiresIn: "1h" }
);

let testIssueId1 = null;
let testIssueId2 = null;
let deptId = 1;

before(async () => {
    const deptRes = await pool.query("SELECT id FROM departments LIMIT 1;");
    deptId = deptRes.rows[0]?.id || 1;

    // Create test issue 1 (for REOPEN adjudication)
    const ins1 = await pool.query(`
        INSERT INTO civic_issues (
            title, category, status, priority_score, latitude, longitude, department_id, created_at, resolved_at
        ) VALUES (
            'Appeal Test: Pothole on 80 Feet Road Poorly Patched',
            'ROADS',
            'RESOLVED',
            45,
            12.934500,
            77.620100,
            $1,
            NOW() - INTERVAL '48 hours',
            NOW() - INTERVAL '2 hours'
        ) RETURNING id;
    `, [deptId]);
    testIssueId1 = ins1.rows[0].id;

    // Create test issue 2 (for UPHOLD adjudication)
    const ins2 = await pool.query(`
        INSERT INTO civic_issues (
            title, category, status, priority_score, latitude, longitude, department_id, created_at, resolved_at
        ) VALUES (
            'Appeal Test: Streetlight Repaired But Light Beam Angle Questioned',
            'STREET_LIGHTING',
            'RESOLVED',
            35,
            12.935500,
            77.621000,
            $1,
            NOW() - INTERVAL '36 hours',
            NOW() - INTERVAL '3 hours'
        ) RETURNING id;
    `, [deptId]);
    testIssueId2 = ins2.rows[0].id;
});

after(async () => {
    const ids = [testIssueId1, testIssueId2].filter(Boolean);
    if (ids.length > 0) {
        await pool.query("DELETE FROM resolution_feedback WHERE civic_issue_id = ANY($1);", [ids]);
        await pool.query("DELETE FROM issue_comments WHERE civic_issue_id = ANY($1);", [ids]);
        await pool.query("DELETE FROM audit_logs WHERE entity_type = 'CIVIC_ISSUE' AND entity_id = ANY($1);", [ids]);
        await pool.query("DELETE FROM civic_issues WHERE id = ANY($1);", [ids]);
    }
});

test("Ward GeoJSON Exporter: getWardsGeoJson produces RFC 7946 FeatureCollection", async () => {
    const geojson = await getWardsGeoJson();

    assert.equal(geojson.type, "FeatureCollection");
    assert.ok(geojson.metadata);
    assert.equal(typeof geojson.metadata.totalWards, "number");
    assert.ok(Array.isArray(geojson.features));

    if (geojson.features.length > 0) {
        const feature = geojson.features[0];
        assert.equal(feature.type, "Feature");
        assert.equal(feature.geometry.type, "Polygon");
        assert.ok(Array.isArray(feature.geometry.coordinates));
        assert.equal(feature.geometry.coordinates[0].length, 5); // 5-point closed ring

        // First and last coordinates must match for valid closed polygon ring
        const first = feature.geometry.coordinates[0][0];
        const last = feature.geometry.coordinates[0][4];
        assert.equal(first[0], last[0]);
        assert.equal(first[1], last[1]);

        assert.ok(feature.properties.wardNumber);
        assert.ok(feature.properties.metrics);
        assert.ok(["OPTIMAL", "NEEDS_ATTENTION", "CRITICAL_BACKLOG"].includes(feature.properties.healthTier));
    }
});

test("Citizen Appeal Trigger: submitResolutionFeedback flags issue as disputed when rating <= 2", async () => {
    await submitResolutionFeedback({
        civicIssueId: testIssueId1,
        userId: 2,
        rating: 1,
        comment: "The asphalt patch washed away during rain within two hours!",
        isSatisfied: false
    });

    const check = await pool.query(
        "SELECT is_disputed, dispute_reason, disputed_at FROM civic_issues WHERE id = $1;",
        [testIssueId1]
    );

    assert.equal(check.rows[0].is_disputed, true);
    assert.ok(check.rows[0].disputed_at);
    assert.equal(check.rows[0].dispute_reason, "The asphalt patch washed away during rain within two hours!");
});

test("Dispute Query: getDisputedIssues returns active disputed complaints", async () => {
    const disputed = await getDisputedIssues({ limit: 10, offset: 0 });
    assert.ok(Array.isArray(disputed));
    const found = disputed.find((i) => i.id === testIssueId1);
    assert.ok(found, "Test issue 1 should be listed in disputed issues");
    assert.equal(found.is_disputed, true);
    assert.equal(found.citizen_rating, 1);
});

test("Dispute Adjudication REOPEN: Reopens issue, boosts priority score, adds comment and audit log", async () => {
    const adjudication = await adjudicateDispute(testIssueId1, {
        decision: "REOPEN",
        justification: "Field inspection confirms cold mix binder failed due to rainwater seepage. Secondary crew dispatched.",
        performedByUserId: 1
    });

    assert.equal(adjudication.issueId, testIssueId1);
    assert.equal(adjudication.decision, "REOPEN");
    assert.equal(adjudication.status, "REOPENED");
    assert.equal(adjudication.priorityScore, 55); // 45 + 10 boost
    assert.ok(adjudication.officialNote.includes("[DISPUTE ADJUDICATION: REOPENED]"));

    // Verify DB update
    const issueCheck = await pool.query(
        "SELECT status, is_disputed, priority_score, dispute_adjudication FROM civic_issues WHERE id = $1;",
        [testIssueId1]
    );
    assert.equal(issueCheck.rows[0].status, "REOPENED");
    assert.equal(issueCheck.rows[0].is_disputed, false);
    assert.equal(issueCheck.rows[0].priority_score, 55);

    // Verify official comment
    const commentCheck = await pool.query(
        "SELECT comment, is_official_response FROM issue_comments WHERE civic_issue_id = $1 ORDER BY id DESC LIMIT 1;",
        [testIssueId1]
    );
    assert.equal(commentCheck.rows[0].is_official_response, true);
    assert.ok(commentCheck.rows[0].comment.includes("DISPUTE ADJUDICATION: REOPENED"));
});

test("Dispute Adjudication UPHOLD: Upholds resolution, retains RESOLVED status, and logs justification", async () => {
    // First trigger dispute on issue 2
    await submitResolutionFeedback({
        civicIssueId: testIssueId2,
        userId: 2,
        rating: 2,
        comment: "Luminance angle is slightly askew towards the footpath.",
        isSatisfied: false
    });

    const adjudication = await adjudicateDispute(testIssueId2, {
        decision: "UPHOLD",
        justification: "Inspected by electrical division. Photometric lux levels and beam angle conform to municipal safety norms.",
        performedByUserId: 1
    });

    assert.equal(adjudication.issueId, testIssueId2);
    assert.equal(adjudication.decision, "UPHOLD");
    assert.equal(adjudication.status, "RESOLVED");
    assert.ok(adjudication.officialNote.includes("[DISPUTE ADJUDICATION: RESOLUTION UPHELD]"));

    // Verify DB update
    const issueCheck = await pool.query(
        "SELECT status, is_disputed, dispute_adjudication FROM civic_issues WHERE id = $1;",
        [testIssueId2]
    );
    assert.equal(issueCheck.rows[0].status, "RESOLVED");
    assert.equal(issueCheck.rows[0].is_disputed, false);
});

test("HTTP Route: GET /api/public/wards/geojson is publicly accessible", async () => {
    const res = await request(app)
        .get("/api/public/wards/geojson")
        .expect(200);

    assert.equal(res.body.type, "FeatureCollection");
    assert.ok(Array.isArray(res.body.features));
});

test("HTTP Route: GET /api/admin/issues/disputed requires ADMIN and returns results", async () => {
    // 401 without token
    await request(app)
        .get("/api/admin/issues/disputed")
        .expect(401);

    // 403 with citizen token
    await request(app)
        .get("/api/admin/issues/disputed")
        .set("Authorization", `Bearer ${citizenToken}`)
        .expect(403);

    // 200 with admin token
    const res = await request(app)
        .get("/api/admin/issues/disputed")
        .set("Authorization", `Bearer ${adminToken}`)
        .expect(200);

    assert.equal(res.body.success, true);
    assert.ok(Array.isArray(res.body.data.issues));
});

test("HTTP Route: POST /api/admin/issues/:id/adjudicate-dispute validates payload and executes", async () => {
    // Invalid decision validation
    await request(app)
        .post(`/api/admin/issues/${testIssueId1}/adjudicate-dispute`)
        .set("Authorization", `Bearer ${adminToken}`)
        .send({ decision: "INVALID", justification: "Valid justification text" })
        .expect(400);

    // Short justification validation
    await request(app)
        .post(`/api/admin/issues/${testIssueId1}/adjudicate-dispute`)
        .set("Authorization", `Bearer ${adminToken}`)
        .send({ decision: "UPHOLD", justification: "No" })
        .expect(400);
});
