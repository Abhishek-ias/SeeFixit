const pool = require("../db/database");
const logger = require("../utils/logger");
const AppError = require("../utils/AppError");

/**
 * Retrieves comprehensive real-time municipal operational and system health telemetry.
 */
async function getSystemMetrics() {
    const mem = process.memoryUsage();

    // Query table counts and SLA metrics in parallel
    const [countsRes, slaRes, dbVersionRes] = await Promise.all([
        pool.query(`
            SELECT
                (SELECT COUNT(*)::int FROM users) AS total_users,
                (SELECT COUNT(*)::int FROM civic_issues WHERE is_archived = FALSE) AS active_issues,
                (SELECT COUNT(*)::int FROM civic_issues WHERE is_archived = TRUE) AS archived_issues,
                (SELECT COUNT(*)::int FROM reports) AS total_reports,
                (SELECT COUNT(*)::int FROM audit_logs) AS total_audit_entries,
                (SELECT COUNT(*)::int FROM municipal_webhooks WHERE is_active = TRUE) AS active_webhooks,
                (SELECT COUNT(*)::int FROM issue_comments) AS total_comments;
        `),
        pool.query(`
            SELECT
                COUNT(*)::int AS total_resolved,
                COUNT(CASE WHEN (ci.resolved_at - ci.created_at) <= (COALESCE(c.sla_hours, 72) || ' hours')::interval THEN 1 END)::int AS resolved_within_sla,
                COUNT(CASE WHEN ci.is_escalated = TRUE THEN 1 END)::int AS escalated_breaches
            FROM civic_issues ci
            LEFT JOIN categories c ON ci.category = c.code
            WHERE ci.status = 'RESOLVED';
        `),
        pool.query("SELECT version();").catch(() => ({ rows: [{ version: "PostgreSQL" }] }))
    ]);

    const counts = countsRes.rows[0];
    const sla = slaRes.rows[0];
    const totalResolved = Number(sla.total_resolved) || 0;
    const withinSla = Number(sla.resolved_within_sla) || 0;
    const slaComplianceRate = totalResolved > 0 ? Number(((withinSla / totalResolved) * 100).toFixed(1)) : 100;

    return {
        process: {
            uptimeSeconds: Math.floor(process.uptime()),
            nodeVersion: process.version,
            platform: process.platform,
            memory: {
                heapUsedMB: Number((mem.heapUsed / 1024 / 1024).toFixed(2)),
                heapTotalMB: Number((mem.heapTotal / 1024 / 1024).toFixed(2)),
                rssMB: Number((mem.rss / 1024 / 1024).toFixed(2))
            }
        },
        database: {
            version: dbVersionRes.rows[0]?.version?.split(" ")?.slice(0, 2)?.join(" ") || "PostgreSQL",
            pool: {
                totalCount: pool.totalCount || 0,
                idleCount: pool.idleCount || 0,
                waitingCount: pool.waitingCount || 0
            }
        },
        entityCounts: {
            totalUsers: Number(counts.total_users) || 0,
            activeIssues: Number(counts.active_issues) || 0,
            archivedIssues: Number(counts.archived_issues) || 0,
            totalReports: Number(counts.total_reports) || 0,
            totalAuditEntries: Number(counts.total_audit_entries) || 0,
            activeWebhooks: Number(counts.active_webhooks) || 0,
            totalComments: Number(counts.total_comments) || 0
        },
        performance: {
            totalResolvedIssues: totalResolved,
            resolvedWithinSla: withinSla,
            slaCompliancePercentage: slaComplianceRate,
            escalatedBreaches: Number(sla.escalated_breaches) || 0
        },
        timestamp: new Date().toISOString()
    };
}

/**
 * Regulatory data retention archival policy for resolved complaints.
 */
async function archiveResolvedIssues({ retentionDays = 180, dryRun = false, performedByUserId = null } = {}) {
    const days = Math.max(30, Number(retentionDays) || 180);

    const candidateQuery = `
        SELECT id, title, category, resolved_at
        FROM civic_issues
        WHERE status = 'RESOLVED'
          AND is_archived = FALSE
          AND resolved_at IS NOT NULL
          AND resolved_at < (NOW() - ($1 || ' days')::interval)
        ORDER BY resolved_at ASC;
    `;

    const candidatesRes = await pool.query(candidateQuery, [days]);
    const candidates = candidatesRes.rows;

    if (dryRun) {
        return {
            dryRun: true,
            retentionDays: days,
            eligibleForArchivalCount: candidates.length,
            candidateIds: candidates.map((c) => c.id)
        };
    }

    if (candidates.length === 0) {
        return {
            dryRun: false,
            retentionDays: days,
            archivedCount: 0,
            message: "No resolved complaints exceed retention threshold"
        };
    }

    const client = await pool.connect();
    try {
        await client.query("BEGIN");

        const updateQuery = `
            UPDATE civic_issues
            SET is_archived = TRUE,
                archived_at = CURRENT_TIMESTAMP
            WHERE id = ANY($1::int[]);
        `;
        const ids = candidates.map((c) => c.id);
        await client.query(updateQuery, [ids]);

        // Record compliance audit log
        let actorId = performedByUserId;
        if (!actorId) {
            const adminRes = await client.query("SELECT id FROM users WHERE role = 'ADMIN' ORDER BY id ASC LIMIT 1;");
            actorId = adminRes.rows[0]?.id;
        }

        if (actorId) {
            await client.query(`
                INSERT INTO audit_logs (entity_type, entity_id, action, performed_by, details)
                VALUES ('CIVIC_ISSUE', $1, 'REGULATORY_ARCHIVAL', $2, $3);
            `, [
                ids[0],
                actorId,
                JSON.stringify({
                    retentionDays: days,
                    archivedCount: ids.length,
                    archivedIssueIds: ids.slice(0, 50)
                })
            ]);
        }

        await client.query("COMMIT");
        logger.info(`[Archival Policy] Archived ${ids.length} resolved civic issues older than ${days} days.`);

        return {
            dryRun: false,
            retentionDays: days,
            archivedCount: ids.length,
            message: `Successfully archived ${ids.length} complaints older than ${days} days.`
        };
    } catch (err) {
        try { await client.query("ROLLBACK"); } catch {}
        logger.error("Failed to archive resolved issues", { error: err.message });
        throw err;
    } finally {
        client.release();
    }
}

module.exports = {
    getSystemMetrics,
    archiveResolvedIssues
};
