const express = require("express");

const router = express.Router();

const pool = require("../db/database");

const authenticateToken = require("../middleware/authMiddleware");
const requireRole = require("../middleware/requireRole");
const requireDepartmentScope = require("../middleware/requireDepartmentScope");
const validate = require("../middleware/validate");
const validateId = require("../middleware/validateId");
const uploadReportImage = require("../middleware/reportImageUpload");
const uploadEvidenceImage = require("../middleware/evidenceImageUpload");
const reportUploadLimiter = require("../middleware/reportUploadLimiter");
const { getMetricsSummary } = require("../services/metricsService");

const {
    updateIssueStatusSchema,
    assignIssueSchema,
    uploadEvidenceSchema,
    issueFilterSchema
} = require("../validation/issueValidation");

const {
    updateIssueStatus,
    getIssueHistory,
    uploadEvidence,
    getIssueEvidence,
    getMyReports,
    getMyReportById,
    createReport,
    getIssueDetails,
    getAllIssues,
    assignIssue,
    getAdminStats,
    getAllOfficers,
    getDepartments,
    getMapIssues,
    submitResolutionFeedback,
    getResolutionFeedback,
    reopenIssueByCitizen,
    getCategories,
    createCategory,
    updateCategory,
    getMunicipalAnalytics,
    getPublicIssueTracking,
    exportIssuesGeoJson,
    exportIssuesCsv,
    getAllWards,
    getWardAnalytics,
    toggleIssueUpvote,
    getIssueUpvoteStatus,
    findWardByCoordinates,
    addIssueComment,
    getIssueComments,
    adjudicateDispute,
    getDisputedIssues
} = require("../services/issueService");

const {
    registerWebhook,
    listWebhooks,
    deleteWebhook,
    dispatchWebhookEvent
} = require("../services/webhookService");

const {
    getSystemMetrics,
    archiveResolvedIssues
} = require("../services/systemService");

const {
    generateWorkOrderData,
    renderWorkOrderHtml
} = require("../services/workOrderService");

const {
    createAdvisory,
    getActiveAdvisories,
    deactivateAdvisory,
    getAllAdvisories
} = require("../services/advisoryService");

const {
    sendSms,
    sendWhatsApp,
    getRecentDispatches
} = require("../services/smsService");

const {
    createBackupSnapshot,
    listBackupSnapshots,
    verifySnapshotIntegrity,
    getDisasterRecoveryOverview
} = require("../services/backupService");

const {
    getPilotSummary,
    generatePilotReportHtml,
    provisionPilotOfficers,
    getPilotCalibrationMetrics,
    getPilotOnboardingChecklist
} = require("../services/pilotService");

const {
    seedPilotWard
} = require("../scripts/seed_pilot_ward");

const {
    detectCrossAgencyClusters,
    flagJointIntervention
} = require("../services/crossAgencyService");

const {
    getDepartmentWorkloadMetrics
} = require("../services/workloadService");

const {
    getWardIssues,
    getWardsGeoJson,
    importWardsGeoJson
} = require("../services/wardService");

const {
    getUserNotifications,
    markNotificationAsRead,
    markAllNotificationsAsRead
} = require("../services/notificationService");

const { haversineDistance } = require("../utils/gis");
const { detectHotspots } = require("../services/gisService");
const {
    runSlaEscalationScan,
    getEscalationStats,
    getEscalatedIssues,
    getSlaBreachForecast,
    getEscalationPolicy,
    updateEscalationPolicy,
    reassignToSupervisor
} = require("../services/escalationService");
const {
    analyzeText,
    recordAiFeedback,
    translateGrievanceText,
    detectSpamAndAnomaly,
    getIssueIncidentBriefing
} = require("../services/aiService");
const {
    getAllContractors,
    createContractor,
    assignCrewToIssue,
    getContractorScorecard
} = require("../services/contractorService");

const {
    getRemediationAuditComparison,
    verifyRemediationEvidence
} = require("../services/remediationAuditService");

const {
    sendSuccess,
    sendError
} = require("../utils/response");

const {
    createReportSchema
} = require("../validation/reportValidation");

const { processReportImage } = require("../services/reportImageProcessor");
const { uploadToCloudinary, deleteFromCloudinary } = require("../utils/cloudinaryUpload");
const { isConfigured: cloudinaryConfigured } = require("../config/cloudinary");

const AppError = require("../utils/AppError");

const {
    saveSubscription,
    deactivateSubscription,
    getUserSubscriptions,
    broadcastAdvisoryPush,
    notifyIssueStatusChange,
} = require("../services/pushService");

const { runSystemDiagnosticDrill } = require("../services/diagnosticService");
const { generateExecutiveDossierData, renderExecutiveDossierHtml } = require("../services/dossierService");


// ======================================================
// REPORTS
// ======================================================


// ======================================================
// POST /api/reports
// Create a new report
// CITIZEN or ADMIN
// ======================================================

/**
 * @swagger
 * /api/reports:
 *   post:
 *     summary: Create a civic issue report
 *     description: Creates a report and associates it with an existing nearby CivicIssue or creates a new CivicIssue.
 *     tags:
 *       - Reports
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - title
 *               - description
 *               - category
 *               - latitude
 *               - longitude
 *             properties:
 *               title:
 *                 type: string
 *                 example: "Broken street light near bus stand"
 *               description:
 *                 type: string
 *                 example: "Street light is not working near the bus stand."
 *               category:
 *                 type: string
 *                 enum:
 *                   - ROAD
 *                   - SANITATION
 *                   - WATER
 *                   - LIGHTING
 *                 example: ROAD
 *               latitude:
 *                 type: number
 *                 example: 16.85
 *               longitude:
 *                 type: number
 *                 example: 77.72
 *               image:
 *                 type: string
 *                 example: "uploads/reports/streetlight.jpg"
 *     responses:
 *       201:
 *         description: Report created successfully
 *       400:
 *         description: Validation failed or invalid category
 *       401:
 *         description: Authentication required
 *       403:
 *         description: Access denied
 */

router.post(
    "/reports",
    authenticateToken,
    requireRole("CITIZEN", "ADMIN"),
    reportUploadLimiter,
    uploadReportImage,
    async (req, res, next) => {

        try {

            // Parse text fields from multipart form
            const title       = req.body.title;
            const description = req.body.description;
            const category    = req.body.category;
            const latitude    = Number(req.body.latitude);
            const longitude   = Number(req.body.longitude);

            // Manual validation (Joi validate middleware can't run before multer on multipart)
            const { error } = createReportSchema.validate({
                title,
                description,
                category,
                latitude,
                longitude
            });

            if (error) {
                return res.status(400).json({
                    success: false,
                    error: "Validation failed",
                    message: error.details[0].message,
                    details: error.details.map((d) => d.message)
                });
            }

            // Process and upload image if provided
            let attachment = null;

            if (req.file) {
                const processed = await processReportImage(req.file);

                const uploaded = await uploadToCloudinary(processed.buffer);

                attachment = {
                    originalFilename:    processed.originalFilename,
                    originalMimeType:    processed.originalMimeType,
                    mimeType:            processed.mimeType,
                    originalFileSizeBytes: processed.originalFileSizeBytes,
                    fileSizeBytes:       processed.fileSizeBytes,
                    width:               uploaded.width,
                    height:              uploaded.height,
                    sha256:              processed.sha256,
                    secureUrl:           uploaded.secureUrl,
                    publicId:            uploaded.publicId
                };
            }

            const report = await createReport(
                req.user.userId,
                title,
                description,
                category,
                latitude,
                longitude,
                null,       // legacy image field — unused
                attachment
            );

            return sendSuccess(
                res,
                201,
                "Report created successfully",
                report
            );

        }

        catch (error) {

            next(error);

        }

    }
);


// ======================================================
// CIVIC ISSUES
// ======================================================

// ======================================================
// GET /api/issues/nearby
// Find nearby open civic issues for duplicate warning
// PUBLIC
// lat, lng, category required; radius optional (metres, default 200)
// ======================================================

