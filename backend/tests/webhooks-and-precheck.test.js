const test = require("node:test");
const assert = require("node:assert/strict");
const { analyzeText, generateIncidentBriefing } = require("../services/aiService");
const {
    registerWebhook,
    listWebhooks,
    deleteWebhook,
    computeSignature,
    dispatchWebhookEvent
} = require("../services/webhookService");
const pool = require("../db/database");

test("AI Pre-Triage Engine analyzes title & description with safety hazard detection", () => {
    const analysis = analyzeText("Live dangling streetlight wire sparking on pole", "Near metro station, kids walking");
    assert.equal(analysis.predictedCategory, "LIGHTING");
    assert.equal(analysis.safetyHazardDetected, true);
    assert.equal(analysis.hazardType, "ELECTRICAL_HAZARD");
    assert.equal(analysis.severity, "CRITICAL");
    assert.ok(analysis.severityScore >= 95);
    assert.ok(analysis.suggestedAction.includes("IMMEDIATE DANGER"));
});

test("Incident Executive Briefing synthesizes structured operational intelligence", () => {
    const mockIssue = {
        id: 42,
        title: "Deep crater sinkhole",
        category: "ROAD",
        status: "IN_PROGRESS",
        priority_score: 85,
        upvote_count: 7,
        department_name: "Road Department",
        ward_name: "WARD-102: Koramangala"
    };

    const mockReports = [
        { description: "Car front wheel got stuck." },
        { description: "Very dangerous at dusk." }
    ];

    const mockAiAssessment = {
        safety_hazard_detected: true,
        hazard_type: "ROAD_COLLAPSE_OR_FALL_HAZARD",
        suggested_action: "Barricade perimeter and patch immediately."
    };

    const briefing = generateIncidentBriefing(mockIssue, mockReports, mockAiAssessment);
    assert.ok(briefing);
    assert.ok(briefing.headline.includes("ROAD"));
    assert.ok(briefing.headline.includes("CRITICAL HAZARD"));
    assert.ok(briefing.summary.includes("7 neighborhood resident(s)"));
    assert.ok(briefing.riskAnalysis.includes("Elevated safety hazard"));
    assert.equal(briefing.communityExcerpts.length, 2);
    assert.equal(briefing.recommendedProtocol, "Barricade perimeter and patch immediately.");
});

test("Webhook HMAC SHA-256 signature is deterministic and valid", () => {
    const payload = JSON.stringify({ event: "ISSUE_CREATED", issueId: 101 });
    const secret = "seefixit_test_secret_key_123";
    const sig1 = computeSignature(payload, secret);
    const sig2 = computeSignature(payload, secret);
    assert.equal(sig1, sig2);
    assert.equal(sig1.length, 64); // 256 bits hex
});

test("Municipal Webhook Lifecycle: register, list, dispatch test ping, and delete", async () => {
    // Ensure table exists defensively
    await pool.query(`
        CREATE TABLE IF NOT EXISTS municipal_webhooks (
            id SERIAL PRIMARY KEY,
            name VARCHAR(100) NOT NULL,
            target_url TEXT NOT NULL,
            secret_key VARCHAR(255) NOT NULL,
            events TEXT[] NOT NULL DEFAULT ARRAY['ISSUE_CREATED', 'ISSUE_ESCALATED', 'ISSUE_RESOLVED'],
            is_active BOOLEAN DEFAULT TRUE,
            created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
            updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
        );
        CREATE TABLE IF NOT EXISTS webhook_deliveries (
            id SERIAL PRIMARY KEY,
            webhook_id INT NOT NULL REFERENCES municipal_webhooks(id) ON DELETE CASCADE,
            event VARCHAR(50) NOT NULL,
            payload JSONB NOT NULL,
            response_status INT,
            response_body TEXT,
            attempt_count INT DEFAULT 1,
            success BOOLEAN DEFAULT FALSE,
            created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
        );
    `);

    // 1. Register
    const created = await registerWebhook({
        name: "Test PWD Dispatch Endpoint",
        targetUrl: "https://httpbin.org/post",
        events: ["ISSUE_CREATED", "ISSUE_ESCALATED", "TEST_PING"]
    });

    assert.ok(created.id);
    assert.equal(created.name, "Test PWD Dispatch Endpoint");
    assert.ok(created.secretKey);

    // 2. List
    const all = await listWebhooks();
    assert.ok(Array.isArray(all));
    const found = all.find((w) => w.id === created.id);
    assert.ok(found);
    assert.equal(found.name, "Test PWD Dispatch Endpoint");

    // 3. Dispatch Event
    const dispatchResult = await dispatchWebhookEvent("TEST_PING", {
        message: "Automated test ping",
        timestamp: new Date().toISOString()
    });
    assert.ok(dispatchResult.delivered >= 1);

    // Allow background delivery to register before cleanup
    await new Promise((r) => setTimeout(r, 600));

    // 4. Delete
    const deleted = await deleteWebhook(created.id);
    assert.equal(deleted.id, created.id);
});
