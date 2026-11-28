const pool = require("../db/database");
const { haversineDistance } = require("../utils/gis");
const AppError = require("../utils/AppError");
const logger = require("../utils/logger");

/**
 * Generates an automated inter-agency engineering directive
 * based on the combination of collaborating/conflicting departments.
 */
function getCrossAgencyDirective(categories, departments) {
    const catSet = new Set(categories);

    if (catSet.has("ROAD") && catSet.has("WATER")) {
        return "Chronic Roadway & Subsurface Water Conflict: Subsurface water pipe leakage is destabilizing the road subgrade and washing away asphalt ballast. Joint DPW & Water Board intervention required: pipe rehabilitation must precede road resurfacing.";
    }

    if (catSet.has("ROAD") && catSet.has("LIGHTING")) {
        return "Corridor Safety & Visibility Hazard: Structural road hazard co-located within poor street illumination zone. High risk of nocturnal vehicular accidents. Synchronized pothole repair and luminaire replacement required.";
    }

    if (catSet.has("SANITATION") && catSet.has("WATER")) {
        return "Drainage Obstruction & Public Health Hazard: Uncollected municipal waste is choking storm runoff conduits and drainage lines. Coordinated waste clearance and drainage desilting required to avert monsoon inundation.";
    }

    if (catSet.has("ROAD") && catSet.has("SANITATION")) {
        return "Right-of-Way Obstruction: Overflowing waste dumping encroaching on roadway shoulders and pedestrian walkways. Coordinated dumper deployment and asphalt shoulder clearance required.";
    }

    const deptNames = departments.map((d) => d.name).join(" and ");
    return `Multi-Departmental Operational Conflict: Co-located infrastructure defects require coordinated field inspection between ${deptNames}.`;
}

/**
 * Detects geographic defect clusters where two or more distinct municipal departments intersect.
 */
async function detectCrossAgencyClusters({
    radiusMeters = 180,
    minDistinctDepartments = 2,
    days = 90
} = {}) {
    const conditions = [
        "ci.latitude IS NOT NULL",
        "ci.longitude IS NOT NULL",
        "ci.latitude != 0",
        "ci.longitude != 0",
        "ci.status != 'REJECTED'",
        "ci.status != 'RESOLVED'"
    ];
    const values = [];

    if (days && Number(days) > 0) {
        values.push(Number(days));
        conditions.push(`ci.created_at >= NOW() - ($${values.length} || ' days')::INTERVAL`);
    }

    const query = `
        SELECT 
            ci.id,
            ci.title,
            ci.category,
            ci.status,
            ci.priority_score,
            ci.latitude,
            ci.longitude,
            ci.created_at,
            ci.department_id,
            d.name AS department_name,
            c.icon AS category_icon,
            w.ward_number,
            w.name AS ward_name
        FROM civic_issues ci
        JOIN departments d ON ci.department_id = d.id
        LEFT JOIN categories c ON ci.category = c.code
        LEFT JOIN municipal_wards w ON ci.ward_id = w.id
        WHERE ${conditions.join(" AND ")}
        ORDER BY ci.priority_score DESC, ci.created_at DESC;
    `;

    const res = await pool.query(query, values);
    const issues = res.rows;
    if (issues.length < 2) return [];

    const n = issues.length;
    const visited = new Array(n).fill(false);
    const rawClusters = [];

    for (let i = 0; i < n; i++) {
        if (visited[i]) continue;

        const currentCluster = [issues[i]];
        visited[i] = true;
        const queue = [issues[i]];

        while (queue.length > 0) {
            const current = queue.shift();

            for (let j = 0; j < n; j++) {
                if (visited[j]) continue;

                const dist = haversineDistance(
                    Number(current.latitude),
                    Number(current.longitude),
                    Number(issues[j].latitude),
                    Number(issues[j].longitude)
                );

                if (dist <= radiusMeters) {
                    visited[j] = true;
                    currentCluster.push(issues[j]);
                    queue.push(issues[j]);
                }
            }
        }

        // Check if cluster spans 2+ distinct departments
        const distinctDeptIds = new Set(currentCluster.map((item) => item.department_id));
        if (distinctDeptIds.size >= minDistinctDepartments) {
            rawClusters.push(currentCluster);
        }
    }

    return rawClusters.map((group, idx) => {
        let sumLat = 0;
        let sumLng = 0;
        let maxPriority = 0;
        const deptMap = new Map();
        const categorySet = new Set();

        for (const item of group) {
            const lat = Number(item.latitude);
            const lng = Number(item.longitude);
            sumLat += lat;
            sumLng += lng;
            if (item.priority_score > maxPriority) maxPriority = item.priority_score;

            categorySet.add(item.category);
            deptMap.set(item.department_id, {
                id: item.department_id,
                name: item.department_name
            });
        }

        const centerLat = Number((sumLat / group.length).toFixed(6));
        const centerLng = Number((sumLng / group.length).toFixed(6));

        let maxDist = 0;
        for (const item of group) {
            const d = haversineDistance(centerLat, centerLng, Number(item.latitude), Number(item.longitude));
            if (d > maxDist) maxDist = d;
        }

        const categories = Array.from(categorySet);
        const departments = Array.from(deptMap.values());
        const jointPriorityScore = Math.min(100, maxPriority + 15); // +15 inter-agency urgency multiplier

        return {
            id: `cross-agency-${idx + 1}`,
            center: {
                latitude: centerLat,
                longitude: centerLng
            },
            radiusMeters: Math.round(Math.max(maxDist + 25, 75)),
            totalIssues: group.length,
            departments,
            categories,
            jointPriorityScore,
            actionType: "JOINT_INTERVENTION_REQUIRED",
            directive: getCrossAgencyDirective(categories, departments),
            issues: group.map((g) => ({
                id: g.id,
                title: g.title,
                category: g.category,
                categoryIcon: g.category_icon || "📌",
                departmentId: g.department_id,
                departmentName: g.department_name,
                status: g.status,
                priorityScore: g.priority_score,
                wardNumber: g.ward_number,
                wardName: g.ward_name,
                latitude: Number(g.latitude),
                longitude: Number(g.longitude),
                createdAt: g.created_at
            }))
        };
    }).sort((a, b) => b.jointPriorityScore - a.jointPriorityScore);
}

