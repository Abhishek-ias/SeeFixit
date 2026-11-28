const crypto = require("crypto");
const pool = require("../db/database");
const logger = require("../utils/logger");
const AppError = require("../utils/AppError");

/**
 * Registers a new municipal webhook integration endpoint.
 */
async function registerWebhook({ name, targetUrl, secretKey, events = ["ISSUE_CREATED", "ISSUE_ESCALATED", "ISSUE_RESOLVED"] }) {
    if (!name || !targetUrl) {
        throw new AppError("Webhook name and target URL are required", 400);
    }

    try {
        new URL(targetUrl);
    } catch {
        throw new AppError("Invalid target URL format", 400);
    }

    const generatedSecret = secretKey || crypto.randomBytes(24).toString("hex");

    const query = `
        INSERT INTO municipal_webhooks (name, target_url, secret_key, events, is_active)
        VALUES ($1, $2, $3, $4, TRUE)
        RETURNING id, name, target_url, events, is_active, created_at;
    `;

    const res = await pool.query(query, [name.trim(), targetUrl.trim(), generatedSecret, events]);
    return {
        ...res.rows[0],
        secretKey: generatedSecret
    };
}

/**
 * Lists all registered municipal webhooks with delivery stats.
 */
async function listWebhooks() {
    const query = `
        SELECT
            mw.id,
            mw.name,
            mw.target_url,
            mw.events,
            mw.is_active,
            mw.created_at,
            COUNT(wd.id)::int AS total_deliveries,
            COUNT(CASE WHEN wd.success = TRUE THEN 1 END)::int AS successful_deliveries,
            MAX(wd.created_at) AS last_delivery_at
        FROM municipal_webhooks mw
        LEFT JOIN webhook_deliveries wd ON mw.id = wd.webhook_id
        GROUP BY mw.id
        ORDER BY mw.created_at DESC;
    `;
    const res = await pool.query(query);
    return res.rows;
}

/**
 * Deactivates or removes a municipal webhook.
 */
async function deleteWebhook(id) {
    const query = "DELETE FROM municipal_webhooks WHERE id = $1 RETURNING id, name;";
    const res = await pool.query(query, [Number(id)]);
    if (res.rows.length === 0) {
        throw new AppError("Webhook not found", 404);
    }
    return res.rows[0];
}

/**
 * Computes an HMAC SHA-256 signature for outbound webhook verification.
 */
function computeSignature(payloadString, secretKey) {
    return crypto.createHmac("sha256", secretKey).update(payloadString).digest("hex");
}

/**
 * Dispatches an event payload to all active webhooks subscribed to that event.
 * Dispatches asynchronously so caller is never blocked.
 */
async function dispatchWebhookEvent(event, data) {
    try {
        const query = `
            SELECT id, name, target_url, secret_key
            FROM municipal_webhooks
            WHERE is_active = TRUE
              AND $1 = ANY(events);
        `;
        const res = await pool.query(query, [event]);
        const webhooks = res.rows;

        if (webhooks.length === 0) {
            return { delivered: 0, skipped: true };
        }

        const payloadObj = {
            id: crypto.randomUUID(),
            event,
            timestamp: new Date().toISOString(),
            data
        };
        const payloadString = JSON.stringify(payloadObj);

        // Dispatch in background
        (async () => {
            for (const wh of webhooks) {
                const signature = computeSignature(payloadString, wh.secret_key);
                let status = 0;
                let body = "";
                let success = false;

                try {
                    const controller = new AbortController();
                    const timeoutId = setTimeout(() => controller.abort(), 6000);

                    const response = await fetch(wh.target_url, {
                        method: "POST",
                        headers: {
                            "Content-Type": "application/json",
                            "User-Agent": "SeeFixit-Webhook-Agent/1.0",
                            "X-SeeFixit-Event": event,
                            "X-SeeFixit-Signature": `sha256=${signature}`
                        },
                        body: payloadString,
                        signal: controller.signal
                    });

                    clearTimeout(timeoutId);
                    status = response.status;
                    body = (await response.text()).slice(0, 500);
                    success = response.ok;
                } catch (err) {
                    body = err.message ? err.message.slice(0, 500) : "Delivery failed";
                    status = 0;
                    success = false;
                }

                // Record delivery audit if webhook still exists
                try {
                    await pool.query(`
                        INSERT INTO webhook_deliveries (webhook_id, event, payload, response_status, response_body, success)
                        VALUES ($1, $2, $3, $4, $5, $6);
                    `, [wh.id, event, payloadObj, status, body, success]);
                } catch (logErr) {
                    if (logErr.code !== "23503") {
                        logger.error("Failed to log webhook delivery", { error: logErr.message, webhookId: wh.id });
                    }
                }
            }
        })().catch((err) => {
            logger.error("Error in webhook dispatch worker", { error: err.message, event });
        });

        return { delivered: webhooks.length, skipped: false };
    } catch (err) {
        logger.error("Error finding target webhooks", { error: err.message, event });
        return { delivered: 0, error: err.message };
    }
}

module.exports = {
    registerWebhook,
    listWebhooks,
    deleteWebhook,
    computeSignature,
    dispatchWebhookEvent
};
