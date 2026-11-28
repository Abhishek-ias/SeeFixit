const { test, after, before } = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");
const jwt = require("jsonwebtoken");
const app = require("../server");
const pool = require("../db/database");
const {
    getEscalationPolicy,
    updateEscalationPolicy,
    reassignToSupervisor
} = require("../services/escalationService");

const adminToken = jwt.sign(
    { userId: 1, role: "ADMIN" },
    process.env.JWT_SECRET || "seefixit_test_secret",
    { expiresIn: "1h" }
);

let testIssueId = null;
let deptId = 1;

before(async () => {
    const deptRes = await pool.query("SELECT id FROM departments LIMIT 1;");
    deptId = deptRes.rows[0]?.id || 1;

    // Create a test issue
    const ins = await pool.query(`
        INSERT INTO civic_issues (
            title, category, status, priority_score, latitude, longitude, department_id, created_at
        ) VALUES (
            'Supervisory Reassignment Test: Critical Water Pipeline Burst',
            'WATER',
            'OPEN',
            60,
            12.930000,
            77.620000,
            $1,
            NOW() - INTERVAL '50 hours'
        ) RETURNING id;
    `, [deptId]);
    testIssueId = ins.rows[0].id;
});

after(async () => {
    if (testIssueId) {
        await pool.query("DELETE FROM issue_assignments WHERE civic_issue_id = $1;", [testIssueId]);
        await pool.query("DELETE FROM issue_comments WHERE civic_issue_id = $1;", [testIssueId]);
        await pool.query("DELETE FROM audit_logs WHERE entity_type = 'CIVIC_ISSUE' AND entity_id = $1;", [testIssueId]);
        await pool.query("DELETE FROM civic_issues WHERE id = $1;", [testIssueId]);
    }
});

test("Escalation Policy: getEscalationPolicy and updateEscalationPolicy", async () => {
    const defaultPolicy = getEscalationPolicy();
    assert.ok(defaultPolicy);
    assert.equal(typeof defaultPolicy.level1ThresholdMultiplier, "number");
    assert.equal(typeof defaultPolicy.level2ThresholdMultiplier, "number");
    assert.equal(typeof defaultPolicy.autoReassignOnLevel2, "boolean");

    const updated = updateEscalationPolicy({
        level1ThresholdMultiplier: 1.2,
        priorityScoreBoost: 15
    });

    assert.equal(updated.level1ThresholdMultiplier, 1.2);
    assert.equal(updated.priorityScoreBoost, 15);

    // Reset back to defaults
    updateEscalationPolicy({
        level1ThresholdMultiplier: 1.0,
        priorityScoreBoost: 10
    });
});

test("Supervisory Reassignment Engine: reassignToSupervisor transfers issue and boosts priority", async () => {
    const result = await reassignToSupervisor(testIssueId, {
        performedByUserId: 1,
        reason: "Test SLA critical breach transfer"
    });

    assert.equal(result.issueId, testIssueId);
    assert.ok(result.supervisor);
    assert.ok(result.supervisor.id);
    assert.equal(result.previousPriority, 60);
    assert.equal(result.newPriority, 70); // +10 boost
    assert.ok(result.officialNote.includes("SUPERVISORY ESCALATION REASSIGNMENT"));

    // Verify database record
    const issueCheck = await pool.query("SELECT priority_score, is_escalated, escalation_level FROM civic_issues WHERE id = $1;", [testIssueId]);
    assert.equal(issueCheck.rows[0].priority_score, 70);
    assert.equal(issueCheck.rows[0].is_escalated, true);
    assert.ok(issueCheck.rows[0].escalation_level >= 2);

    // Verify official comment
    const commCheck = await pool.query("SELECT comment FROM issue_comments WHERE civic_issue_id = $1 ORDER BY id DESC LIMIT 1;", [testIssueId]);
    assert.ok(commCheck.rows[0].comment.includes("SUPERVISORY ESCALATION REASSIGNMENT"));

    // Verify audit log
    const auditCheck = await pool.query(
        "SELECT action, details FROM audit_logs WHERE entity_type = 'CIVIC_ISSUE' AND entity_id = $1 AND action = 'ESCALATION_SUPERVISORY_REASSIGNMENT';",
        [testIssueId]
    );
    assert.ok(auditCheck.rows.length >= 1);
});

test("Escalation Policy Routes: GET and PATCH /api/admin/system/escalation-policy", async () => {
    const getRes = await request(app)
        .get("/api/admin/system/escalation-policy")
        .set("Authorization", `Bearer ${adminToken}`);

    assert.equal(getRes.status, 200);
    assert.equal(getRes.body.success, true);
    assert.ok(getRes.body.data.level1ThresholdMultiplier);

    const patchRes = await request(app)
        .patch("/api/admin/system/escalation-policy")
        .set("Authorization", `Bearer ${adminToken}`)
        .send({ autoReassignOnLevel2: true });

    assert.equal(patchRes.status, 200);
    assert.equal(patchRes.body.success, true);
    assert.equal(patchRes.body.data.autoReassignOnLevel2, true);
});

test("Supervisory Reassignment Route: POST /api/admin/issues/:id/supervisory-reassign", async () => {
    const res = await request(app)
        .post(`/api/admin/issues/${testIssueId}/supervisory-reassign`)
        .set("Authorization", `Bearer ${adminToken}`)
        .send({ reason: "Direct commissioner supervisory directive" });

    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.ok(res.body.data.supervisor);
});
