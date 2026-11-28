const { test, describe, before } = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");
const jwt = require("jsonwebtoken");
const app = require("../server");
const pool = require("../db/database");
const { runSystemDiagnosticDrill } = require("../services/diagnosticService");
const { generateExecutiveDossierData, renderExecutiveDossierHtml } = require("../services/dossierService");

const JWT_SECRET = process.env.JWT_SECRET || "your_jwt_secret_key";

let citizenToken = "";
let adminToken = "";

before(async () => {
    // 1. Fetch or create test CITIZEN
    const citRes = await pool.query("SELECT id FROM users WHERE role = 'CITIZEN' LIMIT 1;");
    let citizenId = citRes.rows[0]?.id;
    if (!citizenId) {
        const insCit = await pool.query(`
            INSERT INTO users (name, email, password_hash, role)
            VALUES ('Dossier Citizen Test', 'dossier.citizen.test@seefixit.gov', 'hashed_pass', 'CITIZEN')
            RETURNING id;
        `);
        citizenId = insCit.rows[0].id;
    }
    citizenToken = jwt.sign({ userId: citizenId, role: "CITIZEN" }, JWT_SECRET);

    // 2. Fetch or create test ADMIN
    const admRes = await pool.query("SELECT id FROM users WHERE role = 'ADMIN' LIMIT 1;");
    let adminId = admRes.rows[0]?.id;
    if (!adminId) {
        const insAdm = await pool.query(`
            INSERT INTO users (name, email, password_hash, role)
            VALUES ('Dossier Admin Test', 'dossier.admin.test@seefixit.gov', 'hashed_pass', 'ADMIN')
            RETURNING id;
        `);
        adminId = insAdm.rows[0].id;
    }
    adminToken = jwt.sign({ userId: adminId, role: "ADMIN" }, JWT_SECRET);
});

