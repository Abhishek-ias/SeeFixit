const { test, after, before } = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");
const jwt = require("jsonwebtoken");
const app = require("../server");
const pool = require("../db/database");
const {
    getAllContractors,
    getContractorById,
    createContractor,
    assignCrewToIssue,
    getContractorScorecard
} = require("../services/contractorService");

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

let testIssueId = null;
let testContractorId = null;
let deptId = 1;

before(async () => {
    const deptRes = await pool.query("SELECT id FROM departments LIMIT 1;");
    deptId = deptRes.rows[0]?.id || 1;

    // Create a dedicated contractor for isolated testing
    const cRes = await pool.query(`
        INSERT INTO contractors (
            name, agency_code, department_id, tier, contact_person, contact_phone, contact_email, max_active_capacity
        ) VALUES (
            'Test Infrastructure Dynamics Ltd',
            'TEST-INFRA-99',
            $1,
            'TIER_1_PRIME',
            'Sanjay Verma',
            '+91 99999 88888',
            'test@infradynamics.com',
            10
        ) RETURNING id;
    `, [deptId]);
    testContractorId = cRes.rows[0].id;

    // Create a test issue for crew dispatch
    const iRes = await pool.query(`
        INSERT INTO civic_issues (
            title, category, status, priority_score, latitude, longitude, department_id, created_at
        ) VALUES (
            'Contractor Dispatch Test: Road Ballast Subsidence',
            'ROADS',
            'IN_PROGRESS',
            50,
            12.936000,
            77.622000,
            $1,
            NOW() - INTERVAL '12 hours'
        ) RETURNING id;
    `, [deptId]);
    testIssueId = iRes.rows[0].id;
});

after(async () => {
    if (testIssueId) {
        await pool.query("DELETE FROM issue_comments WHERE civic_issue_id = $1;", [testIssueId]);
        await pool.query("DELETE FROM audit_logs WHERE entity_type = 'CIVIC_ISSUE' AND entity_id = $1;", [testIssueId]);
        await pool.query("DELETE FROM civic_issues WHERE id = $1;", [testIssueId]);
    }
    if (testContractorId) {
        await pool.query("DELETE FROM contractors WHERE id = $1;", [testContractorId]);
    }
});

test("Contractor Directory: getAllContractors returns registered fleet providers", async () => {
    const contractors = await getAllContractors();
    assert.ok(Array.isArray(contractors));
    assert.ok(contractors.length >= 1);

    const found = contractors.find((c) => c.id === testContractorId);
    assert.ok(found, "Test contractor must be present in directory");
    assert.equal(found.agency_code, "TEST-INFRA-99");
    assert.equal(found.tier, "TIER_1_PRIME");
    assert.equal(typeof found.active_work_orders, "number");
});

test("Contractor Lookup: getContractorById returns complete metadata", async () => {
    const contractor = await getContractorById(testContractorId);
    assert.ok(contractor);
    assert.equal(contractor.name, "Test Infrastructure Dynamics Ltd");
    assert.equal(contractor.contact_person, "Sanjay Verma");
    assert.equal(contractor.max_active_capacity, 10);
});

test("Contractor Registration: createContractor validates input and rejects duplicates", async () => {
    // Duplicate agency code error
    await assert.rejects(
        () => createContractor({
            name: "Duplicate Agency Ltd",
            agencyCode: "TEST-INFRA-99",
            departmentId: deptId
        }),
        (err) => err.statusCode === 409
    );

    // Short name error
    await assert.rejects(
        () => createContractor({
            name: "X",
            agencyCode: "NEW-CODE-01",
            departmentId: deptId
        }),
        (err) => err.statusCode === 400
    );
});

