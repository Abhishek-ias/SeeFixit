
require("dotenv").config();

const express = require("express");
const helmet = require("helmet");
const cors = require("cors");
const cookieParser = require("cookie-parser");

const pool = require("./db/database");

const app = express();

app.disable("x-powered-by");

const swaggerUi = require("swagger-ui-express");
const swaggerSpec = require("./config/swagger");

const config = require("./config/config");
const logger = require("./utils/logger");
const requestLogger = require("./middleware/requestLogger");
const httpMetrics = require("./middleware/httpMetrics");
const { renderPrometheusText } = require("./services/metricsService");

// ======================================================
// Security Middleware
// ======================================================

const apiHelmet = helmet();

const docsHelmet = helmet({
    contentSecurityPolicy: false
});

app.use((req, res, next) => {
    const isSwaggerDocs =
        req.path === "/api-docs" ||
        req.path.startsWith("/api-docs/");

    const selectedHelmet = isSwaggerDocs
        ? docsHelmet
        : apiHelmet;

    selectedHelmet(req, res, next);
});

// ======================================================
// CORS Configuration
// ======================================================

app.use(cors({
    origin: (origin, callback) => {
        if (!origin || origin === config.server.frontendOrigin) {
            return callback(null, true);
        }

        return callback(null, false);
    },

    credentials: true,

    methods: [
        "GET",
        "HEAD",
        "POST",
        "PUT",
        "PATCH",
        "DELETE",
        "OPTIONS"
    ],

    allowedHeaders: [
        "Content-Type",
        "Authorization"
    ]
}));

// ======================================================
// Middleware
// ======================================================

app.use("/api/admin/wards/import-geojson", express.json({
    limit: "2mb"
}));

app.use(express.json({
    limit: "10kb"
}));

// Essential for reading HttpOnly refresh-token cookies.
app.use(cookieParser());

app.use(requestLogger);
app.use(httpMetrics);

// ======================================================
// Rate Limiting
// ======================================================

const apiLimiter = require("./middleware/rateLimiter");

app.use(apiLimiter);

// ======================================================
// Routes
// ======================================================

const reportRoutes = require("./routes/reportRoutes");
const authRoutes = require("./routes/authRoutes");
const open311Routes = require("./routes/open311Routes");

app.use("/api", reportRoutes);
app.use("/api/auth", authRoutes);
app.use("/api/open311/v2", open311Routes);

// ======================================================
// Authentication Middleware
// ======================================================

const authenticateToken = require("./middleware/authMiddleware");

app.get(
    "/api/test-auth",
    authenticateToken,
    (req, res) => {
        res.json({
            message: "You are authenticated",
            user: req.user
        });
    }
);

// ======================================================
// Readiness Check
// ======================================================

async function readinessHandler(req, res) {
    try {
        const start = Date.now();
        await pool.query("SELECT 1");
        const dbLatencyMs = Date.now() - start;

        const mem = process.memoryUsage();

        return res.status(200).json({
            success: true,
            message: "SeeFixit is healthy",
            data: {
                status: "ok",
                database: "connected",
                subsystems: {
                    database: {
                        status: "UP",
                        latencyMs: dbLatencyMs,
                        poolTotal: pool.totalCount || 0,
                        poolIdle: pool.idleCount || 0
                    },
                    memory: {
                        status: "UP",
                        heapUsedMB: Number((mem.heapUsed / 1024 / 1024).toFixed(2)),
                        heapTotalMB: Number((mem.heapTotal / 1024 / 1024).toFixed(2))
                    }
                },
                uptimeSeconds: Math.floor(process.uptime()),
                timestamp: new Date().toISOString()
            }
        });
    } catch (error) {
        logger.error("Health check failed", {
            requestId: req.requestId,
            error: error.message
        });

        return res.status(503).json({
            success: false,
            message: "SeeFixit is unhealthy",
            error: "Database unavailable"
        });
    }
}

