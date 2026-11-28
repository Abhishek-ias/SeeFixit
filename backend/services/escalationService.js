const pool = require("../db/database");
const logger = require("../utils/logger");
const AppError = require("../utils/AppError");
const { createNotification } = require("./notificationService");
const { sendEscalationAlertEmail } = require("./mailService");
const { dispatchWebhookEvent } = require("./webhookService");

let escalationPolicy = {
    level1ThresholdMultiplier: 1.0,
    level2ThresholdMultiplier: 2.0,
    autoReassignOnLevel2: true,
    priorityScoreBoost: 10,
    supervisorCooldownHours: 12
};

function getEscalationPolicy() {
    return { ...escalationPolicy };
}

function updateEscalationPolicy(newRules = {}) {
    if (newRules.level1ThresholdMultiplier !== undefined) {
        escalationPolicy.level1ThresholdMultiplier = Math.max(0.5, Number(newRules.level1ThresholdMultiplier));
    }
    if (newRules.level2ThresholdMultiplier !== undefined) {
        escalationPolicy.level2ThresholdMultiplier = Math.max(1.0, Number(newRules.level2ThresholdMultiplier));
    }
    if (newRules.autoReassignOnLevel2 !== undefined) {
        escalationPolicy.autoReassignOnLevel2 = Boolean(newRules.autoReassignOnLevel2);
    }
    if (newRules.priorityScoreBoost !== undefined) {
        escalationPolicy.priorityScoreBoost = Math.max(0, Math.min(30, Number(newRules.priorityScoreBoost)));
    }
    if (newRules.supervisorCooldownHours !== undefined) {
        escalationPolicy.supervisorCooldownHours = Math.max(1, Number(newRules.supervisorCooldownHours));
    }
    logger.info("[Escalation Policy] Updated rules:", escalationPolicy);
    return getEscalationPolicy();
}

/**
 * Defensive schema guard ensuring SLA escalation columns exist.
 */
async function ensureEscalationSchema(db = pool) {
    try {
        await db.query(`
            ALTER TABLE civic_issues
            ADD COLUMN IF NOT EXISTS is_escalated BOOLEAN NOT NULL DEFAULT FALSE,
            ADD COLUMN IF NOT EXISTS escalated_at TIMESTAMP WITH TIME ZONE NULL,
            ADD COLUMN IF NOT EXISTS escalation_level INT NOT NULL DEFAULT 0,
            ADD COLUMN IF NOT EXISTS last_escalation_alert_at TIMESTAMP WITH TIME ZONE NULL;
            CREATE INDEX IF NOT EXISTS idx_civic_issues_is_escalated ON civic_issues(is_escalated);
            CREATE INDEX IF NOT EXISTS idx_civic_issues_escalation_level ON civic_issues(escalation_level);
            CREATE INDEX IF NOT EXISTS idx_civic_issues_last_alert ON civic_issues(last_escalation_alert_at);
        `);
    } catch {
        // Non-blocking schema check
    }
}

/**
 * Runs an SLA escalation audit sweep across all active civic grievances.
 * Flags overdue complaints, logs audit entries, and dispatches supervisory alerts.
 */
