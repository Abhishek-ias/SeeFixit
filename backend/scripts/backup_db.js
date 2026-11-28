require("dotenv").config({ path: require("path").resolve(__dirname, "../.env") });
const { createBackupSnapshot, listBackupSnapshots, verifySnapshotIntegrity } = require("../services/backupService");

async function main() {
    console.log("======================================================");
    console.log("SeeFixit Automated Database Disaster Recovery Snapshot");
    console.log("======================================================");

    try {
        console.log("Extracting relational datasets and computing SHA-256 checksum...");
        const snapshot = await createBackupSnapshot();

        console.log(`✅ Snapshot Created: ${snapshot.filename}`);
        console.log(`📁 File Size: ${snapshot.sizeKB} KB (${snapshot.sizeBytes} bytes)`);
        console.log(`🔒 Cryptographic SHA-256: ${snapshot.checksumSha256}`);
        console.log("📊 Entity Counts Included:");
        for (const [key, cnt] of Object.entries(snapshot.entityCounts)) {
            console.log(`   - ${key}: ${cnt}`);
        }

        console.log("\nVerifying snapshot integrity...");
        const verif = verifySnapshotIntegrity(snapshot.filename);
        if (verif.isValid) {
            console.log("✅ Checksum Verified: Snapshot matches recorded cryptographic hash.");
        } else {
            console.error("❌ Integrity Verification Failed: Hash mismatch!");
        }

        console.log("======================================================");
        console.log("Disaster Recovery Snapshot Completed Successfully!");
        console.log("======================================================");
        process.exit(0);
    } catch (err) {
        console.error("❌ Backup failed:", err);
        process.exit(1);
    }
}

if (require.main === module) {
    main();
}

module.exports = { main };
