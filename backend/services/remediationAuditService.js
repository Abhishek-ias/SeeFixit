const pool = require("../db/database");
const AppError = require("../utils/AppError");
const logger = require("../utils/logger");

/**
 * Retrieves the comprehensive Before-and-After remediation visual audit comparison for a civic issue.
 * Aggregates citizen submission evidence, crew resolution evidence, dispute proof, and verification audit stamps.
 */
async function getRemediationAuditComparison(issueId) {
    const issueRes = await pool.query(`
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
            ci.is_disputed,
            ci.disputed_at,
            ci.dispute_reason,
            ci.dispute_evidence_url,
            ci.assigned_crew_name,
            ci.remediation_notes,
            ci.remediation_cost,
            ci.before_after_verified,
            ci.verified_at,
            d.name AS department_name,
            mw.ward_number,
            mw.name AS ward_name,
            mw.zone_name,
            cont.name AS contractor_name,
            cont.agency_code AS contractor_agency_code,
            u.name AS verified_by_name
        FROM civic_issues ci
        JOIN departments d ON ci.department_id = d.id
        LEFT JOIN municipal_wards mw ON ci.ward_id = mw.id
        LEFT JOIN contractors cont ON ci.contractor_id = cont.id
        LEFT JOIN users u ON ci.verified_by_user_id = u.id
        WHERE ci.id = $1;
    `, [issueId]);

    if (issueRes.rows.length === 0) {
        throw new AppError("Civic issue not found", 404);
    }
    const issue = issueRes.rows[0];

    // Fetch original citizen submission reports ("Before" evidence)
    const reportsRes = await pool.query(`
        SELECT
            r.id,
            r.image,
            r.description,
            r.created_at,
            ra.object_key,
            ra.original_filename
        FROM reports r
        LEFT JOIN report_attachments ra ON r.id = ra.report_id
        WHERE r.civic_issue_id = $1
        ORDER BY r.created_at ASC;
    `, [issueId]);

    // Fetch official resolution and dispute evidence ("After" and "Dispute" evidence)
    const evidenceRes = await pool.query(`
        SELECT
            ie.id,
            ie.image,
            ie.description,
            COALESCE(ie.evidence_type, 'RESOLUTION_PROOF') AS evidence_type,
            ie.created_at,
            u.name AS uploaded_by_name,
            u.role AS uploaded_by_role
        FROM issue_evidence ie
        LEFT JOIN users u ON ie.uploaded_by = u.id
        WHERE ie.civic_issue_id = $1
        ORDER BY ie.created_at ASC;
    `, [issueId]);

    // Construct Before Photos list
    const beforePhotos = [];
    for (const r of reportsRes.rows) {
        if (r.image) {
            beforePhotos.push({
                source: "CITIZEN_REPORT",
                reportId: r.id,
                imageUrl: r.image,
                description: r.description,
                timestamp: r.created_at
            });
        }
    }

    // Segregate After Photos and Dispute Photos
    const afterPhotos = [];
    const disputePhotos = [];

    for (const ev of evidenceRes.rows) {
        if (ev.evidence_type === "REOPEN_DISPUTE_PROOF") {
            disputePhotos.push({
                evidenceId: ev.id,
                imageUrl: ev.image,
                description: ev.description,
                uploadedBy: ev.uploaded_by_name,
                timestamp: ev.created_at
            });
        } else {
            afterPhotos.push({
                evidenceId: ev.id,
                imageUrl: ev.image,
                description: ev.description,
                uploadedBy: ev.uploaded_by_name,
                role: ev.uploaded_by_role,
                timestamp: ev.created_at
            });
        }
    }

    // If dispute_evidence_url is present on civic_issues and not already in disputePhotos
    if (issue.dispute_evidence_url && !disputePhotos.some((p) => p.imageUrl === issue.dispute_evidence_url)) {
        disputePhotos.unshift({
            evidenceId: null,
            imageUrl: issue.dispute_evidence_url,
            description: issue.dispute_reason || "Citizen dispute photographic proof",
            uploadedBy: "Citizen Appellant",
            timestamp: issue.disputed_at
        });
    }

    // Calculate Turnaround Time (TAT) in hours
    let turnaroundHours = null;
    if (issue.created_at && issue.resolved_at) {
        const diffMs = new Date(issue.resolved_at) - new Date(issue.created_at);
        turnaroundHours = Math.max(0, Math.round((diffMs / (1000 * 60 * 60)) * 10) / 10);
    }

    // Compute Remediation Integrity Verdict
    let auditVerdict = "IN_PROGRESS";
    let verdictLabel = "Remediation In Progress";

    if (issue.before_after_verified) {
        auditVerdict = "VERIFIED_BY_INSPECTOR";
        verdictLabel = "Remediation Formally Verified & Approved";
    } else if (issue.is_disputed) {
        auditVerdict = "UNDER_DISPUTE_AUDIT";
        verdictLabel = "Resolution Disputed by Citizen";
    } else if (issue.status === "REOPENED") {
        auditVerdict = "REOPENED_SECOND_PASS";
        verdictLabel = "Reopened for Second-Pass Remediation";
    } else if (issue.status === "RESOLVED") {
        if (afterPhotos.length > 0) {
            auditVerdict = "RESOLVED_PENDING_INSPECTION";
            verdictLabel = "Resolved with Evidence (Pending Inspection)";
        } else {
            auditVerdict = "UNVERIFIED_RESOLUTION";
            verdictLabel = "Resolved without Photographic Evidence";
        }
    }

    return {
        issue: {
            id: issue.id,
            title: issue.title,
            category: issue.category,
            status: issue.status,
            priorityScore: issue.priority_score,
            coordinates: {
                latitude: Number(issue.latitude),
                longitude: Number(issue.longitude)
            },
            department: issue.department_name,
            ward: issue.ward_number ? `${issue.ward_number}: ${issue.ward_name} (${issue.zone_name})` : "General Jurisdiction",
            createdAt: issue.created_at,
            resolvedAt: issue.resolved_at,
            turnaroundHours
        },
        fieldExecution: {
            contractor: issue.contractor_name ? `${issue.contractor_name} (${issue.contractor_agency_code})` : "Internal Municipal Squad",
            assignedCrew: issue.assigned_crew_name,
            remediationNotes: issue.remediation_notes,
            remediationCost: issue.remediation_cost ? Number(issue.remediation_cost) : null
        },
        auditTimeline: {
            auditVerdict,
            verdictLabel,
            beforePhotos,
            afterPhotos,
            disputePhotos,
            isDisputed: Boolean(issue.is_disputed),
            disputedAt: issue.disputed_at,
            disputeReason: issue.dispute_reason,
            beforeAfterVerified: Boolean(issue.before_after_verified),
            verifiedBy: issue.verified_by_name,
            verifiedAt: issue.verified_at
        }
    };
}