router.get(
    "/issues/nearby",
    async (req, res, next) => {

        try {

            const lat      = Number(req.query.lat);
            const lng      = Number(req.query.lng);
            const category = req.query.category;
            const radius   = Math.min(Number(req.query.radius) || 200, 1000); // max 1 km

            if (
                !Number.isFinite(lat) || lat < -90 || lat > 90 ||
                !Number.isFinite(lng) || lng < -180 || lng > 180
            ) {
                return next(new AppError("Valid lat and lng are required", 400));
            }

            const validCategories = ["ROAD", "SANITATION", "WATER", "LIGHTING"];

            if (category && !validCategories.includes(category)) {
                return next(new AppError("Invalid category", 400));
            }

            // Approximate degree-based radius (~111 km per degree latitude)
            const degreeRadius = radius / 111000;

            const conditions = [
                `latitude  BETWEEN $1 AND $2`,
                `longitude BETWEEN $3 AND $4`,
                `status != 'RESOLVED'`
            ];
            const values = [
                lat - degreeRadius,
                lat + degreeRadius,
                lng - degreeRadius,
                lng + degreeRadius
            ];

            if (category) {
                values.push(category);
                conditions.push(`category = $${values.length}`);
            }

            const query = `
                SELECT
                    id         AS issue_id,
                    title      AS issue_title,
                    category,
                    status,
                    latitude,
                    longitude,
                    report_count,
                    priority_score
                FROM civic_issues
                WHERE ${conditions.join(" AND ")}
                ORDER BY
                    (latitude - $1)*(latitude - $1) + (longitude - $3)*(longitude - $3) ASC
                LIMIT 5;
            `;

            const result = await pool.query(query, values);

            const issuesWithDistance = result.rows.map((row) => ({
                ...row,
                distance_meters: haversineDistance(lat, lng, Number(row.latitude), Number(row.longitude))
            })).sort((a, b) => a.distance_meters - b.distance_meters);

            return sendSuccess(
                res,
                200,
                "Nearby issues fetched successfully",
                issuesWithDistance
            );

        }

        catch (error) {

            next(error);

        }

    }
);


// ======================================================
// GET /api/issues/map
// Geographic endpoint for interactive map & cluster view
// PUBLIC
// ======================================================

router.get(
    "/issues/map",
    async (req, res, next) => {

        try {

            const {
                category,
                status,
                min_lat,
                max_lat,
                min_lng,
                max_lng
            } = req.query;

            const issues = await getMapIssues({
                category,
                status,
                min_lat,
                max_lat,
                min_lng,
                max_lng
            });

            return sendSuccess(
                res,
                200,
                "Map issues fetched successfully",
                issues
            );

        }

        catch (error) {

            next(error);

        }

    }
);


// ======================================================
// GET /api/issues/hotspots
// Spatial Hotspot & Chronic Recurrence Detection API
// Returns clustered issue zones with municipal engineering recommendations
// PUBLIC / AUTHORITIES
// ======================================================

router.get(
    "/issues/hotspots",
    async (req, res, next) => {
        try {
            const { category, radius, minCount, days, status } = req.query;

            const result = await detectHotspots({
                category: category || null,
                radiusMeters: radius ? Number(radius) : 300,
                minIssues: minCount ? Number(minCount) : 2,
                days: days !== undefined ? Number(days) : 60,
                status: status || null
            });

            return sendSuccess(
                res,
                200,
                "Hotspot clusters fetched successfully",
                result
            );
        } catch (error) {
            next(error);
        }
    }
);


// ======================================================
// POST /api/ai/analyze
// Real-time AI classification & hazard detection
// PUBLIC / AUTHENTICATED
// ======================================================

router.post(
    "/ai/analyze",
    async (req, res, next) => {

        try {

            const { title, description } = req.body;
            const analysis = analyzeText(title, description);

            return sendSuccess(
                res,
                200,
                "AI analysis generated successfully",
                analysis
            );

        }

        catch (error) {

            next(error);

        }

    }
);

// ======================================================
// POST /api/ai/translate
// Trilingual civic grievance NLP translation (en, hi, kn)
// PUBLIC / AUTHENTICATED (DAY 110)
// ======================================================

router.post(
    "/ai/translate",
    async (req, res, next) => {
        try {
            const { text, targetLang, sourceLang } = req.body;
            if (!text) {
                return sendError(res, 400, "text is required for translation.");
            }
            const result = translateGrievanceText({ text, targetLang: targetLang || "en", sourceLang });
            return sendSuccess(res, 200, "Civic translation completed successfully", result);
        } catch (error) {
            next(error);
        }
    }
);

// ======================================================
// POST /api/ai/spam-check
// AI Spam, Fraud & Content Anomaly Screening
// AUTHENTICATED (DAY 110)
// ======================================================

router.post(
    "/ai/spam-check",
    authenticateToken,
    async (req, res, next) => {
        try {
            const { title, description, latitude, longitude } = req.body;
            const result = detectSpamAndAnomaly({ title, description, latitude, longitude });
            return sendSuccess(res, 200, "Spam check completed successfully", result);
        } catch (error) {
            next(error);
        }
    }
);

// ======================================================
// GET /api/issues/:id/briefing
// Executive Incident Triage Briefing for Authority Operations
// AUTHENTICATED (DAY 110)
// ======================================================

router.get(
    "/issues/:id/briefing",
    authenticateToken,
    validateId,
    async (req, res, next) => {
        try {
            const access = await resolveIssueReadAccess(req.params.id, req.user);
            const briefing = await getIssueIncidentBriefing(req.params.id);
            if (access.tier === "CITIZEN_NON_OWNER") {
                briefing.communityExcerpts = [];
            }
            return sendSuccess(res, 200, "Incident briefing generated successfully", briefing);
        } catch (error) {
            next(error);
        }
    }
);


// ======================================================
// POST /api/issues/:id/ai-feedback
// Record human officer override / feedback on AI
// ADMIN ONLY
// ======================================================

router.post(
    "/issues/:id/ai-feedback",
    authenticateToken,
    requireRole("ADMIN"),
    validateId,
    async (req, res, next) => {

        try {

            const {
                assessment_id,
                is_accurate,
                corrected_category,
                corrected_severity,
                feedback_notes
            } = req.body;

            const feedback = await recordAiFeedback(
                assessment_id,
                req.user.userId,
                {
                    is_accurate,
                    corrected_category,
                    corrected_severity,
                    feedback_notes
                }
            );

            return sendSuccess(
                res,
                201,
                "AI feedback recorded successfully",
                feedback
            );

        }

        catch (error) {

            next(error);

        }

    }
);

// ======================================================
// POST /api/reports/ai-precheck
// Real-time AI Triage Pre-check for Citizens
// PUBLIC or AUTHENTICATED
// ======================================================

router.post(
    "/reports/ai-precheck",
    async (req, res, next) => {
        try {
            const { title = "", description = "", latitude, longitude } = req.body;

            let recurrenceCount = 0;
            if (latitude && longitude && !isNaN(Number(latitude)) && !isNaN(Number(longitude))) {
                try {
                    const { checkLocationRecurrence } = require("../services/gisService");
                    const recurrence = await checkLocationRecurrence({
                        latitude: Number(latitude),
                        longitude: Number(longitude),
                        radiusMeters: 200,
                        days: 60
                    });
                    recurrenceCount = recurrence.recurrenceCount;
                } catch {
                    recurrenceCount = 0;
                }
            }

            const analysis = analyzeText(title, description, { recurrenceCount });

            let detectedWard = null;
            if (latitude && longitude && !isNaN(Number(latitude)) && !isNaN(Number(longitude))) {
                detectedWard = await findWardByCoordinates(Number(latitude), Number(longitude)).catch(() => null);
            }

            return sendSuccess(
                res,
                200,
                "AI triage assessment generated",
                {
                    ...analysis,
                    detectedWard
                }
            );
        } catch (error) {
            next(error);
        }
    }
);


// ======================================================
// GET /api/issues
// Get all CivicIssues
// PUBLIC
// ======================================================

