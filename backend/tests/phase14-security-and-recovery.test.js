const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const { spawnSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { Writable } = require("stream");
const request = require("supertest");
const jwt = require("jsonwebtoken");
const sharp = require("sharp");

const app = require("../server");
const pool = require("../db/database");
const cloudinaryConfig = require("../config/cloudinary");
const {
    deleteFromCloudinary,
    getPendingOrphanCleanups,
    retryOrphanCleanups
} = require("../utils/cloudinaryUpload");
const {
    encryptSnapshotPayload,
    decryptSnapshotPayload
} = require("../services/backupService");
const {
    getPilotSummary,
    generatePilotReportHtml,
    provisionPilotOfficers
} = require("../services/pilotService");
const { seedPilotWard } = require("../scripts/seed_pilot_ward");

let dept1Id;
let dept2Id;
let officerDept1Id;
let officerDept2Id;
let citizenId;
let issueId;
let reportId;

function makeToken(userId, role) {
    return jwt.sign(
        { userId, role },
        process.env.JWT_SECRET || "seefixit_test_secret",
        { expiresIn: "1h" }
    );
}

async function createExifJpegBuffer() {
    return sharp({
        create: {
            width: 64,
            height: 64,
            channels: 3,
            background: { r: 22, g: 163, b: 74 }
        }
    })
        .jpeg({ quality: 90 })
        .withMetadata({
            exif: {
                IFD0: {
                    Make: "SeeFixitTestCamera",
                    Model: "SF-2026"
                }
            }
        })
        .toBuffer();
}

before(async () => {
    const ts = String(Date.now()).slice(-6);
    const prov = await provisionPilotOfficers([
        { name: "P14 Officer 1", email: `p14_off1_${ts}@test.local`, departmentName: "Road", memberRole: "OFFICER" },
        { name: "P14 Officer 2", email: `p14_off2_${ts}@test.local`, departmentName: "Water", memberRole: "OFFICER" }
    ]);
    officerDept1Id = prov.officers[0].userId;
    officerDept2Id = prov.officers[1].userId;

    const roadDeptRes = await pool.query(`SELECT id FROM departments WHERE name ILIKE '%Road%' LIMIT 1`);
    const waterDeptRes = await pool.query(`SELECT id FROM departments WHERE name ILIKE '%Water%' LIMIT 1`);
    dept1Id = roadDeptRes.rows[0].id;
    dept2Id = waterDeptRes.rows[0].id;

    const uc = await pool.query(
        `INSERT INTO users (name, email, password_hash, role)
         VALUES ($1, $2, $3, 'CITIZEN') RETURNING id`,
        ["P14 Citizen", `p14_cit_${ts}@test.local`, "hash"]
    );
    citizenId = uc.rows[0].id;

    const ci = await pool.query(
        `INSERT INTO civic_issues (title, category, status, priority_score, latitude, longitude, department_id)
         VALUES ($1, 'ROAD', 'IN_PROGRESS', 60, 12.9352, 77.6245, $2) RETURNING id`,
        ["Phase 14 Evidence Test Issue", dept1Id]
    );
    issueId = ci.rows[0].id;

    const rep = await pool.query(
        `INSERT INTO reports (user_id, civic_issue_id, title, description, category, latitude, longitude)
         VALUES ($1, $2, $3, $4, 'ROAD', 12.9352, 77.6245) RETURNING id`,
        [citizenId, issueId, "Phase 14 Citizen Report", "Initial citizen report"]
    );
    reportId = rep.rows[0].id;
});

after(async () => {
    if (issueId) {
        await pool.query(`DELETE FROM issue_evidence WHERE civic_issue_id = $1`, [issueId]);
        await pool.query(`DELETE FROM reports WHERE civic_issue_id = $1`, [issueId]);
        await pool.query(`DELETE FROM civic_issues WHERE id = $1`, [issueId]);
    }
    const userIds = [officerDept1Id, officerDept2Id, citizenId].filter(Boolean);
    if (userIds.length > 0) {
        await pool.query(`DELETE FROM users WHERE id = ANY($1::int[])`, [userIds]);
    }
});

// ======================================================
// P14.1 — SECURE EVIDENCE UPLOAD
// ======================================================

test("P14.1: Officer multipart evidence upload strips EXIF, uploads to seefixit/evidence, and persists metadata", async () => {
    const origConfigured = cloudinaryConfig.isConfigured;
    const origUploadStream = cloudinaryConfig.cloudinary.uploader.upload_stream;
    const origDestroy = cloudinaryConfig.cloudinary.uploader.destroy;

    let capturedFolder = null;
    let uploadedBuffer = null;

    cloudinaryConfig.isConfigured = true;
    cloudinaryConfig.cloudinary.uploader.upload_stream = (options, cb) => {
        capturedFolder = options.folder;
        const chunks = [];
        return new Writable({
            write(chunk, _enc, next) {
                chunks.push(chunk);
                next();
            },
            final(next) {
                uploadedBuffer = Buffer.concat(chunks);
                cb(null, {
                    secure_url: "https://res.cloudinary.com/test-cloud/image/upload/v1/seefixit/evidence/ev_test.webp",
                    public_id: "seefixit/evidence/ev_test",
                    bytes: uploadedBuffer.length,
                    width: 64,
                    height: 64
                });
                next();
            }
        });
    };
    cloudinaryConfig.cloudinary.uploader.destroy = async () => ({ result: "ok" });

    try {
        const jpegWithExif = await createExifJpegBuffer();
        const beforeMeta = await sharp(jpegWithExif).metadata();
        assert.ok(beforeMeta.exif, "Test fixture JPEG should contain EXIF metadata before upload");

        const officerToken = makeToken(officerDept1Id, "OFFICER");
        const res = await request(app)
            .post(`/api/issues/${issueId}/evidence`)
            .set("Authorization", `Bearer ${officerToken}`)
            .field("description", "Repaired pothole with asphalt")
            .attach("image", jpegWithExif, { filename: "repair.jpg", contentType: "image/jpeg" });

        assert.equal(res.status, 201);
        assert.equal(res.body.success, true);
        assert.equal(capturedFolder, "seefixit/evidence");
        assert.ok(uploadedBuffer, "Processed buffer should be uploaded to Cloudinary");

        const afterMeta = await sharp(uploadedBuffer).metadata();
        assert.equal(afterMeta.exif, undefined, "EXIF metadata must be stripped");

        const dbRes = await pool.query(
            `SELECT image, description, cloudinary_public_id, sha256, mime_type, file_size_bytes, width, height, storage_provider
             FROM issue_evidence WHERE civic_issue_id = $1 ORDER BY id DESC LIMIT 1`,
            [issueId]
        );
        const row = dbRes.rows[0];
        assert.ok(row);
        assert.equal(row.cloudinary_public_id, "seefixit/evidence/ev_test");
        assert.equal(row.storage_provider, "cloudinary");
        assert.equal(row.mime_type, "image/jpeg");
        assert.equal(row.width, 64);
        assert.equal(row.height, 64);
        assert.ok(row.sha256 && row.sha256.length === 64);
        assert.ok(Number(row.file_size_bytes) > 0);
    } finally {
        cloudinaryConfig.isConfigured = origConfigured;
        cloudinaryConfig.cloudinary.uploader.upload_stream = origUploadStream;
        cloudinaryConfig.cloudinary.uploader.destroy = origDestroy;
    }
});

test("P14.1: Cross-department officer evidence upload returns 403", async () => {
    const otherOfficerToken = makeToken(officerDept2Id, "OFFICER");
    const jpegWithExif = await createExifJpegBuffer();

    const res = await request(app)
        .post(`/api/issues/${issueId}/evidence`)
        .set("Authorization", `Bearer ${otherOfficerToken}`)
        .field("description", "Unauthorized dept upload")
        .attach("image", jpegWithExif, { filename: "repair.jpg", contentType: "image/jpeg" });

    assert.equal(res.status, 403);
});

test("P14.1: Cloudinary asset is deleted if DB persistence fails after upload", async () => {
    const origConfigured = cloudinaryConfig.isConfigured;
    const origUploadStream = cloudinaryConfig.cloudinary.uploader.upload_stream;
    const origDestroy = cloudinaryConfig.cloudinary.uploader.destroy;
    const origQuery = pool.query.bind(pool);

    const destroyedIds = [];

    cloudinaryConfig.isConfigured = true;
    cloudinaryConfig.cloudinary.uploader.upload_stream = (_options, cb) => {
        return new Writable({
            write(_chunk, _enc, next) { next(); },
            final(next) {
                cb(null, {
                    secure_url: "https://res.cloudinary.com/test-cloud/image/upload/v1/seefixit/evidence/cleanup_target.webp",
                    public_id: "seefixit/evidence/cleanup_target",
                    bytes: 120,
                    width: 64,
                    height: 64
                });
                next();
            }
        });
    };
    cloudinaryConfig.cloudinary.uploader.destroy = async (publicId) => {
        destroyedIds.push(publicId);
        return { result: "ok" };
    };

    pool.query = async (sql, params) => {
        if (typeof sql === "string" && sql.includes("INSERT INTO issue_evidence")) {
            throw new Error("Simulated DB failure after Cloudinary upload");
        }
        return origQuery(sql, params);
    };

    try {
        const jpegWithExif = await createExifJpegBuffer();
        const officerToken = makeToken(officerDept1Id, "OFFICER");
        const res = await request(app)
            .post(`/api/issues/${issueId}/evidence`)
            .set("Authorization", `Bearer ${officerToken}`)
            .field("description", "Should trigger cleanup")
            .attach("image", jpegWithExif, { filename: "repair.jpg", contentType: "image/jpeg" });

        assert.equal(res.status, 500);
        assert.deepEqual(destroyedIds, ["seefixit/evidence/cleanup_target"]);
    } finally {
        pool.query = origQuery;
        cloudinaryConfig.isConfigured = origConfigured;
        cloudinaryConfig.cloudinary.uploader.upload_stream = origUploadStream;
        cloudinaryConfig.cloudinary.uploader.destroy = origDestroy;
    }
});

// ======================================================
// P14.2 — DEDICATED BACKUP ENCRYPTION KEY
// ======================================================

function runProdConfig(overrides = {}) {
    const configPath = path.resolve(__dirname, "../config/config.js");
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "seefixit-p14-cfg-"));
    try {
        const env = {
            ...process.env,
            NODE_ENV: "production",
            DB_SSL: "true",
            DATABASE_URL: "postgres://user:pass@localhost:5432/seefixit",
            JWT_SECRET: "a_very_secure_jwt_secret_at_least_32_characters",
            FRONTEND_ORIGIN: "https://seefixit.org",
            GOOGLE_CLIENT_ID: "test-google-client-id.apps.googleusercontent.com",
            PORT: "5000",
            BACKUP_ENCRYPTION_KEY: "b_very_secure_backup_key_at_least_32_characters",
            ...overrides
        };
        const script = `const cfg = require(${JSON.stringify(configPath)}); console.log(JSON.stringify({ key: cfg.backup.encryptionKey }));`;
        return spawnSync(process.execPath, ["-e", script], {
            cwd: tmpDir,
            env,
            encoding: "utf8"
        });
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
}

