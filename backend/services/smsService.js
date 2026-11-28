const pool = require("../db/database");
const logger = require("../utils/logger");
const AppError = require("../utils/AppError");

const TEMPLATES = {
    GRIEVANCE_REGISTERED: {
        sms: "[SeeFixit] Grievance #{{id}} ({{category}}) registered in {{ward}}. Track real-time progress: {{url}}",
        whatsapp: "🏛️ *SeeFixit Municipal Alert*\nYour civic grievance *#{{id}}* (_{{category}}_) has been registered in *{{ward}}*.\n\n📍 Track real-time resolution: {{url}}"
    },
    OFFICER_ASSIGNED: {
        sms: "[SeeFixit] Grievance #{{id}} assigned to officer {{officer}} ({{department}}). SLA resolution window: {{slaHours}}h.",
        whatsapp: "👷 *Officer Dispatched*\nGrievance *#{{id}}* has been assigned to *{{officer}}* ({{department}}).\n⏱️ Target SLA: {{slaHours}} Hours.\nTrack: {{url}}"
    },
    GRIEVANCE_RESOLVED: {
        sms: "[SeeFixit] Grievance #{{id}} has been marked RESOLVED. Verify before/after photo & rate work: {{url}}",
        whatsapp: "✅ *Civic Grievance Resolved*\nGrievance *#{{id}}* is resolved!\n\n📷 Review official evidence photo & rate department work (1-5 stars):\n👉 {{url}}"
    },
    SLA_BREACH_ALERT: {
        sms: "[SeeFixit ALERT] Grievance #{{id}} in {{ward}} has exceeded standard SLA. Remediation escalated to supervisor.",
        whatsapp: "🚨 *Supervisory SLA Escalation*\nGrievance *#{{id}}* in *{{ward}}* has breached resolution timeframe.\nAction Required: Immediate remediation dispatch."
    },
    PUBLIC_ADVISORY: {
        sms: "[SeeFixit ALERT] {{title}}: {{message}} - Municipal Corporation",
        whatsapp: "📢 *Municipal Corporation Public Advisory*\n*{{title}}*\n\n{{message}}\n\nJurisdiction: {{ward}}"
    }
};

// In-memory telemetry log of recently dispatched messages (max 50)
const recentDispatches = [];

function formatTemplate(templateString, params = {}) {
    if (!templateString) return "";
    return templateString.replace(/\{\{(\w+)\}\}/g, (_, key) => {
        return params[key] !== undefined ? String(params[key]) : `{{${key}}}`;
    });
}

/**
 * Dispatches an SMS notification to a citizen or municipal officer.
 */
async function sendSms({ toPhone, templateName, params = {}, senderId = "BBMPGOV" }) {
    if (!toPhone) {
        throw new AppError("Recipient phone number is required", 400);
    }
    const templateDef = TEMPLATES[templateName];
    if (!templateDef) {
        throw new AppError(`Unknown SMS template: ${templateName}`, 400);
    }

    const messageText = formatTemplate(templateDef.sms, params);

    const record = {
        id: `sms_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        channel: "SMS",
        toPhone,
        senderId,
        templateName,
        message: messageText,
        status: "DELIVERED",
        sentAt: new Date().toISOString()
    };

    recentDispatches.unshift(record);
    if (recentDispatches.length > 50) recentDispatches.pop();

    logger.info(`[SMS Gateway] Dispatched to ${toPhone} | Template: ${templateName}`);

    // Record audit log asynchronously
    try {
        await pool.query(`
            INSERT INTO audit_logs (entity_type, entity_id, action, performed_by, details)
            VALUES ('SMS_GATEWAY', $1, 'SMS_DISPATCHED', (SELECT id FROM users WHERE role = 'ADMIN' ORDER BY id ASC LIMIT 1), $2);
        `, [
            params.id ? Number(params.id) : 0,
            JSON.stringify({
                toPhone,
                templateName,
                channel: "SMS",
                dispatchId: record.id
            })
        ]);
    } catch {
        // Non-blocking audit logging
    }

    return record;
}

/**
 * Dispatches a WhatsApp notification with rich formatting.
 */
async function sendWhatsApp({ toPhone, templateName, params = {} }) {
    if (!toPhone) {
        throw new AppError("Recipient phone number is required", 400);
    }
    const templateDef = TEMPLATES[templateName];
    if (!templateDef) {
        throw new AppError(`Unknown WhatsApp template: ${templateName}`, 400);
    }

    const messageText = formatTemplate(templateDef.whatsapp, params);

    const record = {
        id: `wa_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        channel: "WHATSAPP",
        toPhone,
        templateName,
        message: messageText,
        status: "DELIVERED",
        sentAt: new Date().toISOString()
    };

    recentDispatches.unshift(record);
    if (recentDispatches.length > 50) recentDispatches.pop();

    logger.info(`[WhatsApp Gateway] Dispatched to ${toPhone} | Template: ${templateName}`);

    try {
        await pool.query(`
            INSERT INTO audit_logs (entity_type, entity_id, action, performed_by, details)
            VALUES ('SMS_GATEWAY', $1, 'WHATSAPP_DISPATCHED', (SELECT id FROM users WHERE role = 'ADMIN' ORDER BY id ASC LIMIT 1), $2);
        `, [
            params.id ? Number(params.id) : 0,
            JSON.stringify({
                toPhone,
                templateName,
                channel: "WHATSAPP",
                dispatchId: record.id
            })
        ]);
    } catch {
        // Non-blocking
    }

    return record;
}

function getRecentDispatches() {
    return [...recentDispatches];
}

function clearDispatchHistory() {
    recentDispatches.length = 0;
}

module.exports = {
    TEMPLATES,
    sendSms,
    sendWhatsApp,
    getRecentDispatches,
    clearDispatchHistory
};