/**
 * @swagger
 * /api/issues:
 *   get:
 *     summary: Get civic issues
 *     description: Returns civic issues with optional search, filtering, sorting, and pagination.
 *     tags:
 *       - Issues
 *
 *     parameters:
 *       - in: query
 *         name: search
 *         required: false
 *         description: Search issues by title.
 *         schema:
 *           type: string
 *           minLength: 1
 *           maxLength: 100
 *         example: street
 *
 *       - in: query
 *         name: category
 *         required: false
 *         description: Filter issues by category.
 *         schema:
 *           type: string
 *           enum:
 *             - ROAD
 *             - SANITATION
 *             - WATER
 *             - LIGHTING
 *         example: ROAD
 *
 *       - in: query
 *         name: status
 *         required: false
 *         description: Filter issues by status.
 *         schema:
 *           type: string
 *           enum:
 *             - OPEN
 *             - IN_PROGRESS
 *             - RESOLVED
 *         example: IN_PROGRESS
 *
 *       - in: query
 *         name: page
 *         required: false
 *         description: Page number.
 *         schema:
 *           type: integer
 *           minimum: 1
 *           default: 1
 *         example: 1
 *
 *       - in: query
 *         name: limit
 *         required: false
 *         description: Number of issues per page. Maximum 50.
 *         schema:
 *           type: integer
 *           minimum: 1
 *           maximum: 50
 *           default: 10
 *         example: 10
 *
 *       - in: query
 *         name: sortBy
 *         required: false
 *         description: Field used to sort the issues.
 *         schema:
 *           type: string
 *           enum:
 *             - id
 *             - priority_score
 *             - report_count
 *         example: report_count
 *
 *       - in: query
 *         name: order
 *         required: false
 *         description: Sort direction.
 *         schema:
 *           type: string
 *           enum:
 *             - asc
 *             - desc
 *         example: desc
 *
 *     responses:
 *       200:
 *         description: Issues fetched successfully
 *       400:
 *         description: Invalid query parameters
 */

router.get(
    "/issues",
    validate(issueFilterSchema, "query"),
    async (req, res, next) => {

        try {

            const page = req.query.page;
            const limit = req.query.limit;
            const search = req.query.search;

            const category = req.query.category;
            const status = req.query.status;
            const department_id = req.query.department_id;
            const ward_id = req.query.ward_id;
            const assigned_to = req.query.assigned_to;
            const is_escalated = req.query.is_escalated;

            const sortBy = req.query.sortBy;
            const order = req.query.order;

            const issues = await getAllIssues(
                page,
                limit,
                search,
                category,
                status,
                sortBy,
                order,
                department_id,
                ward_id,
                assigned_to,
                is_escalated
            );

            return sendSuccess(
                res,
                200,
                "Issues fetched successfully",
                issues
            );

        }

        catch (error) {

            next(error);

        }

    }
);


// ======================================================
// GET /api/issues/:id
// Get complete CivicIssue details
// AUTHENTICATED USERS
// ======================================================

async function resolveIssueReadAccess(issueId, user) {
    if (!user) {
        const err = new Error("Authentication required");
        err.statusCode = 401;
        throw err;
    }

    if (user.role === "ADMIN") {
        return { tier: "ADMIN" };
    }

    const issueRes = await pool.query(
        "SELECT id, department_id FROM civic_issues WHERE id = $1 LIMIT 1;",
        [issueId]
    );
    if (issueRes.rows.length === 0) {
        return { tier: "NOT_FOUND" }; // Let service throw standard 404
    }

    const issue = issueRes.rows[0];

    if (user.role === "OFFICER" || user.role === "SUPERVISOR") {
        const deptRes = await pool.query(
            "SELECT department_id FROM department_members WHERE user_id = $1;",
            [user.userId]
        );
        const deptIds = deptRes.rows.map((r) => r.department_id);
        if (!deptIds.includes(issue.department_id)) {
            const err = new Error("Access denied: issue belongs to a different department");
            err.statusCode = 403;
            throw err;
        }
        return { tier: "STAFF" };
    }

    // CITIZEN: verify caller submitted at least one report linked to this civic issue
    const ownerRes = await pool.query(
        "SELECT 1 FROM reports WHERE civic_issue_id = $1 AND user_id = $2 LIMIT 1;",
        [issueId, user.userId]
    );
    if (ownerRes.rows.length > 0) {
        return { tier: "CITIZEN_OWNER" };
    }

    return { tier: "CITIZEN_NON_OWNER" };
}

function redactIssueDetailsForCitizen(details, userId) {
    if (!details || !details.issue) return details;
    const {
        remediation_cost: _cost,
        remediation_notes: _notes,
        ...safeIssue
    } = details.issue;

    return {
        ...details,
        issue: safeIssue,
        // Expose only the requesting citizen's own reports
        reports: Array.isArray(details.reports)
            ? details.reports.filter((r) => Number(r.user_id) === Number(userId))
            : [],
        // Strip internal staff assignments, officer emails & internal audit logs
        assignments: [],
        auditLogs: [],
        aiAssessment: details.aiAssessment
            ? {
                predicted_category: details.aiAssessment.predicted_category,
                predicted_severity: details.aiAssessment.predicted_severity,
                recommended_department: details.aiAssessment.recommended_department
            }
            : null
    };
}

router.get(
    "/issues/:id",
    authenticateToken,
    validateId,
    async (req, res, next) => {

        try {

            const issueId = req.params.id;
            const access = await resolveIssueReadAccess(issueId, req.user);

            if (access.tier === "CITIZEN_NON_OWNER") {
                return res.status(403).json({
                    success: false,
                    message: "Access denied: you can only view internal details for issues you reported"
                });
            }

            const issueDetails = await getIssueDetails(
                issueId
            );

            const payload = access.tier === "CITIZEN_OWNER"
                ? redactIssueDetailsForCitizen(issueDetails, req.user.userId)
                : issueDetails;

            return sendSuccess(
                res,
                200,
                "Issue details fetched successfully",
                payload
            );

        }

        catch (error) {

            next(error);

        }

    }
);


// ======================================================
// PATCH /api/issues/:id/status
// Change CivicIssue status
// ADMIN ONLY
// ======================================================

async function assertIssueInDepartmentScope(issueId, userDepartmentIds) {
    if (!Array.isArray(userDepartmentIds)) return; // ADMIN has citywide scope (null)
    const issueRes = await pool.query(
        "SELECT department_id FROM civic_issues WHERE id = $1 LIMIT 1;",
        [issueId]
    );
    if (issueRes.rows.length > 0 && !userDepartmentIds.includes(issueRes.rows[0].department_id)) {
        const err = new Error("Access denied: issue belongs to a different department");
        err.statusCode = 403;
        throw err;
    }
}

router.patch(
    "/issues/:id/status",
    authenticateToken,
    requireRole("ADMIN", "SUPERVISOR", "OFFICER"),
    requireDepartmentScope(),
    validateId,
    validate(updateIssueStatusSchema),
    async (req, res, next) => {

        try {

            const issueId = req.params.id;
            await assertIssueInDepartmentScope(issueId, req.userDepartmentIds);

            const {
                status,
                note
            } = req.body;


            const result = await updateIssueStatus(
                issueId,
                status,
                req.user.userId,
                note
            );


            return sendSuccess(
                res,
                200,
                "Issue status updated successfully",
                result
            );

        }

        catch (error) {

            next(error);

        }

    }
);


// ======================================================
// POST /api/issues/:id/assign
// Assign CivicIssue to an officer
// ADMIN ONLY
// ======================================================

router.post(
    "/issues/:id/assign",
    authenticateToken,
    requireRole("ADMIN", "SUPERVISOR"),
    requireDepartmentScope(),
    validateId,
    validate(assignIssueSchema),
    async (req, res, next) => {

        try {

            const issueId = req.params.id;
            await assertIssueInDepartmentScope(issueId, req.userDepartmentIds);
            const { assigned_to, notes } = req.body;

            const result = await assignIssue(
                issueId,
                assigned_to,
                req.user.userId,
                notes
            );

            return sendSuccess(
                res,
                200,
                "Issue assigned successfully",
                result
            );

        }

        catch (error) {

            next(error);

        }

    }
);


// ======================================================
// GET /api/admin/stats
// Get aggregate statistics for authority dashboard
// ADMIN ONLY
// ======================================================

router.get(
    "/admin/stats",
    authenticateToken,
    requireRole("ADMIN", "SUPERVISOR", "OFFICER"),
    requireDepartmentScope(),
    async (req, res, next) => {

        try {

            const stats = await getAdminStats({
                departmentIds: req.userDepartmentIds
            });

            return sendSuccess(
                res,
                200,
                "Admin statistics fetched successfully",
                stats
            );

        }

        catch (error) {

            next(error);

        }

    }
);


// ======================================================
// GET /api/admin/officers
// Get all officers available for assignment
// ADMIN ONLY
// ======================================================

