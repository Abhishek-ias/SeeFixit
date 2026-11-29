require("dotenv").config({ path: require("path").resolve(__dirname, "../.env") });
const pool = require("../db/database");
const AppError = require("../utils/AppError");
const { assessReport } = require("../services/aiService");
const { verifyResolutionEvidence } = require("../services/aiService");

async function seedPilotWard({ force = false } = {}) {
    if (process.env.NODE_ENV === "production" && process.env.ALLOW_DEMO_SEED !== "true") {
        throw new AppError(
            "Demo pilot seeding is disabled in production unless ALLOW_DEMO_SEED=true",
            403
        );
    }
    const isForce = force || process.argv.includes("--force");
    console.log("======================================================");
    console.log("SeeFixit Turnkey Municipal Pilot Ward Seed Engine");
    console.log("Target Jurisdiction: WARD-102 (Koramangala, South Zone)");
    console.log("======================================================");

    // 1. Ensure target pilot ward exists
    let wardRes = await pool.query("SELECT id, ward_number, name FROM municipal_wards WHERE ward_number = 'WARD-102';");
    let wardId;
    if (wardRes.rows.length === 0) {
        const createWard = await pool.query(`
            INSERT INTO municipal_wards (ward_number, name, zone_name, min_lat, max_lat, min_lng, max_lng)
            VALUES ('WARD-102', 'Koramangala', 'South Zone', 12.9200, 12.9450, 77.6100, 77.6400)
            RETURNING id;
        `);
        wardId = createWard.rows[0].id;
    } else {
        wardId = wardRes.rows[0].id;
    }

    // 2. Retrieve key actors
    const adminRes = await pool.query("SELECT id, name FROM users WHERE role = 'ADMIN' ORDER BY id ASC LIMIT 1;");
    const citizenRes = await pool.query("SELECT id, name FROM users WHERE role = 'CITIZEN' ORDER BY id ASC LIMIT 1;");
    const adminId = adminRes.rows[0]?.id || 1;
    const citizenId = citizenRes.rows[0]?.id || adminId;

    // 3. Retrieve department IDs
    const deptsRes = await pool.query("SELECT id, name FROM departments;");
    const depts = {};
    for (const d of deptsRes.rows) {
        if (d.name.includes("Road")) depts.ROAD = d.id;
        if (d.name.includes("Sanitation")) depts.SANITATION = d.id;
        if (d.name.includes("Water")) depts.WATER = d.id;
        if (d.name.includes("Lighting")) depts.LIGHTING = d.id;
    }

    // Check existing pilot issues
    const checkRes = await pool.query("SELECT COUNT(*)::int AS cnt FROM civic_issues WHERE title LIKE '[Pilot Koramangala]%';");
    const existingCount = Number(checkRes.rows[0].cnt) || 0;

    if (existingCount > 0 && !isForce) {
        console.log(`ℹ️ Pilot ward already contains ${existingCount} seeded issues.`);
        console.log("Run with `node scripts/seed_pilot_ward.js --force` to purge and re-seed.");
        return {
            seededCount: existingCount,
            alreadySeeded: true,
            message: `Pilot ward already contains ${existingCount} seeded issues.`
        };
    }

    if (existingCount > 0 && isForce) {
        console.log(`Purging ${existingCount} existing pilot issues...`);
        const delRes = await pool.query("SELECT id FROM civic_issues WHERE title LIKE '[Pilot Koramangala]%';");
        const ids = delRes.rows.map((r) => r.id);
        await pool.query("DELETE FROM reports WHERE civic_issue_id = ANY($1::int[]);", [ids]);
        await pool.query("DELETE FROM civic_issues WHERE id = ANY($1::int[]);", [ids]);
    }

    console.log("Deploying realistic civic defects across Koramangala...");

    const scenarios = [
        {
            title: "[Pilot Koramangala] Massive asphalt crater and road subsidence on 80 Feet Road",
            category: "ROAD",
            status: "IN_PROGRESS",
            priorityScore: 82,
            deptId: depts.ROAD || 1,
            lat: 12.9345,
            lng: 77.6210,
            upvotes: 14,
            createdHoursAgo: 28,
            reports: [
                "Two wheelers skidding near the 80 Feet Road curve due to massive 4ft pothole.",
                "Deep crater created after recent water pipe digging. Urgent resurfacing needed."
            ],
            officerComment: "Road Department maintenance team has mobilized with hot-mix patching truck."
        },
        {
            title: "[Pilot Koramangala] Uncollected commercial garbage dump overflowing on 5th Block food street",
            category: "SANITATION",
            status: "OPEN",
            priorityScore: 78,
            deptId: depts.SANITATION || 2,
            lat: 12.9320,
            lng: 77.6180,
            upvotes: 19,
            createdHoursAgo: 18,
            reports: [
                "Commercial restaurants dumping food waste on the pavement, completely blocking footpath.",
                "Stray dogs tearing plastic waste bags, strong foul odor spreading across 5th Block."
            ],
            officerComment: null
        },
        {
            title: "[Pilot Koramangala] High-pressure water main pipe rupture near Sony World junction",
            category: "WATER",
            status: "RESOLVED",
            priorityScore: 90,
            deptId: depts.WATER || 3,
            lat: 12.9360,
            lng: 77.6250,
            upvotes: 27,
            createdHoursAgo: 52,
            resolvedHoursAgo: 6,
            reports: [
                "Drinking water gushing out under road pavement, thousands of liters wasted every hour."
            ],
            officerComment: "BWSSB maintenance team isolated the burst valve and completed collar welding.",
            hasVerification: true,
            hasFeedback: true
        },
        {
            title: "[Pilot Koramangala] Non-functioning high-mast luminaire creating dark blindspot on 1st Main",
            category: "LIGHTING",
            status: "OPEN",
            priorityScore: 65,
            deptId: depts.LIGHTING || 4,
            lat: 12.9380,
            lng: 77.6290,
            upvotes: 8,
            createdHoursAgo: 12,
            reports: [
                "High mast light not functioning for 3 days. The entire stretch is completely dark and unsafe at night."
            ],
            officerComment: null
        },
        {
            title: "[Pilot Koramangala] Live sparking electrical cable dangling across pedestrian footpath near school",
            category: "LIGHTING",
            status: "IN_PROGRESS",
            priorityScore: 96,
            deptId: depts.LIGHTING || 4,
            lat: 12.9335,
            lng: 77.6230,
            upvotes: 31,
            createdHoursAgo: 8,
            reports: [
                "Dangling overhead wire sparking continuously right outside St. Anthony school gate. Extreme hazard for children!"
            ],
            officerComment: "Emergency BESCOM linemen deployed. Line de-energized and pole re-wiring underway."
        }
    ];

    let seededCount = 0;

    for (const sc of scenarios) {
        const client = await pool.connect();
        try {
            await client.query("BEGIN");

            const issueQuery = `
                INSERT INTO civic_issues (
                    title, category, status, priority_score, latitude, longitude,
                    department_id, ward_id, upvote_count, created_at, resolved_at, is_archived
                ) VALUES (
                    $1, $2, $3, $4, $5, $6, $7, $8, $9,
                    NOW() - ($10 || ' hours')::interval,
                    ${sc.resolvedHoursAgo ? `NOW() - ('${sc.resolvedHoursAgo} hours')::interval` : 'NULL'},
                    FALSE
                ) RETURNING id;
            `;

            const issueRes = await client.query(issueQuery, [
                sc.title,
                sc.category,
                sc.status,
                sc.priorityScore,
                sc.lat,
                sc.lng,
                sc.deptId,
                wardId,
                sc.upvotes,
                sc.createdHoursAgo
            ]);

            const issueId = issueRes.rows[0].id;

            // Insert citizen reports
            let firstReportId = null;
            for (const desc of sc.reports) {
                const repRes = await client.query(`
                    INSERT INTO reports (
                        civic_issue_id, user_id, title, description, category,
                        latitude, longitude, ward_id, created_at
                    ) VALUES (
                        $1, $2, $3, $4, $5, $6, $7, $8,
                        NOW() - ($9 || ' hours')::interval
                    ) RETURNING id;
                `, [
                    issueId,
                    citizenId,
                    sc.title.replace("[Pilot Koramangala] ", ""),
                    desc,
                    sc.category,
                    sc.lat,
                    sc.lng,
                    wardId,
                    sc.createdHoursAgo
                ]);
                if (!firstReportId) firstReportId = repRes.rows[0].id;
            }

            // Assign to admin officer if IN_PROGRESS or RESOLVED
            if (sc.status !== "OPEN") {
                await client.query(`
                    INSERT INTO issue_assignments (civic_issue_id, assigned_to, assigned_by, notes)
                    VALUES ($1, $2, $2, 'Assigned to Ward 102 field inspection unit.');
                `, [issueId, adminId]);
            }

            // Officer comment if present
            if (sc.officerComment) {
                await client.query(`
                    INSERT INTO issue_comments (civic_issue_id, user_id, comment, is_official_response)
                    VALUES ($1, $2, $3, TRUE);
                `, [issueId, adminId, sc.officerComment]);
            }

            // Commit transaction before asynchronous AI assessment
            await client.query("COMMIT");

            // AI Assessment
            if (firstReportId) {
                try {
                    await assessReport(firstReportId, issueId, sc.title, sc.reports[0], sc.lat, sc.lng);
                } catch {
                    // Non-blocking
                }
            }

            // Resolution verification and feedback if resolved
            if (sc.hasVerification) {
                await verifyResolutionEvidence(issueId, null, "Excavated pavement, replaced burst ductile iron pipe collar, pressure tested line to 6 bar, backfilled asphalt.");
            }
            if (sc.hasFeedback) {
                await pool.query(`
                    INSERT INTO resolution_feedback (civic_issue_id, user_id, rating, comment, is_satisfied)
                    VALUES ($1, $2, 5, 'Remarkably fast turnaround! The water department restored supply before evening.', TRUE);
                `, [issueId, citizenId]);
            }

            seededCount += 1;
            console.log(`✅ Seeded Issue #${issueId}: ${sc.title}`);
        } catch (err) {
            try { await client.query("ROLLBACK"); } catch {}
            console.error(`Failed to seed scenario "${sc.title}":`, err.message);
        } finally {
            client.release();
        }
    }

    console.log("======================================================");
    console.log(`Successfully initialized Pilot Ward with ${seededCount} live civic issues!`);
    console.log("======================================================");
    return {
        seededCount,
        alreadySeeded: false,
        message: `Successfully initialized Pilot Ward with ${seededCount} live civic issues!`
    };
}

if (require.main === module) {
    seedPilotWard()
        .then(() => process.exit(0))
        .catch((err) => {
            console.error("Seed script failed:", err);
            process.exit(1);
        });
}

module.exports = { seedPilotWard };
