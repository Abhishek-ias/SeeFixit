const pool = require("../db/database");
const { sendError } = require("../utils/response");

/**
 * Resolves department membership scope for OFFICER and SUPERVISOR users.
 * Global ADMIN users receive `req.userDepartmentIds = null` (city-wide scope).
 * OFFICER / SUPERVISOR users with zero department assignments are denied with 403.
 */
function requireDepartmentScope() {
    return async (req, res, next) => {
        if (!req.user) {
            return sendError(res, 401, "Authentication required");
        }

        if (req.user.role === "ADMIN") {
            req.userDepartmentIds = null;
            return next();
        }

        if (req.user.role !== "OFFICER" && req.user.role !== "SUPERVISOR") {
            return sendError(res, 403, "Access denied");
        }

        try {
            const deptRes = await pool.query(
                "SELECT department_id, role FROM department_members WHERE user_id = $1;",
                [req.user.userId]
            );

            if (deptRes.rows.length === 0) {
                return sendError(
                    res,
                    403,
                    "No department assignment found for this officer account"
                );
            }

            req.userDepartmentIds = deptRes.rows.map((r) => r.department_id);
            req.departmentRoles = deptRes.rows;
            return next();
        } catch (err) {
            return next(err);
        }
    };
}

module.exports = requireDepartmentScope;