async function runSlaEscalationScan() {
    await ensureEscalationSchema();
    const client = await pool.connect();

    try {
        const scanQuery = `
            SELECT
                ci.id,
                ci.title,
                ci.category,
                ci.status,
                ci.created_at,
                ci.department_id,
                ci.priority_score,
                d.name AS department_name,
                COALESCE(c.sla_hours, 72) AS sla_hours,
                ROUND(EXTRACT(EPOCH FROM (NOW() - ci.created_at)) / 3600) AS elapsed_hours,
                (
                    SELECT ia.assigned_to
                    FROM issue_assignments ia
                    WHERE ia.civic_issue_id = ci.id
                    ORDER BY ia.assigned_at DESC LIMIT 1
                ) AS assigned_to_user_id
            FROM civic_issues ci
            JOIN departments d ON ci.department_id = d.id
            LEFT JOIN categories c ON ci.category = c.code
            WHERE ci.status IN ('OPEN', 'IN_PROGRESS', 'ON_HOLD', 'REOPENED')
              AND (NOW() - ci.created_at) > (COALESCE(c.sla_hours, 72) || ' hours')::interval
              AND (
                  ci.is_escalated = FALSE
                  OR (ci.escalation_level = 1 AND (NOW() - ci.created_at) >= ((COALESCE(c.sla_hours, 72) * 2) || ' hours')::interval)
              )
              AND (ci.last_escalation_alert_at IS NULL OR ci.last_escalation_alert_at < NOW() - INTERVAL '12 hours');
        `;

        const res = await client.query(scanQuery);
        const breachedIssues = res.rows;
        const escalated = [];

        // Determine system administrator fallback user ID for automated SLA audit logging
        let fallbackAdminId = null;
        if (breachedIssues.length > 0) {
            const adminRes = await client.query("SELECT id FROM users WHERE role = 'ADMIN' ORDER BY id ASC LIMIT 1;");
            fallbackAdminId = adminRes.rows[0]?.id;
            if (!fallbackAdminId) {
                const anyUserRes = await client.query("SELECT id FROM users ORDER BY id ASC LIMIT 1;");
                fallbackAdminId = anyUserRes.rows[0]?.id || null;
            }
        }

        for (const item of breachedIssues) {
            const overdueHours = Math.max(1, Number(item.elapsed_hours) - Number(item.sla_hours));
            const escalationLevel = Number(item.elapsed_hours) >= (Number(item.sla_hours) * 2) ? 2 : 1;

            await client.query("BEGIN");

            // 1. Mark issue as escalated and update alert cooldown timestamp
            await client.query(`
                UPDATE civic_issues
                SET is_escalated = TRUE,
                    escalated_at = COALESCE(escalated_at, CURRENT_TIMESTAMP),
                    escalation_level = $1,
                    last_escalation_alert_at = CURRENT_TIMESTAMP
                WHERE id = $2;
            `, [escalationLevel, item.id]);

            // 2. Record in audit_logs
            await client.query(`
                INSERT INTO audit_logs (
                    entity_type,
                    entity_id,
                    action,
                    performed_by,
                    details
                ) VALUES ($1, $2, $3, $4, $5);
            `, [
                "CIVIC_ISSUE",
                item.id,
                "SLA_ESCALATED",
                item.assigned_to_user_id || fallbackAdminId,
                JSON.stringify({
                    sla_hours: item.sla_hours,
                    overdue_hours: overdueHours,
                    escalation_level: escalationLevel
                })
            ]);

            await client.query("COMMIT");

            // Automated supervisory reassignment if Level 2 breach
            if (escalationLevel === 2 && escalationPolicy.autoReassignOnLevel2) {
                reassignToSupervisor(item.id, {
                    reason: "Automated Level 2 Critical SLA breach transfer"
                }).catch(() => {});
            }

            // Dispatch outbound webhook for SLA breach
            dispatchWebhookEvent("ISSUE_ESCALATED", {
                civicIssueId: item.id,
                title: item.title,
                department: item.department_name,
                slaHours: item.sla_hours,
                overdueHours,
                escalationLevel
            }).catch(() => {});

            escalated.push({
                id: item.id,
                title: item.title,
                department: item.department_name,
                slaHours: item.sla_hours,
                overdueHours,
                escalationLevel,
                assignedToUserId: item.assigned_to_user_id
            });

            // 3. Asynchronously dispatch in-app notifications and outbound alert emails
            (async () => {
                try {
                    // Alert assigned officer (if assigned)
                    if (item.assigned_to_user_id) {
                        await createNotification({
                            userId: item.assigned_to_user_id,
                            civicIssueId: item.id,
                            title: `🚨 URGENT: Issue #${item.id} SLA Breached`,
                            message: `Ticket "${item.title}" is overdue by ${overdueHours} hours. Immediate action required.`,
                            type: "STATUS_CHANGE"
                        });

                        const userRes = await pool.query(
                            "SELECT email, name FROM users WHERE id = $1",
                            [item.assigned_to_user_id]
                        );

                        if (userRes.rows.length > 0 && userRes.rows[0].email) {
                            sendEscalationAlertEmail({
                                email: userRes.rows[0].email,
                                officerName: userRes.rows[0].name,
                                issueId: item.id,
                                title: item.title,
                                department: item.department_name,
                                slaHours: item.sla_hours,
                                overdueHours,
                                escalationLevel
                            }).catch(() => {});
                        }
                    }

                    // Alert supervisory department admins
                    const adminRes = await pool.query(`
                        SELECT u.email, u.name
                        FROM users u
                        JOIN department_members dm ON u.id = dm.user_id
                        WHERE dm.department_id = $1 AND u.role = 'ADMIN'
                        LIMIT 3;
                    `, [item.department_id]);

                    for (const admin of adminRes.rows) {
                        if (admin.email && admin.email.includes("@")) {
                            sendEscalationAlertEmail({
                                email: admin.email,
                                officerName: admin.name,
                                issueId: item.id,
                                title: item.title,
                                department: item.department_name,
                                slaHours: item.sla_hours,
                                overdueHours,
                                escalationLevel
                            }).catch(() => {});
                        }
                    }
                } catch (dispatchErr) {
                    logger.error("Failed to dispatch escalation alerts", { error: dispatchErr.message, issueId: item.id });
                }
            })();
        }

        return {
            totalScanned: breachedIssues.length,
            newlyEscalatedCount: escalated.length,
            escalatedIssues: escalated
        };
    } catch (error) {
        try { await client.query("ROLLBACK"); } catch {}
        logger.error("Error running SLA escalation scan", { error: error.message });
        throw error;
    } finally {
        client.release();
    }
}

