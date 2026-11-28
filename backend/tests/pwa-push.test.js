const { test, describe, before, after } = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");
const jwt = require("jsonwebtoken");
const app = require("../server");
const pool = require("../db/database");
const {
    saveSubscription,
    deactivateSubscription,
    getUserSubscriptions,
    getAllActiveSubscriptions,
    broadcastAdvisoryPush,
    notifyIssueStatusChange
} = require("../services/pushService");

const JWT_SECRET = process.env.JWT_SECRET || "your_jwt_secret_key";

let citizenUserId = null;
let adminUserId = null;
let citizenToken = "";
let adminToken = "";

before(async () => {
    // 1. Ensure migration 027 push_subscriptions table is present
    await pool.query(`
        CREATE TABLE IF NOT EXISTS push_subscriptions (
            id              SERIAL PRIMARY KEY,
            user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            endpoint        TEXT NOT NULL,
            p256dh          TEXT NOT NULL,
            auth            TEXT NOT NULL,
            user_agent      TEXT,
            is_active       BOOLEAN NOT NULL DEFAULT TRUE,
            created_at      TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
            last_seen_at    TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
            UNIQUE (user_id, endpoint)
        );
        CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user_id ON push_subscriptions(user_id);
    `);

    // 2. Fetch or create test CITIZEN user
    const citRes = await pool.query("SELECT id FROM users WHERE role = 'CITIZEN' LIMIT 1;");
    if (citRes.rows.length > 0) {
        citizenUserId = citRes.rows[0].id;
    } else {
        const insCit = await pool.query(`
            INSERT INTO users (name, email, password_hash, role)
            VALUES ('PWA Citizen Test', 'pwa.citizen.test@seefixit.gov', 'hashed_pass', 'CITIZEN')
            RETURNING id;
        `);
        citizenUserId = insCit.rows[0].id;
    }
    citizenToken = jwt.sign({ userId: citizenUserId, role: "CITIZEN" }, JWT_SECRET);

    // 3. Fetch or create test ADMIN user
    const admRes = await pool.query("SELECT id FROM users WHERE role = 'ADMIN' LIMIT 1;");
    if (admRes.rows.length > 0) {
        adminUserId = admRes.rows[0].id;
    } else {
        const insAdm = await pool.query(`
            INSERT INTO users (name, email, password_hash, role)
            VALUES ('PWA Admin Test', 'pwa.admin.test@seefixit.gov', 'hashed_pass', 'ADMIN')
            RETURNING id;
        `);
        adminUserId = insAdm.rows[0].id;
    }
    adminToken = jwt.sign({ userId: adminUserId, role: "ADMIN" }, JWT_SECRET);
});

after(async () => {
    if (citizenUserId) {
        await pool.query("DELETE FROM push_subscriptions WHERE user_id = $1;", [citizenUserId]);
    }
    if (adminUserId) {
        await pool.query("DELETE FROM push_subscriptions WHERE user_id = $1;", [adminUserId]);
    }
});