test("P14.2: Production config rejects missing, short, or JWT-identical BACKUP_ENCRYPTION_KEY", () => {
    const missing = runProdConfig({ BACKUP_ENCRYPTION_KEY: "" });
    assert.notEqual(missing.status, 0);
    assert.match(missing.stderr, /BACKUP_ENCRYPTION_KEY/);

    const shortKey = runProdConfig({ BACKUP_ENCRYPTION_KEY: "short-key" });
    assert.notEqual(shortKey.status, 0);
    assert.match(shortKey.stderr, /32 characters/);

    const sameAsJwt = runProdConfig({
        BACKUP_ENCRYPTION_KEY: "a_very_secure_jwt_secret_at_least_32_characters"
    });
    assert.notEqual(sameAsJwt.status, 0);
    assert.match(sameAsJwt.stderr, /distinct from JWT_SECRET/);

    const valid = runProdConfig();
    assert.equal(valid.status, 0, valid.stderr);
    const lastLine = valid.stdout.trim().split(/\r?\n/).pop();
    const parsed = JSON.parse(lastLine);
    assert.equal(parsed.key, "b_very_secure_backup_key_at_least_32_characters");
});

test("P14.2: Backup encryption/decryption enforces dedicated key, rejects tampering, and preserves legacy decryption", () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevBackupKey = process.env.BACKUP_ENCRYPTION_KEY;
    const prevJwtSecret = process.env.JWT_SECRET;

    try {
        process.env.NODE_ENV = "production";
        process.env.JWT_SECRET = "prod_jwt_secret_that_is_32_chars_plus";
        process.env.BACKUP_ENCRYPTION_KEY = "";

        assert.throws(() => encryptSnapshotPayload(JSON.stringify({ ok: true })), /BACKUP_ENCRYPTION_KEY/);

        process.env.BACKUP_ENCRYPTION_KEY = "prod_dedicated_backup_key_32_chars_plus";
        const payloadStr = JSON.stringify({ version: 2, count: 42 });
        const encrypted = encryptSnapshotPayload(payloadStr);
        assert.equal(encrypted.keyVersion, "v2-dedicated");

        const decrypted = JSON.parse(decryptSnapshotPayload(encrypted));
        assert.deepEqual(decrypted, { version: 2, count: 42 });

        // Tampered authTag must fail
        const tampered = {
            ...encrypted,
            authTag: Buffer.from("0000000000000000").toString("base64")
        };
        assert.throws(() => decryptSnapshotPayload(tampered));

        // Legacy pre-Phase-14 snapshot encrypted with JWT_SECRET (no keyVersion) must still decrypt
        const legacyKey = crypto.createHash("sha256").update(process.env.JWT_SECRET).digest();
        const iv = crypto.randomBytes(12);
        const cipher = crypto.createCipheriv("aes-256-gcm", legacyKey, iv);
        const plaintext = JSON.stringify({ legacy: true, tables: 5 });
        const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
        const legacyPayload = {
            algorithm: "aes-256-gcm",
            iv: iv.toString("hex"),
            authTag: cipher.getAuthTag().toString("hex"),
            ciphertext: ciphertext.toString("base64")
        };
        assert.deepEqual(JSON.parse(decryptSnapshotPayload(legacyPayload)), { legacy: true, tables: 5 });

        // Legacy snapshot encrypted with a rotated LEGACY_BACKUP_ENCRYPTION_KEY must also decrypt
        process.env.LEGACY_BACKUP_ENCRYPTION_KEY = "previous_custom_backup_key_32_chars_plus";
        const rotatedKey = crypto.createHash("sha256").update(process.env.LEGACY_BACKUP_ENCRYPTION_KEY).digest();
        const iv2 = crypto.randomBytes(12);
        const cipher2 = crypto.createCipheriv("aes-256-gcm", rotatedKey, iv2);
        const plaintext2 = JSON.stringify({ rotatedLegacy: true, tables: 9 });
        const ciphertext2 = Buffer.concat([cipher2.update(plaintext2, "utf8"), cipher2.final()]);
        const rotatedPayload = {
            algorithm: "aes-256-gcm",
            iv: iv2.toString("hex"),
            authTag: cipher2.getAuthTag().toString("hex"),
            ciphertext: ciphertext2.toString("base64")
        };
        assert.deepEqual(JSON.parse(decryptSnapshotPayload(rotatedPayload)), { rotatedLegacy: true, tables: 9 });
    } finally {
        delete process.env.LEGACY_BACKUP_ENCRYPTION_KEY;
        process.env.NODE_ENV = prevNodeEnv;
        process.env.BACKUP_ENCRYPTION_KEY = prevBackupKey;
        process.env.JWT_SECRET = prevJwtSecret;
    }
});

