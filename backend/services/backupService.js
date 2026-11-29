const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const pool = require("../db/database");
const logger = require("../utils/logger");
const AppError = require("../utils/AppError");

const BACKUP_DIR = path.resolve(__dirname, "../backups");

function getEncryptionKey() {
    const isProd = process.env.NODE_ENV === "production";
    const configured = process.env.BACKUP_ENCRYPTION_KEY?.trim();

    if (isProd) {
        if (!configured || configured.length < 32) {
            throw new AppError("BACKUP_ENCRYPTION_KEY must be configured (>= 32 chars) in production", 500);
        }
        if (process.env.JWT_SECRET && configured === process.env.JWT_SECRET.trim()) {
            throw new AppError("BACKUP_ENCRYPTION_KEY must be distinct from JWT_SECRET in production", 500);
        }
        return crypto.createHash("sha256").update(configured, "utf8").digest();
    }

    if (configured !== undefined && configured.length < 16) {
        throw new AppError("BACKUP_ENCRYPTION_KEY must be at least 16 characters", 400);
    }

    const nonProdKey = configured || "seefixit-nonprod-test-backup-key-32c";
    return crypto.createHash("sha256").update(nonProdKey, "utf8").digest();
}

function getLegacyFallbackKeys() {
    const candidates = [
        process.env.LEGACY_BACKUP_ENCRYPTION_KEY?.trim(),
        process.env.JWT_SECRET?.trim(),
        process.env.NODE_ENV !== "production" ? "seefixit-local-dev-backup-key" : null
    ].filter(Boolean);
    return candidates.map((k) => crypto.createHash("sha256").update(k, "utf8").digest());
}

function encryptSnapshotPayload(plaintext) {
    const key = getEncryptionKey();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
    const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
    const authTag = cipher.getAuthTag();
    return {
        keyVersion: "v2-dedicated",
        algorithm: "aes-256-gcm",
        iv: iv.toString("hex"),
        authTag: authTag.toString("hex"),
        ciphertext: encrypted.toString("base64")
    };
}

function tryDecryptWithKey(envelope, key) {
    const iv = Buffer.from(envelope.iv, "hex");
    const authTag = Buffer.from(envelope.authTag, "hex");
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([
        decipher.update(Buffer.from(envelope.ciphertext, "base64")),
        decipher.final()
    ]);
    return decrypted.toString("utf8");
}

function decryptSnapshotPayload(envelope) {
    const primaryKey = getEncryptionKey();
    try {
        return tryDecryptWithKey(envelope, primaryKey);
    } catch (primaryErr) {
        // Legacy snapshots encrypted before Phase 14 (without keyVersion === 'v2-dedicated')
        if (envelope.keyVersion !== "v2-dedicated") {
            for (const legacyKey of getLegacyFallbackKeys()) {
                try {
                    return tryDecryptWithKey(envelope, legacyKey);
                } catch {
                    // try next legacy key
                }
            }
        }
        throw primaryErr;
    }
}

function ensureBackupDirectory() {
    if (!fs.existsSync(BACKUP_DIR)) {
        fs.mkdirSync(BACKUP_DIR, { recursive: true });
    }
}

/**
 * Creates an AES-256-GCM encrypted, cryptographically hashed backup snapshot of all core municipal tables.
 */