/**
 * Senior Inspector / Municipal Engineer sign-off on Before-and-After remediation evidence.
 */
async function verifyRemediationEvidence(issueId, { verifiedByUserId, approved = true, auditNotes = null }) {
    const issueRes = await pool.query("SELECT id, title, status FROM civic_issues WHERE id = $1;", [issueId]);
    if (issueRes.rows.length === 0) {
        throw new AppError("Civic issue not found", 404);
    }
    const issue = issueRes.rows[0];

    const isApproved = Boolean(approved);
    const sanitizedNotes = auditNotes ? auditNotes.trim() : (isApproved ? "Before-and-after photographic evidence compliant with engineering specifications." : "Remediation evidence insufficient or defect persists.");

    if (isApproved) {
        await pool.query(`
            UPDATE civic_issues
            SET before_after_verified = TRUE,
                verified_by_user_id = $1,
                verified_at = CURRENT_TIMESTAMP
            WHERE id = $2;
        `, [verifiedByUserId, issueId]);

        const officialComment = `🔍 [INSPECTOR SIGN-OFF: APPROVED] Before-and-after photographic evidence formally inspected and approved. Inspection Note: ${sanitizedNotes}`;

        await pool.query(`
            INSERT INTO issue_comments (civic_issue_id, user_id, comment, is_official_response)
            VALUES ($1, $2, $3, TRUE);
        `, [issueId, verifiedByUserId, officialComment]);

        await pool.query(`
            INSERT INTO audit_logs (entity_type, entity_id, action, performed_by, details)
            VALUES ('CIVIC_ISSUE', $1, 'REMEDIATION_EVIDENCE_VERIFIED', $2, $3);
        `, [issueId, verifiedByUserId, JSON.stringify({ approved: true, notes: sanitizedNotes })]);

        logger.info(`[Remediation Audit] Issue #${issueId} evidence formally approved by user #${verifiedByUserId}`);
    } else {
        await pool.query(`
            UPDATE civic_issues
            SET before_after_verified = FALSE,
                verified_by_user_id = $1,
                verified_at = CURRENT_TIMESTAMP
            WHERE id = $2;
        `, [verifiedByUserId, issueId]);

        const officialComment = `⚠️ [INSPECTOR SIGN-OFF: REJECTED] Before-and-after photographic evidence failed inspection. Inspection Note: ${sanitizedNotes}`;

        await pool.query(`
            INSERT INTO issue_comments (civic_issue_id, user_id, comment, is_official_response)
            VALUES ($1, $2, $3, TRUE);
        `, [issueId, verifiedByUserId, officialComment]);

        await pool.query(`
            INSERT INTO audit_logs (entity_type, entity_id, action, performed_by, details)
            VALUES ('CIVIC_ISSUE', $1, 'REMEDIATION_EVIDENCE_REJECTED', $2, $3);
        `, [issueId, verifiedByUserId, JSON.stringify({ approved: false, notes: sanitizedNotes })]);

        logger.warn(`[Remediation Audit] Issue #${issueId} evidence rejected by inspector #${verifiedByUserId}`);
    }

    return {
        issueId,
        approved: isApproved,
        verifiedByUserId,
        auditNotes: sanitizedNotes,
        verifiedAt: new Date().toISOString()
    };
}

module.exports = {
    getRemediationAuditComparison,
    verifyRemediationEvidence
};
