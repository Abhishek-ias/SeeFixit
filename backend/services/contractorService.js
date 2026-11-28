const pool = require("../db/database");
const AppError = require("../utils/AppError");
const logger = require("../utils/logger");

/**
 * Retrieves all registered municipal contractors with optional filtering.
 */
async function getAllContractors({ departmentId = null, tier = null, isActive = true } = {}) {
    let query = `
        SELECT
            c.id,
            c.name,
            c.agency_code,
            c.department_id,
            d.name AS department_name,
            c.tier,
            c.contact_person,
            c.contact_phone,
            c.contact_email,
            c.max_active_capacity,
            c.is_active,
            c.created_at,
            COUNT(CASE WHEN ci.status IN ('OPEN', 'IN_PROGRESS', 'ON_HOLD', 'REOPENED') THEN 1 END)::int AS active_work_orders
        FROM contractors c
        LEFT JOIN departments d ON c.department_id = d.id
        LEFT JOIN civic_issues ci ON c.id = ci.contractor_id
        WHERE 1=1
    `;
    const params = [];

    if (isActive !== null && isActive !== undefined) {
        params.push(Boolean(isActive));
        query += ` AND c.is_active = $${params.length}`;
    }

    if (departmentId) {
        params.push(Number(departmentId));
        query += ` AND c.department_id = $${params.length}`;
    }

    if (tier) {
        params.push(tier);
        query += ` AND c.tier = $${params.length}`;
    }

    query += `
        GROUP BY c.id, d.name
        ORDER BY c.tier ASC, c.name ASC;
    `;

    const res = await pool.query(query, params);
    return res.rows;
}

/**
 * Retrieves a single contractor by ID.
 */
async function getContractorById(id) {
    const res = await pool.query(`
        SELECT
            c.id,
            c.name,
            c.agency_code,
            c.department_id,
            d.name AS department_name,
            c.tier,
            c.contact_person,
            c.contact_phone,
            c.contact_email,
            c.max_active_capacity,
            c.is_active,
            c.created_at
        FROM contractors c
        LEFT JOIN departments d ON c.department_id = d.id
        WHERE c.id = $1;
    `, [id]);

    if (res.rows.length === 0) {
        throw new AppError("Contractor not found", 404);
    }
    return res.rows[0];
}

/**
 * Registers a new municipal contractor or internal agency.
 */
async function createContractor({
    name,
    agencyCode,
    departmentId,
    tier = "TIER_1_PRIME",
    contactPerson = null,
    contactPhone = null,
    contactEmail = null,
    maxActiveCapacity = 15
}) {
    if (!name || name.trim().length < 3) {
        throw new AppError("Contractor name must be at least 3 characters", 400);
    }
    if (!agencyCode || agencyCode.trim().length < 2) {
        throw new AppError("Agency code is required", 400);
    }

    const sanitizedCode = agencyCode.trim().toUpperCase();

    const existing = await pool.query("SELECT id FROM contractors WHERE agency_code = $1;", [sanitizedCode]);
    if (existing.rows.length > 0) {
        throw new AppError(`A contractor with agency code '${sanitizedCode}' already exists`, 409);
    }

    const res = await pool.query(`
        INSERT INTO contractors (
            name, agency_code, department_id, tier, contact_person, contact_phone, contact_email, max_active_capacity
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        RETURNING *;
    `, [
        name.trim(),
        sanitizedCode,
        departmentId ? Number(departmentId) : null,
        tier,
        contactPerson ? contactPerson.trim() : null,
        contactPhone ? contactPhone.trim() : null,
        contactEmail ? contactEmail.trim() : null,
        Number(maxActiveCapacity) || 15
    ]);

    return res.rows[0];
}

/**
 * Assigns an infrastructure grievance to a contractor or internal field crew.
 * Automatically posts official commentary and logs regulatory audit trail.
 */
