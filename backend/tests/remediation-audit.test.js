const { test, after, before } = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");
const jwt = require("jsonwebtoken");
const app = require("../server");
const pool = require("../db/database");
const {
    getRemediationAuditComparison,
    verifyRemediationEvidence
} = require("../services/remediationAuditService");
const {
    reopenIssueByCitizen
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

let testIssueId = null;
let testReportId = null;
let deptId = 1;

before(async () => {
    const deptRes = await pool.query("SELECT id FROM departments LIMIT 1;");
    deptId = deptRes.rows[0]?.id || 1;

    // Create a resolved test issue with resolution evidence
    const iRes = await pool.query(`
        INSERT INTO civic_issues (
            title, category, status, priority_score, latitude, longitude, department_id, created_at, resolved_at
        ) VALUES (
            'Remediation Audit Test: Deep Pothole on 100 Feet Ring Road',
            'ROADS',
            'RESOLVED',
            65,
            12.928000,
            77.619000,
            $1,
            NOW() - INTERVAL '30 hours',
            NOW() - INTERVAL '2 hours'
        ) RETURNING id;
    `, [deptId]);
    testIssueId = iRes.rows[0].id;

    // Link a citizen report with a "Before" image
    const rRes = await pool.query(`
        INSERT INTO reports (
            user_id, civic_issue_id, title, description, category, latitude, longitude, image, created_at
        ) VALUES (
            2,
            $1,
            'Huge road crater damaging two-wheelers',
            'Large crater 40cm wide and 15cm deep near bus shelter',
            'ROADS',
            12.928000,
            77.619000,
            'https://storage.seefixit.city/reports/before_pothole_crater_01.jpg',
            NOW() - INTERVAL '30 hours'
        ) RETURNING id;
    `, [testIssueId]);
    testReportId = rRes.rows[0].id;

    // Add resolution evidence ("After" photo)
    await pool.query(`
        INSERT INTO issue_evidence (civic_issue_id, uploaded_by, image, description, evidence_type)
        VALUES ($1, 1, 'https://storage.seefixit.city/evidence/after_hot_mix_paving_01.jpg', 'Filled with dense bitumen macadam and compacted.', 'RESOLUTION_PROOF');
    `, [testIssueId]);
});

after(async () => {
    if (testIssueId) {
        await pool.query("DELETE FROM issue_evidence WHERE civic_issue_id = $1;", [testIssueId]);
        await pool.query("DELETE FROM issue_comments WHERE civic_issue_id = $1;", [testIssueId]);
        await pool.query("DELETE FROM issue_status_history WHERE civic_issue_id = $1;", [testIssueId]);
        await pool.query("DELETE FROM audit_logs WHERE entity_type = 'CIVIC_ISSUE' AND entity_id = $1;", [testIssueId]);
        await pool.query("DELETE FROM reports WHERE id = $1;", [testReportId]);
        await pool.query("DELETE FROM civic_issues WHERE id = $1;", [testIssueId]);
    }
});

test("Visual Audit Package: getRemediationAuditComparison compiles Before and After evidence", async () => {
    const audit = await getRemediationAuditComparison(testIssueId);

    assert.ok(audit.issue);
    assert.equal(audit.issue.id, testIssueId);
    assert.equal(audit.issue.status, "RESOLVED");
    assert.ok(audit.issue.turnaroundHours >= 27); // ~28 hours TAT

    assert.ok(audit.auditTimeline);
    assert.equal(audit.auditTimeline.beforePhotos.length, 1);
    assert.equal(audit.auditTimeline.beforePhotos[0].imageUrl, "https://storage.seefixit.city/reports/before_pothole_crater_01.jpg");

    assert.equal(audit.auditTimeline.afterPhotos.length, 1);
    assert.equal(audit.auditTimeline.afterPhotos[0].imageUrl, "https://storage.seefixit.city/evidence/after_hot_mix_paving_01.jpg");
    assert.equal(audit.auditTimeline.auditVerdict, "RESOLVED_PENDING_INSPECTION");
});

test("Photographic Dispute Proof: reopenIssueByCitizen attaches photo proof of continuing defect", async () => {
    const disputePhoto = "https://storage.seefixit.city/appeals/recurred_pothole_washed_away.jpg";
    const disputeReason = "Surface bitumen washed away after morning shower. Hole is exposed again!";

    const reopenResult = await reopenIssueByCitizen({
        civicIssueId: testIssueId,
        userId: 2,
        reason: disputeReason,
        evidenceUrl: disputePhoto
    });

    assert.ok(reopenResult);
    assert.equal(reopenResult.issue.status, "REOPENED");

    // Verify database columns on civic_issues
    const issueCheck = await pool.query(
        "SELECT is_disputed, dispute_reason, dispute_evidence_url, status FROM civic_issues WHERE id = $1;",
        [testIssueId]
    );
    assert.equal(issueCheck.rows[0].status, "REOPENED");
    assert.equal(issueCheck.rows[0].is_disputed, true);
    assert.equal(issueCheck.rows[0].dispute_evidence_url, disputePhoto);
    assert.equal(issueCheck.rows[0].dispute_reason, disputeReason);

    // Verify row inserted in issue_evidence as REOPEN_DISPUTE_PROOF
    const evCheck = await pool.query(
        "SELECT image, evidence_type FROM issue_evidence WHERE civic_issue_id = $1 AND evidence_type = 'REOPEN_DISPUTE_PROOF';",
        [testIssueId]
    );
    assert.equal(evCheck.rows.length, 1);
    assert.equal(evCheck.rows[0].image, disputePhoto);

    // Verify audit comparison reflects dispute photo and verdict
    const updatedAudit = await getRemediationAuditComparison(testIssueId);
    assert.equal(updatedAudit.auditTimeline.disputePhotos.length, 1);
    assert.equal(updatedAudit.auditTimeline.disputePhotos[0].imageUrl, disputePhoto);
    assert.equal(updatedAudit.auditTimeline.auditVerdict, "UNDER_DISPUTE_AUDIT");
});

test("Inspector Sign-off Rejection: verifyRemediationEvidence rejects unsatisfactory remediation", async () => {
    const rejectResult = await verifyRemediationEvidence(testIssueId, {
        verifiedByUserId: 1,
        approved: false,
        auditNotes: "Cold-mix asphalt failed binder adhesion. Contractor must execute hot-mix milling."
    });

    assert.equal(rejectResult.issueId, testIssueId);
    assert.equal(rejectResult.approved, false);

    // Verify DB update
    const check = await pool.query(
        "SELECT before_after_verified, verified_by_user_id FROM civic_issues WHERE id = $1;",
        [testIssueId]
    );
    assert.equal(check.rows[0].before_after_verified, false);
    assert.equal(check.rows[0].verified_by_user_id, 1);

    // Verify official comment
    const commentCheck = await pool.query(
        "SELECT comment, is_official_response FROM issue_comments WHERE civic_issue_id = $1 ORDER BY id DESC LIMIT 1;",
        [testIssueId]
    );
    assert.equal(commentCheck.rows[0].is_official_response, true);
    assert.ok(commentCheck.rows[0].comment.includes("[INSPECTOR SIGN-OFF: REJECTED]"));
});

test("Inspector Sign-off Approval: verifyRemediationEvidence approves compliant remediation", async () => {
    const approveResult = await verifyRemediationEvidence(testIssueId, {
        verifiedByUserId: 1,
        approved: true,
        auditNotes: "Secondary inspection confirms 60mm BC compaction meets IRC:37 standards."
    });

    assert.equal(approveResult.issueId, testIssueId);
    assert.equal(approveResult.approved, true);

    // Verify DB update
    const check = await pool.query(
        "SELECT before_after_verified, verified_by_user_id, verified_at FROM civic_issues WHERE id = $1;",
        [testIssueId]
    );
    assert.equal(check.rows[0].before_after_verified, true);
    assert.equal(check.rows[0].verified_by_user_id, 1);
    assert.ok(check.rows[0].verified_at);

    // Verify official comment
    const commentCheck = await pool.query(
        "SELECT comment, is_official_response FROM issue_comments WHERE civic_issue_id = $1 ORDER BY id DESC LIMIT 1;",
        [testIssueId]
    );
    assert.equal(commentCheck.rows[0].is_official_response, true);
    assert.ok(commentCheck.rows[0].comment.includes("[INSPECTOR SIGN-OFF: APPROVED]"));

    // Verify audit verdict is updated to VERIFIED_BY_INSPECTOR
    const audit = await getRemediationAuditComparison(testIssueId);
    assert.equal(audit.auditTimeline.auditVerdict, "VERIFIED_BY_INSPECTOR");
    assert.equal(audit.auditTimeline.beforeAfterVerified, true);
});

test("HTTP Route: GET /api/issues/:id/remediation-audit requires authentication and returns audit data", async () => {
    // 401 unauthenticated
    await request(app).get(`/api/issues/${testIssueId}/remediation-audit`).expect(401);

    // 200 with citizen token
    const res = await request(app)
        .get(`/api/issues/${testIssueId}/remediation-audit`)
        .set("Authorization", `Bearer ${citizenToken}`)
        .expect(200);

    assert.equal(res.body.success, true);
    assert.ok(res.body.data.auditTimeline);
    assert.ok(Array.isArray(res.body.data.auditTimeline.beforePhotos));
    assert.ok(Array.isArray(res.body.data.auditTimeline.afterPhotos));
});

test("HTTP Route: POST /api/admin/issues/:id/verify-remediation enforces ADMIN role and executes sign-off", async () => {
    // 401 unauthenticated
    await request(app).post(`/api/admin/issues/${testIssueId}/verify-remediation`).expect(401);

    // 403 citizen token
    await request(app)
        .post(`/api/admin/issues/${testIssueId}/verify-remediation`)
        .set("Authorization", `Bearer ${citizenToken}`)
        .send({ approved: true, auditNotes: "Approved by citizen" })
        .expect(403);

    // 200 admin token
    const res = await request(app)
        .post(`/api/admin/issues/${testIssueId}/verify-remediation`)
        .set("Authorization", `Bearer ${adminToken}`)
        .send({ approved: true, auditNotes: "Official quality assurance sign-off." })
        .expect(200);

    assert.equal(res.body.success, true);
    assert.equal(res.body.data.approved, true);
});
