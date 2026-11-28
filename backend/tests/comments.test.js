const test = require("node:test");
const assert = require("node:assert/strict");
const pool = require("../db/database");
const { addIssueComment, getIssueComments } = require("../services/issueService");

test("Discussion Engine: addIssueComment and getIssueComments lifecycle", async () => {
    // Ensure table exists defensively
    await pool.query(`
        CREATE TABLE IF NOT EXISTS issue_comments (
            id SERIAL PRIMARY KEY,
            civic_issue_id INT NOT NULL REFERENCES civic_issues(id) ON DELETE CASCADE,
            user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            comment TEXT NOT NULL,
            is_official_response BOOLEAN NOT NULL DEFAULT FALSE,
            created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
        );
    `);

    // Fetch an existing issue and users for testing
    const issueRes = await pool.query("SELECT id FROM civic_issues ORDER BY id ASC LIMIT 1;");
    const adminRes = await pool.query("SELECT id FROM users WHERE role = 'ADMIN' ORDER BY id ASC LIMIT 1;");
    const citizenRes = await pool.query("SELECT id FROM users WHERE role = 'CITIZEN' ORDER BY id ASC LIMIT 1;");

    if (issueRes.rows.length === 0 || adminRes.rows.length === 0) {
        // Skip test if database has not been seeded
        return;
    }

    const issueId = issueRes.rows[0].id;
    const adminId = adminRes.rows[0].id;
    const citizenId = citizenRes.rows[0]?.id || adminId;

    // 1. Citizen post comment
    const citizenComment = await addIssueComment(
        issueId,
        citizenId,
        "CITIZEN",
        "Water leak is now spreading towards the main road entrance."
    );
    assert.ok(citizenComment.id);
    assert.equal(citizenComment.is_official_response, false);
    assert.equal(citizenComment.author_role, citizenId === adminId ? "ADMIN" : "CITIZEN");

    // 2. Admin / Officer post official response
    const officerComment = await addIssueComment(
        issueId,
        adminId,
        "ADMIN",
        "Water Department maintenance crew has isolated the main line and repair is in progress."
    );
    assert.ok(officerComment.id);
    assert.equal(officerComment.is_official_response, true);
    assert.equal(officerComment.author_role, "ADMIN");

    // 3. Retrieve comments list
    const comments = await getIssueComments(issueId);
    assert.ok(Array.isArray(comments));
    assert.ok(comments.length >= 2);

    const foundCitizen = comments.find((c) => c.id === citizenComment.id);
    const foundOfficer = comments.find((c) => c.id === officerComment.id);
    assert.ok(foundCitizen);
    assert.ok(foundOfficer);
    assert.equal(foundOfficer.is_official_response, true);

    // 4. Validation checks
    await assert.rejects(
        () => addIssueComment(issueId, adminId, "ADMIN", ""),
        /at least 2 characters/
    );

    await assert.rejects(
        () => addIssueComment(999999, adminId, "ADMIN", "Valid comment text"),
        /Civic issue not found/
    );

    // Cleanup created test comments
    await pool.query("DELETE FROM issue_comments WHERE id IN ($1, $2);", [
        citizenComment.id,
        officerComment.id
    ]);
});
