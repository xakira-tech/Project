-- ACLC Online Appointment System – UPGRADE 2: accounts and roles (students, instructors, deans, admins).
-- Run AFTER upgrade.sql (if you have not run upgrade.sql yet, run it first).
-- phpMyAdmin: Import tab > choose this file > Go. Your existing data is kept.
-- Requires the XAMPP default MariaDB (supports "IF NOT EXISTS" on columns and indexes).

USE aclc;
SET NAMES utf8mb4;

ALTER TABLE admins MODIFY username VARCHAR(150) NOT NULL;
ALTER TABLE admins MODIFY role ENUM('student','staff','teacher','dean') NOT NULL DEFAULT 'student';

ALTER TABLE admins
  ADD COLUMN IF NOT EXISTS email VARCHAR(150) NULL AFTER username,
  ADD COLUMN IF NOT EXISTS full_name VARCHAR(100) NULL AFTER email,
  ADD COLUMN IF NOT EXISTS phone VARCHAR(20) NULL AFTER full_name,
  ADD COLUMN IF NOT EXISTS requested_role VARCHAR(20) NULL,
  ADD COLUMN IF NOT EXISTS request_branch_id INT UNSIGNED NULL,
  ADD COLUMN IF NOT EXISTS request_note VARCHAR(200) NULL;

ALTER TABLE admins ADD UNIQUE INDEX IF NOT EXISTS uq_admin_email (email);

ALTER TABLE appointments ADD COLUMN IF NOT EXISTS user_id INT UNSIGNED NULL AFTER teacher_id;
ALTER TABLE appointments ADD INDEX IF NOT EXISTS idx_user (user_id);

-- Last step. If you see "Duplicate key name 'fk_appt_user'", it was already added: ignore it.
ALTER TABLE appointments
  ADD CONSTRAINT fk_appt_user FOREIGN KEY (user_id) REFERENCES admins(id) ON DELETE SET NULL;
