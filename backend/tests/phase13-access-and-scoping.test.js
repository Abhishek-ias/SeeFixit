const { test, describe, before, after } = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");
const jwt = require("jsonwebtoken");
const app = require("../server");
const pool = require("../db/database");
const { provisionPilotOfficers } = require("../services/pilotService");

const JWT_SECRET = process.env.JWT_SECRET || "your_jwt_secret_key";
const createdEmails = [];
let ownerCitizenToken = "";
let otherCitizenToken = "";
let roadOfficerToken = "";
let waterOfficerToken = "";
let adminToken = "";
let roadIssueId = null;
let testReportId = null;

before(async () => {
    const ts = String(Date.now()).slice(-6);
    const ownerEmail = `p13.owner.${ts}@example.com`;
    const otherEmail = `p13.other.${ts}@example.com`;
    const roadOffEmail = `p13.roadoff.${ts}@example.com`;
    const waterOffEmail = `p13.wateroff.${ts}@example.com`;
    createdEmails.push(ownerEmail, otherEmail, roadOffEmail, waterOffEmail);

    const ownerIns = await pool.query(
        "INSERT INTO users (name, email, password_hash, role) VALUES ('P13 Owner', $1, 'hash', 'CITIZEN') RETURNING id;",
        [ownerEmail]
    );
    const otherIns = await pool.query(
        "INSERT INTO users (name, email, password_hash, role) VALUES ('P13 Other', $1, 'hash', 'CITIZEN') RETURNING id;",
        [otherEmail]
    );
    const admRes = await pool.query("SELECT id FROM users WHERE role = 'ADMIN' LIMIT 1;");
    const adminId = admRes.rows[0]?.id || ownerIns.rows[0].id;

    ownerCitizenToken = jwt.sign({ userId: ownerIns.rows[0].id, role: "CITIZEN" }, JWT_SECRET);
    otherCitizenToken = jwt.sign({ userId: otherIns.rows[0].id, role: "CITIZEN" }, JWT_SECRET);
    adminToken = jwt.sign({ userId: adminId, role: "ADMIN" }, JWT_SECRET);

    const prov = await provisionPilotOfficers([
        { name: "P13 Road Officer", email: roadOffEmail, departmentName: "Road", memberRole: "OFFICER" },
        { name: "P13 Water Officer", email: waterOffEmail, departmentName: "Water", memberRole: "OFFICER" },
    ]);
    roadOfficerToken = jwt.sign({ userId: prov.officers[0].userId, role: "OFFICER" }, JWT_SECRET);
    waterOfficerToken = jwt.sign({ userId: prov.officers[1].userId, role: "OFFICER" }, JWT_SECRET);

    // Ensure a Road issue exists and link a report from ownerCitizen
    const deptRes = await pool.query("SELECT id FROM departments WHERE name ILIKE '%Road%' LIMIT 1;");
    const roadDeptId = deptRes.rows[0].id;
    const issIns = await pool.query(`
        INSERT INTO civic_issues (title, category, status, priority_score, latitude, longitude, department_id, remediation_cost)
        VALUES ('P13 Test Road Issue', 'ROAD', 'OPEN', 60, 12.9716, 77.5946, $1, 25000)
        RETURNING id;
    `, [roadDeptId]);
    roadIssueId = issIns.rows[0].id;

    const repIns = await pool.query(`
        INSERT INTO reports (user_id, civic_issue_id, title, description, category, latitude, longitude)
        VALUES ($1, $2, 'P13 Owner Report', 'Private owner report description', 'ROAD', 12.9716, 77.5946)
        RETURNING id;
    `, [ownerIns.rows[0].id, roadIssueId]);
    testReportId = repIns.rows[0].id;
});

after(async () => {
    if (roadIssueId) {
        await pool.query("DELETE FROM reports WHERE civic_issue_id = $1;", [roadIssueId]);
        await pool.query("DELETE FROM civic_issues WHERE id = $1;", [roadIssueId]);
    }
    if (testReportId) await pool.query("DELETE FROM reports WHERE id = $1;", [testReportId]);
    if (createdEmails.length > 0) {
        await pool.query("DELETE FROM users WHERE email = ANY($1);", [createdEmails]);
    }
});

describe("Phase 13 (P0) – Issue-Detail Read RBAC, Redaction & Scoped Admin Stats", () => {
    test("Non-owner CITIZEN is denied GET /api/issues/:id, /history, and /evidence (403)", async () => {
        for (const path of [
            `/api/issues/${roadIssueId}`,
            `/api/issues/${roadIssueId}/history`,
            `/api/issues/${roadIssueId}/evidence`,
        ]) {
            const res = await request(app)
                .get(path)
                .set("Authorization", `Bearer ${otherCitizenToken}`);
            assert.equal(res.status, 403, `${path} should return 403 for unrelated citizen`);
        }
    });

    test("Owner CITIZEN receives redacted GET /api/issues/:id without internal assignments, auditLogs, or remediation_cost", async () => {
        const res = await request(app)
            .get(`/api/issues/${roadIssueId}`)
            .set("Authorization", `Bearer ${ownerCitizenToken}`);
        assert.equal(res.status, 200);
        assert.deepEqual(res.body.data.assignments, []);
        assert.deepEqual(res.body.data.auditLogs, []);
        assert.equal(res.body.data.issue.remediation_cost, undefined);
        assert.equal(res.body.data.reports.length, 1);
    });

    test("Cross-department OFFICER is denied GET /api/issues/:id (403), same-department OFFICER is allowed (200)", async () => {
        const cross = await request(app)
            .get(`/api/issues/${roadIssueId}`)
            .set("Authorization", `Bearer ${waterOfficerToken}`);
        assert.equal(cross.status, 403);

        const own = await request(app)
            .get(`/api/issues/${roadIssueId}`)
            .set("Authorization", `Bearer ${roadOfficerToken}`);
        assert.equal(own.status, 200);
        assert.equal(own.body.data.issue.remediation_cost, "25000.00");
    });

    test("ADMIN receives full citywide GET /api/issues/:id (200)", async () => {
        const res = await request(app)
            .get(`/api/issues/${roadIssueId}`)
            .set("Authorization", `Bearer ${adminToken}`);
        assert.equal(res.status, 200);
        assert.ok(Array.isArray(res.body.data.auditLogs));
    });

    test("GET /api/admin/stats scopes SLA, satisfaction, report & officer counts for OFFICER vs global ADMIN", async () => {
        const offStats = await request(app)
            .get("/api/admin/stats")
            .set("Authorization", `Bearer ${waterOfficerToken}`);
        assert.equal(offStats.status, 200);
        assert.equal(offStats.body.data.totals.total_citizens, null);
        assert.equal(offStats.body.data.byDepartment.length, 1);

        const admStats = await request(app)
            .get("/api/admin/stats")
            .set("Authorization", `Bearer ${adminToken}`);
        assert.equal(admStats.status, 200);
        assert.equal(typeof admStats.body.data.totals.total_citizens, "number");
        assert.ok(admStats.body.data.byDepartment.length >= 4);
    });
});