router.get(
    "/admin/officers",
    authenticateToken,
    requireRole("ADMIN"),
    async (req, res, next) => {

        try {

            const officers = await getAllOfficers();

            return sendSuccess(
                res,
                200,
                "Officers fetched successfully",
                officers
            );

        }

        catch (error) {

            next(error);

        }

    }
);


// ======================================================
// GET /api/departments
// Get all departments
// PUBLIC
// ======================================================

router.get(
    "/departments",
    async (req, res, next) => {

        try {

            const depts = await getDepartments();

            return sendSuccess(
                res,
                200,
                "Departments fetched successfully",
                depts
            );

        }

        catch (error) {

            next(error);

        }

    }
);


// ======================================================
// GET /api/wards
// List all registered municipal wards and zones
// PUBLIC
// ======================================================

router.get(
    "/wards",
    async (req, res, next) => {
        try {
            const wards = await getAllWards();
            return sendSuccess(
                res,
                200,
                "Municipal wards fetched successfully",
                wards
            );
        } catch (error) {
            next(error);
        }
    }
);

// ======================================================
// GET /api/wards/:id/analytics
// Get performance and grievance health analytics for a ward
// PUBLIC / AUTHORITIES
// ======================================================

router.get(
    "/wards/:id/analytics",
    async (req, res, next) => {
        try {
            const ward = await getWardAnalytics(req.params.id);
            if (!ward) {
                return sendError(res, 404, "Municipal ward not found");
            }
            return sendSuccess(
                res,
                200,
                "Ward analytics fetched successfully",
                ward
            );
        } catch (error) {
            next(error);
        }
    }
);

// ======================================================
// GET /api/wards/:id/issues
// Public neighborhood feed of issues in a specific ward
// PUBLIC
// ======================================================

router.get(
    "/wards/:id/issues",
    validateId,
    async (req, res, next) => {
        try {
            const { page = 1, limit = 20, status } = req.query;
            const data = await getWardIssues(req.params.id, { page, limit, status });
            return sendSuccess(
                res,
                200,
                "Ward issues fetched successfully",
                data
            );
        } catch (error) {
            next(error);
        }
    }
);

// ======================================================
// POST /api/issues/:id/upvote
// Toggle citizen corroboration upvote (+1)
// AUTHENTICATED
// ======================================================

router.post(
    "/issues/:id/upvote",
    authenticateToken,
    validateId,
    async (req, res, next) => {
        try {
            const result = await toggleIssueUpvote(req.user.id, req.params.id);
            return sendSuccess(
                res,
                200,
                result.upvoted ? "Issue upvoted successfully" : "Upvote removed",
                result
            );
        } catch (error) {
            next(error);
        }
    }
);

// ======================================================
// GET /api/issues/:id/upvote-status
// Check upvote status for current user
// PUBLIC / AUTHENTICATED
// ======================================================

router.get(
    "/issues/:id/upvote-status",
    validateId,
    async (req, res, next) => {
        try {
            let userId = null;
            const authHeader = req.headers.authorization;
            if (authHeader && authHeader.startsWith("Bearer ")) {
                try {
                    const jwt = require("jsonwebtoken");
                    const config = require("../config/config");
                    const token = authHeader.split(" ")[1];
                    const decoded = jwt.verify(token, config.jwt.secret);
                    userId = decoded.id;
                } catch {}
            }
            const result = await getIssueUpvoteStatus(userId, req.params.id);
            return sendSuccess(
                res,
                200,
                "Upvote status retrieved",
                result
            );
        } catch (error) {
            next(error);
        }
    }
);

// ======================================================
// GET /api/issues/:id/comments
// Retrieves community discussion notes and official responses
// PUBLIC / AUTHENTICATED
// ======================================================

router.get(
    "/issues/:id/comments",
    validateId,
    async (req, res, next) => {
        try {
            const comments = await getIssueComments(req.params.id);
            return sendSuccess(
                res,
                200,
                "Issue comments retrieved",
                comments
            );
        } catch (error) {
            next(error);
        }
    }
);

// ======================================================
// POST /api/issues/:id/comments
// Post a community update or official progress response
// AUTHENTICATED (CITIZEN or ADMIN)
// ======================================================

router.post(
    "/issues/:id/comments",
    authenticateToken,
    validateId,
    async (req, res, next) => {
        try {
            const { comment } = req.body;
            const newComment = await addIssueComment(
                req.params.id,
                req.user.userId,
                req.user.role,
                comment
            );
            return sendSuccess(
                res,
                201,
                "Comment posted successfully",
                newComment
            );
        } catch (error) {
            next(error);
        }
    }
);


// ======================================================
// STATUS HISTORY
// ======================================================


// ======================================================
// GET /api/issues/:id/history
// Get status history
// AUTHENTICATED USERS
// ======================================================

router.get(
    "/issues/:id/history",
    authenticateToken,
    validateId,
    async (req, res, next) => {

        try {

            const issueId = req.params.id;
            const access = await resolveIssueReadAccess(issueId, req.user);
            if (access.tier === "CITIZEN_NON_OWNER") {
                return res.status(403).json({
                    success: false,
                    message: "Access denied: use /api/public/issues/:id for public timeline tracking"
                });
            }

            const history = await getIssueHistory(issueId);


            return sendSuccess(
                res,
                200,
                "Status history fetched successfully",
                history
            );

        }

        catch (error) {

            next(error);

        }

    }
);


// ======================================================
// EVIDENCE
// ======================================================


// ======================================================
// POST /api/issues/:id/evidence
// Upload evidence
// ADMIN ONLY
// ======================================================

router.post(
    "/issues/:id/evidence",
    authenticateToken,
    requireRole("ADMIN", "SUPERVISOR", "OFFICER"),
    requireDepartmentScope(),
    validateId,
    uploadEvidenceImage,
    async (req, res, next) => {
        let uploadedPublicId = null;

        try {
            const civicIssueId = req.params.id;
            await assertIssueInDepartmentScope(civicIssueId, req.userDepartmentIds);

            if (!req.file && req.body?.image === "multipart-upload") {
                return res.status(400).json({
                    success: false,
                    error: "Validation failed",
                    message: "Validation failed",
                    details: ["\"image\" must be a valid HTTPS URL"]
                });
            }

            const { error, value } = uploadEvidenceSchema.validate(
                {
                    image: req.file ? "multipart-upload" : req.body?.image,
                    description: req.body?.description
                },
                { abortEarly: false, stripUnknown: true }
            );

            if (error) {
                return res.status(400).json({
                    success: false,
                    error: "Validation failed",
                    message: "Validation failed",
                    details: error.details.map((d) => d.message)
                });
            }

            let imageValue = value.image;
            let evidenceMeta = null;

            if (req.file) {
                const processed = await processReportImage(req.file);
                const uploaded = await uploadToCloudinary(processed.buffer, "seefixit/evidence");
                uploadedPublicId = uploaded.publicId;
                imageValue = uploaded.secureUrl;
                evidenceMeta = {
                    publicId: uploaded.publicId,
                    sha256: processed.sha256,
                    mimeType: processed.mimeType,
                    fileSizeBytes: processed.fileSizeBytes,
                    width: uploaded.width || processed.width,
                    height: uploaded.height || processed.height,
                    storageProvider: "cloudinary"
                };
            }

            const evidence = await uploadEvidence(
                civicIssueId,
                req.user.userId,
                imageValue,
                value.description,
                evidenceMeta
            );

            return sendSuccess(
                res,
                201,
                "Evidence uploaded successfully",
                evidence
            );
        } catch (error) {
            if (uploadedPublicId) {
                await deleteFromCloudinary(uploadedPublicId);
            }
            next(error);
        }
    }
);


// ======================================================
// GET /api/issues/:id/evidence
// Get evidence
// AUTHENTICATED USERS
// ======================================================

router.get(
    "/issues/:id/evidence",
    authenticateToken,
    validateId,
    async (req, res, next) => {

        try {

            const issueId = req.params.id;
            const access = await resolveIssueReadAccess(issueId, req.user);
            if (access.tier === "CITIZEN_NON_OWNER") {
                return res.status(403).json({
                    success: false,
                    message: "Access denied: you can only view internal evidence for issues you reported"
                });
            }

            const evidence = await getIssueEvidence(issueId);


            return sendSuccess(
                res,
                200,
                "Evidence fetched successfully",
                evidence
            );

        }

        catch (error) {

            next(error);

        }

    }
);