/**
 * Retrieves aggregate metrics of currently escalated issues.
 */
async function getEscalationStats() {
    await ensureEscalationSchema();
    const query = `
        SELECT
            COUNT(*)::int AS total_escalated,
            COUNT(CASE WHEN escalation_level = 2 THEN 1 END)::int AS critical_escalated,
            COUNT(CASE WHEN escalation_level = 1 THEN 1 END)::int AS level1_escalated
        FROM civic_issues
        WHERE is_escalated = TRUE
          AND status IN ('OPEN', 'IN_PROGRESS', 'ON_HOLD', 'REOPENED');
    `;
    const res = await pool.query(query);
    return res.rows[0];
}

/**
 * Retrieves a list of active escalated issues with full metadata.
 */
async function getEscalatedIssues({ limit = 50, offset = 0 } = {}) {
    await ensureEscalationSchema();
    const query = `
        SELECT
            ci.id,
            ci.title,
            ci.category,
            ci.status,
            ci.priority_score,
            ci.is_escalated,
            ci.escalation_level,
            ci.escalated_at,
            ci.created_at,
            d.name AS department_name,
            mw.ward_number,
            mw.name AS ward_name,
            COALESCE(c.sla_hours, 72) AS sla_hours,
            ROUND(EXTRACT(EPOCH FROM (NOW() - ci.created_at)) / 3600) AS elapsed_hours,
            (
                SELECT u.name
                FROM issue_assignments ia
                JOIN users u ON ia.assigned_to = u.id
                WHERE ia.civic_issue_id = ci.id
                ORDER BY ia.assigned_at DESC LIMIT 1
            ) AS assigned_to_name
        FROM civic_issues ci
        JOIN departments d ON ci.department_id = d.id
        LEFT JOIN categories c ON ci.category = c.code
        LEFT JOIN municipal_wards mw ON ci.ward_id = mw.id
        WHERE ci.is_escalated = TRUE
          AND ci.status IN ('OPEN', 'IN_PROGRESS', 'ON_HOLD', 'REOPENED')
        ORDER BY ci.escalation_level DESC, ci.priority_score DESC, ci.id DESC
        LIMIT $1 OFFSET $2;
    `;
    const res = await pool.query(query, [Number(limit), Number(offset)]);
    return res.rows;
}

