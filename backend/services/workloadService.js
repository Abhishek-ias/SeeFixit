const pool = require("../db/database");

/**
 * Evaluates real-time department workload, capacity saturation, and backlog throughput.
 */
async function getDepartmentWorkloadMetrics() {
    // 1. Fetch departments
    const deptsRes = await pool.query("SELECT id, name FROM departments ORDER BY id ASC;");
    const departments = deptsRes.rows;

    // 2. Fetch issues telemetry grouped by department
    const metricsRes = await pool.query(`
        SELECT 
            ci.department_id,
            COUNT(*)::int AS total_issues,
            COUNT(CASE WHEN ci.status IN ('OPEN', 'IN_PROGRESS', 'REOPENED', 'ON_HOLD') THEN 1 END)::int AS active_backlog,
            COUNT(CASE WHEN ci.is_escalated = TRUE AND ci.status != 'RESOLVED' THEN 1 END)::int AS escalated_count,
            COUNT(CASE WHEN ci.status = 'RESOLVED' AND ci.resolved_at >= NOW() - INTERVAL '30 days' THEN 1 END)::int AS resolved_last_30d,
            COALESCE(AVG(CASE WHEN ci.status = 'RESOLVED' AND ci.resolved_at IS NOT NULL AND ci.created_at IS NOT NULL 
                THEN EXTRACT(EPOCH FROM (ci.resolved_at - ci.created_at))/3600 END), 36)::numeric(10,1) AS avg_turnaround_hours
        FROM civic_issues ci
        WHERE ci.department_id IS NOT NULL
        GROUP BY ci.department_id;
    `);

    const statsMap = new Map();
    for (const row of metricsRes.rows) {
        statsMap.set(row.department_id, {
            totalIssues: Number(row.total_issues) || 0,
            activeBacklog: Number(row.active_backlog) || 0,
            escalatedCount: Number(row.escalated_count) || 0,
            resolvedLast30d: Number(row.resolved_last_30d) || 0,
            avgTurnaroundHours: Number(row.avg_turnaround_hours) || 36
        });
    }

    const NOMINAL_TEAM_CAPACITY = 15; // 15 concurrent active complaints per municipal division
    let totalActiveBacklog = 0;
    let totalEscalated = 0;
    let totalDailyVelocity = 0;
    let maxSaturation = -1;
    let mostPressured = null;

    const departmentWorkloads = departments.map((d) => {
        const stats = statsMap.get(d.id) || {
            totalIssues: 0,
            activeBacklog: 0,
            escalatedCount: 0,
            resolvedLast30d: 0,
            avgTurnaroundHours: 36
        };

        totalActiveBacklog += stats.activeBacklog;
        totalEscalated += stats.escalatedCount;

        const velocityPerDay = Number((stats.resolvedLast30d / 30).toFixed(2));
        totalDailyVelocity += velocityPerDay;

        const effectiveVelocity = velocityPerDay > 0 ? velocityPerDay : 0.4;
        const estDaysToClear = Math.ceil(stats.activeBacklog / effectiveVelocity);

        const saturationPct = Math.min(100, Math.round((stats.activeBacklog / NOMINAL_TEAM_CAPACITY) * 100));

        let riskTier = "OPTIMAL";
        let recommendation = "Queue operating within optimal throughput limits.";

        if (saturationPct >= 80 || stats.escalatedCount >= 2) {
            riskTier = "CRITICAL";
            recommendation = "Severe backlog saturation: Reallocate auxiliary contractor squads and expedite overdue tickets immediately.";
        } else if (saturationPct >= 50 || stats.escalatedCount >= 1) {
            riskTier = "ELEVATED";
            recommendation = "Approaching team capacity threshold: Prioritize aging grievances to prevent SLA breaches.";
        }

        if (saturationPct > maxSaturation) {
            maxSaturation = saturationPct;
            mostPressured = d.name;
        }

        return {
            departmentId: d.id,
            departmentName: d.name,
            totalIssues: stats.totalIssues,
            activeBacklog: stats.activeBacklog,
            escalatedCount: stats.escalatedCount,
            resolvedLast30d: stats.resolvedLast30d,
            velocityPerDay,
            estDaysToClear,
            saturationPercentage: saturationPct,
            riskTier,
            recommendation,
            avgTurnaroundHours: stats.avgTurnaroundHours
        };
    });

    const averageSaturation = departmentWorkloads.length > 0
        ? Math.round(departmentWorkloads.reduce((acc, curr) => acc + curr.saturationPercentage, 0) / departmentWorkloads.length)
        : 0;

    return {
        summary: {
            totalDepartments: departments.length,
            totalActiveBacklog,
            totalEscalated,
            systemThroughputPerDay: Number(totalDailyVelocity.toFixed(1)),
            averageCapacitySaturation: averageSaturation,
            mostPressuredDepartment: mostPressured || "None",
            overallSystemHealth: totalEscalated > 3 ? "WARNING" : "HEALTHY"
        },
        departments: departmentWorkloads,
        generatedAt: new Date().toISOString()
    };
}

module.exports = {
    getDepartmentWorkloadMetrics
};