// ======================================================
// MY REPORTS
// ======================================================


// ======================================================
// GET /api/my-reports
// Get reports created by logged-in citizen
// CITIZEN ONLY
// ======================================================

router.get(
    "/my-reports",
    authenticateToken,
    requireRole("CITIZEN"),
    async (req, res, next) => {

        try {

            const reports = await getMyReports(
                req.user.userId
            );


            return sendSuccess(
                res,
                200,
                "Your reports fetched successfully",
                reports
            );

        }

        catch (error) {

            next(error);

        }

    }
);


// ======================================================
// GET /api/my-reports/:id
// Get one report belonging to logged-in citizen
// CITIZEN ONLY
// ======================================================

router.get(
    "/my-reports/:id",
    authenticateToken,
    requireRole("CITIZEN"),
    validateId,
    async (req, res, next) => {

        try {

            const reportId = req.params.id;


            const report = await getMyReportById(
                reportId,
                req.user.userId
            );


            return sendSuccess(
                res,
                200,
                "Report fetched successfully",
                report
            );

        }

        catch (error) {

            next(error);

        }

    }
);


// ======================================================
// CITIZEN RESOLUTION FEEDBACK & REOPEN ROUTES
// ======================================================

router.post(
    "/issues/:id/feedback",
    authenticateToken,
    validateId,
    async (req, res, next) => {
        try {
            const { rating, comment, is_satisfied } = req.body;
            if (!rating || rating < 1 || rating > 5) {
                return sendError(res, 400, "Rating between 1 and 5 is required");
            }
            const feedback = await submitResolutionFeedback({
                civicIssueId: req.params.id,
                userId: req.user.userId,
                rating: parseInt(rating, 10),
                comment,
                isSatisfied: is_satisfied
            });
            return sendSuccess(res, 201, "Feedback submitted successfully", feedback);
        } catch (err) {
            next(err);
        }
    }
);

router.get(
    "/issues/:id/feedback",
    authenticateToken,
    validateId,
    async (req, res, next) => {
        try {
            const list = await getResolutionFeedback(req.params.id);
            return sendSuccess(res, 200, "Feedback retrieved", list);
        } catch (err) {
            next(err);
        }
    }
);

router.post(
    "/issues/:id/reopen",
    authenticateToken,
    validateId,
    async (req, res, next) => {
        try {
            const { reason, evidenceUrl } = req.body;
            const result = await reopenIssueByCitizen({
                civicIssueId: req.params.id,
                userId: req.user.userId,
                reason,
                evidenceUrl
            });
            return sendSuccess(res, 200, "Issue reopened successfully", result);
        } catch (err) {
            next(err);
        }
    }
);

// ======================================================
// NOTIFICATIONS ROUTES
// ======================================================

router.get(
    "/notifications",
    authenticateToken,
    async (req, res, next) => {
        try {
            const limit = Math.min(parseInt(req.query.limit, 10) || 20, 50);
            const offset = parseInt(req.query.offset, 10) || 0;
            const result = await getUserNotifications(req.user.userId, limit, offset);
            return sendSuccess(res, 200, "Notifications fetched", result);
        } catch (err) {
            next(err);
        }
    }
);

router.patch(
    "/notifications/:id/read",
    authenticateToken,
    async (req, res, next) => {
        try {
            const updated = await markNotificationAsRead(req.params.id, req.user.userId);
            return sendSuccess(res, 200, "Notification marked as read", updated);
        } catch (err) {
            next(err);
        }
    }
);

router.patch(
    "/notifications/read-all",
    authenticateToken,
    async (req, res, next) => {
        try {
            await markAllNotificationsAsRead(req.user.userId);
            return sendSuccess(res, 200, "All notifications marked as read");
        } catch (err) {
            next(err);
        }
    }
);

// ======================================================
// CATEGORIES & SLA CONFIGURATION
// ======================================================

router.get("/categories", async (req, res, next) => {
    try {
        const includeInactive = req.query.all === "true";
        const categories = await getCategories(includeInactive);
        return sendSuccess(res, 200, "Categories fetched successfully", categories);
    } catch (err) {
        next(err);
    }
});

router.post(
    "/admin/categories",
    authenticateToken,
    requireRole("ADMIN"),
    async (req, res, next) => {
        try {
            const { code, name, description, icon, department_id, sla_hours } = req.body;
            if (!code || !name || !department_id) {
                return sendError(res, 400, "code, name, and department_id are required");
            }
            const created = await createCategory({
                code,
                name,
                description,
                icon,
                departmentId: department_id,
                slaHours: sla_hours
            });
            return sendSuccess(res, 201, "Category created successfully", created);
        } catch (err) {
            next(err);
        }
    }
);

router.patch(
    "/admin/categories/:code",
    authenticateToken,
    requireRole("ADMIN"),
    async (req, res, next) => {
        try {
            const { name, description, icon, department_id, sla_hours, is_active } = req.body;
            const updated = await updateCategory(req.params.code, {
                name,
                description,
                icon,
                departmentId: department_id,
                slaHours: sla_hours,
                isActive: is_active
            });
            return sendSuccess(res, 200, "Category updated successfully", updated);
        } catch (err) {
            next(err);
        }
    }
);

// ======================================================
// MUNICIPAL ANALYTICS & SLA PERFORMANCE
// ======================================================

router.get(
    "/admin/analytics",
    authenticateToken,
    requireRole("ADMIN"),
    async (req, res, next) => {
        try {
            const analytics = await getMunicipalAnalytics();
            return sendSuccess(res, 200, "Municipal analytics fetched successfully", analytics);
        } catch (err) {
            next(err);
        }
    }
);

// ======================================================
// POST /api/admin/sla/scan
// Triggers an SLA escalation scan across all active complaints
// ADMIN ONLY
// ======================================================

router.post(
    "/admin/sla/scan",
    authenticateToken,
    requireRole("ADMIN"),
    async (req, res, next) => {
        try {
            const result = await runSlaEscalationScan();
            return sendSuccess(res, 200, "SLA escalation scan completed successfully", result);
        } catch (error) {
            next(error);
        }
    }
);

// ======================================================
// GET /api/admin/sla/escalations
// Retrieves aggregate stats and list of escalated issues
// ADMIN ONLY
// ======================================================

router.get(
    "/admin/sla/escalations",
    authenticateToken,
    requireRole("ADMIN"),
    async (req, res, next) => {
        try {
            const stats = await getEscalationStats();
            const issues = await getEscalatedIssues({
                limit: req.query.limit || 50,
                offset: req.query.offset || 0
            });
            return sendSuccess(res, 200, "Escalations fetched successfully", { stats, issues });
        } catch (error) {
            next(error);
        }
    }
);

// ======================================================
// PUBLIC TRANSPARENCY TRACKER
// ======================================================

router.get(
    "/public/issues/:id",
    validateId,
    async (req, res, next) => {
        try {
            const data = await getPublicIssueTracking(req.params.id);
            return sendSuccess(res, 200, "Public issue tracking fetched", data);
        } catch (err) {
            next(err);
        }
    }
);

// ======================================================
// MUNICIPAL GIS & CSV DATA EXPORT
// ======================================================

router.get(
    "/admin/export/geojson",
    authenticateToken,
    requireRole("ADMIN"),
    async (req, res, next) => {
        try {
            const geojson = await exportIssuesGeoJson(req.query);
            res.setHeader("Content-Type", "application/geo+json");
            res.setHeader("Content-Disposition", 'attachment; filename="seefixit_issues.geojson"');
            return res.status(200).json(geojson);
        } catch (err) {
            next(err);
        }
    }
);

router.get(
    "/admin/export/csv",
    authenticateToken,
    requireRole("ADMIN"),
    async (req, res, next) => {
        try {
            const csvData = await exportIssuesCsv(req.query);
            res.setHeader("Content-Type", "text/csv");
            res.setHeader("Content-Disposition", 'attachment; filename="seefixit_issues_export.csv"');
            return res.status(200).send(csvData);
        } catch (err) {
            next(err);
        }
    }
);

// ======================================================
// MUNICIPAL OUTBOUND WEBHOOKS
// ======================================================

