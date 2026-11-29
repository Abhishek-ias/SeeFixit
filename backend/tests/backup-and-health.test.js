const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const request = require("supertest");
const app = require("../server");
const pool = require("../db/database");
const {
    createBackupSnapshot,
    listBackupSnapshots,
    verifySnapshotIntegrity,
    getDisasterRecoveryOverview
} = require("../services/backupService");

let testSnapshotFile = null;

after(async () => {
    // Clean up created test backup snapshot file
    if (testSnapshotFile) {
        const backupPath = path.resolve(__dirname, "../backups", testSnapshotFile);
        if (fs.existsSync(backupPath)) {
            try {
                fs.unlinkSync(backupPath);
            } catch {
                // ignore
            }
        }
    }
    // Clean up audit log entry
    try {
        await pool.query("DELETE FROM audit_logs WHERE entity_type = 'DATABASE_BACKUP';");
    } catch {
        // ignore
    }
});

test("Backup Service: createBackupSnapshot produces cryptographically hashed immutable JSON snapshot", async () => {
    const snapshot = await createBackupSnapshot();
    assert.ok(snapshot, "Snapshot should be created");
    assert.ok(snapshot.filename.startsWith("seefixit_snapshot_"));
    assert.ok(snapshot.filename.endsWith(".json"));
    assert.ok(fs.existsSync(snapshot.filePath));

    testSnapshotFile = snapshot.filename;

    assert.ok(snapshot.sizeBytes > 0);
    assert.ok(snapshot.sizeKB > 0);
    assert.equal(typeof snapshot.checksumSha256, "string");
    assert.equal(snapshot.checksumSha256.length, 64, "SHA-256 hash must be 64 characters");

    // Entity counts verification
    assert.ok(snapshot.entityCounts);
    assert.ok(typeof snapshot.entityCounts.departments === "number");
    assert.ok(typeof snapshot.entityCounts.categories === "number");
    assert.ok(typeof snapshot.entityCounts.civicIssues === "number");
    assert.ok(typeof snapshot.entityCounts.reports === "number");
});

test("Backup Service: verifySnapshotIntegrity validates cryptographic checksum matching", async () => {
    assert.ok(testSnapshotFile, "Test snapshot file must exist from previous step");

    const result = await verifySnapshotIntegrity(testSnapshotFile);
    assert.equal(result.isValid, true);
    assert.equal(result.filename, testSnapshotFile);
    assert.equal(result.recordedChecksum, result.recalculatedChecksum);
    assert.ok(result.verifiedAt);
});

test("Backup Service: verifySnapshotIntegrity rejects non-existent snapshot", async () => {
    assert.throws(
        () => verifySnapshotIntegrity("non_existent_snapshot_9999.json"),
        (err) => err.statusCode === 404
    );
});

test("Backup Service: listBackupSnapshots and getDisasterRecoveryOverview", async () => {
    const list = listBackupSnapshots();
    assert.ok(Array.isArray(list));
    assert.ok(list.length >= 1);
    const found = list.find((s) => s.filename === testSnapshotFile);
    assert.ok(found, "Newly created snapshot must be in the list");
    assert.ok(found.schemaVersion === "v2.0-encrypted" || found.schemaVersion === "v1.0");

    const overview = getDisasterRecoveryOverview();
    assert.ok(overview);
    assert.equal(overview.drStatus, "OPTIMAL");
    assert.ok(overview.totalSnapshots >= 1);
    assert.ok(overview.latestSnapshot);
    assert.equal(overview.latestSnapshot.filename, testSnapshotFile);
});

test("Enhanced Health Probe: GET /api/health/ready delivers latency and memory telemetry", async () => {
    const response = await request(app).get("/api/health/ready");

    assert.equal(response.status, 200);
    assert.equal(response.body.success, true);
    assert.equal(response.body.data.status, "ok");
    assert.equal(response.body.data.database, "connected");

    // Telemetry fields
    assert.ok(response.body.data.subsystems);
    assert.equal(response.body.data.subsystems.database.status, "UP");
    assert.ok(typeof response.body.data.subsystems.database.latencyMs === "number");
    assert.ok(response.body.data.subsystems.database.latencyMs >= 0);

    assert.equal(response.body.data.subsystems.memory.status, "UP");
    assert.ok(response.body.data.subsystems.memory.heapUsedMB > 0);
    assert.ok(response.body.data.subsystems.memory.heapTotalMB > 0);

    assert.ok(typeof response.body.data.uptimeSeconds === "number");
    assert.ok(response.body.data.uptimeSeconds >= 0);
    assert.ok(response.body.data.timestamp);
});
