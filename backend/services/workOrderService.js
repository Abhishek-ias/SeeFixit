const pool = require("../db/database");
const AppError = require("../utils/AppError");
const { getIssueAiAssessment } = require("./aiService");

/**
 * Retrieves comprehensive structured work order data for an issue.
 */
async function generateWorkOrderData(issueId) {
    const issueQuery = `
        SELECT
            ci.id,
            ci.title,
            ci.category,
            ci.status,
            ci.priority_score,
            ci.latitude,
            ci.longitude,
            ci.created_at,
            ci.resolved_at,
            ci.upvote_count,
            ci.is_escalated,
            ci.escalation_level,
            d.name AS department_name,
            c.name AS category_name,
            COALESCE(c.sla_hours, 72) AS sla_hours,
            (ci.created_at + (COALESCE(c.sla_hours, 72) || ' hours')::interval) AS sla_deadline,
            ROUND(EXTRACT(EPOCH FROM ((ci.created_at + (COALESCE(c.sla_hours, 72) || ' hours')::interval) - NOW())) / 3600, 1) AS hours_remaining,
            mw.ward_number,
            mw.name AS ward_name,
            mw.zone_name,
            (
                SELECT u.name
                FROM issue_assignments ia
                JOIN users u ON ia.assigned_to = u.id
                WHERE ia.civic_issue_id = ci.id
                ORDER BY ia.assigned_at DESC LIMIT 1
            ) AS assigned_to_name,
            (
                SELECT u.email
                FROM issue_assignments ia
                JOIN users u ON ia.assigned_to = u.id
                WHERE ia.civic_issue_id = ci.id
                ORDER BY ia.assigned_at DESC LIMIT 1
            ) AS assigned_to_email
        FROM civic_issues ci
        JOIN departments d ON ci.department_id = d.id
        LEFT JOIN categories c ON ci.category = c.code
        LEFT JOIN municipal_wards mw ON ci.ward_id = mw.id
        WHERE ci.id = $1;
    `;

    const issueRes = await pool.query(issueQuery, [issueId]);
    if (issueRes.rows.length === 0) {
        throw new AppError("Civic issue not found", 404);
    }
    const issue = issueRes.rows[0];

    // Fetch reports
    const reportsRes = await pool.query(`
        SELECT id, description, created_at
        FROM reports
        WHERE civic_issue_id = $1
        ORDER BY id ASC;
    `, [issueId]);

    // Fetch AI assessment if available
    let aiAssessment = null;
    try {
        aiAssessment = await getIssueAiAssessment(issueId);
    } catch {
        aiAssessment = null;
    }

    const year = new Date(issue.created_at || Date.now()).getFullYear();
    const workOrderNumber = `WO-${year}-${String(issue.id).padStart(6, "0")}`;
    const lat = Number(issue.latitude) || 0;
    const lon = Number(issue.longitude) || 0;
    const mapUrl = `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=18/${lat}/${lon}`;
    const googleMapUrl = `https://www.google.com/maps/search/?api=1&query=${lat},${lon}`;

    const hrsRemaining = Number(issue.hours_remaining);
    let slaState = "ON_TRACK";
    if (issue.status === "RESOLVED") {
        slaState = "RESOLVED";
    } else if (hrsRemaining < 0) {
        slaState = "BREACHED";
    } else if (hrsRemaining <= 12) {
        slaState = "IMMINENT_RISK";
    }

    return {
        workOrderNumber,
        issueId: issue.id,
        title: issue.title,
        category: issue.category,
        categoryName: issue.category_name || issue.category,
        departmentName: issue.department_name,
        wardNumber: issue.ward_number || "N/A",
        wardName: issue.ward_name || "General Jurisdiction",
        zoneName: issue.zone_name || "Central",
        status: issue.status,
        priorityScore: Number(issue.priority_score) || 50,
        upvoteCount: Number(issue.upvote_count) || 0,
        createdAt: issue.created_at,
        slaHours: issue.sla_hours,
        slaDeadline: issue.sla_deadline,
        slaState,
        hoursRemaining: hrsRemaining,
        coordinates: {
            latitude: lat,
            longitude: lon
        },
        mapUrls: {
            openStreetMap: mapUrl,
            googleMaps: googleMapUrl
        },
        assignedOfficer: {
            name: issue.assigned_to_name || "Unassigned",
            email: issue.assigned_to_email || "N/A"
        },
        citizenReports: reportsRes.rows.map(r => ({
            id: r.id,
            description: r.description,
            createdAt: r.created_at
        })),
        aiAssessment: aiAssessment ? {
            hazardDetected: aiAssessment.safety_hazard_detected,
            hazardType: aiAssessment.hazard_type,
            suggestedAction: aiAssessment.suggested_action,
            priorityScore: aiAssessment.priority_score
        } : null,
        generatedAt: new Date().toISOString()
    };
}