router.get(
    "/admin/webhooks",
    authenticateToken,
    requireRole("ADMIN"),
    async (req, res, next) => {
        try {
            const webhooks = await listWebhooks();
            return sendSuccess(res, 200, "Municipal webhooks retrieved", webhooks);
        } catch (err) {
            next(err);
        }
    }
);

router.post(
    "/admin/webhooks",
    authenticateToken,
    requireRole("ADMIN"),
    async (req, res, next) => {
        try {
            const { name, targetUrl, secretKey, events } = req.body;
            const webhook = await registerWebhook({ name, targetUrl, secretKey, events });
            return sendSuccess(res, 201, "Municipal webhook registered successfully", webhook);
        } catch (err) {
            next(err);
        }
    }
);

router.delete(
    "/admin/webhooks/:id",
    authenticateToken,
    requireRole("ADMIN"),
    async (req, res, next) => {
        try {
            const deleted = await deleteWebhook(req.params.id);
            return sendSuccess(res, 200, "Municipal webhook removed", deleted);
        } catch (err) {
            next(err);
        }
    }
);

router.post(
    "/admin/webhooks/:id/test",
    authenticateToken,
    requireRole("ADMIN"),
    async (req, res, next) => {
        try {
            const dispatchResult = await dispatchWebhookEvent("TEST_PING", {
                message: "SeeFixit Municipal Dispatch ping test",
                webhookId: Number(req.params.id),
                timestamp: new Date().toISOString()
            });
            return sendSuccess(res, 200, "Webhook test dispatch initiated", dispatchResult);
        } catch (err) {
            next(err);
        }
    }
);

// ======================================================
// SYSTEM OBSERVABILITY & ARCHIVAL RETENTION
// ======================================================

router.get(
    "/admin/system/metrics",
    authenticateToken,
    requireRole("ADMIN"),
    async (req, res, next) => {
        try {
            const metrics = await getSystemMetrics();
            return sendSuccess(res, 200, "System metrics retrieved", metrics);
        } catch (err) {
            next(err);
        }
    }
);

router.post(
    "/admin/system/archive",
    authenticateToken,
    requireRole("ADMIN"),
    async (req, res, next) => {
        try {
            const { retentionDays, dryRun } = req.body;
            const result = await archiveResolvedIssues({
                retentionDays,
                dryRun: Boolean(dryRun),
                performedByUserId: req.user.userId
            });
            return sendSuccess(res, 200, "Archival policy evaluated", result);
        } catch (err) {
            next(err);
        }
    }
);

// ======================================================
// PREDICTIVE SLA FORECAST & WORK ORDER DISPATCH
// ======================================================

router.get(
    "/admin/sla/forecast",
    authenticateToken,
    requireRole("ADMIN"),
    async (req, res, next) => {
        try {
            const horizonHours = req.query.horizonHours ? Number(req.query.horizonHours) : 12;
            const forecast = await getSlaBreachForecast({ horizonHours });
            return sendSuccess(res, 200, "SLA breach forecast generated", forecast);
        } catch (err) {
            next(err);
        }
    }
);

router.get(
    "/issues/:id/work-order",
    authenticateToken,
    requireRole("ADMIN"),
    async (req, res, next) => {
        try {
            const issueId = Number(req.params.id);
            if (!issueId || Number.isNaN(issueId)) {
                return sendError(res, 400, "Invalid issue ID");
            }

            const workOrder = await generateWorkOrderData(issueId);

            if (req.query.format === "json") {
                return sendSuccess(res, 200, "Work order data retrieved", workOrder);
            }

            const html = renderWorkOrderHtml(workOrder);
            res.setHeader("Content-Type", "text/html; charset=utf-8");
            return res.status(200).send(html);
        } catch (err) {
            next(err);
        }
    }
);

// ======================================================
// MUNICIPAL PUBLIC ADVISORIES & EMERGENCY BROADCASTS
// ======================================================

router.get(
    "/advisories/active",
    async (req, res, next) => {
        try {
            const { wardId, category } = req.query;
            const advisories = await getActiveAdvisories({ wardId, category });
            return sendSuccess(res, 200, "Active municipal advisories retrieved", advisories);
        } catch (err) {
            next(err);
        }
    }
);

router.get(
    "/admin/advisories",
    authenticateToken,
    requireRole("ADMIN"),
    async (req, res, next) => {
        try {
            const { limit, offset } = req.query;
            const advisories = await getAllAdvisories({ limit, offset });
            return sendSuccess(res, 200, "Municipal advisories retrieved", advisories);
        } catch (err) {
            next(err);
        }
    }
);

router.post(
    "/admin/advisories",
    authenticateToken,
    requireRole("ADMIN"),
    async (req, res, next) => {
        try {
            const { title, message, severity, wardId, category, expiresAt } = req.body;
            const advisory = await createAdvisory({
                title,
                message,
                severity,
                wardId,
                category,
                expiresAt,
                createdBy: req.user.userId
            });
            return sendSuccess(res, 201, "Municipal advisory published", advisory);
        } catch (err) {
            next(err);
        }
    }
);

router.patch(
    "/admin/advisories/:id/deactivate",
    authenticateToken,
    requireRole("ADMIN"),
    async (req, res, next) => {
        try {
            const advisoryId = Number(req.params.id);
            if (!advisoryId || Number.isNaN(advisoryId)) {
                return sendError(res, 400, "Invalid advisory ID");
            }
            const result = await deactivateAdvisory(advisoryId, req.user.userId);
            return sendSuccess(res, 200, "Municipal advisory deactivated", result);
        } catch (err) {
            next(err);
        }
    }
);

// ======================================================
// SMS & WHATSAPP CITIZEN NOTIFICATION GATEWAY
// ======================================================

router.get(
    "/admin/sms/dispatches",
    authenticateToken,
    requireRole("ADMIN"),
    async (req, res, next) => {
        try {
            const dispatches = getRecentDispatches();
            return sendSuccess(res, 200, "Recent SMS/WhatsApp dispatches retrieved", dispatches);
        } catch (err) {
            next(err);
        }
    }
);

router.post(
    "/admin/sms/test",
    authenticateToken,
    requireRole("ADMIN"),
    async (req, res, next) => {
        try {
            const { toPhone, channel, templateName, params } = req.body;
            let record;
            if (channel === "WHATSAPP") {
                record = await sendWhatsApp({
                    toPhone,
                    templateName: templateName || "GRIEVANCE_REGISTERED",
                    params: params || { id: 101, category: "ROAD", ward: "Koramangala", url: "https://seefixit.gov.in/track/101" }
                });
            } else {
                record = await sendSms({
                    toPhone,
                    templateName: templateName || "GRIEVANCE_REGISTERED",
                    params: params || { id: 101, category: "ROAD", ward: "Koramangala", url: "https://seefixit.gov.in/track/101" }
                });
            }
            return sendSuccess(res, 200, "Gateway notification dispatched", record);
        } catch (err) {
            next(err);
        }
    }
);

// ======================================================
// DISASTER RECOVERY & IMMUTABLE BACKUP SNAPSHOTS
// ======================================================

router.get(
    "/admin/system/backups",
    authenticateToken,
    requireRole("ADMIN"),
    async (req, res, next) => {
        try {
            const overview = getDisasterRecoveryOverview();
            const snapshots = listBackupSnapshots();
            return sendSuccess(res, 200, "Disaster recovery backups retrieved", {
                overview,
                snapshots
            });
        } catch (err) {
            next(err);
        }
    }
);

router.post(
    "/admin/system/backups",
    authenticateToken,
    requireRole("ADMIN"),
    async (req, res, next) => {
        try {
            const snapshot = await createBackupSnapshot({
                performedByUserId: req.user.userId
            });
            return sendSuccess(res, 201, "Municipal database snapshot created", snapshot);
        } catch (err) {
            next(err);
        }
    }
);

router.get(
    "/admin/system/backups/:filename/verify",
    authenticateToken,
    requireRole("ADMIN"),
    async (req, res, next) => {
        try {
            const verification = verifySnapshotIntegrity(req.params.filename);
            return sendSuccess(res, 200, "Snapshot integrity verification completed", verification);
        } catch (err) {
            next(err);
        }
    }
);

// ======================================================
// EXECUTIVE GOVERNANCE & MUNICIPAL PILOT LAUNCHPAD
// ======================================================

