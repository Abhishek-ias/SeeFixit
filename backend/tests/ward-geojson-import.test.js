const { test, describe, before, after } = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");
const jwt = require("jsonwebtoken");
const app = require("../server");
const pool = require("../db/database");
const {
    pointInRing,
    pointInPolygonGeometry,
    computeGeometryBounds,
    importWardsGeoJson,
    findWardByCoordinates,
    getWardsGeoJson,
} = require("../services/wardService");

const JWT_SECRET = process.env.JWT_SECRET || "your_jwt_secret_key";

let citizenToken = "";
let adminToken = "";
const createdWardNumbers = [];

before(async () => {
    // Ensure migration 028 column exists
    await pool.query("ALTER TABLE municipal_wards ADD COLUMN IF NOT EXISTS boundary_geojson JSONB;");

    const citRes = await pool.query("SELECT id FROM users WHERE role = 'CITIZEN' LIMIT 1;");
    let citizenId = citRes.rows[0]?.id;
    if (!citizenId) {
        const ins = await pool.query(`
            INSERT INTO users (name, email, password_hash, role)
            VALUES ('GeoJSON Citizen Test', 'geojson.citizen@seefixit.gov', 'hashed_pass', 'CITIZEN')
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
            VALUES ('GeoJSON Admin Test', 'geojson.admin@seefixit.gov', 'hashed_pass', 'ADMIN')
            RETURNING id;
        `);
        adminId = ins.rows[0].id;
    }
    adminToken = jwt.sign({ userId: adminId, role: "ADMIN" }, JWT_SECRET);
});

after(async () => {
    if (createdWardNumbers.length > 0) {
        await pool.query("DELETE FROM municipal_wards WHERE ward_number = ANY($1);", [createdWardNumbers]);
    }
});

