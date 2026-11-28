const test = require("node:test");
const assert = require("node:assert/strict");
const pool = require("../db/database");
const { getSystemMetrics, archiveResolvedIssues } = require("../services/systemService");

test("System Observability & Health Telemetry: getSystemMetrics", async () => {
    // Ensure migration columns exist defensively
    await pool.query(`
        ALTER TABLE civic_issues
        ADD COLUMN IF NOT EXISTS is_archived BOOLEAN NOT NULL DEFAULT FALSE,
        ADD COLUMN IF NOT EXISTS archived_at TIMESTAMP WITH TIME ZONE NULL,
        ADD COLUMN IF NOT EXISTS last_escalation_alert_at TIMESTAMP WITH TIME ZONE NULL;
    `);

    const metrics = await getSystemMetrics();
    assert.ok(metrics, "Metrics object should be defined");

    // Process memory & uptime telemetry
    assert.ok(typeof metrics.process.uptimeSeconds === "number");
    assert.ok(typeof metrics.process.nodeVersion === "string");
    assert.ok(metrics.process.memory.heapUsedMB > 0);
    assert.ok(metrics.process.memory.heapTotalMB > 0);

    // Database telemetry
    assert.ok(typeof metrics.database.version === "string");
    assert.ok(typeof metrics.database.pool.totalCount === "number");

    // Entity counters
    assert.ok(typeof metrics.entityCounts.totalUsers === "number");
    assert.ok(typeof metrics.entityCounts.activeIssues === "number");
    assert.ok(typeof metrics.entityCounts.totalReports === "number");

    // Performance & SLA metrics
    assert.ok(typeof metrics.performance.slaCompliancePercentage === "number");
    assert.ok(metrics.performance.slaCompliancePercentage >= 0 && metrics.performance.slaCompliancePercentage <= 100);
});

test("Regulatory Archival Retention Policy: archiveResolvedIssues dry-run and execution", async () => {
    // 1. Dry run evaluation
    const dryRunRes = await archiveResolvedIssues({ retentionDays: 180, dryRun: true });
    assert.equal(dryRunRes.dryRun, true);
    assert.equal(dryRunRes.retentionDays, 180);
    assert.ok(typeof dryRunRes.eligibleForArchivalCount === "number");
    assert.ok(Array.isArray(dryRunRes.candidateIds));

    // 2. Insert or find an old resolved issue to test archival transition
    const deptRes = await pool.query("SELECT id FROM departments LIMIT 1;");
    const deptId = deptRes.rows[0]?.id || 1;

    const insertRes = await pool.query(`
        INSERT INTO civic_issues (
            title, category, status, priority_score, latitude, longitude, department_id,
            resolved_at, created_at, is_archived
        ) VALUES (
            'Historical Resolved Streetlight Defect for Archival Test',
            'LIGHTING',
            'RESOLVED',
            50,
            12.9716,
            77.5946,
            $1,
            NOW() - INTERVAL '210 days',
            NOW() - INTERVAL '215 days',
            FALSE
        ) RETURNING id;
    `, [deptId]);

    const testIssueId = insertRes.rows[0].id;

    try {
        // Run archival evaluation with 180 days retention
        const executionRes = await archiveResolvedIssues({
            retentionDays: 180,
            dryRun: false
        });

        assert.equal(executionRes.dryRun, false);
        assert.ok(executionRes.archivedCount >= 1);

        // Verify the test issue is marked archived
        const checkRes = await pool.query("SELECT is_archived, archived_at FROM civic_issues WHERE id = $1;", [testIssueId]);
        assert.equal(checkRes.rows[0].is_archived, true);
        assert.ok(checkRes.rows[0].archived_at !== null);
    } finally {
        // Clean up test record and associated audit log
        await pool.query("DELETE FROM audit_logs WHERE entity_type = 'CIVIC_ISSUE' AND entity_id = $1;", [testIssueId]);
        await pool.query("DELETE FROM civic_issues WHERE id = $1;", [testIssueId]);
    }
});
