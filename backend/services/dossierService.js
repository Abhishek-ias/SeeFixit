const pool = require("../db/database");
const logger = require("../utils/logger");

function escapeHtml(str) {
    if (!str) return "";
    return String(str)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
}

/**
 * Aggregates complete municipal governance, contractor compliance, ward GIS health,
 * and dispute adjudication statistics into an executive audit payload.
 */
async function generateExecutiveDossierData() {
    // 1. Overall issue statistics
    const totalsRes = await pool.query(`
        SELECT
            COUNT(*)::int AS total_issues,
            COUNT(CASE WHEN status IN ('OPEN', 'REOPENED') THEN 1 END)::int AS open_count,
            COUNT(CASE WHEN status = 'IN_PROGRESS' THEN 1 END)::int AS in_progress_count,
            COUNT(CASE WHEN status = 'RESOLVED' THEN 1 END)::int AS resolved_count,
            COUNT(CASE WHEN is_escalated = TRUE THEN 1 END)::int AS escalated_count,
            COUNT(CASE WHEN is_disputed = TRUE THEN 1 END)::int AS disputed_count,
            COALESCE(SUM(upvote_count), 0)::int AS total_community_upvotes,
            COALESCE(AVG(priority_score), 0)::int AS avg_priority_score
        FROM civic_issues;
    `);
    const totals = totalsRes.rows[0];

    const totalIssues = totals.total_issues || 0;
    const resolvedCount = totals.resolved_count || 0;
    const resolutionRatePct = totalIssues > 0 ? Math.round((resolvedCount / totalIssues) * 100) : 100;

    // 2. Departmental Breakdown & SLA Performance
    const deptsRes = await pool.query(`
        SELECT
            d.id,
            d.name,
            COUNT(ci.id)::int AS total_assigned,
            COUNT(CASE WHEN ci.status = 'RESOLVED' THEN 1 END)::int AS resolved_count,
            COUNT(CASE WHEN ci.status IN ('OPEN', 'REOPENED', 'IN_PROGRESS') THEN 1 END)::int AS active_backlog,
            COUNT(CASE WHEN ci.is_escalated = TRUE THEN 1 END)::int AS escalated_count,
            ROUND(AVG(
                CASE WHEN ci.resolved_at IS NOT NULL AND ci.created_at IS NOT NULL
                THEN EXTRACT(EPOCH FROM (ci.resolved_at - ci.created_at)) / 3600
                ELSE NULL END
            )::numeric, 1) AS avg_turnaround_hours
        FROM departments d
        LEFT JOIN civic_issues ci ON d.id = ci.department_id
        GROUP BY d.id, d.name
        ORDER BY total_assigned DESC;
    `);

    // 3. Municipal Wards Health & GIS Metrics
    const wardsRes = await pool.query(`
        SELECT
            w.id,
            w.ward_number,
            w.name,
            w.zone_name,
            COALESCE(w.population, 0)::int AS population,
            COUNT(ci.id)::int AS total_issues,
            COUNT(CASE WHEN ci.status IN ('OPEN', 'REOPENED', 'IN_PROGRESS') THEN 1 END)::int AS active_backlog,
            COUNT(CASE WHEN ci.status = 'RESOLVED' THEN 1 END)::int AS resolved_count,
            COUNT(CASE WHEN ci.is_escalated = TRUE THEN 1 END)::int AS escalated_count,
            CASE
                WHEN COUNT(CASE WHEN ci.status IN ('OPEN', 'REOPENED', 'IN_PROGRESS') THEN 1 END) > 10 THEN 'CRITICAL'
                WHEN COUNT(CASE WHEN ci.status IN ('OPEN', 'REOPENED', 'IN_PROGRESS') THEN 1 END) > 4 THEN 'ATTENTION'
                ELSE 'OPTIMAL'
            END AS health_tier
        FROM municipal_wards w
        LEFT JOIN civic_issues ci ON w.id = ci.ward_id
        GROUP BY w.id, w.ward_number, w.name, w.zone_name, w.population
        ORDER BY w.ward_number ASC;
    `);

    // 4. Contractor Scorecard & Field Crew Accountability
    let contractors = [];
    try {
        const contRes = await pool.query(`
            SELECT
                c.id,
                c.name,
                c.agency_code,
                c.tier,
                d.name AS department_name,
                COUNT(ci.id)::int AS assigned_jobs,
                COUNT(CASE WHEN ci.status = 'RESOLVED' THEN 1 END)::int AS completed_jobs,
                COUNT(CASE WHEN ci.before_after_verified = TRUE THEN 1 END)::int AS verified_jobs,
                COUNT(CASE WHEN ci.is_disputed = TRUE THEN 1 END)::int AS disputed_jobs
            FROM contractors c
            LEFT JOIN departments d ON c.department_id = d.id
            LEFT JOIN civic_issues ci ON c.id = ci.contractor_id
            GROUP BY c.id, c.name, c.agency_code, c.tier, d.name
            ORDER BY completed_jobs DESC, assigned_jobs DESC
            LIMIT 15;
        `);
        contractors = contRes.rows;
    } catch {
        contractors = [];
    }

    // 5. Citizen Resolution Appeals & Dispute Adjudication
    const disputesRes = await pool.query(`
        SELECT
            COUNT(*)::int AS total_disputes,
            COUNT(CASE WHEN dispute_adjudication->>'decision' = 'REOPENED' THEN 1 END)::int AS reopened_count,
            COUNT(CASE WHEN dispute_adjudication->>'decision' = 'UPHELD' THEN 1 END)::int AS upheld_count,
            COUNT(CASE WHEN dispute_adjudication IS NULL THEN 1 END)::int AS pending_adjudication_count
        FROM civic_issues
        WHERE is_disputed = TRUE;
    `);
    const disputes = disputesRes.rows[0];

    // 6. Citizen Satisfaction Rating
    const satRes = await pool.query(`
        SELECT
            COUNT(*)::int AS feedback_count,
            ROUND(COALESCE(AVG(rating), 5.0)::numeric, 1) AS avg_rating,
            COUNT(CASE WHEN is_satisfied = TRUE THEN 1 END)::int AS satisfied_count
        FROM resolution_feedback;
    `);
    const satisfaction = satRes.rows[0];

    return {
        generatedAt: new Date().toISOString(),
        summary: {
            totalIssues,
            openCount: totals.open_count,
            inProgressCount: totals.in_progress_count,
            resolvedCount,
            escalatedCount: totals.escalated_count,
            disputedCount: totals.disputed_count,
            resolutionRatePct,
            totalCommunityUpvotes: totals.total_community_upvotes,
            avgPriorityScore: totals.avg_priority_score
        },
        departments: deptsRes.rows,
        wards: wardsRes.rows,
        contractors,
        disputes: {
            totalDisputes: disputes.total_disputes,
            reopenedCount: disputes.reopened_count,
            upheldCount: disputes.upheld_count,
            pendingCount: disputes.pending_adjudication_count
        },
        satisfaction: {
            feedbackCount: satisfaction.feedback_count,
            avgRating: Number(satisfaction.avg_rating),
            satisfiedCount: satisfaction.satisfied_count,
            satisfactionRatePct: satisfaction.feedback_count > 0
                ? Math.round((satisfaction.satisfied_count / satisfaction.feedback_count) * 100)
                : 100
        }
    };
}