describe("Day 109 – Municipal Executive Audit Dossier & System Diagnostics", () => {
    test("GET /api/admin/diagnostics/drill rejects unauthenticated requests with 401", async () => {
        const res = await request(app)
            .get("/api/admin/diagnostics/drill");

        assert.equal(res.status, 401);
    });

    test("GET /api/admin/diagnostics/drill forbids CITIZEN role with 403", async () => {
        const res = await request(app)
            .get("/api/admin/diagnostics/drill")
            .set("Authorization", `Bearer ${citizenToken}`);

        assert.equal(res.status, 403);
    });

    test("GET /api/admin/diagnostics/drill executes probe and returns subsystem health report for ADMIN", async () => {
        const res = await request(app)
            .get("/api/admin/diagnostics/drill")
            .set("Authorization", `Bearer ${adminToken}`);

        assert.equal(res.status, 200);
        assert.equal(res.body.success, true);
        assert.ok(res.body.data);

        const report = res.body.data;
        assert.ok(report.overallStatus);
        assert.ok(report.totalDurationMs >= 0);
        assert.ok(report.checks);

        // Verify key subsystems probed
        assert.ok(report.checks.database);
        assert.equal(report.checks.database.status, "HEALTHY");
        assert.ok(report.checks.spatialGis);
        assert.ok(report.checks.open311Gateway);
        assert.ok(report.checks.webPush);
        assert.ok(report.checks.webhooks);
        assert.ok(report.checks.slaWorker);
        assert.ok(report.checks.runtimeEnvironment);
    });

    test("runSystemDiagnosticDrill() direct call executes cleanly and measures latencies", async () => {
        const drill = await runSystemDiagnosticDrill();

        assert.ok(drill);
        assert.ok(["OPERATIONAL_GRADE_A", "DEGRADED_OPERATIONAL", "CRITICAL"].includes(drill.overallStatus));
        assert.ok(drill.totalDurationMs >= 0);
        assert.ok(drill.checks.database.latencyMs >= 0);
        assert.ok(drill.checks.runtimeEnvironment.details.uptimeSeconds >= 0);
    });

    test("GET /api/admin/export/executive-dossier/data rejects unauthenticated with 401", async () => {
        const res = await request(app)
            .get("/api/admin/export/executive-dossier/data");

        assert.equal(res.status, 401);
    });

    test("GET /api/admin/export/executive-dossier/data forbids CITIZEN role with 403", async () => {
        const res = await request(app)
            .get("/api/admin/export/executive-dossier/data")
            .set("Authorization", `Bearer ${citizenToken}`);

        assert.equal(res.status, 403);
    });

    test("GET /api/admin/export/executive-dossier/data returns citywide audit payload for ADMIN", async () => {
        const res = await request(app)
            .get("/api/admin/export/executive-dossier/data")
            .set("Authorization", `Bearer ${adminToken}`);

        assert.equal(res.status, 200);
        assert.equal(res.body.success, true);

        const data = res.body.data;
        assert.ok(data.summary);
        assert.ok("totalIssues" in data.summary);
        assert.ok("resolutionRatePct" in data.summary);
        assert.ok(Array.isArray(data.departments));
        assert.ok(Array.isArray(data.wards));
        assert.ok(Array.isArray(data.contractors));
        assert.ok(data.disputes);
        assert.ok(data.satisfaction);
    });

    test("generateExecutiveDossierData() direct service call aggregates municipal statistics", async () => {
        const dossier = await generateExecutiveDossierData();

        assert.ok(dossier);
        assert.ok(dossier.generatedAt);
        assert.ok(dossier.summary.totalIssues >= 0);
        assert.ok(dossier.departments.length > 0);
    });

    test("GET /api/admin/export/executive-dossier generates official printable HTML document for ADMIN", async () => {
        const res = await request(app)
            .get("/api/admin/export/executive-dossier")
            .set("Authorization", `Bearer ${adminToken}`);

        assert.equal(res.status, 200);
        assert.ok(res.headers["content-type"].includes("text/html"));
        assert.ok(res.text.includes("MUNICIPAL GRIEVANCE &amp; OPERATIONS AUDIT DOSSIER") || res.text.includes("MUNICIPAL GRIEVANCE & OPERATIONS AUDIT DOSSIER"));
        assert.ok(res.text.includes("Departmental Workload"));
        assert.ok(res.text.includes("@media print"));
        assert.ok(res.text.includes("window.print()"));
    });

    test("renderExecutiveDossierHtml() generates valid printable markup with signoff blocks", () => {
        const mockDossier = {
            generatedAt: new Date().toISOString(),
            summary: {
                totalIssues: 120,
                openCount: 15,
                inProgressCount: 20,
                resolvedCount: 85,
                escalatedCount: 4,
                disputedCount: 2,
                resolutionRatePct: 71,
                totalCommunityUpvotes: 340,
                avgPriorityScore: 68
            },
            departments: [
                { name: "Roads & Infrastructure", total_assigned: 50, resolved_count: 35, active_backlog: 15, escalated_count: 2, avg_turnaround_hours: 36.5 }
            ],
            wards: [
                { ward_number: "WARD-102", name: "Koramangala", zone_name: "South Zone", total_issues: 40, active_backlog: 8, resolved_count: 32, health_tier: "OPTIMAL" }
            ],
            contractors: [
                { name: "National Rapid Paving Ltd", agency_code: "NRP-01", tier: "TIER_1_PRIME", department_name: "Roads", assigned_jobs: 30, completed_jobs: 28, verified_jobs: 25, disputed_jobs: 1 }
            ],
            disputes: {
                totalDisputes: 2,
                reopenedCount: 1,
                upheldCount: 1,
                pendingCount: 0
            },
            satisfaction: {
                feedbackCount: 45,
                avgRating: 4.6,
                satisfiedCount: 42,
                satisfactionRatePct: 93
            }
        };

        const html = renderExecutiveDossierHtml(mockDossier);
        assert.ok(html.includes("<!DOCTYPE html>"));
        assert.ok(html.includes("National Rapid Paving Ltd"));
        assert.ok(html.includes("WARD-102"));
        assert.ok(html.includes("Superintending Engineer"));
    });
});
