// ======================================================
// HTTP METRICS MIDDLEWARE (DAY 112)
// ======================================================
// Wraps requestLogger: intercepts res.on("finish") to
// record method, normalised route pattern, status code,
// and response time into the metricsService registry.
// ======================================================

const { recordHttpRequest } = require("../services/metricsService");

/**
 * Normalises Express req.route.path (/:id, etc.) combined with
 * the router mount path to avoid high-cardinality per-ID metrics.
 */
function getRoutePattern(req) {
    // req.route is set by Express after a handler matches
    const basePath = req.baseUrl || "";
    const routePath = req.route?.path || req.path || "unknown";
    return `${basePath}${routePath}`.replace(/\/\d+/g, "/:id") || "unknown";
}

function httpMetrics(req, res, next) {
    const startMs = Date.now();

    res.on("finish", () => {
        const durationMs = Date.now() - startMs;
        recordHttpRequest({
            method:       req.method,
            routePattern: getRoutePattern(req),
            statusCode:   res.statusCode,
            durationMs,
        });
    });

    next();
}

module.exports = httpMetrics;