async function assignCrewToIssue(issueId, {
    contractorId = null,
    crewName = null,
    remediationNotes = null,
    estimatedCost = null,
    performedByUserId
}) {
    const issueRes = await pool.query(
        "SELECT id, title, department_id, status FROM civic_issues WHERE id = $1;",
        [issueId]
    );
    if (issueRes.rows.length === 0) {
        throw new AppError("Civic issue not found", 404);
    }
    const issue = issueRes.rows[0];

    let contractor = null;
    if (contractorId) {
        contractor = await getContractorById(contractorId);
    }

    const resolvedCrewName = crewName ? crewName.trim() : (contractor ? contractor.name : "Field Maintenance Squad");

    const updateRes = await pool.query(`
        UPDATE civic_issues
        SET contractor_id = $1,
            assigned_crew_name = $2,
            remediation_notes = $3,
            remediation_cost = $4
        WHERE id = $5
        RETURNING id, title, status, contractor_id, assigned_crew_name, remediation_notes, remediation_cost;
    `, [
        contractorId ? Number(contractorId) : null,
        resolvedCrewName,
        remediationNotes ? remediationNotes.trim() : null,
        estimatedCost !== null && estimatedCost !== undefined ? Number(estimatedCost) : null,
        issueId
    ]);

    const updatedIssue = updateRes.rows[0];

    // Official field dispatch comment
    const officialNote = `👷 [FIELD REMEDIATION DISPATCH] Assigned to ${resolvedCrewName}${contractor ? ` (${contractor.agency_code})` : ""}. Directive: ${remediationNotes ? remediationNotes.trim() : "Standard field remediation dispatched."}`;

    await pool.query(`
        INSERT INTO issue_comments (civic_issue_id, user_id, comment, is_official_response)
        VALUES ($1, $2, $3, TRUE);
    `, [issueId, performedByUserId, officialNote]);

    // Audit log
    await pool.query(`
        INSERT INTO audit_logs (entity_type, entity_id, action, performed_by, details)
        VALUES ('CIVIC_ISSUE', $1, 'CREW_ASSIGNED', $2, $3);
    `, [
        issueId,
        performedByUserId,
        JSON.stringify({
            contractorId,
            contractorName: contractor ? contractor.name : null,
            crewName: resolvedCrewName,
            remediationNotes,
            estimatedCost
        })
    ]);

    logger.info(`[Field Dispatch] Issue #${issueId} assigned to ${resolvedCrewName}`);

    return {
        issue: updatedIssue,
        contractor,
        assignedCrewName: resolvedCrewName,
        remediationNotes,
        officialNote
    };
}

/**
 * Computes Contractor Performance & Quality Index (CPQI) Scorecard.
 * Evaluates First-Time-Fix Rate (FTFR), dispute rework rate, CSAT, SLA adherence, and invoice audit holds.
 */
