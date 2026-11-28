const { test, after, before } = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");
const jwt = require("jsonwebtoken");
const app = require("../server");
const pool = require("../db/database");
const {
    detectCrossAgencyClusters,
    flagJointIntervention
} = require("../services/crossAgencyService");
const {
    getDepartmentWorkloadMetrics
} = require("../services/workloadService");

const adminToken = jwt.sign(
    { userId: 1, role: "ADMIN" },
    process.env.JWT_SECRET || "seefixit_test_secret",
    { expiresIn: "1h" }
);

let testIssueId1 = null;
let testIssueId2 = null;
let deptRoadId = 1;
let deptWaterId = 2;

before(async () => {
    // Find department IDs
    const depts = await pool.query("SELECT id, name FROM departments;");
    for (const d of depts.rows) {
        if (d.name.includes("Road")) deptRoadId = d.id;
        if (d.name.includes("Water")) deptWaterId = d.id;
    }

    // Insert 2 geographically proximate issues across 2 different departments (~50 meters apart)
    const ins1 = await pool.query(`
        INSERT INTO civic_issues (
            title, category, status, priority_score, latitude, longitude, department_id, created_at
        ) VALUES (
            'Cross-Agency Test: Pothole Subsidence on 100ft Road',
            'ROAD',
            'OPEN',
            75,
            12.935000,
            77.615000,
            $1,
            NOW()
        ) RETURNING id;
    `, [deptRoadId]);
    testIssueId1 = ins1.rows[0].id;

    const ins2 = await pool.query(`
        INSERT INTO civic_issues (
            title, category, status, priority_score, latitude, longitude, department_id, created_at
        ) VALUES (
            'Cross-Agency Test: Under-road pipe bursting and pooling',
            'WATER',
            'IN_PROGRESS',
            80,
            12.935300,
            77.615200,
            $1,
            NOW()
        ) RETURNING id;
    `, [deptWaterId]);
    testIssueId2 = ins2.rows[0].id;
});

after(async () => {
    // Clean up test issues and related records
    const ids = [testIssueId1, testIssueId2].filter(Boolean);
    if (ids.length > 0) {
        await pool.query("DELETE FROM issue_comments WHERE civic_issue_id = ANY($1::int[]);", [ids]);
        await pool.query("DELETE FROM audit_logs WHERE entity_type = 'CIVIC_ISSUE' AND entity_id = ANY($1::int[]);", [ids]);
        await pool.query("DELETE FROM reports WHERE civic_issue_id = ANY($1::int[]);", [ids]);
        await pool.query("DELETE FROM civic_issues WHERE id = ANY($1::int[]);", [ids]);
    }
});

test("Cross-Agency Service: detectCrossAgencyClusters identifies co-located multi-department defects", async () => {
    const clusters = await detectCrossAgencyClusters({
        radiusMeters: 200,
        minDistinctDepartments: 2,
        days: 1
    });

    assert.ok(Array.isArray(clusters));
    assert.ok(clusters.length >= 1, "Must detect at least one cross-agency cluster");

    const targetCluster = clusters.find((c) =>
        c.issues.some((iss) => iss.id === testIssueId1) &&
        c.issues.some((iss) => iss.id === testIssueId2)
    );

    assert.ok(targetCluster, "Cluster must contain both test issues");
    assert.equal(targetCluster.actionType, "JOINT_INTERVENTION_REQUIRED");
    assert.ok(targetCluster.departments.length >= 2);
    assert.ok(targetCluster.jointPriorityScore >= 80);
    assert.ok(targetCluster.directive.includes("Subsurface water pipe leakage"));
});

test("Workload Service: getDepartmentWorkloadMetrics computes department saturation and velocity", async () => {
    const workload = await getDepartmentWorkloadMetrics();

    assert.ok(workload.summary);
    assert.ok(workload.summary.totalDepartments >= 1);
    assert.ok(typeof workload.summary.totalActiveBacklog === "number");
    assert.ok(typeof workload.summary.averageCapacitySaturation === "number");

    assert.ok(Array.isArray(workload.departments));
    assert.ok(workload.departments.length >= 1);

    const roadDept = workload.departments.find((d) => d.departmentId === deptRoadId);
    assert.ok(roadDept);
    assert.ok(roadDept.activeBacklog >= 1);
    assert.ok(roadDept.saturationPercentage >= 0 && roadDept.saturationPercentage <= 100);
    assert.ok(["OPTIMAL", "ELEVATED", "CRITICAL"].includes(roadDept.riskTier));
    assert.ok(roadDept.recommendation);
});

test("Cross-Agency Service: flagJointIntervention logs official note and audit entry", async () => {
    const result = await flagJointIntervention(testIssueId1, {
        partnerDepartmentId: deptWaterId,
        notes: "Excavation must be coordinated after 10 PM to minimize commuter impact.",
        flaggedByUserId: 1
    });

    assert.equal(result.issueId, testIssueId1);
    assert.ok(result.partnerDepartment);
    assert.equal(result.partnerDepartment.id, deptWaterId);
    assert.ok(result.officialNote.includes("JOINT INTERVENTION REQUESTED"));

    // Verify comment insertion
    const commRes = await pool.query(
        "SELECT comment FROM issue_comments WHERE civic_issue_id = $1 ORDER BY id DESC LIMIT 1;",
        [testIssueId1]
    );
    assert.ok(commRes.rows[0].comment.includes("Excavation must be coordinated"));

    // Verify audit log insertion
    const auditRes = await pool.query(
        "SELECT action, details FROM audit_logs WHERE entity_type = 'CIVIC_ISSUE' AND entity_id = $1 AND action = 'FLAGGED_JOINT_INTERVENTION';",
        [testIssueId1]
    );
    assert.ok(auditRes.rows.length >= 1);
    const rawDetails = auditRes.rows[0].details;
    const details = typeof rawDetails === "string" ? JSON.parse(rawDetails) : rawDetails;
    assert.equal(details.partnerDepartmentId, deptWaterId);
});

test("Cross-Agency Endpoints: GET /api/admin/gis/cross-agency-clusters returns 200 for ADMIN", async () => {
    const res = await request(app)
        .get("/api/admin/gis/cross-agency-clusters?radius=200&days=7")
        .set("Authorization", `Bearer ${adminToken}`);

    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.ok(Array.isArray(res.body.data.clusters));
});

test("Workload Endpoints: GET /api/admin/departments/workload returns 200 for ADMIN", async () => {
    const res = await request(app)
        .get("/api/admin/departments/workload")
        .set("Authorization", `Bearer ${adminToken}`);

    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.ok(res.body.data.summary);
    assert.ok(Array.isArray(res.body.data.departments));
});

test("Cross-Agency Endpoints: POST /api/admin/issues/:id/joint-action records joint intervention", async () => {
    const res = await request(app)
        .post(`/api/admin/issues/${testIssueId2}/joint-action`)
        .set("Authorization", `Bearer ${adminToken}`)
        .send({
            partnerDepartmentId: deptRoadId,
            notes: "Roadway barrier team needed during pipeline replacement."
        });

    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.data.partnerDepartment.id, deptRoadId);
});