/**
 * Calculates predictive SLA breach risk across all active grievances.
 * Evaluates approaching deadlines within a configurable horizon (default 12 hours),
 * calculates department queue pressure, and flags at-risk issues before breach occurs.
 */
async function getSlaBreachForecast({ horizonHours = 12 } = {}) {
    await ensureEscalationSchema();
    const horizon = Math.max(1, Number(horizonHours) || 12);

    const query = `
        SELECT
            ci.id,
            ci.title,
            ci.category,
            ci.status,
            ci.priority_score,
            ci.created_at,
            ci.department_id,
            d.name AS department_name,
            mw.ward_number,
            mw.name AS ward_name,
            COALESCE(c.sla_hours, 72) AS sla_hours,
            (ci.created_at + (COALESCE(c.sla_hours, 72) || ' hours')::interval) AS sla_deadline,
            ROUND(EXTRACT(EPOCH FROM ((ci.created_at + (COALESCE(c.sla_hours, 72) || ' hours')::interval) - NOW())) / 3600, 1) AS hours_remaining,
            ci.is_escalated,
            ci.escalation_level,
            (
                SELECT u.name
                FROM issue_assignments ia
                JOIN users u ON ia.assigned_to = u.id
                WHERE ia.civic_issue_id = ci.id
                ORDER BY ia.assigned_at DESC LIMIT 1
            ) AS assigned_to_name
        FROM civic_issues ci
        JOIN departments d ON ci.department_id = d.id
        LEFT JOIN categories c ON ci.category = c.code
        LEFT JOIN municipal_wards mw ON ci.ward_id = mw.id
        WHERE ci.status IN ('OPEN', 'IN_PROGRESS', 'ON_HOLD', 'REOPENED')
          AND ci.is_archived = FALSE
        ORDER BY hours_remaining ASC;
    `;

    const res = await pool.query(query);
    const rows = res.rows;

    const alreadyBreached = [];
    const atRisk = [];
    const safe = [];
    const deptMap = {};

    for (const item of rows) {
        const hrs = Number(item.hours_remaining);
        const dept = item.department_name;

        if (!deptMap[dept]) {
            deptMap[dept] = {
                departmentName: dept,
                totalActive: 0,
                alreadyBreached: 0,
                atRisk: 0,
                safe: 0
            };
        }
        deptMap[dept].totalActive += 1;

        if (hrs < 0) {
            alreadyBreached.push({
                ...item,
                urgency: "BREACHED",
                overdueHours: Math.abs(hrs)
            });
            deptMap[dept].alreadyBreached += 1;
        } else if (hrs <= horizon) {
            atRisk.push({
                ...item,
                urgency: "IMMINENT_RISK",
                hoursRemaining: hrs
            });
            deptMap[dept].atRisk += 1;
        } else {
            safe.push({
                ...item,
                urgency: "SAFE",
                hoursRemaining: hrs
            });
            deptMap[dept].safe += 1;
        }
    }

    return {
        forecastHorizonHours: horizon,
        summary: {
            totalActive: rows.length,
            alreadyBreachedCount: alreadyBreached.length,
            atRiskCount: atRisk.length,
            safeCount: safe.length
        },
        departmentBreakdown: Object.values(deptMap),
        atRiskIssues: atRisk,
        alreadyBreachedIssues: alreadyBreached.slice(0, 50),
        generatedAt: new Date().toISOString()
    };
}

/**
 * Transfers an escalated civic issue to the department supervisor / senior engineer.
 */