router.get(
    "/admin/pilot/summary",
    authenticateToken,
    requireRole("ADMIN"),
    async (req, res, next) => {
        try {
            const summary = await getPilotSummary({
                wardNumber: req.query.wardNumber,
                wardId: req.query.wardId
            });
            return sendSuccess(res, 200, "Pilot operational summary retrieved", summary);
        } catch (err) {
            next(err);
        }
    }
);

router.get(
    "/admin/pilot/report",
    authenticateToken,
    requireRole("ADMIN"),
    async (req, res, next) => {
        try {
            const summary = await getPilotSummary({
                wardNumber: req.query.wardNumber,
                wardId: req.query.wardId
            });
            if (!summary.ward) {
                return sendError(res, 400, summary.governance.verdict);
            }
            const html = generatePilotReportHtml(summary);
            res.setHeader("Content-Type", "text/html; charset=utf-8");
            return res.status(200).send(html);
        } catch (err) {
            next(err);
        }
    }
);

router.post(
    "/admin/pilot/seed",
    authenticateToken,
    requireRole("ADMIN"),
    async (req, res, next) => {
        try {
            if (process.env.NODE_ENV === "production" && process.env.ALLOW_DEMO_SEED !== "true") {
                return sendError(
                    res,
                    403,
                    "Demo pilot seeding is disabled in production unless ALLOW_DEMO_SEED=true"
                );
            }
            const result = await seedPilotWard({
                force: req.body?.force === true
            });
            return sendSuccess(res, 200, result.message, result);
        } catch (err) {
            next(err);
        }
    }
);

// ======================================================
// CROSS-AGENCY GIS CLUSTERS & WORKLOAD SATURATION
// ======================================================

router.get(
    "/admin/gis/cross-agency-clusters",
    authenticateToken,
    requireRole("ADMIN"),
    async (req, res, next) => {
        try {
            const radiusMeters = req.query.radius ? Number(req.query.radius) : 180;
            const days = req.query.days ? Number(req.query.days) : 90;
            const clusters = await detectCrossAgencyClusters({ radiusMeters, days });
            return sendSuccess(res, 200, "Cross-agency chronic clusters retrieved", {
                totalClusters: clusters.length,
                clusters
            });
        } catch (err) {
            next(err);
        }
    }
);

router.get(
    "/admin/departments/workload",
    authenticateToken,
    requireRole("ADMIN"),
    async (req, res, next) => {
        try {
            const telemetry = await getDepartmentWorkloadMetrics();
            return sendSuccess(res, 200, "Department workload telemetry retrieved", telemetry);
        } catch (err) {
            next(err);
        }
    }
);

router.post(
    "/admin/issues/:id/joint-action",
    authenticateToken,
    requireRole("ADMIN"),
    async (req, res, next) => {
        try {
            const issueId = Number(req.params.id);
            const { partnerDepartmentId, notes } = req.body;
            if (!partnerDepartmentId) {
                return next(new AppError("Partner department ID is required", 400));
            }
            const record = await flagJointIntervention(issueId, {
                partnerDepartmentId: Number(partnerDepartmentId),
                notes,
                flaggedByUserId: req.user.userId
            });
            return sendSuccess(res, 200, "Joint inter-agency action flagged successfully", record);
        } catch (err) {
            next(err);
        }
    }
);

// ======================================================
// SUPERVISORY AUTO-REASSIGNMENT & ESCALATION POLICY
// ======================================================

router.get(
    "/admin/system/escalation-policy",
    authenticateToken,
    requireRole("ADMIN"),
    async (req, res, next) => {
        try {
            const policy = getEscalationPolicy();
            return sendSuccess(res, 200, "Escalation policy retrieved", policy);
        } catch (err) {
            next(err);
        }
    }
);

router.patch(
    "/admin/system/escalation-policy",
    authenticateToken,
    requireRole("ADMIN"),
    async (req, res, next) => {
        try {
            const updated = updateEscalationPolicy(req.body);
            return sendSuccess(res, 200, "Escalation policy updated successfully", updated);
        } catch (err) {
            next(err);
        }
    }
);

router.post(
    "/admin/issues/:id/supervisory-reassign",
    authenticateToken,
    requireRole("ADMIN"),
    async (req, res, next) => {
        try {
            const issueId = Number(req.params.id);
            const { reason } = req.body || {};
            const result = await reassignToSupervisor(issueId, {
                performedByUserId: req.user.userId,
                reason
            });
            return sendSuccess(res, 200, "Grievance reassigned to department supervisor", result);
        } catch (err) {
            next(err);
        }
    }
);

// ======================================================
// WARD GEOJSON EXPORTER & CITIZEN APPEAL ADJUDICATION
// ======================================================

router.get("/public/wards/geojson", async (req, res, next) => {
    try {
        const geojson = await getWardsGeoJson();
        res.setHeader("Content-Type", "application/geo+json");
        res.setHeader("Cache-Control", "public, max-age=60");
        return res.status(200).json(geojson);
    } catch (err) {
        next(err);
    }
});

router.get("/public/gis/cross-agency-clusters", async (req, res, next) => {
    try {
        const radiusMeters = req.query.radius ? Number(req.query.radius) : 180;
        const days = req.query.days ? Number(req.query.days) : 90;
        const clusters = await detectCrossAgencyClusters({ radiusMeters, days });
        return sendSuccess(res, 200, "Cross-agency chronic clusters retrieved", {
            totalClusters: clusters.length,
            clusters
        });
    } catch (err) {
        next(err);
    }
});

router.get(
    "/admin/issues/disputed",
    authenticateToken,
    requireRole("ADMIN"),
    async (req, res, next) => {
        try {
            const limit = req.query.limit ? Number(req.query.limit) : 50;
            const offset = req.query.offset ? Number(req.query.offset) : 0;
            const issues = await getDisputedIssues({ limit, offset });
            return sendSuccess(res, 200, "Disputed civic issues retrieved", {
                totalDisputed: issues.length,
                issues
            });
        } catch (err) {
            next(err);
        }
    }
);

router.post(
    "/admin/issues/:id/adjudicate-dispute",
    authenticateToken,
    requireRole("ADMIN"),
    async (req, res, next) => {
        try {
            const issueId = Number(req.params.id);
            const { decision, justification } = req.body;
            const result = await adjudicateDispute(issueId, {
                decision,
                justification,
                performedByUserId: req.user.userId
            });
            return sendSuccess(res, 200, "Dispute adjudication completed successfully", result);
        } catch (err) {
            next(err);
        }
    }
);

// ======================================================
// CONTRACTOR & FIELD CREW PERFORMANCE MANAGEMENT
// ======================================================

router.get(
    "/admin/contractors/scorecard",
    authenticateToken,
    requireRole("ADMIN"),
    async (req, res, next) => {
        try {
            const departmentId = req.query.departmentId ? Number(req.query.departmentId) : null;
            const scorecard = await getContractorScorecard({ departmentId });
            return sendSuccess(res, 200, "Contractor scorecard retrieved successfully", scorecard);
        } catch (err) {
            next(err);
        }
    }
);

router.get(
    "/admin/contractors",
    authenticateToken,
    requireRole("ADMIN"),
    async (req, res, next) => {
        try {
            const departmentId = req.query.departmentId ? Number(req.query.departmentId) : null;
            const tier = req.query.tier || null;
            const isActive = req.query.isActive !== undefined ? req.query.isActive === "true" : true;
            const contractors = await getAllContractors({ departmentId, tier, isActive });
            return sendSuccess(res, 200, "Contractors retrieved successfully", {
                totalContractors: contractors.length,
                contractors
            });
        } catch (err) {
            next(err);
        }
    }
);

router.post(
    "/admin/contractors",
    authenticateToken,
    requireRole("ADMIN"),
    async (req, res, next) => {
        try {
            const contractor = await createContractor(req.body);
            return sendSuccess(res, 201, "Contractor registered successfully", contractor);
        } catch (err) {
            next(err);
        }
    }
);

router.post(
    "/admin/issues/:id/assign-crew",
    authenticateToken,
    requireRole("ADMIN"),
    async (req, res, next) => {
        try {
            const issueId = Number(req.params.id);
            const { contractorId, crewName, remediationNotes, estimatedCost } = req.body;
            const result = await assignCrewToIssue(issueId, {
                contractorId: contractorId ? Number(contractorId) : null,
                crewName,
                remediationNotes,
                estimatedCost,
                performedByUserId: req.user.userId
            });
            return sendSuccess(res, 200, "Field crew assigned successfully", result);
        } catch (err) {
            next(err);
        }
    }
);

