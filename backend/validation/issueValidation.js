const Joi = require("joi");

const updateIssueStatusSchema = Joi.object({
    status: Joi.string()
        .valid("OPEN", "IN_PROGRESS", "ON_HOLD", "RESOLVED", "REJECTED", "REOPENED")
        .required(),
    note: Joi.string()
        .trim()
        .max(1000)
        .allow("")
        .optional()
}).unknown(false);

const assignIssueSchema = Joi.object({
    assigned_to: Joi.number()
        .integer()
        .positive()
        .required(),
    notes: Joi.string()
        .trim()
        .max(1000)
        .allow("")
        .optional()
}).unknown(false);

const uploadEvidenceSchema = Joi.object({
    image: Joi.alternatives()
        .try(
            Joi.string().valid("multipart-upload"),
            Joi.string()
                .trim()
                .max(2048)
                .uri({ scheme: ["https"] }),
            Joi.string().valid("")
        )
        .optional(),

    description: Joi.string()
        .trim()
        .max(1000)
        .allow("")
        .optional()
}).unknown(false);

const issueFilterSchema = Joi.object({
    search: Joi.string()
        .trim()
        .min(1)
        .max(100)
        .optional(),

    category: Joi.string()
        .valid("ROAD", "SANITATION", "WATER", "LIGHTING")
        .optional(),

    status: Joi.string()
        .valid("OPEN", "IN_PROGRESS", "ON_HOLD", "RESOLVED", "REJECTED", "REOPENED")
        .optional(),

    department_id: Joi.number()
        .integer()
        .positive()
        .optional(),

    ward_id: Joi.number()
        .integer()
        .positive()
        .optional(),

    assigned_to: Joi.number()
        .integer()
        .positive()
        .optional(),

    is_escalated: Joi.boolean()
        .optional(),

    page: Joi.number()
        .integer()
        .min(1)
        .optional(),

    limit: Joi.number()
        .integer()
        .min(1)
        .max(50)
        .optional(),

    sortBy: Joi.string()
        .valid("id", "priority_score", "report_count")
        .optional(),

    order: Joi.string()
        .valid("asc", "desc")
        .optional()
}).unknown(false);

module.exports = {
    updateIssueStatusSchema,
    assignIssueSchema,
    uploadEvidenceSchema,
    issueFilterSchema
};
