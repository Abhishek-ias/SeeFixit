const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");
const jwt = require("jsonwebtoken");
const app = require("../server");
const pool = require("../db/database");
const { getPilotSummary, generatePilotReportHtml } = require("../services/pilotService");

const adminToken = jwt.sign(
    { userId: 1, role: "ADMIN" },
    process.env.JWT_SECRET || "seefixit_test_secret",
    { expiresIn: "1h" }
);

test("Pilot Launchpad Service: getPilotSummary returns structured operational intelligence", async () => {
    const summary = await getPilotSummary({ wardNumber: "WARD-102" });

    assert.ok(summary, "Pilot summary must be defined");
    assert.equal(summary.ward.number, "WARD-102");
    assert.equal(summary.ward.name, "Koramangala");
    assert.equal(summary.ward.zone, "South Zone");
    assert.ok(summary.ward.bounds);

    // Metrics verification
    assert.ok(typeof summary.metrics.totalIssues === "number");
    assert.ok(typeof summary.metrics.openCount === "number");
    assert.ok(typeof summary.metrics.inProgressCount === "number");
    assert.ok(typeof summary.metrics.resolvedCount === "number");
    assert.ok(typeof summary.metrics.slaCompliancePct === "number");
    assert.ok(summary.metrics.slaCompliancePct >= 0 && summary.metrics.slaCompliancePct <= 100);
    assert.ok(typeof summary.metrics.avgTurnaroundHours === "number");
    assert.ok(typeof summary.metrics.avgCitizenRating === "number");

    // Governance verification
    assert.ok(summary.governance);
    assert.ok(typeof summary.governance.readinessScore === "number");
    assert.ok(summary.governance.status);
    assert.ok(summary.governance.verdict);

    // Scenarios verification
    assert.ok(Array.isArray(summary.scenarios));
});

test("Pilot Launchpad Service: generatePilotReportHtml renders official certificate", async () => {
    const summary = await getPilotSummary({ wardNumber: "WARD-102" });
    const html = generatePilotReportHtml(summary);

    assert.ok(typeof html === "string");
    assert.ok(html.includes("Municipal Corporation Civic Technology Initiative"));
    assert.ok(html.includes("Official Municipal Pilot Sign-off Certificate"));
    assert.ok(html.includes("WARD-102"));
    assert.ok(html.includes("Koramangala"));
    assert.ok(html.includes("Chief Municipal Engineer"));
    assert.ok(html.includes("window.print()"));
});

test("Pilot Launchpad Routes: GET /api/admin/pilot/summary returns 200 for ADMIN", async () => {
    const res = await request(app)
        .get("/api/admin/pilot/summary?wardNumber=WARD-102")
        .set("Authorization", `Bearer ${adminToken}`);

    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.data.ward.number, "WARD-102");
    assert.ok(res.body.data.metrics);
});

test("Pilot Launchpad Routes: GET /api/admin/pilot/report returns text/html certificate", async () => {
    const res = await request(app)
        .get("/api/admin/pilot/report?wardNumber=WARD-102")
        .set("Authorization", `Bearer ${adminToken}`);

    assert.equal(res.status, 200);
    assert.ok(res.headers["content-type"].includes("text/html"));
    assert.ok(res.text.includes("Official Municipal Pilot Sign-off Certificate"));
});

test("Pilot Launchpad Routes: POST /api/admin/pilot/seed executes seed without crashing", async () => {
    const res = await request(app)
        .post("/api/admin/pilot/seed")
        .set("Authorization", `Bearer ${adminToken}`)
        .send({ force: false });

    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.ok(res.body.data.seededCount >= 0);
});