// ======================================================
// P14.3 — PILOT WARD CONFIGURATION & PROD SEED GUARD
// ======================================================

test("P14.3: getPilotSummary returns INSUFFICIENT_CONFIGURATION when unconfigured or missing", async () => {
    const prevPilotWard = process.env.PILOT_WARD_NUMBER;
    delete process.env.PILOT_WARD_NUMBER;

    try {
        const unconfigured = await getPilotSummary();
        assert.equal(unconfigured.ward, null);
        assert.equal(unconfigured.governance.status, "INSUFFICIENT_CONFIGURATION");

        const missing = await getPilotSummary({ wardNumber: "NONEXISTENT-9999" });
        assert.equal(missing.ward, null);
        assert.equal(missing.governance.status, "INSUFFICIENT_CONFIGURATION");
    } finally {
        if (prevPilotWard !== undefined) {
            process.env.PILOT_WARD_NUMBER = prevPilotWard;
        }
    }
});

test("P14.3: POST /api/admin/pilot/seed is blocked in production unless ALLOW_DEMO_SEED=true", async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevAllowSeed = process.env.ALLOW_DEMO_SEED;
    process.env.NODE_ENV = "production";
    delete process.env.ALLOW_DEMO_SEED;

    try {
        const adminToken = makeToken(1, "ADMIN");
        const res = await request(app)
            .post("/api/admin/pilot/seed")
            .set("Authorization", `Bearer ${adminToken}`)
            .send({ force: false });

        assert.equal(res.status, 403);
    } finally {
        process.env.NODE_ENV = prevNodeEnv;
        if (prevAllowSeed !== undefined) {
            process.env.ALLOW_DEMO_SEED = prevAllowSeed;
        }
    }
});