/**
 * Renders an official, print-optimized HTML dispatch work order.
 */
function renderWorkOrderHtml(data) {
    const isCritical = data.aiAssessment?.hazardDetected || data.priorityScore >= 80;
    const reportsList = data.citizenReports.length > 0
        ? data.citizenReports.map((r, i) => `
            <div class="report-box">
                <span class="report-meta">Report #${r.id} (${new Date(r.createdAt).toLocaleString()}):</span>
                <p class="report-text">"${escapeHtml(r.description || 'No written description provided.')}"</p>
            </div>
        `).join("")
        : "<p>No citizen reports recorded.</p>";

    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Work Order: ${data.workOrderNumber} - SeeFixit Municipal Operations</title>
    <style>
        * { box-sizing: border-box; }
        body {
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
            color: #0f172a;
            background: #f8fafc;
            margin: 0;
            padding: 24px;
            font-size: 13px;
            line-height: 1.5;
        }
        .wo-container {
            max-width: 850px;
            margin: 0 auto;
            background: #ffffff;
            border: 1px solid #cbd5e1;
            border-radius: 8px;
            padding: 32px 36px;
            box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.05);
        }
        .no-print-bar {
            max-width: 850px;
            margin: 0 auto 16px auto;
            display: flex;
            justify-content: space-between;
            align-items: center;
            background: #0f172a;
            color: #ffffff;
            padding: 12px 20px;
            border-radius: 6px;
        }
        .btn-print {
            background: #3b82f6;
            color: #ffffff;
            border: none;
            padding: 8px 16px;
            font-size: 13px;
            font-weight: 600;
            border-radius: 4px;
            cursor: pointer;
        }
        .btn-print:hover { background: #2563eb; }
        .wo-header {
            display: flex;
            justify-content: space-between;
            align-items: flex-start;
            border-bottom: 2px solid #0f172a;
            padding-bottom: 16px;
            margin-bottom: 20px;
        }
        .gov-title {
            font-size: 18px;
            font-weight: 800;
            letter-spacing: -0.01em;
            color: #0f172a;
            margin: 0 0 4px 0;
            text-transform: uppercase;
        }
        .dept-subtitle {
            font-size: 13px;
            font-weight: 600;
            color: #475569;
            margin: 0;
        }
        .wo-meta-block {
            text-align: right;
        }
        .wo-number {
            font-size: 16px;
            font-weight: 800;
            color: #1e293b;
            font-family: monospace;
        }
        .wo-date {
            font-size: 11px;
            color: #64748b;
        }
        .priority-badge {
            display: inline-block;
            padding: 3px 8px;
            border-radius: 4px;
            font-size: 11px;
            font-weight: 700;
            text-transform: uppercase;
            margin-top: 4px;
        }
        .badge-critical { background: #fee2e2; color: #991b1b; border: 1px solid #f87171; }
        .badge-standard { background: #e0f2fe; color: #0369a1; border: 1px solid #7dd3fc; }
        .info-grid {
            display: grid;
            grid-template-columns: repeat(2, 1fr);
            gap: 16px;
            margin-bottom: 20px;
        }
        .info-card {
            background: #f8fafc;
            border: 1px solid #e2e8f0;
            border-radius: 6px;
            padding: 12px 14px;
        }
        .info-card-title {
            font-size: 11px;
            font-weight: 700;
            text-transform: uppercase;
            color: #64748b;
            margin-bottom: 8px;
            border-bottom: 1px solid #cbd5e1;
            padding-bottom: 4px;
        }
        .info-row {
            display: flex;
            justify-content: space-between;
            margin-bottom: 4px;
        }
        .info-label { color: #64748b; }
        .info-val { font-weight: 600; color: #0f172a; }
        .hazard-box {
            background: #fff1f2;
            border: 1px solid #fda4af;
            border-left: 5px solid #e11d48;
            padding: 12px 16px;
            border-radius: 4px;
            margin-bottom: 20px;
        }
        .hazard-title {
            font-weight: 800;
            color: #9f1239;
            font-size: 13px;
            margin-bottom: 4px;
        }
        .section-title {
            font-size: 13px;
            font-weight: 700;
            text-transform: uppercase;
            color: #0f172a;
            border-bottom: 1px solid #e2e8f0;
            padding-bottom: 4px;
            margin: 20px 0 10px 0;
        }
        .report-box {
            background: #f8fafc;
            border: 1px solid #e2e8f0;
            border-radius: 4px;
            padding: 8px 12px;
            margin-bottom: 8px;
        }
        .report-meta {
            font-size: 11px;
            font-weight: 600;
            color: #475569;
        }
        .report-text {
            margin: 4px 0 0 0;
            color: #1e293b;
        }
        .checklist-table {
            width: 100%;
            border-collapse: collapse;
            margin-bottom: 20px;
        }
        .checklist-table th, .checklist-table td {
            border: 1px solid #cbd5e1;
            padding: 8px 10px;
            text-align: left;
        }
        .checklist-table th {
            background: #f1f5f9;
            font-size: 11px;
            text-transform: uppercase;
            color: #475569;
        }
        .checkbox-cell {
            width: 40px;
            text-align: center;
        }
        .checkbox-square {
            width: 14px;
            height: 14px;
            border: 1.5px solid #475569;
            display: inline-block;
            border-radius: 2px;
        }
        .signatures-grid {
            display: grid;
            grid-template-columns: repeat(2, 1fr);
            gap: 24px;
            margin-top: 32px;
            padding-top: 20px;
            border-top: 1px dashed #cbd5e1;
        }
        .sig-block {
            border-top: 1px solid #0f172a;
            padding-top: 6px;
            text-align: center;
            font-size: 11px;
            color: #475569;
        }
        .sig-title {
            font-weight: 700;
            color: #0f172a;
        }
        .wo-footer {
            margin-top: 24px;
            text-align: center;
            font-size: 10px;
            color: #94a3b8;
            border-top: 1px solid #f1f5f9;
            padding-top: 8px;
        }
        @media print {
            body { background: #ffffff; padding: 0; font-size: 12px; }
            .no-print-bar { display: none !important; }
            .wo-container { border: none; box-shadow: none; padding: 12px; max-width: 100%; }
        }
    </style>
</head>
<body>
    <div class="no-print-bar">
        <div>
            <strong>SeeFixit Dispatch Center</strong> &bull; Work Order #${data.workOrderNumber}
        </div>
        <button class="btn-print" onclick="window.print()">🖨️ Print Work Order</button>
    </div>

    <div class="wo-container">
        <!-- Header -->
        <div class="wo-header">
            <div>
                <h1 class="gov-title">Municipal Corporation of Greater Bangalore</h1>
                <p class="dept-subtitle">Division of Civic Infrastructure & Engineering &bull; ${escapeHtml(data.departmentName)}</p>
            </div>
            <div class="wo-meta-block">
                <div class="wo-number">${data.workOrderNumber}</div>
                <div class="wo-date">Dispatched: ${new Date().toLocaleDateString()}</div>
                <span class="priority-badge ${isCritical ? 'badge-critical' : 'badge-standard'}">
                    ${isCritical ? 'CRITICAL DISPATCH' : 'ROUTINE DISPATCH'} &bull; Priority ${data.priorityScore}/100
                </span>
            </div>
        </div>

        <!-- Defect & SLA Info Cards -->
        <div class="info-grid">
            <div class="info-card">
                <div class="info-card-title">Defect & Jurisdiction Details</div>
                <div class="info-row"><span class="info-label">Grievance Title:</span><span class="info-val">${escapeHtml(data.title)}</span></div>
                <div class="info-row"><span class="info-label">Category:</span><span class="info-val">${escapeHtml(data.categoryName)}</span></div>
                <div class="info-row"><span class="info-label">Ward:</span><span class="info-val">${escapeHtml(data.wardNumber)} - ${escapeHtml(data.wardName)}</span></div>
                <div class="info-row"><span class="info-label">Zone:</span><span class="info-val">${escapeHtml(data.zoneName)}</span></div>
                <div class="info-row"><span class="info-label">Assigned Officer:</span><span class="info-val">${escapeHtml(data.assignedOfficer.name)}</span></div>
            </div>

            <div class="info-card">
                <div class="info-card-title">SLA Compliance & Location</div>
                <div class="info-row"><span class="info-label">Created At:</span><span class="info-val">${new Date(data.createdAt).toLocaleString()}</span></div>
                <div class="info-row"><span class="info-label">Standard SLA:</span><span class="info-val">${data.slaHours} Hours</span></div>
                <div class="info-row"><span class="info-label">Deadline:</span><span class="info-val">${new Date(data.slaDeadline).toLocaleString()}</span></div>
                <div class="info-row"><span class="info-label">SLA Status:</span><span class="info-val">${data.slaState} (${data.hoursRemaining > 0 ? data.hoursRemaining + 'h left' : Math.abs(data.hoursRemaining) + 'h breached'})</span></div>
                <div class="info-row"><span class="info-label">Coordinates:</span><span class="info-val">${data.coordinates.latitude.toFixed(6)}, ${data.coordinates.longitude.toFixed(6)}</span></div>
            </div>
        </div>

        <!-- Safety Hazard Advisory -->
        ${data.aiAssessment?.hazardDetected ? `
            <div class="hazard-box">
                <div class="hazard-title">⚠️ CRITICAL SAFETY RISK: ${escapeHtml(data.aiAssessment.hazardType || 'Hazardous Infrastructure Defect')}</div>
                <div>${escapeHtml(data.aiAssessment.suggestedAction || 'Immediate safety protocols required.')}</div>
            </div>
        ` : ''}

        <!-- Citizen Ground Corroboration -->
        <div class="section-title">Citizen Ground Observations (${data.citizenReports.length} reports, ${data.upvoteCount} endorsements)</div>
        ${reportsList}

        <!-- On-Site Field Remediation Checklist -->
        <div class="section-title">On-Site Field Verification & Remediation Checklist</div>
        <table class="checklist-table">
            <thead>
                <tr>
                    <th class="checkbox-cell">Done</th>
                    <th>Standard Operational Step</th>
                    <th>Field Verification Remarks</th>
                </tr>
            </thead>
            <tbody>
                <tr>
                    <td class="checkbox-cell"><span class="checkbox-square"></span></td>
                    <td><strong>Physical Site Inspection:</strong> Crew arrived on-site and verified physical defect coordinates against GPS.</td>
                    <td></td>
                </tr>
                <tr>
                    <td class="checkbox-cell"><span class="checkbox-square"></span></td>
                    <td><strong>Public Safety Measures:</strong> Barricades, cones, or warning tape erected around work zone.</td>
                    <td></td>
                </tr>
                <tr>
                    <td class="checkbox-cell"><span class="checkbox-square"></span></td>
                    <td><strong>Before Remediation Photo:</strong> High-resolution photograph captured showing defect prior to intervention.</td>
                    <td></td>
                </tr>
                <tr>
                    <td class="checkbox-cell"><span class="checkbox-square"></span></td>
                    <td><strong>Remediation Materials Executed:</strong> Approved materials utilized conforming to municipal engineering specifications.</td>
                    <td></td>
                </tr>
                <tr>
                    <td class="checkbox-cell"><span class="checkbox-square"></span></td>
                    <td><strong>Post-Remediation Evidence Uploaded:</strong> Clean completion photo submitted to SeeFixit verification portal.</td>
                    <td></td>
                </tr>
            </tbody>
        </table>

        <!-- Approvals & Signatures -->
        <div class="signatures-grid">
            <div>
                <div style="height: 48px;"></div>
                <div class="sig-block">
                    <div class="sig-title">Field Crew Lead / Contractor Sign-Off</div>
                    <div>Name: ______________________ &bull; ID: ___________ &bull; Date: ________</div>
                </div>
            </div>
            <div>
                <div style="height: 48px;"></div>
                <div class="sig-block">
                    <div class="sig-title">Assistant Executive Engineer (AEE) Approval</div>
                    <div>Signature &amp; Official Municipal Stamp &bull; Date: ________</div>
                </div>
            </div>
        </div>

        <div class="wo-footer">
            Generated by SeeFixit Municipal Operations Core &bull; Document ${data.workOrderNumber} &bull; Verification Portal: /track/${data.issueId}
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

module.exports = {
    generateWorkOrderData,
    renderWorkOrderHtml
};