// ======================================================
// BEFORE-AND-AFTER REMEDIATION VISUAL AUDIT & SIGN-OFF
// ======================================================

router.get(
    "/issues/:id/remediation-audit",
    authenticateToken,
    validateId,
    async (req, res, next) => {
        try {
            const issueId = Number(req.params.id);
            const auditData = await getRemediationAuditComparison(issueId);
            return sendSuccess(res, 200, "Remediation audit comparison retrieved successfully", auditData);
        } catch (err) {
            next(err);
        }
    }
);

router.post(
    "/admin/issues/:id/verify-remediation",
    authenticateToken,
    requireRole("ADMIN"),
    validateId,
    async (req, res, next) => {
        try {
            const issueId = Number(req.params.id);
            const { approved, auditNotes } = req.body;
            const result = await verifyRemediationEvidence(issueId, {
                verifiedByUserId: req.user.userId,
                approved,
                auditNotes
            });
            return sendSuccess(res, 200, "Remediation verification recorded successfully", result);
        } catch (err) {
            next(err);
        }
    }
);

// ======================================================
// WEB PUSH NOTIFICATIONS (PWA)
// ======================================================

// POST /api/push/subscribe – Save a browser Push subscription (authenticated citizen or admin)
router.post(
    "/push/subscribe",
    authenticateToken,
    async (req, res, next) => {
        try {
            const { endpoint, keys } = req.body;
            if (!endpoint || !keys?.p256dh || !keys?.auth) {
                return sendError(res, 400, "Invalid push subscription payload: endpoint and keys required.");
            }
            const record = await saveSubscription(req.user.userId, { endpoint, keys });
            return sendSuccess(res, 200, "Push subscription saved successfully", record);
        } catch (err) {
            next(err);
        }
    }
);

// DELETE /api/push/subscribe – Remove a browser Push subscription
router.delete(
    "/push/subscribe",
    authenticateToken,
    async (req, res, next) => {
        try {
            const { endpoint } = req.body;
            if (!endpoint) {
                return sendError(res, 400, "endpoint is required to unsubscribe.");
            }
            await deactivateSubscription(req.user.userId, endpoint);
            return sendSuccess(res, 200, "Push subscription deactivated.");
        } catch (err) {
            next(err);
        }
    }
);

// GET /api/push/subscriptions – List current user's active push subscriptions
router.get(
    "/push/subscriptions",
    authenticateToken,
    async (req, res, next) => {
        try {
            const subs = await getUserSubscriptions(req.user.userId);
            return sendSuccess(res, 200, "Active push subscriptions retrieved", { subscriptions: subs, count: subs.length });
        } catch (err) {
            next(err);
        }
    }
);

// POST /api/admin/push/broadcast – Broadcast advisory push to all active subscribers (ADMIN only)
router.post(
    "/admin/push/broadcast",
    authenticateToken,
    requireRole("ADMIN"),
    async (req, res, next) => {
        try {
            const { title, description, severity } = req.body;
            if (!title || !description) {
                return sendError(res, 400, "title and description are required for broadcast.");
            }
            const result = await broadcastAdvisoryPush({ title, description, severity: severity || "INFORMATIONAL" });
            return sendSuccess(res, 200, "Advisory push broadcast initiated", result);
        } catch (err) {
            next(err);
        }
    }
);

// POST /api/admin/push/notify/:userId – Send a targeted issue update push to a specific user (ADMIN)
router.post(
    "/admin/push/notify/:userId",
    authenticateToken,
    requireRole("ADMIN"),
    async (req, res, next) => {
        try {
            const targetUserId = Number(req.params.userId);
            const { issueId, title, status, departmentName } = req.body;
            if (!issueId || !title || !status) {
                return sendError(res, 400, "issueId, title, and status are required.");
            }
            await notifyIssueStatusChange(targetUserId, { issueId, title, status, departmentName });
            return sendSuccess(res, 200, `Issue status push notification dispatched to user #${targetUserId}`);
        } catch (err) {
            next(err);
        }
    }
);

// GET /api/push/vapid-public-key – Returns the server VAPID public key for client subscription
router.get("/push/vapid-public-key", (req, res) => {
    const key = process.env.VAPID_PUBLIC_KEY || "";
    return sendSuccess(res, 200, "VAPID public key", { vapidPublicKey: key });
});

// ======================================================
// EXECUTIVE DOSSIER & SYSTEM DIAGNOSTIC DRILL (DAY 109)
// ======================================================

// GET /api/admin/diagnostics/drill – Run end-to-end platform diagnostic drill
router.get(
    "/admin/diagnostics/drill",
    authenticateToken,
    requireRole("ADMIN"),
    async (req, res, next) => {
        try {
            const result = await runSystemDiagnosticDrill();
            return sendSuccess(res, 200, "Municipal system diagnostic drill completed", result);
        } catch (err) {
            next(err);
        }
    }
);

// GET /api/admin/export/executive-dossier – Printable official Municipal Audit Dossier (HTML/PDF)
router.get(
    "/admin/export/executive-dossier",
    authenticateToken,
    requireRole("ADMIN"),
    async (req, res, next) => {
        try {
            const data = await generateExecutiveDossierData();
            const html = renderExecutiveDossierHtml(data);
            res.setHeader("Content-Type", "text/html; charset=utf-8");
            return res.status(200).send(html);
        } catch (err) {
            next(err);
        }
    }
);

// GET /api/admin/export/executive-dossier/data – Raw JSON audit dataset for executive dashboard
router.get(
    "/admin/export/executive-dossier/data",
    authenticateToken,
    requireRole("ADMIN"),
    async (req, res, next) => {
        try {
            const data = await generateExecutiveDossierData();
            return sendSuccess(res, 200, "Executive audit dossier dataset retrieved", data);
        } catch (err) {
            next(err);
        }
    }
);

// GET /api/admin/metrics/summary – JSON runtime & business KPI observability summary (Day 112)
router.get(
    "/admin/metrics/summary",
    authenticateToken,
    requireRole("ADMIN"),
    async (req, res, next) => {
        try {
            const summary = await getMetricsSummary();
            return sendSuccess(res, 200, "Runtime & business observability metrics retrieved", summary);
        } catch (err) {
            next(err);
        }
    }
);

// POST /api/admin/wards/import-geojson – Bulk import / upsert municipal ward boundaries (Day 113)
router.post(
    "/admin/wards/import-geojson",
    authenticateToken,
    requireRole("ADMIN"),
    async (req, res, next) => {
        try {
            const reassignUnassigned = req.query.reassign !== "false";
            const result = await importWardsGeoJson(req.body, { reassignUnassigned });
            return sendSuccess(res, 200, "Ward GeoJSON boundaries imported successfully", result);
        } catch (err) {
            next(err);
        }
    }
);

// POST /api/admin/pilot/officers/provision – Bulk provision department officers for pilot (Day 114)
router.post(
    "/admin/pilot/officers/provision",
    authenticateToken,
    requireRole("ADMIN"),
    async (req, res, next) => {
        try {
            const result = await provisionPilotOfficers(req.body?.officers);
            return sendSuccess(res, 200, "Pilot officers provisioned successfully", result);
        } catch (err) {
            next(err);
        }
    }
);

// GET /api/admin/pilot/calibration – Measure AI accuracy, duplicate recall & SLA adherence (Day 114)
router.get(
    "/admin/pilot/calibration",
    authenticateToken,
    requireRole("ADMIN"),
    async (req, res, next) => {
        try {
            const calibration = await getPilotCalibrationMetrics();
            return sendSuccess(res, 200, "Pilot calibration metrics retrieved", calibration);
        } catch (err) {
            next(err);
        }
    }
);

// GET /api/admin/pilot/checklist – Evaluate live pilot onboarding readiness gates (Day 114)
router.get(
    "/admin/pilot/checklist",
    authenticateToken,
    requireRole("ADMIN"),
    async (req, res, next) => {
        try {
            const checklist = await getPilotOnboardingChecklist();
            return sendSuccess(res, 200, "Pilot onboarding checklist evaluated", checklist);
        } catch (err) {
            next(err);
        }
    }
);

// ======================================================
// EXPORT
// ======================================================

module.exports = router;