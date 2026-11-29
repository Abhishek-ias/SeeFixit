const { test, describe, before, after } = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");
const jwt = require("jsonwebtoken");
const fs = require("node:fs");
const path = require("node:path");
const app = require("../server");
const pool = require("../db/database");
const { runAutoMigrations } = require("../db/autoMigrate");
const { provisionPilotOfficers, getPilotCalibrationMetrics, getPilotOnboardingChecklist } = require("../services/pilotService");
const { createBackupSnapshot, verifySnapshotIntegrity, runRestoreDrill, getDisasterRecoveryOverview } = require("../services/backupService");
const requireDepartmentScope = require("../middleware/requireDepartmentScope");

const JWT_SECRET = process.env.JWT_SECRET || "your_jwt_secret_key";
const createdEmails = [];
let createdSnapshotFile = null;

before(async () => {
    await runAutoMigrations();
});

after(async () => {
    if (createdEmails.length > 0) {
        await pool.query("DELETE FROM users WHERE email = ANY($1);", [createdEmails]);
    }
    if (createdSnapshotFile) {
        const p = path.resolve(__dirname, "../backups", createdSnapshotFile);
        if (fs.existsSync(p)) fs.unlinkSync(p);
    }
});

describe("P0 Production Hardening Audit Fixes", () => {
    test("P0.1: runAutoMigrations() executes idempotently with 0 failures", async () => {
        const res = await runAutoMigrations();
        assert.equal(res.failedCount, 0);
        assert.equal(typeof res.appliedCount, "number");
    });

    test("P0.2: provisionPilotOfficers() assigns scoped OFFICER/SUPERVISOR roles, not global ADMIN", async () => {
        const ts = String(Date.now()).slice(-6);
        const officerEmail = `scoped.off.${ts}@example.com`;
        const headEmail = `scoped.head.${ts}@example.com`;
        createdEmails.push(officerEmail, headEmail);

        const res = await provisionPilotOfficers([
            { name: "Scoped Officer", email: officerEmail, departmentName: "Road", memberRole: "OFFICER" },
            { name: "Scoped Head", email: headEmail, departmentName: "Water", memberRole: "HEAD" },
        ]);

        assert.equal(res.provisionedCount, 2);
        assert.equal(res.officers[0].systemRole, "OFFICER");
        assert.equal(res.officers[1].systemRole, "SUPERVISOR");

        // Verify officer is blocked (403) from global ADMIN-only routes
        const officerToken = jwt.sign({ userId: res.officers[0].userId, role: "OFFICER" }, JWT_SECRET);
        const adminRouteRes = await request(app)
            .get("/api/admin/system/backups")
            .set("Authorization", `Bearer ${officerToken}`);
        assert.equal(adminRouteRes.status, 403);
    });

    test("P0.2: requireDepartmentScope() resolves assigned department IDs and blocks unassigned officers", async () => {
        const ts = String(Date.now()).slice(-6);
        const email = `scope.check.${ts}@example.com`;
        createdEmails.push(email);

        const prov = await provisionPilotOfficers([
            { name: "Scoped Check", email, departmentName: "Sanitation", memberRole: "OFFICER" },
        ]);
        const userId = prov.officers[0].userId;
        const expectedDeptId = prov.officers[0].departmentId;

        const mw = requireDepartmentScope();
        const req = { user: { userId, role: "OFFICER" } };
        let nextCalled = false;
        await mw(req, {}, () => { nextCalled = true; });
        assert.equal(nextCalled, true);
        assert.deepEqual(req.userDepartmentIds, [expectedDeptId]);

        // Unassigned officer receives 403
        let statusSent = null;
        const unassignedReq = { user: { userId: 9999999, role: "OFFICER" } };
        const mockRes = { status: (code) => ({ json: () => { statusSent = code; } }) };
        await mw(unassignedReq, mockRes, () => {});
        assert.equal(statusSent, 403);
    });

    test("P0.2: Cross-department officer cannot update status of another department's issue (403)", async () => {
        const ts = String(Date.now()).slice(-6);
        const email = `cross.dept.${ts}@example.com`;
        createdEmails.push(email);

        // Provision officer in Sanitation Department
        const prov = await provisionPilotOfficers([
            { name: "Sanitation Officer", email, departmentName: "Sanitation", memberRole: "OFFICER" },
        ]);
        const sanToken = jwt.sign({ userId: prov.officers[0].userId, role: "OFFICER" }, JWT_SECRET);

        // Find a Road Department issue (different department)
        const roadIssueRes = await pool.query(`
            SELECT ci.id
            FROM civic_issues ci
            JOIN departments d ON ci.department_id = d.id
            WHERE d.name ILIKE '%Road%'
            LIMIT 1;
        `);
        if (roadIssueRes.rows.length > 0) {
            const roadIssueId = roadIssueRes.rows[0].id;
            const res = await request(app)
                .patch(`/api/issues/${roadIssueId}/status`)
                .set("Authorization", `Bearer ${sanToken}`)
                .send({ status: "IN_PROGRESS", note: "Cross-dept attempt" });
            assert.equal(res.status, 403);
        }
    });

    test("P0.3: Calibration & Checklist expose honest dataStatus and minimum evidence thresholds", async () => {
        const cal = await getPilotCalibrationMetrics();
        assert.ok(["INSUFFICIENT_DATA", "LOW_SAMPLE", "CALIBRATED"].includes(cal.aiAccuracy.dataStatus));
        assert.ok(["INSUFFICIENT_DATA", "LOW_SAMPLE", "CALIBRATED"].includes(cal.slaAdherence.dataStatus));

        const checklist = await getPilotOnboardingChecklist();
        const aiGate = checklist.checks.find((c) => c.key === "ai_triage_active");
        assert.equal(aiGate.required, 5);
    });

    test("P0.4: createBackupSnapshot() encrypts with AES-256-GCM and runRestoreDrill() verifies completeness", async () => {
        const snap = await createBackupSnapshot();
        createdSnapshotFile = snap.filename;

        // Verify file on disk is encrypted and does not contain raw plaintext emails
        const rawDisk = fs.readFileSync(snap.filePath, "utf8");
        const parsed = JSON.parse(rawDisk);
        assert.equal(parsed.encrypted, true);
        assert.equal(parsed.algorithm, "aes-256-gcm");
        assert.ok(parsed.iv && parsed.authTag && parsed.ciphertext);
        assert.equal(parsed.data, undefined);

        const integrity = verifySnapshotIntegrity(snap.filename);
        assert.equal(integrity.isValid, true);
        assert.equal(integrity.encrypted, true);

        const drill = runRestoreDrill(snap.filename);
        assert.equal(drill.isRestorable, true);
        assert.equal(drill.missingTables.length, 0);
        assert.ok(drill.totalEntities >= 0);

        const overview = getDisasterRecoveryOverview();
        assert.equal(overview.encryptionAlgorithm, "AES-256-GCM");
    });
});
