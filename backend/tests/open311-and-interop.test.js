const { test, describe, before, after } = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");
const crypto = require("crypto");
const app = require("../server");
const pool = require("../db/database");
const {
    registerWebhook,
    deleteWebhook,
    computeSignature
} = require("../services/webhookService");

let testRequestId = null;
let testWebhookId = null;

describe("Day 108 – Open311 GeoReport v2 & Interoperability Gateway", () => {
    test("GET /api/open311/v2/discovery.json returns Open311 v2 Discovery Specification", async () => {
        const res = await request(app)
            .get("/api/open311/v2/discovery.json");

        assert.equal(res.status, 200);
        assert.ok(res.body.discovery);
        assert.equal(res.body.discovery.specification, "http://wiki.open311.org/GeoReport_v2");
        assert.ok(Array.isArray(res.body.discovery.endpoints));
        assert.ok(res.body.discovery.endpoints.length > 0);
    });

    test("GET /api/open311/v2/services.json lists municipal service categories", async () => {
        const res = await request(app)
            .get("/api/open311/v2/services.json");

        assert.equal(res.status, 200);
        assert.ok(Array.isArray(res.body));
        assert.ok(res.body.length >= 4);

        const roadService = res.body.find(s => s.service_code === "ROAD");
        assert.ok(roadService);
        assert.equal(roadService.service_name, "Roads & Potholes");
        assert.equal(roadService.type, "realtime");
    });

    test("GET /api/open311/v2/services/ROAD.json returns attribute definitions", async () => {
        const res = await request(app)
            .get("/api/open311/v2/services/ROAD.json");

        assert.equal(res.status, 200);
        assert.equal(res.body.service_code, "ROAD");
        assert.ok(Array.isArray(res.body.attributes));
        assert.ok(res.body.attributes.length >= 3);

        const descAttr = res.body.attributes.find(a => a.code === "description");
        assert.ok(descAttr);
        assert.equal(descAttr.required, true);
    });

    test("GET /api/open311/v2/services/UNKNOWN.json returns Open311 404 error array", async () => {
        const res = await request(app)
            .get("/api/open311/v2/services/UNKNOWN.json");

        assert.equal(res.status, 404);
        assert.ok(Array.isArray(res.body));
        assert.equal(res.body[0].code, 404);
    });

    test("POST /api/open311/v2/requests.json validates required fields", async () => {
        // Missing service_code
        const res1 = await request(app)
            .post("/api/open311/v2/requests.json")
            .send({ lat: 12.9716, long: 77.5946, description: "Test defect description" });
        assert.equal(res1.status, 400);
        assert.equal(res1.body[0].code, 400);

        // Invalid coordinates
        const res2 = await request(app)
            .post("/api/open311/v2/requests.json")
            .send({ service_code: "ROAD", lat: 999, long: 77.5946, description: "Test defect description" });
        assert.equal(res2.status, 400);
        assert.equal(res2.body[0].code, 400);

        // Description too short
        const res3 = await request(app)
            .post("/api/open311/v2/requests.json")
            .send({ service_code: "ROAD", lat: 12.9716, long: 77.5946, description: "Short" });
        assert.equal(res3.status, 400);
        assert.equal(res3.body[0].code, 400);
    });

    test("POST /api/open311/v2/requests.json registers new service request and returns Open311 RFC format", async () => {
        const payload = {
            service_code: "ROAD",
            lat: 12.971600,
            long: 77.594600,
            address_string: "123 Municipal Junction, Ward 4",
            email: "open311.tester@citypartners.org",
            first_name: "External",
            last_name: "Dispatcher",
            description: "Deep dangerous road fissure near bus shelter requiring rapid cold-mix paving.",
            media_url: "https://images.unsplash.com/photo-1515162816999-a0c47dc192f7"
        };

        const res = await request(app)
            .post("/api/open311/v2/requests.json")
            .send(payload);

        assert.equal(res.status, 201);
        assert.ok(Array.isArray(res.body));
        assert.equal(res.body.length, 1);
        assert.ok(res.body[0].service_request_id);
        assert.ok(res.body[0].service_notice);

        testRequestId = res.body[0].service_request_id;
    });

    test("GET /api/open311/v2/requests/:id.json returns detailed service request status", async () => {
        assert.ok(testRequestId, "testRequestId should be set by previous test");

        const res = await request(app)
            .get(`/api/open311/v2/requests/${testRequestId}.json`);

        assert.equal(res.status, 200);
        assert.ok(Array.isArray(res.body));
        assert.equal(res.body.length, 1);

        const item = res.body[0];
        assert.equal(item.service_request_id, String(testRequestId));
        assert.equal(item.service_code, "ROAD");
        assert.equal(item.status, "open");
        assert.ok(item.agency_responsible);
        assert.ok(item.requested_datetime);
        assert.equal(Number(item.lat), 12.9716);
    });

    test("GET /api/open311/v2/requests/:id.json with unknown ID returns 404", async () => {
        const res = await request(app)
            .get("/api/open311/v2/requests/9999999.json");

        assert.equal(res.status, 404);
        assert.ok(Array.isArray(res.body));
        assert.equal(res.body[0].code, 404);
    });

    test("GET /api/open311/v2/requests.json filters by service_code and status", async () => {
        const res = await request(app)
            .get("/api/open311/v2/requests.json?service_code=ROAD&status=open&limit=10");

        assert.equal(res.status, 200);
        assert.ok(Array.isArray(res.body));
        for (const reqItem of res.body) {
            assert.equal(reqItem.service_code, "ROAD");
            assert.equal(reqItem.status, "open");
        }
    });

    test("Outbound Webhooks: register, compute HMAC signature, and verify hash", async () => {
        const webhook = await registerWebhook({
            name: "Citywide GIS Dispatch System",
            targetUrl: "https://mock.dispatch.gov/webhook",
            events: ["ISSUE_CREATED", "ISSUE_RESOLVED"]
        });

        assert.ok(webhook.id);
        assert.ok(webhook.secretKey);
        assert.equal(webhook.name, "Citywide GIS Dispatch System");
        testWebhookId = webhook.id;

        // Verify HMAC SHA-256 calculation
        const testPayload = JSON.stringify({ event: "ISSUE_CREATED", issueId: 42 });
        const signature = computeSignature(testPayload, webhook.secretKey);

        const expectedSig = crypto
            .createHmac("sha256", webhook.secretKey)
            .update(testPayload)
            .digest("hex");

        assert.equal(signature, expectedSig);

        // Delete test webhook
        const deleted = await deleteWebhook(testWebhookId);
        assert.equal(deleted.id, testWebhookId);
        testWebhookId = null;
    });
});

after(async () => {
    if (testWebhookId) {
        try {
            await pool.query("DELETE FROM municipal_webhooks WHERE id = $1;", [testWebhookId]);
        } catch {}
    }
});