async function createBackupSnapshot({ performedByUserId = null } = {}) {
    ensureBackupDirectory();

    // Query comprehensive municipal datasets in parallel (excluding password_hash)
    const [
        usersRes,
        deptsRes,
        deptMembersRes,
        catsRes,
        wardsRes,
        issuesRes,
        reportsRes,
        evidenceRes,
        aiRes,
        assignmentsRes,
        historyRes,
        commentsRes,
        advisoriesRes,
        feedbackRes,
        auditRes
    ] = await Promise.all([
        pool.query("SELECT id, name, email, role FROM users ORDER BY id ASC;"),
        pool.query("SELECT * FROM departments ORDER BY id ASC;"),
        pool.query("SELECT * FROM department_members ORDER BY id ASC;"),
        pool.query("SELECT * FROM categories ORDER BY code ASC;"),
        pool.query("SELECT * FROM municipal_wards ORDER BY id ASC;"),
        pool.query("SELECT * FROM civic_issues ORDER BY id ASC;"),
        pool.query("SELECT * FROM reports ORDER BY id ASC;"),
        pool.query("SELECT * FROM issue_evidence ORDER BY id ASC;"),
        pool.query("SELECT * FROM ai_assessments ORDER BY id ASC;"),
        pool.query("SELECT * FROM issue_assignments ORDER BY id ASC;"),
        pool.query("SELECT * FROM issue_status_history ORDER BY id ASC;"),
        pool.query("SELECT * FROM issue_comments ORDER BY id ASC;"),
        pool.query("SELECT * FROM municipal_advisories ORDER BY id ASC;"),
        pool.query("SELECT * FROM resolution_feedback ORDER BY id ASC;"),
        pool.query("SELECT * FROM audit_logs ORDER BY id ASC;")
    ]);

    const entityCounts = {
        users: usersRes.rows.length,
        departments: deptsRes.rows.length,
        departmentMembers: deptMembersRes.rows.length,
        categories: catsRes.rows.length,
        wards: wardsRes.rows.length,
        civicIssues: issuesRes.rows.length,
        reports: reportsRes.rows.length,
        issueEvidence: evidenceRes.rows.length,
        aiAssessments: aiRes.rows.length,
        issueAssignments: assignmentsRes.rows.length,
        statusHistory: historyRes.rows.length,
        comments: commentsRes.rows.length,
        advisories: advisoriesRes.rows.length,
        feedback: feedbackRes.rows.length,
        auditLogs: auditRes.rows.length
    };

    const payload = {
        schemaVersion: "v2.0-encrypted",
        platform: "SeeFixit Municipal Operations",
        generatedAt: new Date().toISOString(),
        entityCounts,
        data: {
            users: usersRes.rows,
            departments: deptsRes.rows,
            departmentMembers: deptMembersRes.rows,
            categories: catsRes.rows,
            municipalWards: wardsRes.rows,
            civicIssues: issuesRes.rows,
            reports: reportsRes.rows,
            issueEvidence: evidenceRes.rows,
            aiAssessments: aiRes.rows,
            issueAssignments: assignmentsRes.rows,
            issueStatusHistory: historyRes.rows,
            issueComments: commentsRes.rows,
            advisories: advisoriesRes.rows,
            resolutionFeedback: feedbackRes.rows,
            auditLogs: auditRes.rows
        }
    };

    const serializedData = JSON.stringify(payload);
    const checksumSha256 = crypto.createHash("sha256").update(serializedData, "utf8").digest("hex");
    const encryptedEnvelope = encryptSnapshotPayload(serializedData);

    const now = new Date();
    const timestampStr = now.toISOString().replace(/[-:T]/g, "").slice(0, 14);
    const filename = `seefixit_snapshot_${timestampStr}.json`;
    const filePath = path.join(BACKUP_DIR, filename);

    const fileContent = JSON.stringify({
        schemaVersion: payload.schemaVersion,
        platform: payload.platform,
        generatedAt: payload.generatedAt,
        entityCounts,
        encrypted: true,
        ...encryptedEnvelope,
        checksumSha256
    }, null, 2);

    fs.writeFileSync(filePath, fileContent, "utf8");
    const stat = fs.statSync(filePath);

    logger.info(`[Disaster Recovery] Created snapshot ${filename} (${(stat.size / 1024).toFixed(1)} KB) | SHA-256: ${checksumSha256.slice(0, 16)}...`);

    // Record audit log entry
    let actorId = performedByUserId;
    if (!actorId) {
        const adminRes = await pool.query("SELECT id FROM users WHERE role = 'ADMIN' ORDER BY id ASC LIMIT 1;");
        actorId = adminRes.rows[0]?.id || 1;
    }

    try {
        await pool.query(`
            INSERT INTO audit_logs (entity_type, entity_id, action, performed_by, details)
            VALUES ('DATABASE_BACKUP', 0, 'BACKUP_SNAPSHOT_CREATED', $1, $2);
        `, [
            actorId,
            JSON.stringify({
                filename,
                sizeBytes: stat.size,
                checksumSha256,
                entityCounts
            })
        ]);
    } catch {
        // Non-blocking
    }

    return {
        filename,
        filePath,
        sizeBytes: stat.size,
        sizeKB: Number((stat.size / 1024).toFixed(2)),
        checksumSha256,
        entityCounts,
        generatedAt: payload.generatedAt
    };
}

/**
 * Lists available database backup snapshots with verification metadata.
 */
function listBackupSnapshots() {
    ensureBackupDirectory();
    const files = fs.readdirSync(BACKUP_DIR)
        .filter((f) => f.startsWith("seefixit_snapshot_") && f.endsWith(".json"))
        .sort()
        .reverse();

    return files.map((filename) => {
        const filePath = path.join(BACKUP_DIR, filename);
        const stat = fs.statSync(filePath);
        let parsed = null;
        try {
            parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
        } catch {
            parsed = null;
        }

        return {
            filename,
            sizeBytes: stat.size,
            sizeKB: Number((stat.size / 1024).toFixed(2)),
            createdAt: stat.mtime.toISOString(),
            checksumSha256: parsed?.checksumSha256 || null,
            schemaVersion: parsed?.schemaVersion || "v1.0",
            totalEntities: parsed?.entityCounts
                ? Object.values(parsed.entityCounts).reduce((a, b) => a + b, 0)
                : 0
        };
    });
}