test("Field Crew Dispatch: assignCrewToIssue assigns contractor, adds commentary and audit log", async () => {
    const dispatch = await assignCrewToIssue(testIssueId, {
        contractorId: testContractorId,
        crewName: "Rapid Paving Gang #4",
        remediationNotes: "Milling 50mm top layer and relaying bituminous asphalt concrete.",
        estimatedCost: 35000,
        performedByUserId: 1
    });

    assert.equal(dispatch.issue.id, testIssueId);
    assert.equal(dispatch.issue.contractor_id, testContractorId);
    assert.equal(dispatch.issue.assigned_crew_name, "Rapid Paving Gang #4");
    assert.equal(dispatch.issue.remediation_notes, "Milling 50mm top layer and relaying bituminous asphalt concrete.");
    assert.equal(Number(dispatch.issue.remediation_cost), 35000);
    assert.ok(dispatch.officialNote.includes("Rapid Paving Gang #4 (TEST-INFRA-99)"));

    // Verify DB columns
    const check = await pool.query(
        "SELECT contractor_id, assigned_crew_name, remediation_cost FROM civic_issues WHERE id = $1;",
        [testIssueId]
    );
    assert.equal(check.rows[0].contractor_id, testContractorId);
    assert.equal(check.rows[0].assigned_crew_name, "Rapid Paving Gang #4");
    assert.equal(Number(check.rows[0].remediation_cost), 35000);

    // Verify official comment
    const commentCheck = await pool.query(
        "SELECT comment, is_official_response FROM issue_comments WHERE civic_issue_id = $1 ORDER BY id DESC LIMIT 1;",
        [testIssueId]
    );
    assert.equal(commentCheck.rows[0].is_official_response, true);
    assert.ok(commentCheck.rows[0].comment.includes("FIELD REMEDIATION DISPATCH"));

    // Verify audit log
    const auditCheck = await pool.query(
        "SELECT action, details FROM audit_logs WHERE entity_type = 'CIVIC_ISSUE' AND entity_id = $1 AND action = 'CREW_ASSIGNED';",
        [testIssueId]
    );
    assert.equal(auditCheck.rows.length, 1);
});

test("Performance Scorecard: getContractorScorecard calculates FTFR and statutory audit holds", async () => {
    const scorecard = await getContractorScorecard();

    assert.ok(scorecard.fleetOverview);
    assert.equal(typeof scorecard.fleetOverview.totalContractors, "number");
    assert.equal(typeof scorecard.fleetOverview.fleetFirstTimeFixRate, "number");
    assert.ok(Array.isArray(scorecard.contractors));

    const found = scorecard.contractors.find((c) => c.id === testContractorId);
    assert.ok(found);
    assert.equal(found.agencyCode, "TEST-INFRA-99");
    assert.ok(found.metrics);
    assert.equal(found.metrics.activeWorkOrders, 1); // 1 active work order assigned above
    assert.ok(found.performanceGrade);
    assert.ok(["CLEARED_FOR_PAYMENT", "AUDIT_HOLD_EXCESSIVE_REWORK"].includes(found.auditStatus));
});

test("HTTP Route: GET /api/admin/contractors enforces auth and returns contractor list", async () => {
    // 401 unauthenticated
    await request(app).get("/api/admin/contractors").expect(401);

    // 403 citizen
    await request(app)
        .get("/api/admin/contractors")
        .set("Authorization", `Bearer ${citizenToken}`)
        .expect(403);

    // 200 admin
    const res = await request(app)
        .get("/api/admin/contractors")
        .set("Authorization", `Bearer ${adminToken}`)
        .expect(200);

    assert.equal(res.body.success, true);
    assert.ok(Array.isArray(res.body.data.contractors));
});

test("HTTP Route: GET /api/admin/contractors/scorecard returns fleet scorecard", async () => {
    const res = await request(app)
        .get("/api/admin/contractors/scorecard")
        .set("Authorization", `Bearer ${adminToken}`)
        .expect(200);

    assert.equal(res.body.success, true);
    assert.ok(res.body.data.fleetOverview);
    assert.ok(Array.isArray(res.body.data.contractors));
});

test("HTTP Route: POST /api/admin/issues/:id/assign-crew validates and executes crew dispatch", async () => {
    const res = await request(app)
        .post(`/api/admin/issues/${testIssueId}/assign-crew`)
        .set("Authorization", `Bearer ${adminToken}`)
        .send({
            contractorId: testContractorId,
            crewName: "Rapid Response Unit #1",
            remediationNotes: "Hydraulic breaker and hot bitumen patch",
            estimatedCost: 18000
        })
        .expect(200);

    assert.equal(res.body.success, true);
    assert.equal(res.body.data.assignedCrewName, "Rapid Response Unit #1");
});
