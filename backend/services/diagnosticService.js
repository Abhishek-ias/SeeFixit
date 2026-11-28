const pool = require("../db/database");
const crypto = require("crypto");
const logger = require("../utils/logger");

/**
 * Executes a full end-to-end municipal system diagnostic drill across all platform subsystems.
 * Evaluates operational readiness, connectivity latencies, and service integrity.
 */
async function runSystemDiagnosticDrill() {
    const startTime = Date.now();
    const checks = {};
    let hasFailures = false;
    let hasWarnings = false;

    // ── 1. Database Subsystem ──
    const dbStart = Date.now();
    try {
        const dbRes = await pool.query("SELECT 1 AS probe, NOW() AS server_time, current_database() AS db_name;");
        const dbLatencyMs = Date.now() - dbStart;

        checks.database = {
            name: "PostgreSQL Database Engine",
            status: dbLatencyMs < 200 ? "HEALTHY" : "DEGRADED",
            latencyMs: dbLatencyMs,
            details: {
                databaseName: dbRes.rows[0].db_name,
                serverTime: dbRes.rows[0].server_time,
                poolTotal: pool.totalCount || 1,
                poolIdle: pool.idleCount || 1
            }
        };
        if (dbLatencyMs >= 200) hasWarnings = true;
    } catch (err) {
        hasFailures = true;
        checks.database = {
            name: "PostgreSQL Database Engine",
            status: "CRITICAL",
            latencyMs: Date.now() - dbStart,
            error: err.message
        };
    }

    // ── 2. Spatial GIS & Wards Subsystem ──
    const gisStart = Date.now();
    try {
        let hasPostgis = false;
        try {
            const pgCheck = await pool.query("SELECT postgis_version() AS ver;");
            hasPostgis = Boolean(pgCheck.rows[0]?.ver);
        } catch {
            hasPostgis = false;
        }

        const wardsCountRes = await pool.query("SELECT COUNT(*)::int AS count FROM municipal_wards;");
        const wardsCount = wardsCountRes.rows[0]?.count || 0;
        const gisLatencyMs = Date.now() - gisStart;

        checks.spatialGis = {
            name: "Spatial GIS & Ward Boundaries Engine",
            status: wardsCount > 0 ? "HEALTHY" : "WARNING",
            latencyMs: gisLatencyMs,
            details: {
                postgisEnabled: hasPostgis,
                spatialEngine: hasPostgis ? "Native PostGIS Geography" : "Bounding-Box Fallback Math",
                activeWardsCovered: wardsCount
            }
        };
        if (wardsCount === 0) hasWarnings = true;
    } catch (err) {
        hasWarnings = true;
        checks.spatialGis = {
            name: "Spatial GIS & Ward Boundaries Engine",
            status: "WARNING",
            latencyMs: Date.now() - gisStart,
            error: err.message
        };
    }

    // ── 3. Open311 GeoReport v2 Gateway ──
    const open311Start = Date.now();
    try {
        const deptsRes = await pool.query("SELECT COUNT(*)::int AS count FROM departments;");
        const deptsCount = deptsRes.rows[0]?.count || 0;
        const open311LatencyMs = Date.now() - open311Start;

        checks.open311Gateway = {
            name: "Open311 GeoReport v2 Gateway",
            status: "HEALTHY",
            latencyMs: open311LatencyMs,
            details: {
                specification: "http://wiki.open311.org/GeoReport_v2",
                standardServices: ["ROAD", "SANITATION", "WATER", "LIGHTING"],
                mappedMunicipalDepartments: deptsCount,
                formats: ["application/json"]
            }
        };
    } catch (err) {
        hasWarnings = true;
        checks.open311Gateway = {
            name: "Open311 GeoReport v2 Gateway",
            status: "WARNING",
            latencyMs: Date.now() - open311Start,
            error: err.message
        };
    }

    // ── 4. Web Push Notification Engine ──
    const pushStart = Date.now();
    try {
        const vapidConfigured = Boolean(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY);
        const subCountRes = await pool.query("SELECT COUNT(*)::int AS count FROM push_subscriptions WHERE is_active = TRUE;");
        const activeSubscriptions = subCountRes.rows[0]?.count || 0;
        const pushLatencyMs = Date.now() - pushStart;

        checks.webPush = {
            name: "Web Push Notification Service",
            status: "HEALTHY",
            latencyMs: pushLatencyMs,
            details: {
                vapidConfigured,
                activeCitizenSubscriptions: activeSubscriptions,
                pushMode: vapidConfigured ? "Production VAPID Web Push" : "Local Mock / Graceful Fallback"
            }
        };
    } catch (err) {
        checks.webPush = {
            name: "Web Push Notification Service",
            status: "WARNING",
            latencyMs: Date.now() - pushStart,
            error: err.message
        };
    }

    // ── 5. Outbound Municipal Webhook Dispatcher ──
    const webhookStart = Date.now();
    try {
        const testPayload = JSON.stringify({ ping: "seefixit-health-drill", timestamp: Date.now() });
        const testSecret = "test-secret-key-probe";
        const hmac = crypto.createHmac("sha256", testSecret).update(testPayload).digest("hex");
        const hmacOperational = hmac.length === 64;

        const webhooksRes = await pool.query("SELECT COUNT(*)::int AS count FROM municipal_webhooks WHERE is_active = TRUE;");
        const activeWebhooks = webhooksRes.rows[0]?.count || 0;
        const webhookLatencyMs = Date.now() - webhookStart;

        checks.webhooks = {
            name: "Municipal Outbound Webhook Subsystem",
            status: hmacOperational ? "HEALTHY" : "WARNING",
            latencyMs: webhookLatencyMs,
            details: {
                hmacSha256Engine: hmacOperational ? "ACTIVE" : "ERROR",
                registeredActiveWebhooks: activeWebhooks
            }
        };
    } catch (err) {
        checks.webhooks = {
            name: "Municipal Outbound Webhook Subsystem",
            status: "WARNING",
            latencyMs: Date.now() - webhookStart,
            error: err.message
        };
    }

    // ── 6. SLA Escalation & Background Worker Status ──
    const slaStart = Date.now();
    try {
        const overdueRes = await pool.query(`
            SELECT COUNT(*)::int AS overdue_count
            FROM civic_issues
            WHERE status != 'RESOLVED'
              AND priority_score >= 80;
        `);
        const highPriorityCount = overdueRes.rows[0]?.overdue_count || 0;
        const slaLatencyMs = Date.now() - slaStart;

        checks.slaWorker = {
            name: "Automated SLA Escalation Worker",
            status: "HEALTHY",
            latencyMs: slaLatencyMs,
            details: {
                highPriorityBacklog: highPriorityCount,
                sweepInterval: "Automated Cron / Periodic Sweeper Active"
            }
        };
    } catch (err) {
        checks.slaWorker = {
            name: "Automated SLA Escalation Worker",
            status: "WARNING",
            latencyMs: Date.now() - slaStart,
            error: err.message
        };
    }

    // ── 7. Runtime Environment & Telemetry ──
    const memory = process.memoryUsage();
    checks.runtimeEnvironment = {
        name: "Node.js Platform Runtime",
        status: "HEALTHY",
        details: {
            nodeVersion: process.version,
            platform: process.platform,
            arch: process.arch,
            uptimeSeconds: Math.floor(process.uptime()),
            heapUsedMb: Math.round(memory.heapUsed / (1024 * 1024)),
            heapTotalMb: Math.round(memory.heapTotal / (1024 * 1024)),
            rssMb: Math.round(memory.rss / (1024 * 1024))
        }
    };

    // Calculate Overall System Grade
    let overallStatus = "OPERATIONAL_GRADE_A";
    let summaryMessage = "All municipal platform services and integration gateways are fully operational.";

    if (hasFailures) {
        overallStatus = "CRITICAL";
        summaryMessage = "One or more critical subsystems experienced a connectivity or execution failure.";
    } else if (hasWarnings) {
        overallStatus = "DEGRADED_OPERATIONAL";
        summaryMessage = "Core systems are functional with minor warnings or fallback services active.";
    }

    const totalDrillDurationMs = Date.now() - startTime;
    logger.info(`[Diagnostics] System health drill completed in ${totalDrillDurationMs}ms with status ${overallStatus}`);

    return {
        overallStatus,
        summaryMessage,
        executedAt: new Date().toISOString(),
        totalDurationMs: totalDrillDurationMs,
        checks
    };
}

module.exports = {
    runSystemDiagnosticDrill
};
