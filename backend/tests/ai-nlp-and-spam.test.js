const { test, describe, before } = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");
const jwt = require("jsonwebtoken");
const app = require("../server");
const pool = require("../db/database");
const {
    detectLanguage,
    translateGrievanceText,
    detectSpamAndAnomaly,
    getIssueIncidentBriefing
} = require("../services/aiService");

const JWT_SECRET = process.env.JWT_SECRET || "your_jwt_secret_key";

let citizenToken = "";
let testIssueId = null;

before(async () => {
    // 1. Fetch or create test user
    const citRes = await pool.query("SELECT id FROM users WHERE role = 'CITIZEN' LIMIT 1;");
    let citizenId = citRes.rows[0]?.id;
    if (!citizenId) {
        const insCit = await pool.query(`
            INSERT INTO users (name, email, password_hash, role)
            VALUES ('NLP Test Citizen', 'nlp.citizen.test@seefixit.gov', 'hashed_pass', 'CITIZEN')
            RETURNING id;
        `);
        citizenId = insCit.rows[0].id;
    }
    citizenToken = jwt.sign({ userId: citizenId, role: "CITIZEN" }, JWT_SECRET);

    // 2. Fetch existing civic issue or create a test one
    const issRes = await pool.query("SELECT id FROM civic_issues LIMIT 1;");
    if (issRes.rows.length > 0) {
        testIssueId = issRes.rows[0].id;
    } else {
        const deptRes = await pool.query("SELECT id FROM departments LIMIT 1;");
        const deptId = deptRes.rows[0]?.id || 1;
        const insIss = await pool.query(`
            INSERT INTO civic_issues (title, category, status, priority_score, department_id, latitude, longitude)
            VALUES ('Day 110 NLP Test Issue', 'ROAD', 'OPEN', 60, $1, 12.9716, 77.5946)
            RETURNING id;
        `, [deptId]);
        testIssueId = insIss.rows[0].id;
    }
});

