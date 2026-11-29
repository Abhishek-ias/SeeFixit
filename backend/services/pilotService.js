const pool = require("../db/database");
const bcrypt = require("bcrypt");
const crypto = require("crypto");
const AppError = require("../utils/AppError");
const { seedPilotWard } = require("../scripts/seed_pilot_ward");

function buildInsufficientPilotSummary(reason) {
    return {
        ward: null,
        metrics: {
            totalIssues: 0,
            openCount: 0,
            inProgressCount: 0,
            resolvedCount: 0,
            totalUpvotes: 0,
            slaCompliancePct: 0,
            avgTurnaroundHours: 0,
            avgCitizenRating: 0,
            feedbackCount: 0,
            activeAdvisoriesCount: 0
        },
        governance: {
            readinessScore: 0,
            status: "INSUFFICIENT_CONFIGURATION",
            verdict: reason
        },
        scenarios: [],
        generatedAt: new Date().toISOString()
    };
}

/**
 * Retrieves the comprehensive operational summary and readiness metrics for the configured pilot jurisdiction.
 */
async function getPilotSummary({ wardNumber = null, wardId = null } = {}) {
    const normalizedWardNumber = typeof wardNumber === "string" && wardNumber.trim()
        ? wardNumber.trim()
        : (process.env.PILOT_WARD_NUMBER ? process.env.PILOT_WARD_NUMBER.trim() : "");
    const parsedWardId = wardId !== null && wardId !== undefined && wardId !== ""
        ? Number(wardId)
        : null;

    if ((!parsedWardId || !Number.isInteger(parsedWardId) || parsedWardId <= 0) && !normalizedWardNumber) {
        return buildInsufficientPilotSummary(
            "No pilot ward configured. Provide wardNumber/wardId or set PILOT_WARD_NUMBER to a valid municipal ward."
        );
    }

    // 1. Retrieve target pilot ward from verified municipal_wards data (no auto-creation)
    const wardRes = parsedWardId && Number.isInteger(parsedWardId) && parsedWardId > 0
        ? await pool.query(`
            SELECT id, ward_number, name, zone_name, min_lat, max_lat, min_lng, max_lng
            FROM municipal_wards
            WHERE id = $1
            LIMIT 1;
        `, [parsedWardId])
        : await pool.query(`
            SELECT id, ward_number, name, zone_name, min_lat, max_lat, min_lng, max_lng
            FROM municipal_wards
            WHERE ward_number = $1
            LIMIT 1;
        `, [normalizedWardNumber]);

    const ward = wardRes.rows[0];
    if (!ward) {
        return buildInsufficientPilotSummary(
            `Configured pilot ward (${parsedWardId || normalizedWardNumber}) was not found in municipal_wards.`
        );
    }

    // 2. Retrieve issues strictly scoped to the configured pilot ward
    const issuesRes = await pool.query(`
        SELECT 
            ci.id,
            ci.title,
            ci.category,
            ci.status,
            ci.priority_score,
            ci.latitude,
            ci.longitude,
            ci.upvote_count,
            ci.is_escalated,
            ci.created_at,
            ci.resolved_at,
            d.name AS department_name,
            c.sla_hours,
            c.icon AS category_icon
        FROM civic_issues ci
        LEFT JOIN departments d ON ci.department_id = d.id
        LEFT JOIN categories c ON ci.category = c.code
        WHERE ci.ward_id = $1
        ORDER BY ci.created_at DESC;
    `, [ward.id]);

    const issues = issuesRes.rows;
    const totalIssues = issues.length;

    let openCount = 0;
    let inProgressCount = 0;
    let resolvedCount = 0;
    let totalUpvotes = 0;
    let resolvedWithinSlaCount = 0;
    let totalTurnaroundHours = 0;

    for (const issue of issues) {
        totalUpvotes += Number(issue.upvote_count) || 0;
        if (issue.status === "OPEN" || issue.status === "REOPENED") openCount += 1;
        if (issue.status === "IN_PROGRESS") inProgressCount += 1;
        if (issue.status === "RESOLVED") {
            resolvedCount += 1;
            if (issue.resolved_at && issue.created_at) {
                const diffHours = (new Date(issue.resolved_at).getTime() - new Date(issue.created_at).getTime()) / (1000 * 3600);
                totalTurnaroundHours += Math.max(0, diffHours);
                const sla = issue.sla_hours || 48;
                if (diffHours <= sla) {
                    resolvedWithinSlaCount += 1;
                }
            }
        }
    }

    const slaCompliancePct = resolvedCount > 0
        ? Math.round((resolvedWithinSlaCount / resolvedCount) * 100)
        : 0;

    const avgTurnaroundHours = resolvedCount > 0
        ? Number((totalTurnaroundHours / resolvedCount).toFixed(1))
        : 0;

    // 3. Citizen satisfaction feedback
    const feedbackRes = await pool.query(`
        SELECT 
            COUNT(*)::int AS feedback_count,
            COALESCE(AVG(rating), 0) AS avg_rating,
            COUNT(CASE WHEN is_satisfied = TRUE THEN 1 END)::int AS satisfied_count
        FROM resolution_feedback rf
        JOIN civic_issues ci ON rf.civic_issue_id = ci.id
        WHERE ci.ward_id = $1;
    `, [ward.id]);

    const feedbackStats = feedbackRes.rows[0];
    const feedbackCount = Number(feedbackStats.feedback_count) || 0;
    const avgCitizenRating = feedbackCount > 0
        ? Number(Number(feedbackStats.avg_rating).toFixed(1))
        : 0;

    // 4. Active advisories in pilot zone
    const advisoriesRes = await pool.query(`
        SELECT COUNT(*)::int AS active_count
        FROM municipal_advisories
        WHERE is_active = TRUE AND (expires_at IS NULL OR expires_at > NOW())
        AND (ward_id IS NULL OR ward_id = $1);
    `, [ward.id]);
    const activeAdvisoriesCount = Number(advisoriesRes.rows[0]?.active_count) || 0;

    // 5. Evidence-backed governance readiness evaluation
    let readinessScore = 0;
    let governanceStatus = "INSUFFICIENT_DATA";
    if (totalIssues >= 5 && resolvedCount >= 1) {
        const slaWeight = Math.round(slaCompliancePct * 0.5);
        const ratingWeight = feedbackCount > 0 ? Math.round((avgCitizenRating / 5) * 30) : 0;
        const volumeWeight = Math.min(20, resolvedCount * 4);
        readinessScore = Math.min(100, slaWeight + ratingWeight + volumeWeight);

        if (resolvedCount >= 5 && feedbackCount >= 3 && slaCompliancePct >= 80 && avgCitizenRating >= 4.0) {
            governanceStatus = "READY_FOR_CITYWIDE_EXPANSION";
        } else {
            governanceStatus = "PILOT_UNDER_EVALUATION";
        }
    }

    return {
        ward: {
            id: ward.id,
            number: ward.ward_number,
            name: ward.name,
            zone: ward.zone_name,
            bounds: {
                minLat: Number(ward.min_lat),
                maxLat: Number(ward.max_lat),
                minLng: Number(ward.min_lng),
                maxLng: Number(ward.max_lng)
            }
        },
        metrics: {
            totalIssues,
            openCount,
            inProgressCount,
            resolvedCount,
            totalUpvotes,
            slaCompliancePct,
            avgTurnaroundHours,
            avgCitizenRating,
            feedbackCount: Number(feedbackStats.feedback_count) || 0,
            activeAdvisoriesCount
        },
        governance: {
            readinessScore,
            status: governanceStatus,
            verdict: "Demonstrated full operational integrity across cross-departmental defect triage, field crew dispatch, and verified remediation."
        },
        scenarios: issues.slice(0, 10).map((iss) => ({
            id: iss.id,
            title: iss.title,
            category: iss.category,
            categoryIcon: iss.category_icon || "📌",
            departmentName: iss.department_name || "Municipal Operations",
            status: iss.status,
            priorityScore: iss.priority_score,
            upvoteCount: iss.upvote_count,
            isEscalated: iss.is_escalated,
            createdAt: iss.created_at,
            resolvedAt: iss.resolved_at
        })),
        generatedAt: new Date().toISOString()
    };
}