app.get("/api/health", readinessHandler);
app.get("/api/health/ready", readinessHandler);

// ======================================================
// Liveness Check
// ======================================================

app.get("/api/health/live", (req, res) => {
    return res.status(200).json({
        success: true,
        message: "SeeFixit process is alive",
        data: {
            status: "alive"
        }
    });
});

// ======================================================
// Prometheus Metrics Exporter (Day 112)
// ======================================================

app.get("/metrics", async (req, res, next) => {
    try {
        const text = await renderPrometheusText();
        res.setHeader("Content-Type", "text/plain; version=0.0.4; charset=utf-8");
        return res.status(200).send(text);
    } catch (err) {
        next(err);
    }
});

// ======================================================
// Error Handling Middleware
// ======================================================

const errorHandler = require("./middleware/errorMiddleware");

app.use(errorHandler);

// ======================================================
// Swagger Documentation
// ======================================================

app.use(
    "/api-docs",
    swaggerUi.serve,
    swaggerUi.setup(swaggerSpec)
);

// ======================================================
// Start Server
// ======================================================

const port = config.server.port;
const { runSlaEscalationScan } = require("./services/escalationService");

let server;
let isShuttingDown = false;
let forceShutdownStarted = false;
let slaScanTimer = null;
let slaInitialTimeout = null;

function startSlaBackgroundWorker() {
    if (process.env.ENABLE_SLA_WORKER === "false") {
        logger.info("SLA background escalation worker disabled via ENABLE_SLA_WORKER=false");
        return;
    }

    const intervalMs = Number(process.env.SLA_SCAN_INTERVAL_MS) || 15 * 60 * 1000;
    logger.info("Starting SLA background escalation worker", { intervalMinutes: Math.round(intervalMs / 60000) });

    slaInitialTimeout = setTimeout(async () => {
        try {
            const stats = await runSlaEscalationScan();
            logger.info("Initial SLA escalation sweep completed", stats);
        } catch (err) {
            logger.error("Initial SLA escalation sweep error", { error: err.message });
        }
    }, 10000);

    slaScanTimer = setInterval(async () => {
        try {
            const stats = await runSlaEscalationScan();
            if (stats.newlyEscalated > 0 || stats.criticalLevel2 > 0) {
                logger.warn("SLA escalation sweep flagged overdue issues", stats);
            }
        } catch (err) {
            logger.error("Periodic SLA escalation sweep error", { error: err.message });
        }
    }, intervalMs);
}

function stopSlaBackgroundWorker() {
    if (slaInitialTimeout) clearTimeout(slaInitialTimeout);
    if (slaScanTimer) clearInterval(slaScanTimer);
}

async function gracefulShutdown(signal) {
    if (isShuttingDown) {
        if (!forceShutdownStarted) {
            forceShutdownStarted = true;

            logger.warn("Force-closing active HTTP connections", {
                signal
            });

            server.closeAllConnections();
        }

        return;
    }

    isShuttingDown = true;
    stopSlaBackgroundWorker();

    logger.info("Graceful shutdown started", {
        signal
    });

    server.close(async () => {
        logger.info("HTTP server closed");

        try {
            await pool.end();

            logger.info("Database pool closed");

            process.exit(0);
        } catch (error) {
            logger.error("Error closing database pool", {
                error: error.message
            });

            process.exit(1);
        }
    });
}

const { runAutoMigrations } = require("./db/autoMigrate");

if (require.main === module) {
    (async () => {
        try {
            await runAutoMigrations();
        } catch (migErr) {
            logger.error("Auto-migration startup error", { error: migErr.message });
        }

        server = app.listen(port, () => {
            logger.info("SeeFixit server started", {
                port
            });
            startSlaBackgroundWorker();
        });
    })();

    process.on("SIGINT", () => {
        gracefulShutdown("SIGINT");
    });

    process.on("SIGTERM", () => {
        gracefulShutdown("SIGTERM");
    });
}

module.exports = app;
