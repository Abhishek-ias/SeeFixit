const { test, describe, before, after } = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");
const jwt = require("jsonwebtoken");
const app = require("../server");
const pool = require("../db/database");
const {
    provisionPilotOfficers,
    getPilotCalibrationMetrics,
    getPilotOnboardingChecklist,
} = require("../services/pilotService");

const JWT_SECRET = process.env.JWT_SECRET || "your_jwt_secret_key";

let citizenToken = "";
let adminToken = "";
const createdEmails = [];

before(async () => {
    const citRes = await pool.query("SELECT id FROM users WHERE role = 'CITIZEN' LIMIT 1;");
    let citizenId = citRes.rows[0]?.id;
    if (!citizenId) {
        const ins = await pool.query(`
            INSERT INTO users (name, email, password_hash, role)
            VALUES ('Pilot Citizen Test', 'pilot.citizen@seefixit.gov', 'hashed_pass', 'CITIZEN')
            RETURNING id;
        `);
        citizenId = ins.rows[0].id;
    }
    citizenToken = jwt.sign({ userId: citizenId, role: "CITIZEN" }, JWT_SECRET);

    const admRes = await pool.query("SELECT id FROM users WHERE role = 'ADMIN' LIMIT 1;");
    let adminId = admRes.rows[0]?.id;
    if (!adminId) {
        const ins = await pool.query(`
            INSERT INTO users (name, email, password_hash, role)
            VALUES ('Pilot Admin Test', 'pilot.admin@seefixit.gov', 'hashed_pass', 'ADMIN')
            RETURNING id;
        `);
        adminId = ins.rows[0].id;
    }
    adminToken = jwt.sign({ userId: adminId, role: "ADMIN" }, JWT_SECRET);
});

after(async () => {
    if (createdEmails.length > 0) {
        await pool.query("DELETE FROM users WHERE email = ANY($1);", [createdEmails]);
    }
});

