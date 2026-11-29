-- ======================================================
-- 029: Separate OFFICER and SUPERVISOR Roles from Global ADMIN
-- ======================================================

ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check
    CHECK (role IN ('CITIZEN', 'OFFICER', 'SUPERVISOR', 'ADMIN'));