/**
 * Flags an issue for multi-departmental joint intervention and logs audit record.
 */
async function flagJointIntervention(issueId, { partnerDepartmentId, notes, flaggedByUserId } = {}) {
    const issueRes = await pool.query(
        "SELECT id, title, department_id, status FROM civic_issues WHERE id = $1;",
        [issueId]
    );

    if (issueRes.rows.length === 0) {
        throw new AppError("Civic issue not found", 404);
    }

    const issue = issueRes.rows[0];

    const partnerRes = await pool.query("SELECT id, name FROM departments WHERE id = $1;", [partnerDepartmentId]);
    if (partnerRes.rows.length === 0) {
        throw new AppError("Partner department not found", 400);
    }
    const partnerDept = partnerRes.rows[0];

    // Add official comment to issue trail
    const officialNote = `🚨 [JOINT INTERVENTION REQUESTED] Coordinated multi-agency resolution initiated with ${partnerDept.name}. Remarks: ${notes || "Site inspection and joint remediation required."}`;

    await pool.query(`
        INSERT INTO issue_comments (civic_issue_id, user_id, comment, is_official_response)
        VALUES ($1, $2, $3, TRUE);
    `, [issueId, flaggedByUserId, officialNote]);

    // Record audit log
    await pool.query(`
        INSERT INTO audit_logs (entity_type, entity_id, action, performed_by, details)
        VALUES ('CIVIC_ISSUE', $1, 'FLAGGED_JOINT_INTERVENTION', $2, $3);
    `, [
        issueId,
        flaggedByUserId,
        JSON.stringify({
            primaryDepartmentId: issue.department_id,
            partnerDepartmentId,
            partnerDepartmentName: partnerDept.name,
            notes
        })
    ]);

    logger.info(`[Cross-Agency] Issue #${issueId} flagged for joint intervention with ${partnerDept.name}`);

    return {
        issueId,
        status: issue.status,
        partnerDepartment: partnerDept,
        officialNote,
        flaggedAt: new Date().toISOString()
    };
}

module.exports = {
    detectCrossAgencyClusters,
    flagJointIntervention
};