describe("Day 107 – PWA & Web Push Notification APIs", () => {
    const sampleEndpoint = "https://fcm.googleapis.com/fcm/send/test-day107-token-12345";
    const sampleKeys = {
        p256dh: "BM_xTestKeyP256dhDay107Base64StringForTestingPushSubscriptionKey1==",
        auth: "TestAuthDay107Secret=="
    };

    test("GET /api/push/vapid-public-key returns VAPID key payload without auth", async () => {
        const res = await request(app)
            .get("/api/push/vapid-public-key");

        assert.equal(res.status, 200);
        assert.equal(res.body.success, true);
        assert.ok(res.body.data);
        assert.ok("vapidPublicKey" in res.body.data);
    });

    test("POST /api/push/subscribe rejects unauthenticated requests with 401", async () => {
        const res = await request(app)
            .post("/api/push/subscribe")
            .send({ endpoint: sampleEndpoint, keys: sampleKeys });

        assert.equal(res.status, 401);
    });

    test("POST /api/push/subscribe validates missing keys or endpoint with 400", async () => {
        const res = await request(app)
            .post("/api/push/subscribe")
            .set("Authorization", `Bearer ${citizenToken}`)
            .send({ endpoint: "" });

        assert.equal(res.status, 400);
    });

    test("POST /api/push/subscribe saves new subscription for authenticated citizen", async () => {
        const res = await request(app)
            .post("/api/push/subscribe")
            .set("Authorization", `Bearer ${citizenToken}`)
            .send({
                endpoint: sampleEndpoint,
                keys: sampleKeys
            });

        assert.equal(res.status, 200);
        assert.equal(res.body.success, true);
        assert.equal(res.body.data.endpoint, sampleEndpoint);
        assert.equal(res.body.data.is_active, true);
    });

    test("GET /api/push/subscriptions lists active subscriptions for user", async () => {
        const res = await request(app)
            .get("/api/push/subscriptions")
            .set("Authorization", `Bearer ${citizenToken}`);

        assert.equal(res.status, 200);
        assert.equal(res.body.success, true);
        assert.ok(Array.isArray(res.body.data.subscriptions));
        assert.ok(res.body.data.count >= 1);
        const match = res.body.data.subscriptions.find(s => s.endpoint === sampleEndpoint);
        assert.ok(match, "Saved subscription should be present in list");
    });

    test("DELETE /api/push/subscribe deactivates subscription", async () => {
        const res = await request(app)
            .delete("/api/push/subscribe")
            .set("Authorization", `Bearer ${citizenToken}`)
            .send({ endpoint: sampleEndpoint });

        assert.equal(res.status, 200);
        assert.equal(res.body.success, true);

        // Verify it is no longer listed in active subscriptions
        const listRes = await request(app)
            .get("/api/push/subscriptions")
            .set("Authorization", `Bearer ${citizenToken}`);
        const match = listRes.body.data.subscriptions.find(s => s.endpoint === sampleEndpoint);
        assert.equal(match, undefined, "Deactivated subscription should not appear in active list");
    });

    test("POST /api/admin/push/broadcast forbids CITIZEN role with 403", async () => {
        const res = await request(app)
            .post("/api/admin/push/broadcast")
            .set("Authorization", `Bearer ${citizenToken}`)
            .send({
                title: "Emergency Road Advisory",
                description: "Bridge repair ongoing in Ward 4."
            });

        assert.equal(res.status, 403);
    });

    test("POST /api/admin/push/broadcast allows ADMIN role and returns broadcast count", async () => {
        const res = await request(app)
            .post("/api/admin/push/broadcast")
            .set("Authorization", `Bearer ${adminToken}`)
            .send({
                title: "Emergency Weather Advisory",
                description: "Heavy rainfall alert across municipal zones.",
                severity: "WARNING"
            });

        assert.equal(res.status, 200);
        assert.equal(res.body.success, true);
        assert.ok(res.body.data);
        assert.ok("total" in res.body.data);
    });

    test("POST /api/admin/push/notify/:userId allows ADMIN and validates payload", async () => {
        const invalidRes = await request(app)
            .post(`/api/admin/push/notify/${citizenUserId}`)
            .set("Authorization", `Bearer ${adminToken}`)
            .send({ title: "Incomplete" });

        assert.equal(invalidRes.status, 400);

        const validRes = await request(app)
            .post(`/api/admin/push/notify/${citizenUserId}`)
            .set("Authorization", `Bearer ${adminToken}`)
            .send({
                issueId: 9999,
                title: "Pothole Repaved",
                status: "RESOLVED",
                departmentName: "Roads & Infrastructure"
            });

        assert.equal(validRes.status, 200);
        assert.equal(validRes.body.success, true);
    });

    test("pushService service functions handle direct persistence and queries correctly", async () => {
        const endpoint2 = "https://fcm.googleapis.com/fcm/send/direct-service-test-6789";
        const saved = await saveSubscription(adminUserId, {
            endpoint: endpoint2,
            keys: sampleKeys
        });
        assert.ok(saved.id);
        assert.equal(saved.endpoint, endpoint2);

        const userSubs = await getUserSubscriptions(adminUserId);
        assert.ok(userSubs.length >= 1);

        const allSubs = await getAllActiveSubscriptions();
        assert.ok(allSubs.length >= 1);

        await deactivateSubscription(adminUserId, endpoint2);
        const userSubsAfter = await getUserSubscriptions(adminUserId);
        const match = userSubsAfter.find(s => s.endpoint === endpoint2);
        assert.equal(match, undefined);
    });
});
