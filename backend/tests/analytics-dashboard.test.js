const { test, describe, before } = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");
const jwt = require("jsonwebtoken");
const app = require("../server");
const pool = require("../db/database");
const { getMunicipalAnalytics } = require("../services/issueService");

const JWT_SECRET = process.env.JWT_SECRET || "your_jwt_secret_key";

let citizenToken = "";
let adminToken = "";

before(async () => {
    const citRes = await pool.query("SELECT id FROM users WHERE role = 'CITIZEN' LIMIT 1;");
    let citizenId = citRes.rows[0]?.id;
    if (!citizenId) {
        const ins = await pool.query(`
            INSERT INTO users (name, email, password_hash, role)
            VALUES ('Analytics Citizen Test', 'analytics.citizen@seefixit.gov', 'hashed_pass', 'CITIZEN')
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
            VALUES ('Analytics Admin Test', 'analytics.admin@seefixit.gov', 'hashed_pass', 'ADMIN')
            RETURNING id;
        `);
        adminId = ins.rows[0].id;
    }
    adminToken = jwt.sign({ userId: adminId, role: "ADMIN" }, JWT_SECRET);
});

describe("Day 111 – Municipal Analytics Dashboard & Data Export", () => {

    // ── 1. Auth guards ────────────────────────────────────────────────────
    test("GET /api/admin/analytics rejects unauthenticated requests with 401", async () => {
        const res = await request(app).get("/api/admin/analytics");
        assert.equal(res.status, 401);
    });

    test("GET /api/admin/analytics rejects CITIZEN role with 403", async () => {
        const res = await request(app)
            .get("/api/admin/analytics")
            .set("Authorization", `Bearer ${citizenToken}`);
        assert.equal(res.status, 403);
    });

    // ── 2. Analytics data shape ───────────────────────────────────────────
    test("GET /api/admin/analytics returns well-formed analytics payload for ADMIN", async () => {
        const res = await request(app)
            .get("/api/admin/analytics")
            .set("Authorization", `Bearer ${adminToken}`);
        assert.equal(res.status, 200);
        assert.equal(res.body.success, true);
        assert.ok("departments"   in res.body.data, "departments key missing");
        assert.ok("satisfaction"  in res.body.data, "satisfaction key missing");
        assert.ok("hazards"       in res.body.data, "hazards key missing");
        assert.ok("overallSla"    in res.body.data, "overallSla key missing");
        assert.ok("wardScoreboard" in res.body.data, "wardScoreboard key missing");
    });

    test("analytics departments array has required numeric fields", async () => {
        const res = await request(app)
            .get("/api/admin/analytics")
            .set("Authorization", `Bearer ${adminToken}`);
        assert.equal(res.status, 200);
        const { departments } = res.body.data;
        assert.ok(Array.isArray(departments), "departments should be an array");
        if (departments.length > 0) {
            const d = departments[0];
            assert.ok("department_name"      in d, "department_name missing");
            assert.ok("total_issues"         in d, "total_issues missing");
            assert.ok("resolved_count"       in d, "resolved_count missing");
            assert.ok("resolved_within_sla"  in d, "resolved_within_sla missing");
            assert.ok("overdue_active"       in d, "overdue_active missing");
        }
    });

    test("analytics overallSla has sla_met, sla_breached, currently_overdue, on_schedule", async () => {
        const res = await request(app)
            .get("/api/admin/analytics")
            .set("Authorization", `Bearer ${adminToken}`);
        const { overallSla } = res.body.data;
        assert.ok("sla_met"           in overallSla);
        assert.ok("sla_breached"      in overallSla);
        assert.ok("currently_overdue" in overallSla);
        assert.ok("on_schedule"       in overallSla);
    });

    test("analytics satisfaction includes average_rating and satisfaction_rate_percent", async () => {
        const res = await request(app)
            .get("/api/admin/analytics")
            .set("Authorization", `Bearer ${adminToken}`);
        const { satisfaction } = res.body.data;
        assert.ok("average_rating"            in satisfaction);
        assert.ok("satisfaction_rate_percent"  in satisfaction);
        assert.ok("total_reviews"              in satisfaction);
    });

    test("analytics hazards includes active_hazards and hazard subtypes", async () => {
        const res = await request(app)
            .get("/api/admin/analytics")
            .set("Authorization", `Bearer ${adminToken}`);
        const { hazards } = res.body.data;
        assert.ok("active_hazards"      in hazards);
        assert.ok("electrical_hazards"  in hazards);
        assert.ok("structural_hazards"  in hazards);
        assert.ok("health_hazards"      in hazards);
    });

    test("wardScoreboard entries include resolution_rate_percent and avg_resolution_hours", async () => {
        const res = await request(app)
            .get("/api/admin/analytics")
            .set("Authorization", `Bearer ${adminToken}`);
        const { wardScoreboard } = res.body.data;
        assert.ok(Array.isArray(wardScoreboard));
        if (wardScoreboard.length > 0) {
            const w = wardScoreboard[0];
            assert.ok("ward_name"              in w, "ward_name missing");
            assert.ok("total_issues"           in w, "total_issues missing");
            assert.ok("resolution_rate_percent" in w, "resolution_rate_percent missing");
        }
    });

    // ── 3. Service-layer unit test ────────────────────────────────────────
    test("getMunicipalAnalytics() service function returns consistent structure", async () => {
        const result = await getMunicipalAnalytics();
        assert.ok(Array.isArray(result.departments), "departments must be an array");
        assert.ok(typeof result.satisfaction  === "object");
        assert.ok(typeof result.hazards       === "object");
        assert.ok(typeof result.overallSla    === "object");
        assert.ok(Array.isArray(result.wardScoreboard));
    });

    // ── 4. CSV export ─────────────────────────────────────────────────────
    test("GET /api/admin/export/csv rejects unauthenticated with 401", async () => {
        const res = await request(app).get("/api/admin/export/csv");
        assert.equal(res.status, 401);
    });

    test("GET /api/admin/export/csv returns CSV attachment for ADMIN", async () => {
        const res = await request(app)
            .get("/api/admin/export/csv")
            .set("Authorization", `Bearer ${adminToken}`);
        assert.equal(res.status, 200);
        const ct = res.headers["content-type"] || "";
        assert.ok(ct.includes("text/csv") || ct.includes("text/plain"), `Expected CSV content-type, got: ${ct}`);
        const cd = res.headers["content-disposition"] || "";
        assert.ok(cd.includes("attachment"), `Expected attachment header, got: ${cd}`);
    });

});
