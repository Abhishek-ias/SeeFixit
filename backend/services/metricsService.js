// ======================================================
// SEEFIXIT PROMETHEUS METRICS SERVICE (DAY 112)
// ======================================================
// Pure in-process metrics store. Zero external dependencies.
// Exposes:
//   - HTTP request counters, latency histograms (p50/p90/p99)
//   - DB pool health (active, idle, total, waitCount)
//   - Business KPIs from the civic_issues table
// ======================================================

const pool = require("../db/database");

// ── Registry ────────────────────────────────────────────────────────────────

/** @type {Map<string, number>} */
const counters = new Map();      // monotonic counters
/** @type {Map<string, number[]>} */
const histograms = new Map();    // raw latency arrays (ms)

const MAX_HISTOGRAM_SAMPLES = 2000; // cap per route to bound memory

/** Process start time (for uptime_seconds metric) */
const PROCESS_START_S = Math.floor(Date.now() / 1000);

// ── Counter helpers ──────────────────────────────────────────────────────────

function incCounter(name, value = 1) {
    counters.set(name, (counters.get(name) || 0) + value);
}

function getCounter(name) {
    return counters.get(name) || 0;
}

// ── Histogram helpers ────────────────────────────────────────────────────────

function recordLatency(name, ms) {
    if (!histograms.has(name)) histograms.set(name, []);
    const arr = histograms.get(name);
    arr.push(ms);
    if (arr.length > MAX_HISTOGRAM_SAMPLES) arr.splice(0, arr.length - MAX_HISTOGRAM_SAMPLES);
}

function percentile(arr, p) {
    if (!arr || arr.length === 0) return 0;
    const sorted = arr.slice().sort((a, b) => a - b);
    const idx = Math.min(Math.ceil((p / 100) * sorted.length) - 1, sorted.length - 1);
    return sorted[idx];
}

function mean(arr) {
    if (!arr || arr.length === 0) return 0;
    return arr.reduce((s, v) => s + v, 0) / arr.length;
}

// ── HTTP Request Instrumentation ─────────────────────────────────────────────

/**
 * Records a completed HTTP request into the metrics registry.
 * Called by the httpMetrics middleware after every response.
 */
function recordHttpRequest({ method, routePattern, statusCode, durationMs }) {
    const status = String(statusCode || 0);
    const statusClass = `${status[0]}xx`;

    // Total request counter
    incCounter("http_requests_total");

    // Per-method counter
    incCounter(`http_requests_method_total{method="${method}"}`);

    // Per status-class counter
    incCounter(`http_requests_status_total{status_class="${statusClass}"}`);

    // Error counter
    if (statusCode >= 400) {
        incCounter("http_errors_total");
        if (statusCode >= 500) incCounter("http_server_errors_total");
        else incCounter("http_client_errors_total");
    }

    // Per-route latency histogram (normalise pattern to avoid cardinality explosion)
    const routeKey = `${method}_${routePattern || "unknown"}`;
    recordLatency(`http_request_duration_ms{route="${routeKey}"}`, durationMs);

    // Global latency histogram
    recordLatency("http_request_duration_ms_global", durationMs);
}

// ── Business KPI snapshot (async) ────────────────────────────────────────────

/**
 * Queries DB for live business KPIs.
 * Returns quickly (single query) so it can be called on each /metrics scrape.
 */
async function getBusinessKpis() {
    try {
        const res = await pool.query(`
            SELECT
                COUNT(*)                                                  AS total_issues,
                COUNT(*) FILTER (WHERE status = 'OPEN')                   AS open_issues,
                COUNT(*) FILTER (WHERE status = 'IN_PROGRESS')            AS in_progress_issues,
                COUNT(*) FILTER (WHERE status = 'RESOLVED')               AS resolved_issues,
                COUNT(*) FILTER (WHERE status = 'REJECTED')               AS rejected_issues,
                COUNT(*) FILTER (WHERE is_escalated = TRUE)               AS escalated_issues,
                (
                    SELECT COUNT(*)
                    FROM ai_assessments aa
                    JOIN civic_issues ci2 ON aa.civic_issue_id = ci2.id
                    WHERE aa.safety_hazard_detected = TRUE
                      AND ci2.status NOT IN ('RESOLVED', 'REJECTED')
                )                                                         AS active_hazards,
                COALESCE(AVG(priority_score), 0)                          AS avg_priority_score,
                COALESCE(AVG(upvote_count), 0)                            AS avg_upvotes
            FROM civic_issues;
        `);
        const r = res.rows[0] || {};
        return {
            total_issues:       Number(r.total_issues     || 0),
            open_issues:        Number(r.open_issues      || 0),
            in_progress_issues: Number(r.in_progress_issues || 0),
            resolved_issues:    Number(r.resolved_issues  || 0),
            rejected_issues:    Number(r.rejected_issues  || 0),
            escalated_issues:   Number(r.escalated_issues || 0),
            active_hazards:     Number(r.active_hazards   || 0),
            avg_priority_score: Number(parseFloat(r.avg_priority_score || 0).toFixed(2)),
            avg_upvotes:        Number(parseFloat(r.avg_upvotes || 0).toFixed(2)),
        };
    } catch {
        return null;
    }
}

// ── DB Pool stats ─────────────────────────────────────────────────────────────

function getPoolStats() {
    try {
        return {
            total:     pool.totalCount     || 0,
            idle:      pool.idleCount      || 0,
            waiting:   pool.waitingCount   || 0,
            active:    (pool.totalCount || 0) - (pool.idleCount || 0),
        };
    } catch {
        return { total: 0, idle: 0, waiting: 0, active: 0 };
    }
}

// ── Runtime stats ─────────────────────────────────────────────────────────────