describe("Day 110 – Multilingual NLP Translation, AI Spam Defense & Incident Briefing", () => {
    test("detectLanguage() accurately identifies English, Hindi, and Kannada scripts", () => {
        assert.equal(detectLanguage("Huge dangerous pothole on the main avenue"), "en");
        assert.equal(detectLanguage("सड़क पर बहुत बड़ा गड्ढा है और पानी का रिसाव हो रहा है"), "hi");
        assert.equal(detectLanguage("ಮುಖ್ಯ ರಸ್ತೆಯಲ್ಲಿ ದೊಡ್ಡ ಗುಂಡಿ ಬಿದ್ದಿದೆ ಮತ್ತು ನೀರು ಸೋರಿಕೆಯಾಗುತ್ತಿದೆ"), "kn");
    });

    test("translateGrievanceText() translates civic terminology accurately across languages", () => {
        // English to Hindi
        const enToHi = translateGrievanceText({
            text: "Deep dangerous pothole near hospital with broken footpath",
            sourceLang: "en",
            targetLang: "hi"
        });
        assert.ok(enToHi.translatedText.includes("गड्ढा"));
        assert.ok(enToHi.translatedText.includes("अस्पताल"));
        assert.ok(enToHi.translatedText.includes("फुटपाथ"));

        // English to Kannada
        const enToKn = translateGrievanceText({
            text: "Streetlight is dark and water leak near school",
            sourceLang: "en",
            targetLang: "kn"
        });
        assert.ok(enToKn.translatedText.includes("ಬೀದಿ ದೀಪ"));
        assert.ok(enToKn.translatedText.includes("ನೀರಿನ ಸೋರಿಕೆ"));
        assert.ok(enToKn.translatedText.includes("ಶಾಲೆ"));

        // Hindi to English
        const hiToEn = translateGrievanceText({
            text: "वार्ड में खुला मैनहोल है, कृपया ठीक करें",
            sourceLang: "hi",
            targetLang: "en"
        });
        assert.ok(hiToEn.translatedText.includes("open manhole"));
        assert.ok(hiToEn.translatedText.includes("ward"));
        assert.ok(hiToEn.translatedText.includes("please fix"));
    });

    test("POST /api/ai/translate translates text and validates required fields", async () => {
        // Missing text validation
        const badRes = await request(app)
            .post("/api/ai/translate")
            .send({ targetLang: "hi" });
        assert.equal(badRes.status, 400);

        // Valid translation request
        const res = await request(app)
            .post("/api/ai/translate")
            .send({
                text: "Garbage dump causing foul smell near bus stop",
                targetLang: "hi"
            });
        assert.equal(res.status, 200);
        assert.equal(res.body.success, true);
        assert.ok(res.body.data.translatedText.includes("कचरा"));
        assert.ok(res.body.data.translatedText.includes("दुर्गंध"));
        assert.ok(res.body.data.translatedText.includes("बस स्टॉप"));
    });

    test("detectSpamAndAnomaly() detects keyboard mash and consonant-cluster gibberish", () => {
        const gibberish1 = detectSpamAndAnomaly({
            title: "aaaaaaa",
            description: "Testing aaaaaaaaaaaaaa problem"
        });
        assert.equal(gibberish1.isGibberish, true);
        assert.ok(gibberish1.spamScore >= 0.4);

        const gibberish2 = detectSpamAndAnomaly({
            title: "broken road",
            description: "the street is asdfghjkl zxcvbnm completely broken"
        });
        assert.equal(gibberish2.isGibberish, true);
        assert.ok(gibberish2.reasons.length > 0);
    });

    test("detectSpamAndAnomaly() detects commercial spam keywords", () => {
        const spam = detectSpamAndAnomaly({
            title: "Earn bitcoin now",
            description: "Visit our online casino and get discount loan crypto lottery telegram @"
        });
        assert.equal(spam.isSpam, true);
        assert.ok(spam.spamScore >= 0.5);
        assert.ok(spam.reasons.some(r => r.includes("commercial spam")));
    });

    test("detectSpamAndAnomaly() detects out-of-bounds geographic anomalies", () => {
        const geoAnomaly = detectSpamAndAnomaly({
            title: "Pothole on street",
            description: "Deep pothole requiring paving crew.",
            latitude: 195.45,
            longitude: 77.59
        });
        assert.equal(geoAnomaly.isSpam, true);
        assert.ok(geoAnomaly.reasons.some(r => r.includes("planetary bounds")));

        const nullIsland = detectSpamAndAnomaly({
            title: "Pothole on street",
            description: "Deep pothole requiring paving crew.",
            latitude: 0,
            longitude: 0
        });
        assert.ok(nullIsland.reasons.some(r => r.includes("Null Island")));
    });

    test("detectSpamAndAnomaly() clears legitimate citizen civic reports as clean", () => {
        const legit = detectSpamAndAnomaly({
            title: "Dangerous crater on 5th Cross Road",
            description: "A two-foot deep pothole has appeared near the entrance of Government High School. Two scooters have skidded.",
            latitude: 12.9716,
            longitude: 77.5946
        });
        assert.equal(legit.isSpam, false);
        assert.equal(legit.clean, true);
        assert.equal(legit.spamScore, 0.0);
    });

    test("POST /api/ai/spam-check requires authentication and returns analysis", async () => {
        // 401 without auth
        const unauth = await request(app)
            .post("/api/ai/spam-check")
            .send({ title: "Check", description: "Clean description" });
        assert.equal(unauth.status, 401);

        // 200 with auth
        const res = await request(app)
            .post("/api/ai/spam-check")
            .set("Authorization", `Bearer ${citizenToken}`)
            .send({
                title: "Water pipeline leak",
                description: "Clean water leaking on 4th block road since morning.",
                latitude: 12.9300,
                longitude: 77.6200
            });
        assert.equal(res.status, 200);
        assert.equal(res.body.success, true);
        assert.equal(res.body.data.isSpam, false);
        assert.equal(res.body.data.clean, true);
    });

    test("GET /api/issues/:id/briefing requires auth and returns executive incident briefing", async () => {
        assert.ok(testIssueId);

        // 401 without auth
        const unauth = await request(app)
            .get(`/api/issues/${testIssueId}/briefing`);
        assert.equal(unauth.status, 401);

        // 200 with auth
        const res = await request(app)
            .get(`/api/issues/${testIssueId}/briefing`)
            .set("Authorization", `Bearer ${citizenToken}`);
        assert.equal(res.status, 200);
        assert.equal(res.body.success, true);

        const briefing = res.body.data;
        assert.ok(briefing.headline);
        assert.ok(briefing.summary);
        assert.ok(briefing.riskAnalysis);
        assert.ok(briefing.recommendedProtocol);
    });

    test("getIssueIncidentBriefing() service call handles non-existent issue with 404 AppError", async () => {
        await assert.rejects(
            async () => getIssueIncidentBriefing(9999999),
            (err) => err.statusCode === 404 || err.message.includes("not found")
        );
    });
});
