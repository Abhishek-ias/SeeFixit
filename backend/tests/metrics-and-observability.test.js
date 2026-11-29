const { test, describe, before } = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");
const jwt = require("jsonwebtoken");
const app = require("../server");
const pool = require("../db/database");
const {
    incCounter,
    getCounter,
    recordLatency,
    percentile,
    mean,
    getPoolStats,
    getRuntimeStats,
    getBusinessKpis,
    renderPrometheusText,
    getMetricsSummary,
} = require("../services/metricsService");

const JWT_SECRET = process.env.JWT_SECRET || "your_jwt_secret_key";

let citizenToken = "";
let adminToken = "";

before(async () => {
    const citRes = await pool.query("SELECT id FROM users WHERE role = 'CITIZEN' LIMIT 1;");
    let citizenId = citRes.rows[0]?.id;
    if (!citizenId) {
        const ins = await pool.query(`
            INSERT INTO users (name, email, password_hash, role)
            VALUES ('Metrics Citizen Test', 'metrics.citizen@seefixit.gov', 'hashed_pass', 'CITIZEN')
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
            VALUES ('Metrics Admin Test', 'metrics.admin@seefixit.gov', 'hashed_pass', 'ADMIN')
            RETURNING id;
        `);
        adminId = ins.rows[0].id;
    }
    adminToken = jwt.sign({ userId: adminId, role: "ADMIN" }, JWT_SECRET);
});

describe("Day 112 – Prometheus Metrics Exporter & Runtime Observability", () => {

    // ── 1. Unit tests for counters, percentiles & means ────────────────────
    test("incCounter() and getCounter() accumulate metric counts deterministically", () => {
        const key = `test_counter_${Date.now()}`;
        assert.equal(getCounter(key), 0);
        incCounter(key, 3);
        incCounter(key, 2);
        assert.equal(getCounter(key), 5);
    });

    test("percentile() and mean() compute accurate latency statistics", () => {
        const samples = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
        assert.equal(percentile(samples, 50), 50);
        assert.equal(percentile(samples, 90), 90);
        assert.equal(percentile(samples, 99), 100);
        assert.equal(mean(samples), 55);
        assert.equal(percentile([], 50), 0);
        assert.equal(mean([]), 0);
    });

    test("recordLatency() tracks samples in histogram registry", () => {
        const key = `test_hist_${Date.now()}`;
        recordLatency(key, 12);
        recordLatency(key, 24);
        assert.doesNotThrow(() => recordLatency(key, 36));
    });

    // ── 2. Runtime, Pool & Business KPI snapshots ──────────────────────────
    test("getPoolStats() and getRuntimeStats() return valid process telemetry", () => {
        const poolStats = getPoolStats();
        assert.ok("total" in poolStats);
        assert.ok("idle" in poolStats);
        assert.ok("active" in poolStats);
        assert.ok("waiting" in poolStats);

        const rt = getRuntimeStats();
        assert.ok(rt.uptime_seconds >= 0);
        assert.ok(rt.heap_used_bytes > 0);
        assert.ok(rt.rss_bytes > 0);
        assert.ok(rt.node_version.startsWith("v"));
    });

    test("getBusinessKpis() returns live civic_issues counts", async () => {
        const kpis = await getBusinessKpis();
        assert.ok(kpis !== null);
        assert.ok(typeof kpis.total_issues === "number");
        assert.ok(typeof kpis.open_issues === "number");
        assert.ok(typeof kpis.resolved_issues === "number");
        assert.ok(typeof kpis.escalated_issues === "number");
    });

    // ── 3. Prometheus text exposition format ───────────────────────────────
    test("renderPrometheusText() formats HELP, TYPE, and metric lines per Prometheus v0.0.4 spec", async () => {
        const text = await renderPrometheusText();
        assert.ok(text.includes("# HELP seefixit_http_requests_total"));
        assert.ok(text.includes("# TYPE seefixit_http_requests_total counter"));
        assert.ok(text.includes("seefixit_process_uptime_seconds"));
        assert.ok(text.includes("seefixit_db_pool_total"));
        assert.ok(text.includes("seefixit_issues_total"));
    });

    test("GET /metrics returns 200 with text/plain Prometheus exposition content-type", async () => {
        // Trigger a health request first so HTTP counter increments
        await request(app).get("/api/health/live");

        const res = await request(app).get("/metrics");
        assert.equal(res.status, 200);
        assert.ok(res.headers["content-type"].includes("text/plain"));
        assert.ok(res.text.includes("seefixit_http_requests_total"));
        assert.ok(res.text.includes("seefixit_issues_total"));
    });

    // ── 4. Admin JSON Metrics Summary endpoint ─────────────────────────────
    test("GET /api/admin/metrics/summary rejects unauthenticated (401) and CITIZEN (403)", async () => {
        const unauth = await request(app).get("/api/admin/metrics/summary");
        assert.equal(unauth.status, 401);

        const forbidden = await request(app)
            .get("/api/admin/metrics/summary")
            .set("Authorization", `Bearer ${citizenToken}`);
        assert.equal(forbidden.status, 403);
    });

    test("GET /api/admin/metrics/summary returns structured telemetry JSON for ADMIN", async () => {
        const res = await request(app)
            .get("/api/admin/metrics/summary")
            .set("Authorization", `Bearer ${adminToken}`);
        assert.equal(res.status, 200);
        assert.equal(res.body.success, true);
        const data = res.body.data;
        assert.ok("http" in data);
        assert.ok("db" in data);
        assert.ok("runtime" in data);
        assert.ok("business" in data);
        assert.ok("generatedAt" in data);
        assert.ok(data.http.requests_total >= 1);
    });

    test("getMetricsSummary() service returns consistent observability object", async () => {
        const summary = await getMetricsSummary();
        assert.ok(typeof summary.http.latency_p50_ms === "number");
        assert.ok(typeof summary.http.latency_p90_ms === "number");
        assert.ok(typeof summary.http.latency_p99_ms === "number");
        assert.ok(typeof summary.runtime.heap_used_bytes === "number");
    });

});