function getRuntimeStats() {
    const mem = process.memoryUsage();
    return {
        uptime_seconds:     Math.floor(Date.now() / 1000) - PROCESS_START_S,
        heap_used_bytes:    mem.heapUsed,
        heap_total_bytes:   mem.heapTotal,
        rss_bytes:          mem.rss,
        external_bytes:     mem.external,
        node_version:       process.version,
        platform:           process.platform,
    };
}

// ── Prometheus text format renderer ──────────────────────────────────────────

/**
 * Renders all collected metrics in Prometheus text exposition format (v0.0.4).
 * https://prometheus.io/docs/instrumenting/exposition_formats/
 */
async function renderPrometheusText() {
    const lines = [];
    const kpis = await getBusinessKpis();
    const pool_ = getPoolStats();
    const rt = getRuntimeStats();
    const globalLatencies = histograms.get("http_request_duration_ms_global") || [];

    function gauge(name, help, value, labels = "") {
        lines.push(`# HELP ${name} ${help}`);
        lines.push(`# TYPE ${name} gauge`);
        lines.push(`${name}${labels ? `{${labels}}` : ""} ${value}`);
    }

    function counter_(name, help, value, labels = "") {
        lines.push(`# HELP ${name} ${help}`);
        lines.push(`# TYPE ${name} counter`);
        lines.push(`${name}${labels ? `{${labels}}` : ""} ${value}`);
    }

    // ── HTTP counters ──
    counter_("seefixit_http_requests_total", "Total HTTP requests processed", getCounter("http_requests_total"));
    counter_("seefixit_http_errors_total", "Total HTTP 4xx+5xx error responses", getCounter("http_errors_total"));
    counter_("seefixit_http_client_errors_total", "Total HTTP 4xx responses", getCounter("http_client_errors_total"));
    counter_("seefixit_http_server_errors_total", "Total HTTP 5xx responses", getCounter("http_server_errors_total"));

    // ── Latency ──
    gauge("seefixit_http_request_duration_p50_ms", "HTTP request latency p50 (ms)", percentile(globalLatencies, 50));
    gauge("seefixit_http_request_duration_p90_ms", "HTTP request latency p90 (ms)", percentile(globalLatencies, 90));
    gauge("seefixit_http_request_duration_p99_ms", "HTTP request latency p99 (ms)", percentile(globalLatencies, 99));
    gauge("seefixit_http_request_duration_mean_ms", "HTTP request mean latency (ms)", Number(mean(globalLatencies).toFixed(2)));
    gauge("seefixit_http_request_duration_sample_count", "Total latency samples", globalLatencies.length);

    // ── DB Pool ──
    gauge("seefixit_db_pool_total", "DB pool total connections", pool_.total);
    gauge("seefixit_db_pool_idle", "DB pool idle connections", pool_.idle);
    gauge("seefixit_db_pool_active", "DB pool active connections", pool_.active);
    gauge("seefixit_db_pool_waiting", "DB pool requests waiting for connection", pool_.waiting);

    // ── Runtime ──
    gauge("seefixit_process_uptime_seconds", "Process uptime in seconds", rt.uptime_seconds);
    gauge("seefixit_process_heap_used_bytes", "V8 heap used (bytes)", rt.heap_used_bytes);
    gauge("seefixit_process_heap_total_bytes", "V8 heap total (bytes)", rt.heap_total_bytes);
    gauge("seefixit_process_rss_bytes", "Resident set size (bytes)", rt.rss_bytes);

    // ── Business KPIs ──
    if (kpis) {
        gauge("seefixit_issues_total", "Total civic issues in the system", kpis.total_issues);
        gauge("seefixit_issues_open", "Civic issues with status OPEN", kpis.open_issues);
        gauge("seefixit_issues_in_progress", "Civic issues with status IN_PROGRESS", kpis.in_progress_issues);
        gauge("seefixit_issues_resolved", "Civic issues with status RESOLVED", kpis.resolved_issues);
        gauge("seefixit_issues_rejected", "Civic issues with status REJECTED", kpis.rejected_issues);
        gauge("seefixit_issues_escalated", "Civic issues that are escalated", kpis.escalated_issues);
        gauge("seefixit_issues_active_hazards", "Active safety-hazard civic issues", kpis.active_hazards);
        gauge("seefixit_issues_avg_priority_score", "Average priority score of all civic issues", kpis.avg_priority_score);
        gauge("seefixit_issues_avg_upvotes", "Average upvote count per civic issue", kpis.avg_upvotes);
    }

    return lines.join("\n") + "\n";
}

// ── JSON summary for admin dashboard ─────────────────────────────────────────

async function getMetricsSummary() {
    const kpis = await getBusinessKpis();
    const pool_ = getPoolStats();
    const rt = getRuntimeStats();
    const globalLatencies = histograms.get("http_request_duration_ms_global") || [];

    return {
        http: {
            requests_total:       getCounter("http_requests_total"),
            errors_total:         getCounter("http_errors_total"),
            client_errors_total:  getCounter("http_client_errors_total"),
            server_errors_total:  getCounter("http_server_errors_total"),
            latency_p50_ms:       percentile(globalLatencies, 50),
            latency_p90_ms:       percentile(globalLatencies, 90),
            latency_p99_ms:       percentile(globalLatencies, 99),
            latency_mean_ms:      Number(mean(globalLatencies).toFixed(2)),
            sample_count:         globalLatencies.length,
        },
        db: pool_,
        runtime: rt,
        business: kpis,
        generatedAt: new Date().toISOString(),
    };
}

module.exports = {
    recordHttpRequest,
    getBusinessKpis,
    getPoolStats,
    getRuntimeStats,
    renderPrometheusText,
    getMetricsSummary,
    // Exposed for unit tests
    incCounter,
    getCounter,
    recordLatency,
    percentile,
    mean,
};