describe("Day 113 – Full GeoJSON Ward Boundary Import Pipeline & Spatial Matching", () => {

    // ── 1. Geometry Unit Tests ────────────────────────────────────────────
    test("pointInRing() accurately classifies interior and exterior points", () => {
        const square = [
            [77.50, 12.90],
            [77.55, 12.90],
            [77.55, 12.95],
            [77.50, 12.95],
            [77.50, 12.90],
        ];
        assert.equal(pointInRing(12.925, 77.525, square), true);
        assert.equal(pointInRing(12.99, 77.525, square), false);
    });

    test("pointInPolygonGeometry() respects interior hole rings and MultiPolygon", () => {
        const donut = {
            type: "Polygon",
            coordinates: [
                [[77.10, 12.10], [77.20, 12.10], [77.20, 12.20], [77.10, 12.20], [77.10, 12.10]],
                [[77.13, 12.13], [77.17, 12.13], [77.17, 12.17], [77.13, 12.17], [77.13, 12.13]],
            ],
        };
        // Inside outer ring, outside hole -> true
        assert.equal(pointInPolygonGeometry(12.11, 77.11, donut), true);
        // Inside hole -> false
        assert.equal(pointInPolygonGeometry(12.15, 77.15, donut), false);

        const multi = {
            type: "MultiPolygon",
            coordinates: [
                [[[77.0, 12.0], [77.05, 12.0], [77.05, 12.05], [77.0, 12.05], [77.0, 12.0]]],
                [[[77.3, 12.3], [77.35, 12.3], [77.35, 12.35], [77.3, 12.35], [77.3, 12.3]]],
            ],
        };
        assert.equal(pointInPolygonGeometry(12.32, 77.32, multi), true);
        assert.equal(pointInPolygonGeometry(12.20, 77.20, multi), false);
    });

    test("computeGeometryBounds() computes bounding box and centroid and rejects invalid coords", () => {
        const bounds = computeGeometryBounds({
            type: "Polygon",
            coordinates: [[[77.1, 12.1], [77.3, 12.1], [77.3, 12.5], [77.1, 12.5], [77.1, 12.1]]],
        });
        assert.equal(bounds.minLat, 12.1);
        assert.equal(bounds.maxLat, 12.5);
        assert.equal(bounds.minLng, 77.1);
        assert.equal(bounds.maxLng, 77.3);
        assert.equal(bounds.centerLat, 12.3);
        assert.equal(bounds.centerLng, 77.2);

        assert.throws(() => computeGeometryBounds({
            type: "Polygon",
            coordinates: [[[200, 12], [201, 12], [201, 13], [200, 12]]],
        }), /out of bounds/i);
    });

    // ── 2. Auth Guards ────────────────────────────────────────────────────
    test("POST /api/admin/wards/import-geojson rejects 401 unauthenticated and 403 CITIZEN", async () => {
        const unauth = await request(app)
            .post("/api/admin/wards/import-geojson")
            .send({});
        assert.equal(unauth.status, 401);

        const forbidden = await request(app)
            .post("/api/admin/wards/import-geojson")
            .set("Authorization", `Bearer ${citizenToken}`)
            .send({});
        assert.equal(forbidden.status, 403);
    });

    // ── 3. Validation ─────────────────────────────────────────────────────
    test("POST /api/admin/wards/import-geojson validates FeatureCollection schema (400)", async () => {
        const bad = await request(app)
            .post("/api/admin/wards/import-geojson")
            .set("Authorization", `Bearer ${adminToken}`)
            .send({ type: "Polygon", coordinates: [] });
        assert.equal(bad.status, 400);
    });

    // ── 4. End-to-end GeoJSON Import, Upsert & Spatial Lookup ────────────
    test("POST /api/admin/wards/import-geojson imports new wards and updates existing ones idempotently", async () => {
        const wardNum = `WT-${String(Date.now()).slice(-6)}`;
        createdWardNumbers.push(wardNum);

        // L-shaped polygon in isolated coordinates (14.1..14.3, 78.1..78.3)
        // Missing upper-right quadrant (14.2..14.3, 78.2..78.3)
        const lShape = {
            type: "Polygon",
            coordinates: [[
                [78.10, 14.10],
                [78.30, 14.10],
                [78.30, 14.20],
                [78.20, 14.20],
                [78.20, 14.30],
                [78.10, 14.30],
                [78.10, 14.10],
            ]],
        };

        const fc = {
            type: "FeatureCollection",
            features: [{
                type: "Feature",
                properties: {
                    wardNumber: wardNum,
                    name: "Pilot L-Shape Ward",
                    zone: "Pilot Test Zone",
                    population: 42000,
                },
                geometry: lShape,
            }],
        };

        // First import -> inserted
        const res1 = await request(app)
            .post("/api/admin/wards/import-geojson")
            .set("Authorization", `Bearer ${adminToken}`)
            .send(fc);

        assert.equal(res1.status, 200);
        assert.equal(res1.body.success, true);
        assert.equal(res1.body.data.importedCount, 1);
        assert.equal(res1.body.data.updatedCount, 0);
        assert.equal(res1.body.data.wards[0].ward_number, wardNum);

        // Second import with updated population -> updated
        fc.features[0].properties.population = 55000;
        const res2 = await request(app)
            .post("/api/admin/wards/import-geojson")
            .set("Authorization", `Bearer ${adminToken}`)
            .send(fc);

        assert.equal(res2.status, 200);
        assert.equal(res2.body.data.importedCount, 0);
        assert.equal(res2.body.data.updatedCount, 1);
        assert.equal(res2.body.data.wards[0].population, 55000);
    });

    test("findWardByCoordinates() uses exact polygon check rather than naive bounding box", async () => {
        const wardNum = `WP-${String(Date.now()).slice(-6)}`;
        createdWardNumbers.push(wardNum);

        await importWardsGeoJson({
            type: "FeatureCollection",
            features: [{
                type: "Feature",
                properties: { wardNumber: wardNum, name: "Concave Ward", zone: "Test" },
                geometry: {
                    type: "Polygon",
                    coordinates: [[
                        [79.10, 15.10],
                        [79.30, 15.10],
                        [79.30, 15.20],
                        [79.20, 15.20],
                        [79.20, 15.30],
                        [79.10, 15.30],
                        [79.10, 15.10],
                    ]],
                },
            }],
        }, { reassignUnassigned: false });

        // Point inside the L-shape -> matches Concave Ward
        const inside = await findWardByCoordinates(15.15, 79.15);
        assert.equal(inside.ward_number, wardNum);

        // Point inside bbox [15.1..15.3, 79.1..79.3] but OUTSIDE the L-shape -> falls back to WARD-100
        const outside = await findWardByCoordinates(15.25, 79.25);
        assert.equal(outside.ward_number, "WARD-100");
    });

    test("getWardsGeoJson() preserves stored boundary_geojson polygon geometry", async () => {
        const wardNum = `WE-${String(Date.now()).slice(-6)}`;
        createdWardNumbers.push(wardNum);

        const triangle = {
            type: "Polygon",
            coordinates: [[[80.1, 16.1], [80.3, 16.1], [80.2, 16.3], [80.1, 16.1]]],
        };

        await importWardsGeoJson({
            type: "FeatureCollection",
            features: [{
                type: "Feature",
                properties: { wardNumber: wardNum, name: "Triangle Ward", zone: "East" },
                geometry: triangle,
            }],
        }, { reassignUnassigned: false });

        const exported = await getWardsGeoJson();
        const found = exported.features.find((f) => f.properties.wardNumber === wardNum);
        assert.ok(found, "Imported ward should appear in getWardsGeoJson()");
        assert.equal(found.geometry.coordinates[0].length, 4); // Triangle has 4 points, not 5-point bbox
    });

    test("importWardsGeoJson() skips malformed features without aborting valid features", async () => {
        const wardNum = `WM-${String(Date.now()).slice(-6)}`;
        createdWardNumbers.push(wardNum);

        const res = await importWardsGeoJson({
            type: "FeatureCollection",
            features: [
                { type: "Feature", properties: { name: "No Ward Number" }, geometry: { type: "Polygon", coordinates: [[[81.1, 17.1], [81.2, 17.1], [81.2, 17.2], [81.1, 17.1]]] } },
                { type: "Feature", properties: { wardNumber: wardNum, name: "Valid Ward" }, geometry: { type: "Polygon", coordinates: [[[81.1, 17.1], [81.2, 17.1], [81.2, 17.2], [81.1, 17.1]]] } },
            ],
        }, { reassignUnassigned: false });

        assert.equal(res.importedCount, 1);
        assert.equal(res.skippedCount, 1);
        assert.equal(res.errors.length, 1);
    });

});