describe("Day 114 – Pilot Jurisdiction Onboarding, Officer Provisioning & Calibration", () => {

    // ── 1. Auth Guards ────────────────────────────────────────────────────
    test("Day 114 pilot endpoints reject unauthenticated (401) and CITIZEN (403)", async () => {
        for (const [method, url] of [
            ["post", "/api/admin/pilot/officers/provision"],
            ["get", "/api/admin/pilot/calibration"],
            ["get", "/api/admin/pilot/checklist"],
        ]) {
            const unauth = await request(app)[method](url);
            assert.equal(unauth.status, 401, `${url} should return 401`);

            const forbidden = await request(app)[method](url)
                .set("Authorization", `Bearer ${citizenToken}`);
            assert.equal(forbidden.status, 403, `${url} should return 403`);
        }
    });

    // ── 2. Officer Provisioning Validation & Execution ────────────────────
    test("POST /api/admin/pilot/officers/provision rejects empty/missing officers array (400)", async () => {
        const res = await request(app)
            .post("/api/admin/pilot/officers/provision")
            .set("Authorization", `Bearer ${adminToken}`)
            .send({ officers: [] });
        assert.equal(res.status, 400);
    });

    test("POST /api/admin/pilot/officers/provision creates new officers and links department_members", async () => {
        const ts = String(Date.now()).slice(-6);
        const email1 = `officer.road.${ts}@seefixit.gov`;
        const email2 = `officer.water.${ts}@seefixit.gov`;
        createdEmails.push(email1, email2);

        const res = await request(app)
            .post("/api/admin/pilot/officers/provision")
            .set("Authorization", `Bearer ${adminToken}`)
            .send({
                officers: [
                    { name: "Road Inspector", email: email1, departmentName: "Road", memberRole: "HEAD" },
                    { name: "Water Engineer", email: email2, departmentName: "Water", memberRole: "OFFICER" },
                ],
            });

        assert.equal(res.status, 200);
        assert.equal(res.body.success, true);
        assert.equal(res.body.data.provisionedCount, 2);
        assert.equal(res.body.data.updatedCount, 0);
        assert.equal(res.body.data.officers.length, 2);
        assert.equal(res.body.data.officers[0].memberRole, "HEAD");

        // Verify idempotent re-run updates existing officers instead of duplicating
        const res2 = await request(app)
            .post("/api/admin/pilot/officers/provision")
            .set("Authorization", `Bearer ${adminToken}`)
            .send({
                officers: [
                    { name: "Road Inspector Updated", email: email1, departmentName: "Road", memberRole: "OFFICER" },
                ],
            });
        assert.equal(res2.status, 200);
        assert.equal(res2.body.data.provisionedCount, 0);
        assert.equal(res2.body.data.updatedCount, 1);
    });

    test("provisionPilotOfficers() skips invalid entries while provisioning valid ones", async () => {
        const ts = String(Date.now()).slice(-6);
        const validEmail = `officer.san.${ts}@seefixit.gov`;
        createdEmails.push(validEmail);

        const res = await provisionPilotOfficers([
            { name: "", email: "bad-email", departmentName: "Road" },
            { name: "Unknown Dept", email: `x.${ts}@seefixit.gov`, departmentName: "NonExistentDept" },
            { name: "Sanitation Lead", email: validEmail, departmentName: "Sanitation" },
        ]);

        assert.equal(res.provisionedCount, 1);
        assert.equal(res.skippedCount, 2);
        assert.equal(res.errors.length, 2);
    });

    // ── 3. Pilot Calibration Metrics ──────────────────────────────────────
    test("GET /api/admin/pilot/calibration returns AI accuracy, duplicate consolidation, SLA & ward coverage", async () => {
        const res = await request(app)
            .get("/api/admin/pilot/calibration")
            .set("Authorization", `Bearer ${adminToken}`);

        assert.equal(res.status, 200);
        assert.equal(res.body.success, true);
        const d = res.body.data;
        assert.ok("aiAccuracy" in d);
        assert.ok("duplicateConsolidation" in d);
        assert.ok("slaAdherence" in d);
        assert.ok("wardCoverage" in d);
        assert.ok("measuredAt" in d);

        assert.ok(d.aiAccuracy.accuracyPercent >= 0 && d.aiAccuracy.accuracyPercent <= 100);
        assert.ok(d.slaAdherence.adherencePercent >= 0 && d.slaAdherence.adherencePercent <= 100);
        assert.ok(d.wardCoverage.coveragePercent >= 0 && d.wardCoverage.coveragePercent <= 100);
    });

    test("getPilotCalibrationMetrics() service returns consistent numeric types", async () => {
        const cal = await getPilotCalibrationMetrics();
        assert.equal(typeof cal.duplicateConsolidation.totalReports, "number");
        assert.equal(typeof cal.duplicateConsolidation.totalCivicIssues, "number");
        assert.equal(typeof cal.wardCoverage.mappedToSpecificWard, "number");
    });

    // ── 4. Pilot Onboarding Readiness Checklist ───────────────────────────
    test("GET /api/admin/pilot/checklist evaluates 5 onboarding readiness gates", async () => {
        const res = await request(app)
            .get("/api/admin/pilot/checklist")
            .set("Authorization", `Bearer ${adminToken}`);

        assert.equal(res.status, 200);
        assert.equal(res.body.success, true);
        const d = res.body.data;
        assert.equal(d.totalGates, 5);
        assert.ok(Array.isArray(d.checks));
        assert.equal(d.checks.length, 5);
        assert.ok(d.readinessPercent >= 0 && d.readinessPercent <= 100);
        assert.equal(typeof d.isPilotReady, "boolean");
    });

    test("getPilotOnboardingChecklist() includes expected gate keys", async () => {
        const checklist = await getPilotOnboardingChecklist();
        const keys = checklist.checks.map((c) => c.key);
        assert.ok(keys.includes("wards_loaded"));
        assert.ok(keys.includes("officers_provisioned"));
        assert.ok(keys.includes("categories_configured"));
        assert.ok(keys.includes("ai_triage_active"));
        assert.ok(keys.includes("citizen_pipeline_active"));
    });

});
