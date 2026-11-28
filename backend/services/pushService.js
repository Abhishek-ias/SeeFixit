const webpush  = require("web-push");
const pool     = require("../db/database");
const logger   = require("../utils/logger");

// Configure VAPID keys – set VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY in .env
// Generate with: npx web-push generate-vapid-keys
const VAPID_PUBLIC_KEY  = process.env.VAPID_PUBLIC_KEY  || "";
const VAPID_PRIVATE_KEY = process.env.VAPID_PRIVATE_KEY || "";
const VAPID_EMAIL       = process.env.VAPID_EMAIL       || "mailto:admin@seefixit.city";

if (VAPID_PUBLIC_KEY && VAPID_PRIVATE_KEY) {
    webpush.setVapidDetails(VAPID_EMAIL, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);
}

// ─── SUBSCRIPTION MANAGEMENT ────────────────────────────────────────────────

/**
 * Saves or updates a Web Push subscription for a user.
 */
async function saveSubscription(userId, { endpoint, keys }) {
    const { p256dh, auth } = keys || {};
    if (!endpoint || !p256dh || !auth) {
        throw new Error("Invalid push subscription: missing endpoint or keys.");
    }

    const result = await pool.query(`
        INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, last_seen_at)
        VALUES ($1, $2, $3, $4, NOW())
        ON CONFLICT (user_id, endpoint)
        DO UPDATE SET
            p256dh       = EXCLUDED.p256dh,
            auth         = EXCLUDED.auth,
            is_active    = TRUE,
            last_seen_at = NOW()
        RETURNING id, endpoint, is_active, created_at;
    `, [userId, endpoint, p256dh, auth]);

    logger.info(`[Push] Subscription saved for user #${userId}`);
    return result.rows[0];
}

/**
 * Marks a subscription as inactive (browser unsubscribed or push endpoint expired).
 */
async function deactivateSubscription(userId, endpoint) {
    await pool.query(`
        UPDATE push_subscriptions
        SET is_active = FALSE
        WHERE user_id = $1 AND endpoint = $2;
    `, [userId, endpoint]);
    logger.info(`[Push] Subscription deactivated for user #${userId}`);
}

/**
 * Returns all active push subscriptions for a user.
 */
async function getUserSubscriptions(userId) {
    const result = await pool.query(`
        SELECT id, endpoint, p256dh, auth, is_active, last_seen_at
        FROM push_subscriptions
        WHERE user_id = $1 AND is_active = TRUE
        ORDER BY last_seen_at DESC;
    `, [userId]);
    return result.rows;
}

/**
 * Returns all active push subscriptions across all users.
 * Used for broadcast push (e.g., emergency municipal advisories).
 */
async function getAllActiveSubscriptions() {
    const result = await pool.query(`
        SELECT ps.id, ps.user_id, ps.endpoint, ps.p256dh, ps.auth
        FROM push_subscriptions ps
        WHERE ps.is_active = TRUE
        ORDER BY ps.last_seen_at DESC;
    `);
    return result.rows;
}

// ─── NOTIFICATION DELIVERY ───────────────────────────────────────────────────

/**
 * Sends a push notification payload to a single subscription.
 * Automatically deactivates the subscription if it has expired (410 Gone).
 * @param {object} sub  - { user_id, endpoint, p256dh, auth }
 * @param {object} payload - { title, body, icon, tag, data, actions }
 * @returns {Promise<boolean>} true if delivered, false if failed
 */
async function sendPushToSubscription(sub, payload) {
    if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) {
        logger.warn("[Push] VAPID keys not configured. Skipping push delivery.");
        return false;
    }

    const pushSub = {
        endpoint: sub.endpoint,
        keys: { p256dh: sub.p256dh, auth: sub.auth },
    };

    try {
        await webpush.sendNotification(pushSub, JSON.stringify({
            title: payload.title || "SeeFixit Municipal Alert",
            body:  payload.body  || "A civic issue has been updated.",
            icon:  payload.icon  || "/icons/icon-192.png",
            badge: payload.badge || "/icons/icon-96.png",
            tag:   payload.tag   || "seefixit-notification",
            data:  payload.data  || { url: "/" },
            actions: payload.actions || [],
        }));

        logger.info(`[Push] Notification sent to user #${sub.user_id} (endpoint: ...${sub.endpoint.slice(-20)})`);
        return true;
    } catch (err) {
        if (err.statusCode === 410 || err.statusCode === 404) {
            // Subscription expired or unsubscribed — deactivate it
            await deactivateSubscription(sub.user_id, sub.endpoint).catch(() => {});
            logger.info(`[Push] Expired subscription deactivated for user #${sub.user_id}`);
        } else {
            logger.error(`[Push] Failed to send to user #${sub.user_id}: ${err.message}`);
        }
        return false;
    }
}

/**
 * Sends a civic issue status change push notification to all of a user's active subscriptions.
 * @param {number} userId
 * @param {object} issueData - { issueId, title, status, departmentName }
 */
async function notifyIssueStatusChange(userId, { issueId, title, status, departmentName }) {
    const subscriptions = await getUserSubscriptions(userId);
    if (subscriptions.length === 0) return;

    const statusEmoji = {
        IN_PROGRESS: "🔵",
        RESOLVED:    "✅",
        ON_HOLD:     "🟣",
        REOPENED:    "🟠",
        REJECTED:    "🔴",
        ESCALATED:   "⚡",
    }[status] || "🟡";

    const payload = {
        title: `${statusEmoji} SeeFixit: Issue #${issueId} Updated`,
        body:  `"${title}" — Status changed to ${status} by ${departmentName || "Municipal Authority"}.`,
        tag:   `issue-status-${issueId}`,
        data:  { url: `/track/${issueId}` },
        actions: [
            { action: "view",    title: "🔍 View Issue" },
            { action: "dismiss", title: "Dismiss" },
        ],
    };

    for (const sub of subscriptions) {
        await sendPushToSubscription(sub, payload);
    }
}

/**
 * Broadcasts an emergency advisory push notification to all active subscribers.
 * @param {object} advisory - { title, description, severity }
 */
async function broadcastAdvisoryPush({ title, description, severity }) {
    const subscriptions = await getAllActiveSubscriptions();
    if (subscriptions.length === 0) return { sent: 0, failed: 0, total: 0 };

    const severityEmoji = severity === "EMERGENCY" ? "🚨" : "📢";
    const payload = {
        title: `${severityEmoji} Municipal Advisory: ${title}`,
        body:  description?.slice(0, 150),
        tag:   "municipal-advisory",
        data:  { url: "/track" },
    };

    let sent = 0;
    let failed = 0;

    for (const sub of subscriptions) {
        const ok = await sendPushToSubscription(sub, payload);
        if (ok) sent++; else failed++;
    }

    logger.info(`[Push] Advisory broadcast: ${sent} sent, ${failed} failed out of ${subscriptions.length} subscriptions`);
    return { sent, failed, total: subscriptions.length };
}

module.exports = {
    saveSubscription,
    deactivateSubscription,
    getUserSubscriptions,
    getAllActiveSubscriptions,
    sendPushToSubscription,
    notifyIssueStatusChange,
    broadcastAdvisoryPush,
};