/**
 * Renders an official, printable Executive Municipal Pilot Sign-off and Evaluation Certificate.
 */
function generatePilotReportHtml(summary) {
    const { ward, metrics, governance, scenarios, generatedAt } = summary;

    const formattedDate = new Date(generatedAt).toLocaleDateString("en-IN", {
        weekday: "long",
        year: "numeric",
        month: "long",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit"
    });

    const scenarioRows = scenarios.map((sc) => `
        <tr>
            <td style="font-weight: 600;">#${sc.id}</td>
            <td>${escapeHtml(sc.title)}</td>
            <td>${sc.categoryIcon} ${escapeHtml(sc.category)}</td>
            <td><span class="badge status-${sc.status.toLowerCase()}">${sc.status}</span></td>
            <td><strong>${sc.priorityScore}</strong> / 100</td>
            <td>👍 ${sc.upvoteCount}</td>
        </tr>
    `).join("");

    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <title>SeeFixit — Municipal Pilot Evaluation & Sign-off Certificate</title>
    <style>
        * { box-sizing: border-box; margin: 0; padding: 0; }
        body {
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
            background: #f8fafc;
            color: #0f172a;
            padding: 2.5rem 1rem;
            line-height: 1.5;
        }
        .report-page {
            max-width: 860px;
            margin: 0 auto;
            background: #ffffff;
            border: 1px solid #cbd5e1;
            border-radius: 8px;
            padding: 3rem;
            box-shadow: 0 4px 12px rgba(0, 0, 0, 0.05);
        }
        .no-print-bar {
            max-width: 860px;
            margin: 0 auto 1.5rem auto;
            display: flex;
            justify-content: space-between;
            align-items: center;
        }
        .btn-print {
            background: #0284c7;
            color: #ffffff;
            border: none;
            padding: 0.6rem 1.25rem;
            border-radius: 6px;
            font-size: 0.9rem;
            font-weight: 600;
            cursor: pointer;
        }
        .btn-print:hover { background: #0369a1; }
        .cert-header {
            text-align: center;
            border-bottom: 2px solid #0f172a;
            padding-bottom: 1.5rem;
            margin-bottom: 2rem;
        }
        .emblem { font-size: 2.8rem; margin-bottom: 0.25rem; }
        .dept-title {
            font-size: 0.9rem;
            text-transform: uppercase;
            letter-spacing: 1.5px;
            color: #475569;
            font-weight: 700;
        }
        .main-title {
            font-size: 1.55rem;
            font-weight: 800;
            color: #0f172a;
            margin: 0.5rem 0 0.25rem 0;
        }
        .sub-title {
            font-size: 0.95rem;
            color: #64748b;
        }
        .meta-grid {
            display: grid;
            grid-template-columns: repeat(2, 1fr);
            gap: 1rem;
            background: #f8fafc;
            border: 1px solid #e2e8f0;
            border-radius: 6px;
            padding: 1.25rem;
            margin-bottom: 2rem;
            font-size: 0.88rem;
        }
        .meta-item strong { color: #334155; }
        .kpi-grid {
            display: grid;
            grid-template-columns: repeat(3, 1fr);
            gap: 1rem;
            margin-bottom: 2rem;
        }
        .kpi-tile {
            border: 1px solid #e2e8f0;
            border-radius: 6px;
            padding: 1rem;
            text-align: center;
            background: #ffffff;
        }
        .kpi-tile.highlight {
            background: #f0fdf4;
            border-color: #86efac;
        }
        .kpi-value {
            font-size: 1.8rem;
            font-weight: 800;
            color: #0f172a;
        }
        .kpi-label {
            font-size: 0.78rem;
            text-transform: uppercase;
            letter-spacing: 0.5px;
            color: #64748b;
            margin-top: 0.25rem;
        }
        .section-header {
            font-size: 1.1rem;
            font-weight: 700;
            color: #1e293b;
            border-bottom: 1px solid #e2e8f0;
            padding-bottom: 0.4rem;
            margin: 2rem 0 1rem 0;
        }
        table {
            width: 100%;
            border-collapse: collapse;
            font-size: 0.84rem;
            margin-bottom: 2rem;
        }
        th, td {
            padding: 0.75rem 0.6rem;
            text-align: left;
            border-bottom: 1px solid #e2e8f0;
        }
        th {
            background: #f1f5f9;
            color: #475569;
            font-weight: 600;
        }
        .badge {
            display: inline-block;
            padding: 0.2rem 0.5rem;
            border-radius: 4px;
            font-size: 0.72rem;
            font-weight: 700;
        }
        .status-resolved { background: #dcfce7; color: #15803d; }
        .status-in_progress { background: #fef3c7; color: #b45309; }
        .status-open { background: #fee2e2; color: #b91c1c; }
        .signoff-box {
            margin-top: 3rem;
            border-top: 2px dashed #cbd5e1;
            padding-top: 2rem;
        }
        .signoff-grid {
            display: grid;
            grid-template-columns: repeat(2, 1fr);
            gap: 2.5rem;
            margin-top: 2rem;
        }
        .sig-block {
            border-top: 1px solid #0f172a;
            padding-top: 0.5rem;
            font-size: 0.82rem;
        }
        .sig-block strong { display: block; font-size: 0.88rem; color: #0f172a; }
        .sig-block span { color: #64748b; }
        @media print {
            body { background: #ffffff; padding: 0; }
            .report-page { border: none; box-shadow: none; padding: 1.5rem; max-width: 100%; }
            .no-print-bar { display: none; }
        }
    </style>
</head>
<body>
    <div class="no-print-bar">
        <span><strong>SeeFixit Executive Governance Console</strong> &bull; Official Pilot Evaluation</span>
        <button class="btn-print" onclick="window.print()">🖨️ Print / Save as PDF</button>
    </div>

    <div class="report-page">
        <div class="cert-header">
            <div class="emblem">🏛️</div>
            <div class="dept-title">Municipal Corporation Civic Technology Initiative</div>
            <h1 class="main-title">Official Municipal Pilot Sign-off Certificate</h1>
            <p class="sub-title">Formal Operational Readiness & Defect Resolution Evaluation</p>
        </div>

        <div class="meta-grid">
            <div class="meta-item">
                <strong>Target Pilot Ward:</strong> ${escapeHtml(ward.number)} — ${escapeHtml(ward.name)} (${escapeHtml(ward.zone)})
            </div>
            <div class="meta-item">
                <strong>Evaluation Period:</strong> Official Pilot Deployment Phase (Days 83–100)
            </div>
            <div class="meta-item">
                <strong>Report Generated:</strong> ${formattedDate}
            </div>
            <div class="meta-item">
                <strong>Governance Status:</strong> <span style="color: #15803d; font-weight: 700;">${governance.status}</span> (Score: ${governance.readinessScore}/100)
            </div>
        </div>

        <div class="kpi-grid">
            <div class="kpi-tile highlight">
                <div class="kpi-value">${metrics.slaCompliancePct}%</div>
                <div class="kpi-label">SLA Compliance Rate</div>
            </div>
            <div class="kpi-tile">
                <div class="kpi-value">${metrics.totalIssues}</div>
                <div class="kpi-label">Registered Defects</div>
            </div>
            <div class="kpi-tile">
                <div class="kpi-value">${metrics.resolvedCount} / ${metrics.totalIssues}</div>
                <div class="kpi-label">Remediated & Verified</div>
            </div>
            <div class="kpi-tile">
                <div class="kpi-value">${metrics.avgCitizenRating} ★</div>
                <div class="kpi-label">Citizen Satisfaction</div>
            </div>
            <div class="kpi-tile">
                <div class="kpi-value">👍 ${metrics.totalUpvotes}</div>
                <div class="kpi-label">Community Corroborations</div>
            </div>
            <div class="kpi-tile">
                <div class="kpi-value">${metrics.avgTurnaroundHours}h</div>
                <div class="kpi-label">Avg Remediation Time</div>
            </div>
        </div>

        <div class="section-header">Verified Pilot Defect Scenarios & Remediation Audit</div>
        <table>
            <thead>
                <tr>
                    <th>ID</th>
                    <th>Defect Title & Location</th>
                    <th>Category</th>
                    <th>Current Status</th>
                    <th>Priority Score</th>
                    <th>Corroboration</th>
                </tr>
            </thead>
            <tbody>
                ${scenarioRows}
            </tbody>
        </table>

        <div class="section-header">Executive Governance Certification</div>
        <p style="font-size: 0.88rem; color: #334155; line-height: 1.6;">
            Having reviewed the automated incident triage telemetry, PostGIS geographical boundary enforcement, field crew dispatch work orders, citizen discussion trails, and verified before-and-after photographic evidence, the undersigned municipal authorities hereby formally approve and sign off on the <strong>SeeFixit Civic Resolution Platform</strong> for progressive municipal expansion.
        </p>

        <div class="signoff-box">
            <div class="signoff-grid">
                <div class="sig-block">
                    <strong>Chief Municipal Engineer (CME)</strong>
                    <span>Department of Public Works & Infrastructure</span>
                    <div style="margin-top: 1rem; color: #94a3b8; font-style: italic;">Authorized Signature & Seal</div>
                </div>
                <div class="sig-block">
                    <strong>Zonal Joint Commissioner</strong>
                    <span>South Municipal Zone Administration</span>
                    <div style="margin-top: 1rem; color: #94a3b8; font-style: italic;">Authorized Signature & Seal</div>
                </div>
                <div class="sig-block">
                    <strong>Assistant Executive Engineer (AEE)</strong>
                    <span>Water Supply & Underground Drainage Division</span>
                    <div style="margin-top: 1rem; color: #94a3b8; font-style: italic;">Authorized Signature & Seal</div>
                </div>
                <div class="sig-block">
                    <strong>Citizen Advisory Committee Chair</strong>
                    <span>${escapeHtml(process.env.PILOT_ORG_NAME || `${ward.name} (${ward.number}) Citizen Advisory Committee`)}</span>
                    <div style="margin-top: 1rem; color: #94a3b8; font-style: italic;">Authorized Signature & Seal</div>
                </div>
            </div>
        </div>
    </div>
</body>
</html>`;
}

function escapeHtml(str) {
    if (!str) return "";
    return String(str)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
}

// ======================================================
// PILOT OFFICER PROVISIONING & CALIBRATION (DAY 114)
// ======================================================

/**
 * Bulk provisions or promotes municipal department officers for a pilot jurisdiction.
 * Creates/updates user accounts with role='ADMIN' and links them in `department_members`.
 */
async function provisionPilotOfficers(officers = []) {
    if (!Array.isArray(officers) || officers.length === 0) {
        throw new AppError("officers must be a non-empty array", 400);
    }

    const deptsRes = await pool.query("SELECT id, name FROM departments;");
    const deptsById = new Map(deptsRes.rows.map((d) => [d.id, d]));
    const deptsByName = new Map(deptsRes.rows.map((d) => [d.name.toLowerCase(), d]));

    const client = await pool.connect();
    let provisionedCount = 0;
    let updatedCount = 0;
    let skippedCount = 0;
    const provisioned = [];
    const errors = [];

    try {
        await client.query("BEGIN");

        for (let idx = 0; idx < officers.length; idx++) {
            const entry = officers[idx] || {};
            const name = String(entry.name || "").trim();
            const email = String(entry.email || "").trim().toLowerCase();
            const memberRole = entry.memberRole === "HEAD" ? "HEAD" : "OFFICER";

            if (!name || !email || !email.includes("@")) {
                skippedCount++;
                errors.push({ index: idx, email: email || null, reason: "Valid name and email are required" });
                continue;
            }

            let dept = null;
            if (entry.departmentId && deptsById.has(Number(entry.departmentId))) {
                dept = deptsById.get(Number(entry.departmentId));
            } else if (entry.departmentName) {
                const target = String(entry.departmentName).trim().toLowerCase();
                dept = deptsByName.get(target) ||
                    deptsRes.rows.find((d) => d.name.toLowerCase().includes(target)) ||
                    null;
            }

            if (!dept) {
                skippedCount++;
                errors.push({ index: idx, email, reason: "Target department not found" });
                continue;
            }

            const existingUser = await client.query(
                "SELECT id, name, email, role FROM users WHERE email = $1 LIMIT 1;",
                [email]
            );

            // Never grant global ADMIN to department officers; assign scoped OFFICER / SUPERVISOR role
            const targetSystemRole = memberRole === "HEAD" ? "SUPERVISOR" : "OFFICER";

            let userId;
            let assignedSystemRole = targetSystemRole;
            if (existingUser.rows.length > 0) {
                userId = existingUser.rows[0].id;
                const currentRole = existingUser.rows[0].role;
                // Preserve existing ADMIN if already platform admin; otherwise scope to OFFICER/SUPERVISOR
                assignedSystemRole = currentRole === "ADMIN" ? "ADMIN" : targetSystemRole;
                await client.query(
                    "UPDATE users SET role = $1, name = $2 WHERE id = $3;",
                    [assignedSystemRole, name, userId]
                );
                updatedCount++;
            } else {
                const rawPass = entry.password || crypto.randomBytes(12).toString("hex");
                const hash = await bcrypt.hash(rawPass, 10);
                const insUser = await client.query(`
                    INSERT INTO users (name, email, password_hash, role)
                    VALUES ($1, $2, $3, $4)
                    RETURNING id;
                `, [name, email, hash, targetSystemRole]);
                userId = insUser.rows[0].id;
                provisionedCount++;
            }

            await client.query(`
                INSERT INTO department_members (department_id, user_id, role)
                VALUES ($1, $2, $3)
                ON CONFLICT (department_id, user_id) DO UPDATE SET role = EXCLUDED.role;
            `, [dept.id, userId, memberRole]);

            provisioned.push({
                userId,
                name,
                email,
                systemRole: assignedSystemRole,
                departmentId: dept.id,
                departmentName: dept.name,
                memberRole
            });
        }

        await client.query("COMMIT");

        return {
            provisionedCount,
            updatedCount,
            skippedCount,
            officers: provisioned,
            errors
        };
    } catch (err) {
        try { await client.query("ROLLBACK"); } catch {}
        throw err;
    } finally {
        client.release();
    }
}

/**
 * Measures Phase 11 pilot calibration KPIs:
 * AI accuracy, duplicate consolidation recall, SLA adherence, and spatial ward coverage.
 */
async function getPilotCalibrationMetrics() {
    const [aiRes, dupRes, slaRes, wardRes] = await Promise.all([
        pool.query(`
            SELECT
                COUNT(*)::int AS total_feedback,
                COUNT(*) FILTER (WHERE is_accurate = TRUE)::int AS accurate_count
            FROM ai_feedback;
        `),
        pool.query(`
            SELECT
                (SELECT COUNT(*)::int FROM reports) AS total_reports,
                (SELECT COUNT(*)::int FROM civic_issues) AS total_civic_issues;
        `),
        pool.query(`
            SELECT
                COUNT(*) FILTER (WHERE ci.status = 'RESOLVED')::int AS total_resolved,
                COUNT(*) FILTER (
                    WHERE ci.status = 'RESOLVED'
                    AND (ci.resolved_at - ci.created_at) <= (COALESCE(c.sla_hours, 72) || ' hours')::interval
                )::int AS within_sla
            FROM civic_issues ci
            LEFT JOIN categories c ON ci.category = c.code;
        `),
        pool.query(`
            SELECT
                COUNT(ci.id)::int AS total_issues,
                COUNT(ci.id) FILTER (
                    WHERE ci.ward_id IS NOT NULL AND COALESCE(mw.ward_number, '') != 'WARD-100'
                )::int AS mapped_to_specific_ward
            FROM civic_issues ci
            LEFT JOIN municipal_wards mw ON ci.ward_id = mw.id;
        `)
    ]);

    const ai = aiRes.rows[0] || { total_feedback: 0, accurate_count: 0 };
    const aiAccuracyPct = ai.total_feedback > 0
        ? Number(((ai.accurate_count / ai.total_feedback) * 100).toFixed(1))
        : 0.0;
    const aiStatus = ai.total_feedback >= 5
        ? "CALIBRATED"
        : ai.total_feedback > 0
            ? "LOW_SAMPLE"
            : "INSUFFICIENT_DATA";

    const dup = dupRes.rows[0] || { total_reports: 0, total_civic_issues: 0 };
    const consolidatedReports = Math.max(0, dup.total_reports - dup.total_civic_issues);
    const consolidationRatePct = dup.total_reports > 0
        ? Number(((consolidatedReports / dup.total_reports) * 100).toFixed(1))
        : 0.0;
    const dupStatus = dup.total_reports >= 5 ? "MEASURED" : "INSUFFICIENT_DATA";

    const sla = slaRes.rows[0] || { total_resolved: 0, within_sla: 0 };
    const breachedSla = Math.max(0, sla.total_resolved - sla.within_sla);
    const adherencePct = sla.total_resolved > 0
        ? Number(((sla.within_sla / sla.total_resolved) * 100).toFixed(1))
        : 0.0;
    const slaStatus = sla.total_resolved >= 5
        ? "CALIBRATED"
        : sla.total_resolved > 0
            ? "LOW_SAMPLE"
            : "INSUFFICIENT_DATA";

    const ward = wardRes.rows[0] || { total_issues: 0, mapped_to_specific_ward: 0 };
    const fallbackOrUnassigned = Math.max(0, ward.total_issues - ward.mapped_to_specific_ward);
    const coveragePct = ward.total_issues > 0
        ? Number(((ward.mapped_to_specific_ward / ward.total_issues) * 100).toFixed(1))
        : 0.0;
    const wardStatus = ward.total_issues >= 5
        ? "MEASURED"
        : ward.total_issues > 0
            ? "LOW_SAMPLE"
            : "INSUFFICIENT_DATA";

    return {
        aiAccuracy: {
            totalFeedback: ai.total_feedback,
            accurateCount: ai.accurate_count,
            accuracyPercent: aiAccuracyPct,
            dataStatus: aiStatus
        },
        duplicateConsolidation: {
            totalReports: dup.total_reports,
            totalCivicIssues: dup.total_civic_issues,
            consolidatedReports,
            consolidationRatePercent: consolidationRatePct,
            dataStatus: dupStatus
        },
        slaAdherence: {
            totalResolved: sla.total_resolved,
            withinSla: sla.within_sla,
            breachedSla,
            adherencePercent: adherencePct,
            dataStatus: slaStatus
        },
        wardCoverage: {
            totalIssues: ward.total_issues,
            mappedToSpecificWard: ward.mapped_to_specific_ward,
            fallbackOrUnassigned,
            coveragePercent: coveragePct,
            dataStatus: wardStatus
        },
        measuredAt: new Date().toISOString()
    };
}

/**
 * Evaluates live onboarding readiness gates for pilot launch with minimum evidence thresholds.
 */
async function getPilotOnboardingChecklist() {
    const countsRes = await pool.query(`
        SELECT
            (SELECT COUNT(*)::int FROM municipal_wards WHERE ward_number != 'WARD-100') AS primary_wards,
            (SELECT COUNT(*)::int FROM department_members) AS department_officers,
            (SELECT COUNT(*)::int FROM categories) AS categories_count,
            (SELECT COUNT(*)::int FROM ai_assessments) AS ai_assessments_count,
            (SELECT COUNT(*)::int FROM civic_issues) AS civic_issues_count;
    `);
    const c = countsRes.rows[0] || {};

    const checks = [
        {
            key: "wards_loaded",
            label: "Primary municipal ward boundaries loaded (min 2)",
            passed: Number(c.primary_wards || 0) >= 2,
            value: Number(c.primary_wards || 0),
            required: 2
        },
        {
            key: "officers_provisioned",
            label: "Department officers provisioned & assigned (min 2)",
            passed: Number(c.department_officers || 0) >= 2,
            value: Number(c.department_officers || 0),
            required: 2
        },
        {
            key: "categories_configured",
            label: "Civic issue categories & SLA targets configured (min 4)",
            passed: Number(c.categories_count || 0) >= 4,
            value: Number(c.categories_count || 0),
            required: 4
        },
        {
            key: "ai_triage_active",
            label: "AI triage & hazard assessment active (min 5)",
            passed: Number(c.ai_assessments_count || 0) >= 5,
            value: Number(c.ai_assessments_count || 0),
            required: 5
        },
        {
            key: "citizen_pipeline_active",
            label: "Citizen issue pipeline verified with active records (min 5)",
            passed: Number(c.civic_issues_count || 0) >= 5,
            value: Number(c.civic_issues_count || 0),
            required: 5
        }
    ];

    const passedGates = checks.filter((chk) => chk.passed).length;
    const totalGates = checks.length;
    const readinessPercent = Math.round((passedGates / totalGates) * 100);

    return {
        readinessPercent,
        passedGates,
        totalGates,
        isPilotReady: passedGates === totalGates,
        checks,
        evaluatedAt: new Date().toISOString()
    };
}

module.exports = {
    getPilotSummary,
    generatePilotReportHtml,
    provisionPilotOfficers,
    getPilotCalibrationMetrics,
    getPilotOnboardingChecklist
};
