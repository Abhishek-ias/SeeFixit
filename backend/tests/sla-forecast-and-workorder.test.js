const test = require("node:test");
const assert = require("node:assert/strict");
const pool = require("../db/database");
const { getSlaBreachForecast } = require("../services/escalationService");
const { generateWorkOrderData, renderWorkOrderHtml } = require("../services/workOrderService");

test("Predictive SLA Breach Forecasting: getSlaBreachForecast lifecycle", async () => {
    // 1. Get initial forecast
    const forecast = await getSlaBreachForecast({ horizonHours: 12 });
    assert.ok(forecast);
    assert.equal(forecast.forecastHorizonHours, 12);
    assert.ok(typeof forecast.summary.totalActive === "number");
    assert.ok(typeof forecast.summary.atRiskCount === "number");
    assert.ok(Array.isArray(forecast.departmentBreakdown));
    assert.ok(Array.isArray(forecast.atRiskIssues));

    // 2. Insert a temporary issue designed to fall within the 12-hour imminent risk window
    // Category ROAD has 48 hours SLA. Created 42 hours ago -> 6 hours left!
    const deptRes = await pool.query("SELECT id FROM departments LIMIT 1;");
    const deptId = deptRes.rows[0]?.id || 1;

    const testIssueRes = await pool.query(`
        INSERT INTO civic_issues (
            title, category, status, priority_score, latitude, longitude, department_id,
            created_at, is_archived, is_escalated
        ) VALUES (
            'Test Imminent Breach Pothole for Predictive Forecaster',
            'ROAD',
            'OPEN',
            75,
            12.9716,
            77.5946,
            $1,
            NOW() - INTERVAL '42 hours',
            FALSE,
            FALSE
        ) RETURNING id;
    `, [deptId]);

    const testIssueId = testIssueRes.rows[0].id;

    try {
        const updatedForecast = await getSlaBreachForecast({ horizonHours: 12 });
        const atRiskMatch = updatedForecast.atRiskIssues.find((i) => i.id === testIssueId);
        assert.ok(atRiskMatch, "Newly created 66h-old issue should be flagged in atRiskIssues");
        assert.equal(atRiskMatch.urgency, "IMMINENT_RISK");
        assert.ok(atRiskMatch.hoursRemaining > 0 && atRiskMatch.hoursRemaining <= 12);
    } finally {
        await pool.query("DELETE FROM civic_issues WHERE id = $1;", [testIssueId]);
    }
});

test("Official Municipal Field Work Order: generation and HTML rendering", async () => {
    // 1. Find or create an issue for work order generation
    const deptRes = await pool.query("SELECT id FROM departments LIMIT 1;");
    const deptId = deptRes.rows[0]?.id || 1;

    const testIssueRes = await pool.query(`
        INSERT INTO civic_issues (
            title, category, status, priority_score, latitude, longitude, department_id,
            created_at, is_archived, is_escalated, upvote_count
        ) VALUES (
            'Water Main Pipe Rupture Near Hospital Junction',
            'WATER',
            'IN_PROGRESS',
            85,
            12.9352,
            77.6245,
            $1,
            NOW() - INTERVAL '4 hours',
            FALSE,
            FALSE,
            5
        ) RETURNING id;
    `, [deptId]);

    const testIssueId = testIssueRes.rows[0].id;

    // Insert associated citizen report
    const userRes = await pool.query("SELECT id FROM users LIMIT 1;");
    const userId = userRes.rows[0]?.id || 1;

    await pool.query(`
        INSERT INTO reports (
            civic_issue_id, user_id, title, description, category,
            latitude, longitude, created_at
        ) VALUES (
            $1, $2, 'Water Main Pipe Rupture', 'Severe water gushing on the main road causing low pressure in adjacent wards',
            'WATER', 12.9352, 77.6245, NOW() - INTERVAL '4 hours'
        );
    `, [testIssueId, userId]);

    try {
        // 2. Generate structured work order data
        const woData = await generateWorkOrderData(testIssueId);
        assert.ok(woData);
        assert.equal(woData.issueId, testIssueId);
        assert.ok(woData.workOrderNumber.startsWith("WO-"));
        assert.equal(woData.category, "WATER");
        assert.equal(woData.priorityScore, 85);
        assert.equal(woData.upvoteCount, 5);
        assert.ok(woData.coordinates.latitude > 0);
        assert.ok(woData.coordinates.longitude > 0);
        assert.ok(woData.mapUrls.openStreetMap.includes("12.9352"));
        assert.ok(woData.citizenReports.length >= 1);

        // 3. Render print-optimized HTML dispatch work order
        const html = renderWorkOrderHtml(woData);
        assert.ok(typeof html === "string");
        assert.ok(html.includes("<!DOCTYPE html>"));
        assert.ok(html.includes(woData.workOrderNumber));
        assert.ok(html.includes("Municipal Corporation of Greater Bangalore"));
        assert.ok(html.includes(woData.departmentName));
        assert.ok(html.includes("Severe water gushing on the main road"));
        assert.ok(html.includes("On-Site Field Verification & Remediation Checklist"));
        assert.ok(html.includes("Assistant Executive Engineer (AEE) Approval"));
        assert.ok(html.includes("@media print"));
    } finally {
        await pool.query("DELETE FROM reports WHERE civic_issue_id = $1;", [testIssueId]);
        await pool.query("DELETE FROM civic_issues WHERE id = $1;", [testIssueId]);
    }
});