async function getContractorScorecard({ departmentId = null } = {}) {
    let whereClause = "WHERE c.is_active = TRUE";
    const params = [];

    if (departmentId) {
        params.push(Number(departmentId));
        whereClause += ` AND c.department_id = $${params.length}`;
    }

    const query = `
        SELECT
            c.id,
            c.name,
            c.agency_code,
            c.tier,
            c.department_id,
            d.name AS department_name,
            c.contact_person,
            c.contact_phone,
            c.max_active_capacity,
            COUNT(ci.id)::int AS total_assigned,
            COUNT(CASE WHEN ci.status IN ('OPEN', 'IN_PROGRESS', 'ON_HOLD', 'REOPENED') THEN 1 END)::int AS active_work_orders,
            COUNT(CASE WHEN ci.status = 'RESOLVED' THEN 1 END)::int AS completed_work_orders,
            COUNT(CASE WHEN ci.is_disputed = TRUE OR ci.status = 'REOPENED' THEN 1 END)::int AS disputed_count,
            COUNT(CASE WHEN ci.is_escalated = TRUE THEN 1 END)::int AS escalated_count,
            COALESCE(ROUND(AVG(rf.rating)::numeric, 1), 0.0) AS avg_citizen_rating,
            COALESCE(SUM(ci.remediation_cost), 0)::numeric(12,2) AS total_remediation_cost
        FROM contractors c
        LEFT JOIN departments d ON c.department_id = d.id
        LEFT JOIN civic_issues ci ON c.id = ci.contractor_id
        LEFT JOIN resolution_feedback rf ON ci.id = rf.civic_issue_id
        ${whereClause}
        GROUP BY c.id, d.name
        ORDER BY c.tier ASC, total_assigned DESC;
    `;

    const res = await pool.query(query, params);

    let totalActiveAcrossFleet = 0;
    let totalCompletedAcrossFleet = 0;
    let totalDisputedAcrossFleet = 0;
    let totalHolds = 0;

    const contractors = res.rows.map((row) => {
        const completed = Number(row.completed_work_orders);
        const disputed = Number(row.disputed_count);
        const active = Number(row.active_work_orders);
        const maxCapacity = Number(row.max_active_capacity) || 15;
        const avgRating = Number(row.avg_citizen_rating);

        totalActiveAcrossFleet += active;
        totalCompletedAcrossFleet += completed;
        totalDisputedAcrossFleet += disputed;

        // Rework rate (% of completed jobs disputed by citizens)
        const reworkRate = completed > 0
            ? Math.round((disputed / completed) * 100)
            : (disputed > 0 ? 100 : 0);

        // First-Time-Fix Rate (FTFR)
        const firstTimeFixRate = Math.max(0, 100 - reworkRate);

        // Capacity utilization
        const capacityUtilization = Math.round((active / maxCapacity) * 100);

        // Performance Grading
        let performanceGrade = "B";
        if (completed >= 3 && firstTimeFixRate >= 95 && avgRating >= 4.2) {
            performanceGrade = "A+";
        } else if (completed >= 2 && firstTimeFixRate >= 85 && (avgRating >= 3.8 || avgRating === 0)) {
            performanceGrade = "A";
        } else if (reworkRate >= 25 || firstTimeFixRate < 50 || row.tier === "PROBATIONARY") {
            performanceGrade = "D (PROBATION)";
        } else if (firstTimeFixRate < 70) {
            performanceGrade = "C";
        }

        // Invoice Audit Hold Policy:
        // Hold invoices if contractor has > 15% rework rate or >= 2 active disputes
        const auditHold = reworkRate > 15 || disputed >= 2;
        const auditStatus = auditHold ? "AUDIT_HOLD_EXCESSIVE_REWORK" : "CLEARED_FOR_PAYMENT";

        if (auditHold) totalHolds += 1;

        return {
            id: row.id,
            name: row.name,
            agencyCode: row.agency_code,
            tier: row.tier,
            department: {
                id: row.department_id,
                name: row.department_name
            },
            contact: {
                person: row.contact_person,
                phone: row.contact_phone
            },
            metrics: {
                totalAssigned: Number(row.total_assigned),
                activeWorkOrders: active,
                completedWorkOrders: completed,
                disputedCount: disputed,
                escalatedCount: Number(row.escalated_count),
                reworkRate,
                firstTimeFixRate,
                avgCitizenRating: avgRating > 0 ? avgRating : null,
                capacityUtilization,
                maxCapacity,
                totalRemediationCost: Number(row.total_remediation_cost)
            },
            performanceGrade,
            auditStatus
        };
    });

    const fleetReworkRate = totalCompletedAcrossFleet > 0
        ? Math.round((totalDisputedAcrossFleet / totalCompletedAcrossFleet) * 100)
        : 0;

    return {
        fleetOverview: {
            totalContractors: contractors.length,
            totalActiveWorkOrders: totalActiveAcrossFleet,
            totalCompletedWorkOrders: totalCompletedAcrossFleet,
            fleetFirstTimeFixRate: Math.max(0, 100 - fleetReworkRate),
            contractorsOnAuditHold: totalHolds,
            generatedAt: new Date().toISOString()
        },
        contractors
    };
}

module.exports = {
    getAllContractors,
    getContractorById,
    createContractor,
    assignCrewToIssue,
    getContractorScorecard
};