/**
 * Generates an official, print-optimized Municipal Executive Audit Dossier in standalone HTML format.
 * Features strict @media print styles for pristine 1-click PDF export via browser Print dialog.
 */
function renderExecutiveDossierHtml(dossier) {
    const { summary, departments, wards, contractors, disputes, satisfaction, generatedAt } = dossier;

    const formattedDate = new Date(generatedAt).toLocaleDateString("en-IN", {
        weekday: "long",
        year: "numeric",
        month: "long",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit"
    });

    const deptRows = departments.map((d) => `
        <tr>
            <td style="font-weight: 600;">${escapeHtml(d.name)}</td>
            <td style="text-align: right;">${d.total_assigned}</td>
            <td style="text-align: right; color: #059669; font-weight: 600;">${d.resolved_count}</td>
            <td style="text-align: right; color: #dc2626;">${d.active_backlog}</td>
            <td style="text-align: right;">${d.escalated_count}</td>
            <td style="text-align: right;">${d.avg_turnaround_hours ? `${d.avg_turnaround_hours}h` : "N/A"}</td>
        </tr>
    `).join("");

    const wardRows = wards.map((w) => {
        const badgeColor = w.health_tier === "OPTIMAL" ? "#059669" : w.health_tier === "ATTENTION" ? "#d97706" : "#dc2626";
        return `
            <tr>
                <td style="font-weight: 600;">${escapeHtml(w.ward_number)}</td>
                <td>${escapeHtml(w.name)}</td>
                <td>${escapeHtml(w.zone_name)}</td>
                <td style="text-align: right;">${w.total_issues}</td>
                <td style="text-align: right; font-weight: 600;">${w.active_backlog}</td>
                <td style="text-align: right; color: #059669;">${w.resolved_count}</td>
                <td style="text-align: center;">
                    <span style="display: inline-block; padding: 2px 8px; border-radius: 4px; font-size: 11px; font-weight: 700; color: #fff; background: ${badgeColor};">
                        ${w.health_tier}
                    </span>
                </td>
            </tr>
        `;
    }).join("");

    const contractorRows = (contractors || []).map((c) => `
        <tr>
            <td style="font-weight: 600;">${escapeHtml(c.name)}</td>
            <td><code>${escapeHtml(c.agency_code)}</code></td>
            <td><span class="tier-pill">${escapeHtml(c.tier || "STANDARD")}</span></td>
            <td>${escapeHtml(c.department_name || "General Works")}</td>
            <td style="text-align: right;">${c.assigned_jobs}</td>
            <td style="text-align: right; color: #059669; font-weight: 600;">${c.completed_jobs}</td>
            <td style="text-align: right;">${c.verified_jobs}</td>
            <td style="text-align: right; color: ${c.disputed_jobs > 0 ? '#dc2626' : '#6b7280'};">${c.disputed_jobs}</td>
        </tr>
    `).join("");

    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>SeeFixit — Municipal Executive Audit Dossier & Governance Report</title>
    <style>
        * { box-sizing: border-box; margin: 0; padding: 0; }
        body {
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
            color: #1f2937;
            background: #f9fafb;
            padding: 2.5rem 1.5rem;
            line-height: 1.5;
        }
        .dossier-container {
            max-width: 1000px;
            margin: 0 auto;
            background: #ffffff;
            border: 1px solid #e5e7eb;
            border-radius: 8px;
            padding: 3rem;
            box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.05);
        }
        .header-strip {
            display: flex;
            align-items: center;
            justify-content: space-between;
            border-bottom: 3px double #4f46e5;
            padding-bottom: 1.5rem;
            margin-bottom: 2rem;
        }
        .header-title h1 {
            font-size: 1.6rem;
            font-weight: 800;
            color: #111827;
            letter-spacing: -0.02em;
        }
        .header-title p {
            font-size: 0.875rem;
            color: #6b7280;
            margin-top: 0.25rem;
        }
        .header-seal {
            text-align: right;
            font-size: 0.75rem;
            color: #4f46e5;
            font-weight: 600;
        }
        .header-seal span {
            display: block;
            font-size: 1.75rem;
        }
        .controls-strip {
            display: flex;
            justify-content: flex-end;
            gap: 0.75rem;
            margin-bottom: 2rem;
        }
        .btn-print {
            background: #4f46e5;
            color: #fff;
            border: none;
            padding: 0.6rem 1.25rem;
            border-radius: 6px;
            font-size: 0.875rem;
            font-weight: 600;
            cursor: pointer;
            transition: background 0.15s;
        }
        .btn-print:hover { background: #4338ca; }
        .kpi-grid {
            display: grid;
            grid-template-columns: repeat(4, 1fr);
            gap: 1rem;
            margin-bottom: 2.5rem;
        }
        .kpi-card {
            border: 1px solid #e5e7eb;
            border-radius: 6px;
            padding: 1.25rem 1rem;
            background: #fbfbfe;
            text-align: center;
        }
        .kpi-card .val {
            font-size: 1.8rem;
            font-weight: 800;
            color: #111827;
            margin-top: 0.25rem;
        }
        .kpi-card .lbl {
            font-size: 0.75rem;
            text-transform: uppercase;
            font-weight: 700;
            color: #6b7280;
            letter-spacing: 0.04em;
        }
        .section-title {
            font-size: 1.15rem;
            font-weight: 700;
            color: #111827;
            margin: 2rem 0 0.85rem;
            border-bottom: 1px solid #e5e7eb;
            padding-bottom: 0.5rem;
            display: flex;
            align-items: center;
            gap: 0.5rem;
        }
        table {
            width: 100%;
            border-collapse: collapse;
            font-size: 0.825rem;
            margin-bottom: 2rem;
        }
        th, td {
            padding: 0.65rem 0.85rem;
            border: 1px solid #e5e7eb;
            text-align: left;
        }
        th {
            background: #f3f4f6;
            color: #374151;
            font-weight: 700;
            font-size: 0.775rem;
            text-transform: uppercase;
            letter-spacing: 0.03em;
        }
        tr:nth-child(even) { background: #f9fafb; }
        .tier-pill {
            font-size: 10px;
            font-weight: 700;
            background: #e0e7ff;
            color: #3730a3;
            padding: 2px 6px;
            border-radius: 4px;
        }
        .signoff-section {
            margin-top: 3.5rem;
            padding-top: 2rem;
            border-top: 2px solid #e5e7eb;
            display: grid;
            grid-template-columns: repeat(3, 1fr);
            gap: 2rem;
            text-align: center;
            font-size: 0.8rem;
            color: #4b5563;
        }
        .signoff-line {
            border-top: 1px dashed #9ca3af;
            margin-top: 2.5rem;
            padding-top: 0.5rem;
            font-weight: 600;
        }
        @media print {
            body { background: #ffffff; padding: 0; }
            .dossier-container { border: none; box-shadow: none; padding: 0; max-width: 100%; }
            .controls-strip { display: none; }
            .kpi-card, tr { page-break-inside: avoid; }
            .section-title { page-break-after: avoid; }
        }
    </style>
</head>
<body>
    <div class="dossier-container">
        <div class="controls-strip">
            <button type="button" class="btn-print" onclick="window.print()">🖨️ Print / Save as PDF</button>
        </div>

        <div class="header-strip">
            <div class="header-title">
                <h1>MUNICIPAL GRIEVANCE & OPERATIONS AUDIT DOSSIER</h1>
                <p>Official Statutory Evaluation Certificate & Citywide Operational Telemetry</p>
                <p style="font-size: 0.8rem; color: #4f46e5; margin-top: 0.2rem;">Generated: ${formattedDate}</p>
            </div>
            <div class="header-seal">
                <span>🏛️</span>
                SEEFIXIT PLATFORM
            </div>
        </div>

        <!-- ── Key Operational Metrics ── -->
        <div class="kpi-grid">
            <div class="kpi-card">
                <div class="lbl">Total Registered Defects</div>
                <div class="val">${summary.totalIssues}</div>
            </div>
            <div class="kpi-card">
                <div class="lbl">Resolution Rate</div>
                <div class="val" style="color: #059669;">${summary.resolutionRatePct}%</div>
            </div>
            <div class="kpi-card">
                <div class="lbl">Active Backlog</div>
                <div class="val" style="color: #d97706;">${summary.openCount + summary.inProgressCount}</div>
            </div>
            <div class="kpi-card">
                <div class="lbl">Citizen Satisfaction</div>
                <div class="val" style="color: #4f46e5;">⭐ ${satisfaction.avgRating} / 5.0</div>
            </div>
        </div>

        <!-- ── Department SLA Performance ── -->
        <h2 class="section-title">🏢 Departmental Workload & SLA Resolution Performance</h2>
        <table>
            <thead>
                <tr>
                    <th>Department Name</th>
                    <th style="text-align: right;">Total Work Orders</th>
                    <th style="text-align: right;">Resolved</th>
                    <th style="text-align: right;">Active Backlog</th>
                    <th style="text-align: right;">SLA Escalated</th>
                    <th style="text-align: right;">Avg Resolution Time</th>
                </tr>
            </thead>
            <tbody>
                ${deptRows}
            </tbody>
        </table>

        <!-- ── Ward GIS Breakdown ── -->
        <h2 class="section-title">🌐 Municipal Administrative Wards GIS Audit</h2>
        <table>
            <thead>
                <tr>
                    <th>Ward ID</th>
                    <th>Ward Name</th>
                    <th>Administrative Zone</th>
                    <th style="text-align: right;">Total Issues</th>
                    <th style="text-align: right;">Active Backlog</th>
                    <th style="text-align: right;">Resolved</th>
                    <th style="text-align: center;">Choropleth Health Tier</th>
                </tr>
            </thead>
            <tbody>
                ${wardRows}
            </tbody>
        </table>

        <!-- ── Contractor Scorecard ── -->
        <h2 class="section-title">🏗️ Municipal Contractor & Field Crew Performance Registry</h2>
        <table>
            <thead>
                <tr>
                    <th>Contractor / Agency Name</th>
                    <th>Agency Code</th>
                    <th>Tier</th>
                    <th>Assigned Domain</th>
                    <th style="text-align: right;">Assigned</th>
                    <th style="text-align: right;">Completed</th>
                    <th style="text-align: right;">Verified</th>
                    <th style="text-align: right;">Disputed</th>
                </tr>
            </thead>
            <tbody>
                ${contractorRows.length > 0 ? contractorRows : '<tr><td colspan="8" style="text-align: center; color: #6b7280;">No registered contractors currently on file.</td></tr>'}
            </tbody>
        </table>

        <!-- ── Citizen Dispute Adjudication Summary ── -->
        <h2 class="section-title">⚖️ Citizen Resolution Dispute & Appeals Adjudication</h2>
        <div class="kpi-grid" style="margin-bottom: 2rem;">
            <div class="kpi-card">
                <div class="lbl">Formally Disputed Resolutions</div>
                <div class="val" style="color: #dc2626;">${disputes.totalDisputes}</div>
            </div>
            <div class="kpi-card">
                <div class="lbl">Appeals Reopened by Authority</div>
                <div class="val" style="color: #2563eb;">${disputes.reopenedCount}</div>
            </div>
            <div class="kpi-card">
                <div class="lbl">Resolutions Upheld with Justification</div>
                <div class="val" style="color: #059669;">${disputes.upheldCount}</div>
            </div>
            <div class="kpi-card">
                <div class="lbl">Pending Review</div>
                <div class="val" style="color: #d97706;">${disputes.pendingCount}</div>
            </div>
        </div>

        <!-- ── Formal Sign-off Section ── -->
        <div class="signoff-section">
            <div>
                <p>Evaluated and Verified by:</p>
                <div class="signoff-line">Superintending Engineer<br><small>Municipal Works & GIS Command</small></div>
            </div>
            <div>
                <p>Audited and Cleared by:</p>
                <div class="signoff-line">Joint Commissioner of Grievances<br><small>Public Accountability Department</small></div>
            </div>
            <div>
                <p>Countersigned and Certified by:</p>
                <div class="signoff-line">Municipal Chief Executive Officer<br><small>City Administration Council</small></div>
            </div>
        </div>
    </div>
</body>
</html>`;
}

module.exports = {
    generateExecutiveDossierData,
    renderExecutiveDossierHtml
};
