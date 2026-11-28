const test = require("node:test");
const assert = require("node:assert/strict");
const pool = require("../db/database");
const {
    createAdvisory,
    getActiveAdvisories,
    deactivateAdvisory,
    getAllAdvisories
} = require("../services/advisoryService");

test("Municipal Public Advisories: lifecycle, filtering, and deactivation", async () => {
    // Ensure table exists defensively
    await pool.query(`
        CREATE TABLE IF NOT EXISTS municipal_advisories (
            id SERIAL PRIMARY KEY,
            title VARCHAR(255) NOT NULL,
            message TEXT NOT NULL,
            severity VARCHAR(50) NOT NULL DEFAULT 'INFO',
            ward_id INT NULL REFERENCES municipal_wards(id) ON DELETE SET NULL,
            category VARCHAR(50) NULL,
            is_active BOOLEAN NOT NULL DEFAULT TRUE,
            starts_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
            expires_at TIMESTAMP WITH TIME ZONE NULL,
            created_by INT NOT NULL REFERENCES users(id),
            created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
        );
    `);

    const adminRes = await pool.query("SELECT id FROM users WHERE role = 'ADMIN' ORDER BY id ASC LIMIT 1;");
    if (adminRes.rows.length === 0) return;
    const adminId = adminRes.rows[0].id;

    // 1. Validation error checks
    await assert.rejects(
        () => createAdvisory({ title: "Hi", message: "Short", createdBy: adminId }),
        /Advisory title must be at least 5 characters/
    );

    await assert.rejects(
        () => createAdvisory({
            title: "Valid Title Here",
            message: "Valid long message describing civic defect in detail",
            severity: "INVALID_SEV",
            createdBy: adminId
        }),
        /Invalid severity/
    );

    // 2. Publish an Emergency City-Wide Advisory
    const emergencyAdv = await createAdvisory({
        title: "Monsoon Flash Flood Warning Across Low-Lying Storm Drains",
        message: "Severe rainfall expected. Residents advised to avoid storm water drains and underpasses.",
        severity: "EMERGENCY",
        category: "WEATHER",
        createdBy: adminId
    });
    assert.ok(emergencyAdv.id);
    assert.equal(emergencyAdv.severity, "EMERGENCY");
    assert.equal(emergencyAdv.is_active, true);

    // 3. Publish an Info Ward-Scoped Advisory
    const wardRes = await pool.query("SELECT id FROM municipal_wards LIMIT 1;");
    const testWardId = wardRes.rows[0]?.id || null;

    const infoAdv = await createAdvisory({
        title: "Scheduled Potable Water Supply Pipeline Maintenance",
        message: "Water pressure will be reduced for 6 hours due to valve replacement.",
        severity: "INFO",
        wardId: testWardId,
        category: "WATER",
        createdBy: adminId
    });
    assert.ok(infoAdv.id);

    try {
        // 4. Retrieve active advisories
        const activeList = await getActiveAdvisories();
        assert.ok(Array.isArray(activeList));
        assert.ok(activeList.length >= 2);

        // Emergency should appear before Info in ranking
        const emergencyIndex = activeList.findIndex((a) => a.id === emergencyAdv.id);
        const infoIndex = activeList.findIndex((a) => a.id === infoAdv.id);
        assert.ok(emergencyIndex >= 0);
        assert.ok(infoIndex >= 0);
        assert.ok(emergencyIndex < infoIndex, "EMERGENCY advisory must be prioritized before INFO");

        // 5. Test deactivation
        const deactivateRes = await deactivateAdvisory(emergencyAdv.id, adminId);
        assert.equal(deactivateRes.success, true);

        // Verify it is no longer in active list
        const afterDeactivateList = await getActiveAdvisories();
        const foundDeactivated = afterDeactivateList.find((a) => a.id === emergencyAdv.id);
        assert.equal(foundDeactivated, undefined, "Deactivated advisory should not appear in active broadcast");

        // 6. Verify full admin archive contains it
        const allList = await getAllAdvisories({ limit: 10 });
        const inAll = allList.find((a) => a.id === emergencyAdv.id);
        assert.ok(inAll);
        assert.equal(inAll.is_active, false);
    } finally {
        // Cleanup test data & audit logs
        await pool.query("DELETE FROM audit_logs WHERE entity_type = 'MUNICIPAL_ADVISORY' AND entity_id IN ($1, $2);", [emergencyAdv.id, infoAdv.id]);
        await pool.query("DELETE FROM municipal_advisories WHERE id IN ($1, $2);", [emergencyAdv.id, infoAdv.id]);
    }
});
