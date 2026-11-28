const pool = require("../db/database");
const AppError = require("../utils/AppError");
const logger = require("../utils/logger");

const VALID_SEVERITIES = ["INFO", "WARNING", "EMERGENCY"];

/**
 * Creates and broadcasts a municipal public advisory or emergency bulletin.
 */
async function createAdvisory({
    title,
    message,
    severity = "INFO",
    wardId = null,
    category = "GENERAL",
    expiresAt = null,
    createdBy
}) {
    if (!title || title.trim().length < 5) {
        throw new AppError("Advisory title must be at least 5 characters long", 400);
    }
    if (!message || message.trim().length < 10) {
        throw new AppError("Advisory message must be at least 10 characters long", 400);
    }
    const cleanSeverity = String(severity).toUpperCase();
    if (!VALID_SEVERITIES.includes(cleanSeverity)) {
        throw new AppError(`Invalid severity. Allowed: ${VALID_SEVERITIES.join(", ")}`, 400);
    }
    if (!createdBy) {
        throw new AppError("Author user ID is required", 400);
    }

    const client = await pool.connect();
    try {
        await client.query("BEGIN");

        const insertQuery = `
            INSERT INTO municipal_advisories (
                title, message, severity, ward_id, category,
                expires_at, created_by, is_active
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, TRUE)
            RETURNING *;
        `;

        const res = await client.query(insertQuery, [
            title.trim(),
            message.trim(),
            cleanSeverity,
            wardId ? Number(wardId) : null,
            category ? category.toUpperCase() : "GENERAL",
            expiresAt ? new Date(expiresAt) : null,
            Number(createdBy)
        ]);

        const advisory = res.rows[0];

        // Record compliance audit log
        await client.query(`
            INSERT INTO audit_logs (entity_type, entity_id, action, performed_by, details)
            VALUES ('MUNICIPAL_ADVISORY', $1, 'ADVISORY_PUBLISHED', $2, $3);
        `, [
            advisory.id,
            Number(createdBy),
            JSON.stringify({
                title: advisory.title,
                severity: advisory.severity,
                wardId: advisory.ward_id,
                category: advisory.category
            })
        ]);

        await client.query("COMMIT");
        logger.info(`[Municipal Advisory] Broadcasted advisory #${advisory.id} [${cleanSeverity}]: ${title}`);
        return advisory;
    } catch (err) {
        try { await client.query("ROLLBACK"); } catch {}
        throw err;
    } finally {
        client.release();
    }
}

/**
 * Retrieves currently active public advisories for citizen portals and interactive maps.
 * Broadcasts can be city-wide (ward_id IS NULL) or scoped to a specific ward.
 */
async function getActiveAdvisories({ wardId = null, category = null } = {}) {
    let query = `
        SELECT
            ma.id,
            ma.title,
            ma.message,
            ma.severity,
            ma.ward_id,
            ma.category,
            ma.starts_at,
            ma.expires_at,
            ma.created_at,
            mw.ward_number,
            mw.name AS ward_name,
            mw.zone_name,
            u.name AS created_by_name
        FROM municipal_advisories ma
        LEFT JOIN municipal_wards mw ON ma.ward_id = mw.id
        LEFT JOIN users u ON ma.created_by = u.id
        WHERE ma.is_active = TRUE
          AND (ma.expires_at IS NULL OR ma.expires_at > NOW())
    `;
    const params = [];

    if (wardId) {
        params.push(Number(wardId));
        query += ` AND (ma.ward_id IS NULL OR ma.ward_id = $${params.length})`;
    }
    if (category) {
        params.push(String(category).toUpperCase());
        query += ` AND ma.category = $${params.length}`;
    }

    query += `
        ORDER BY
            CASE ma.severity
                WHEN 'EMERGENCY' THEN 1
                WHEN 'WARNING' THEN 2
                ELSE 3
            END ASC,
            ma.created_at DESC
        LIMIT 20;
    `;

    const res = await pool.query(query, params);
    return res.rows;
}

/**
 * Deactivates an existing advisory bulletin.
 */
async function deactivateAdvisory(advisoryId, userId) {
    const checkRes = await pool.query("SELECT id, title, is_active FROM municipal_advisories WHERE id = $1;", [advisoryId]);
    if (checkRes.rows.length === 0) {
        throw new AppError("Advisory not found", 404);
    }

    const client = await pool.connect();
    try {
        await client.query("BEGIN");

        await client.query(`
            UPDATE municipal_advisories
            SET is_active = FALSE
            WHERE id = $1;
        `, [advisoryId]);

        await client.query(`
            INSERT INTO audit_logs (entity_type, entity_id, action, performed_by, details)
            VALUES ('MUNICIPAL_ADVISORY', $1, 'ADVISORY_DEACTIVATED', $2, $3);
        `, [
            advisoryId,
            userId,
            JSON.stringify({ deactivatedAt: new Date().toISOString() })
        ]);

        await client.query("COMMIT");
        logger.info(`[Municipal Advisory] Deactivated advisory #${advisoryId}`);
        return { success: true, message: `Advisory #${advisoryId} deactivated successfully.` };
    } catch (err) {
        try { await client.query("ROLLBACK"); } catch {}
        throw err;
    } finally {
        client.release();
    }
}

/**
 * Retrieves full advisory archive for municipal administrator management.
 */
async function getAllAdvisories({ limit = 50, offset = 0 } = {}) {
    const query = `
        SELECT
            ma.id,
            ma.title,
            ma.message,
            ma.severity,
            ma.ward_id,
            ma.category,
            ma.is_active,
            ma.starts_at,
            ma.expires_at,
            ma.created_at,
            mw.ward_number,
            mw.name AS ward_name,
            mw.zone_name,
            u.name AS created_by_name
        FROM municipal_advisories ma
        LEFT JOIN municipal_wards mw ON ma.ward_id = mw.id
        LEFT JOIN users u ON ma.created_by = u.id
        ORDER BY ma.created_at DESC
        LIMIT $1 OFFSET $2;
    `;
    const res = await pool.query(query, [Number(limit), Number(offset)]);
    return res.rows;
}

module.exports = {
    createAdvisory,
    getActiveAdvisories,
    deactivateAdvisory,
    getAllAdvisories
};