test("P14.1: Legacy JSON evidence upload rejects non-HTTPS or spoofed multipart strings", async () => {
    const officerToken = makeToken(officerDept1Id, "OFFICER");
    for (const badImage of ["http://insecure.example/a.jpg", "javascript:alert(1)", "local-file.png", "multipart-upload"]) {
        const res = await request(app)
            .post(`/api/issues/${issueId}/evidence`)
            .set("Authorization", `Bearer ${officerToken}`)
            .send({ image: badImage, description: "Invalid legacy image ref" });
        assert.equal(res.status, 400, `Expected 400 for image=${badImage}`);
    }
});

test("P14.1: Failed Cloudinary rollback records orphan and reconciles on retry", async () => {
    const origConfigured = cloudinaryConfig.isConfigured;
    const origDestroy = cloudinaryConfig.cloudinary.uploader.destroy;
    let shouldFail = true;

    cloudinaryConfig.isConfigured = true;
    cloudinaryConfig.cloudinary.uploader.destroy = async () => {
        if (shouldFail) throw new Error("Simulated Cloudinary transient failure");
        return { result: "ok" };
    };

    try {
        const firstAttempt = await deleteFromCloudinary("seefixit/evidence/orphan_test_1");
        assert.equal(firstAttempt, false);
        assert.ok(getPendingOrphanCleanups().includes("seefixit/evidence/orphan_test_1"));

        shouldFail = false;
        const retryResult = await retryOrphanCleanups();
        assert.ok(retryResult.cleaned >= 1);
        assert.equal(getPendingOrphanCleanups().includes("seefixit/evidence/orphan_test_1"), false);
    } finally {
        cloudinaryConfig.isConfigured = origConfigured;
        cloudinaryConfig.cloudinary.uploader.destroy = origDestroy;
    }
});

