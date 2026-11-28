const test = require("node:test");
const assert = require("node:assert/strict");
const pool = require("../db/database");
const {
    sendSms,
    sendWhatsApp,
    getRecentDispatches,
    clearDispatchHistory
} = require("../services/smsService");
const { seedPilotWard } = require("../scripts/seed_pilot_ward");

test("SMS & WhatsApp Gateway: template formatting, dispatch, and history", async () => {
    clearDispatchHistory();

    // 1. Validation checks
    await assert.rejects(
        () => sendSms({ toPhone: "", templateName: "GRIEVANCE_REGISTERED" }),
        /Recipient phone number is required/
    );

    await assert.rejects(
        () => sendSms({ toPhone: "+919876543210", templateName: "UNKNOWN_TEMPLATE" }),
        /Unknown SMS template/
    );

    // 2. Dispatch SMS
    const smsRecord = await sendSms({
        toPhone: "+919876543210",
        templateName: "GRIEVANCE_REGISTERED",
        params: {
            id: 201,
            category: "ROAD",
            ward: "Koramangala",
            url: "https://seefixit.gov.in/track/201"
        }
    });

    assert.ok(smsRecord.id);
    assert.equal(smsRecord.channel, "SMS");
    assert.equal(smsRecord.toPhone, "+919876543210");
    assert.ok(smsRecord.message.includes("Grievance #201"));
    assert.ok(smsRecord.message.includes("Koramangala"));
    assert.equal(smsRecord.status, "DELIVERED");

    // 3. Dispatch WhatsApp
    const waRecord = await sendWhatsApp({
        toPhone: "+919876543210",
        templateName: "GRIEVANCE_RESOLVED",
        params: {
            id: 201,
            url: "https://seefixit.gov.in/track/201"
        }
    });

    assert.ok(waRecord.id);
    assert.equal(waRecord.channel, "WHATSAPP");
    assert.ok(waRecord.message.includes("Grievance *#201* is resolved!"));

    // 4. In-memory history check
    const history = getRecentDispatches();
    assert.ok(history.length >= 2);
    assert.equal(history[0].id, waRecord.id);
    assert.equal(history[1].id, smsRecord.id);
});

test("Turnkey Pilot Ward Seed Engine: seedPilotWard execution and data integrity", async () => {
    // Run pilot seeder
    await seedPilotWard();

    // Verify pilot civic issues exist
    const res = await pool.query(`
        SELECT
            ci.id, ci.title, ci.category, ci.status, ci.upvote_count,
            ci.latitude, ci.longitude, mw.ward_number, mw.name AS ward_name
        FROM civic_issues ci
        JOIN municipal_wards mw ON ci.ward_id = mw.id
        WHERE ci.title LIKE '[Pilot Koramangala]%'
        ORDER BY ci.id ASC;
    `);

    assert.ok(res.rows.length >= 5, "At least 5 realistic scenarios must be seeded");

    const issues = res.rows;
    const roadIssue = issues.find((i) => i.category === "ROAD");
    const waterIssue = issues.find((i) => i.category === "WATER");
    const sanitationIssue = issues.find((i) => i.category === "SANITATION");
    const lightingIssue = issues.find((i) => i.category === "LIGHTING");

    assert.ok(roadIssue, "Must contain a Roadways scenario");
    assert.ok(waterIssue, "Must contain a Water Works scenario");
    assert.ok(sanitationIssue, "Must contain a Sanitation scenario");
    assert.ok(lightingIssue, "Must contain a Street Lighting scenario");

    // Verify geographic bounds within Koramangala
    for (const item of issues) {
        assert.equal(item.ward_number, "WARD-102");
        assert.ok(item.latitude >= 12.9200 && item.latitude <= 12.9450, "Latitude must be within Koramangala");
        assert.ok(item.longitude >= 77.6100 && item.longitude <= 77.6400, "Longitude must be within Koramangala");
    }

    // Verify community corroboration upvotes
    const upvoted = issues.find((i) => i.upvote_count > 10);
    assert.ok(upvoted, "At least one issue must have significant community upvotes (>10)");

    // Verify official officer comments
    const commentsRes = await pool.query(`
        SELECT ic.comment, ic.is_official_response
        FROM issue_comments ic
        JOIN civic_issues ci ON ic.civic_issue_id = ci.id
        WHERE ci.title LIKE '[Pilot Koramangala]%' AND ic.is_official_response = TRUE;
    `);
    assert.ok(commentsRes.rows.length >= 1, "Must contain official municipal officer response");
});
