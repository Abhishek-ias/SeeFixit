const { test, describe } = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");
const sharp = require("sharp");
const jwt = require("jsonwebtoken");
const app = require("../server");
const { processReportImage, MAX_IMAGE_BYTES } = require("../services/reportImageProcessor");

const JWT_SECRET = process.env.JWT_SECRET || "your_jwt_secret_key";
const citizenToken = jwt.sign({ userId: 99999, role: "CITIZEN" }, JWT_SECRET);

describe("P0.5 Media Security, Image Sanitization & Upload RBAC", () => {
    test("processReportImage() normalizes valid PNG buffer, computes SHA-256, and strips metadata", async () => {
        const pngBuffer = await sharp({
            create: { width: 32, height: 32, channels: 3, background: { r: 8, g: 126, b: 114 } }
        }).png().toBuffer();

        const processed = await processReportImage({
            buffer: pngBuffer,
            mimetype: "image/png",
            originalname: "../../evil\\photo.png"
        });

        assert.equal(processed.mimeType, "image/jpeg");
        assert.equal(processed.width, 32);
        assert.equal(processed.height, 32);
        assert.equal(processed.sha256.length, 64);
        assert.ok(!processed.originalFilename.includes(".."));
    });

    test("processReportImage() rejects mislabelled script/text disguised as image/jpeg (400)", async () => {
        const fakeBuffer = Buffer.from("<script>alert(1)</script>", "utf8");
        await assert.rejects(
            () => processReportImage({ buffer: fakeBuffer, mimetype: "image/jpeg", originalname: "exploit.jpg" }),
            (err) => err.statusCode === 400
        );
    });

    test("processReportImage() rejects empty image buffer (400)", async () => {
        await assert.rejects(
            () => processReportImage({ buffer: Buffer.alloc(0), mimetype: "image/png", originalname: "empty.png" }),
            (err) => err.statusCode === 400
        );
    });

    test("processReportImage() rejects oversized >5MB buffer (413)", async () => {
        const bigBuffer = Buffer.alloc(MAX_IMAGE_BYTES + 1024, 1);
        await assert.rejects(
            () => processReportImage({ buffer: bigBuffer, mimetype: "image/jpeg", originalname: "huge.jpg" }),
            (err) => err.statusCode === 413
        );
    });

    test("POST /api/issues/:id/evidence rejects unauthenticated (401) and CITIZEN (403)", async () => {
        const unauth = await request(app)
            .post("/api/issues/1/evidence")
            .send({ image: "https://example.com/after.jpg", description: "Fixed" });
        assert.equal(unauth.status, 401);

        const forbidden = await request(app)
            .post("/api/issues/1/evidence")
            .set("Authorization", `Bearer ${citizenToken}`)
            .send({ image: "https://example.com/after.jpg", description: "Fixed" });
        assert.equal(forbidden.status, 403);
    });
});