test("P14.3: Direct seedPilotWard() call is blocked in production and report HTML uses dynamic ward label", async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevAllowSeed = process.env.ALLOW_DEMO_SEED;
    process.env.NODE_ENV = "production";
    delete process.env.ALLOW_DEMO_SEED;

    try {
        await assert.rejects(() => seedPilotWard({ force: false }), /disabled in production/);
    } finally {
        process.env.NODE_ENV = prevNodeEnv;
        if (prevAllowSeed !== undefined) {
            process.env.ALLOW_DEMO_SEED = prevAllowSeed;
        }
    }

    const html = generatePilotReportHtml({
        ward: {
            id: 99,
            number: "WARD-77",
            name: "Indiranagar",
            zone: "East Zone",
            bounds: { minLat: 12.97, maxLat: 12.98, minLng: 77.63, maxLng: 77.65 }
        },
        metrics: {
            totalIssues: 10,
            openCount: 1,
            inProgressCount: 2,
            resolvedCount: 7,
            totalUpvotes: 20,
            slaCompliancePct: 90,
            avgTurnaroundHours: 14,
            avgCitizenRating: 4.5,
            feedbackCount: 5,
            activeAdvisoriesCount: 1
        },
        governance: {
            readinessScore: 88,
            status: "READY_FOR_CITYWIDE_EXPANSION",
            verdict: "Verified"
        },
        scenarios: [],
        generatedAt: new Date().toISOString()
    });

    assert.ok(html.includes("Indiranagar (WARD-77) Citizen Advisory Committee"));
    assert.equal(html.includes("Koramangala Ward 102 Residents Welfare Association"), false);
});