async function reassignToSupervisor(issueId, { performedByUserId = null, reason = "SLA statutory breach mitigation" } = {}) {
    await ensureEscalationSchema();
    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        // 1. Fetch issue details and current assignment
        const issueRes = await client.query(`
            SELECT ci.id, ci.title, ci.department_id, ci.priority_score, d.name AS department_name
            FROM civic_issues ci
            JOIN departments d ON ci.department_id = d.id
            WHERE ci.id = $1;
        `, [issueId]);

        if (issueRes.rows.length === 0) {
            throw new AppError("Civic issue not found", 404);
        }
        const issue = issueRes.rows[0];

        // 2. Locate department supervisor (ADMIN in department_members, or system admin fallback)
        let supervisorRes = await client.query(`
            SELECT u.id, u.name, u.email
            FROM users u
            JOIN department_members dm ON u.id = dm.user_id
            WHERE dm.department_id = $1 AND u.role = 'ADMIN'
            ORDER BY u.id ASC
            LIMIT 1;
        `, [issue.department_id]);

        let supervisor = supervisorRes.rows[0];
        if (!supervisor) {
            // System-wide admin fallback
            const adminFallback = await client.query("SELECT id, name, email FROM users WHERE role = 'ADMIN' ORDER BY id ASC LIMIT 1;");
            supervisor = adminFallback.rows[0];
        }

        if (!supervisor) {
            throw new AppError("No eligible supervisor found for reassignment", 400);
        }

        // 3. Reassign issue to supervisor
        const assignedBy = performedByUserId || supervisor.id;
        await client.query(`
            INSERT INTO issue_assignments (civic_issue_id, assigned_to, assigned_by)
            VALUES ($1, $2, $3);
        `, [issueId, supervisor.id, assignedBy]);

        // 4. Boost priority score
        const newPriority = Math.min(100, (Number(issue.priority_score) || 50) + escalationPolicy.priorityScoreBoost);
        await client.query(`
            UPDATE civic_issues
            SET priority_score = $1,
                is_escalated = TRUE,
                escalation_level = GREATEST(escalation_level, 2)
            WHERE id = $2;
        `, [newPriority, issueId]);

        // 5. Insert official commentary in issue_comments
        const officialNote = `⚡ [SUPERVISORY ESCALATION REASSIGNMENT] Transferred from field crew to Department Supervisory Engineer (${supervisor.name}). Priority elevated to ${newPriority}/100. Reason: ${reason}.`;
        await client.query(`
            INSERT INTO issue_comments (civic_issue_id, user_id, comment, is_official_response)
            VALUES ($1, $2, $3, TRUE);
        `, [issueId, supervisor.id, officialNote]);

        // 6. Record audit log
        await client.query(`
            INSERT INTO audit_logs (entity_type, entity_id, action, performed_by, details)
            VALUES ('CIVIC_ISSUE', $1, 'ESCALATION_SUPERVISORY_REASSIGNMENT', $2, $3);
        `, [
            issueId,
            assignedBy,
            JSON.stringify({
                departmentId: issue.department_id,
                departmentName: issue.department_name,
                supervisorId: supervisor.id,
                supervisorName: supervisor.name,
                previousPriority: issue.priority_score,
                newPriority,
                reason
            })
        ]);

        await client.query("COMMIT");

        // 7. Dispatch in-app notification & webhook event
        createNotification({
            userId: supervisor.id,
            civicIssueId: issueId,
            title: `⚡ Supervisory Escalation: Issue #${issueId}`,
            message: `Grievance "${issue.title}" reassigned to you due to SLA breach. Urgent intervention required.`,
            type: "STATUS_CHANGE"
        }).catch(() => {});

        dispatchWebhookEvent("ISSUE_ESCALATED", {
            civicIssueId: issueId,
            action: "SUPERVISORY_REASSIGNED",
            department: issue.department_name,
            supervisorName: supervisor.name,
            newPriority
        }).catch(() => {});

        logger.info(`[Supervisory Reassignment] Issue #${issueId} transferred to ${supervisor.name} (Priority: ${newPriority})`);

        return {
            issueId,
            departmentName: issue.department_name,
            supervisor: {
                id: supervisor.id,
                name: supervisor.name,
                email: supervisor.email
            },
            previousPriority: issue.priority_score,
            newPriority,
            officialNote,
            reassignedAt: new Date().toISOString()
        };
    } catch (err) {
        try { await client.query("ROLLBACK"); } catch {}
        throw err;
    } finally {
        client.release();
    }
}

module.exports = {
    runSlaEscalationScan,
    getEscalationStats,
    getEscalatedIssues,
    getSlaBreachForecast,
    getEscalationPolicy,
    updateEscalationPolicy,
    reassignToSupervisor
};