/**
 * Verifies the cryptographic SHA-256 integrity of an existing backup snapshot.
 */
function verifySnapshotIntegrity(filename) {
    ensureBackupDirectory();
    const safeName = path.basename(filename);
    const filePath = path.join(BACKUP_DIR, safeName);

    if (!fs.existsSync(filePath)) {
        throw new AppError("Backup snapshot not found", 404);
    }

    const content = fs.readFileSync(filePath, "utf8");
    let parsed;
    try {
        parsed = JSON.parse(content);
    } catch {
        throw new AppError("Corrupted backup file: invalid JSON", 400);
    }

    const recordedChecksum = parsed.checksumSha256;
    if (!recordedChecksum) {
        throw new AppError("Snapshot lacks cryptographic checksum", 400);
    }

    // Recalculate checksum over decrypted payload (v2 encrypted) or legacy JSON (v1)
    let recalculated;
    let decryptedPayload = null;
    if (parsed.encrypted && parsed.ciphertext) {
        try {
            const plaintext = decryptSnapshotPayload(parsed);
            recalculated = crypto.createHash("sha256").update(plaintext, "utf8").digest("hex");
            decryptedPayload = JSON.parse(plaintext);
        } catch {
            throw new AppError("Backup decryption failed: invalid key or tampered ciphertext", 400);
        }
    } else {
        const { checksumSha256: _, ...originalPayload } = parsed;
        const serializedOriginal = JSON.stringify(originalPayload, null, 2);
        recalculated = crypto.createHash("sha256").update(serializedOriginal, "utf8").digest("hex");
        decryptedPayload = originalPayload;
    }

    const isValid = recordedChecksum === recalculated;

    return {
        filename: safeName,
        isValid,
        encrypted: Boolean(parsed.encrypted),
        recordedChecksum,
        recalculatedChecksum: recalculated,
        verifiedAt: new Date().toISOString(),
        entityCounts: decryptedPayload?.entityCounts || parsed.entityCounts || {}
    };
}

/**
 * Executes a non-destructive restore verification drill:
 * decrypts snapshot, verifies SHA-256 + GCM auth tag, and validates table completeness.
 */
function runRestoreDrill(filename) {
    const startMs = Date.now();
    const integrity = verifySnapshotIntegrity(filename);
    const requiredTables = ["users", "departments", "categories", "municipalWards", "civicIssues", "reports"];
    const filePath = path.join(BACKUP_DIR, path.basename(filename));
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
    const payload = parsed.encrypted
        ? JSON.parse(decryptSnapshotPayload(parsed))
        : parsed;

    const missingTables = requiredTables.filter((t) => !payload?.data || !Array.isArray(payload.data[t]));
    const totalEntities = Object.values(integrity.entityCounts || {}).reduce((a, b) => a + b, 0);

    return {
        filename: integrity.filename,
        isRestorable: integrity.isValid && missingTables.length === 0,
        encrypted: integrity.encrypted,
        checksumVerified: integrity.isValid,
        missingTables,
        totalEntities,
        durationMs: Date.now() - startMs,
        drilledAt: new Date().toISOString()
    };
}

/**
 * Retrieves the overall disaster recovery readiness posture.
 */
function getDisasterRecoveryOverview() {
    const snapshots = listBackupSnapshots();
    const latest = snapshots[0] || null;
    const offsiteConfigured = Boolean(process.env.S3_BACKUP_BUCKET?.trim());

    let drStatus = "UNPROTECTED";
    if (latest) {
        const ageHours = (Date.now() - new Date(latest.createdAt).getTime()) / (1000 * 3600);
        if (ageHours <= 24) {
            drStatus = "OPTIMAL";
        } else if (ageHours <= 72) {
            drStatus = "WARNING_STALE";
        } else {
            drStatus = "CRITICAL_OVERDUE";
        }
    }

    return {
        drStatus,
        totalSnapshots: snapshots.length,
        latestSnapshot: latest,
        encryptionAlgorithm: "AES-256-GCM",
        offsiteReplication: offsiteConfigured ? `S3 (${process.env.S3_BACKUP_BUCKET.trim()})` : "NOT_CONFIGURED",
        retentionPolicy: "30-day municipal rolling archive",
        storageBackend: offsiteConfigured
            ? "AES-256-GCM local + S3 off-site replication"
            : "AES-256-GCM encrypted local archive (configure S3_BACKUP_BUCKET for off-site sync)"
    };
}

module.exports = {
    encryptSnapshotPayload,
    decryptSnapshotPayload,
    createBackupSnapshot,
    listBackupSnapshots,
    verifySnapshotIntegrity,
    runRestoreDrill,
    getDisasterRecoveryOverview
};
