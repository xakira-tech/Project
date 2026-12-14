-- ACLC Online Appointment System – UPGRADE for a database you already imported.
-- Adds teachers, consultation hours and the new columns. Your existing data is kept.
--
-- phpMyAdmin: Import tab > choose this file > Go.
-- Run it ONCE. (Requires the XAMPP default MariaDB, which supports "IF NOT EXISTS" on columns.)

USE aclc;
SET NAMES utf8mb4;

ALTER TABLE admins
  ADD COLUMN IF NOT EXISTS role ENUM('staff','teacher') NOT NULL DEFAULT 'staff' AFTER branch_id;

CREATE TABLE IF NOT EXISTS teachers (
  id          INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  name        VARCHAR(100) NOT NULL,
  department  VARCHAR(100) NOT NULL DEFAULT '',
  branch_id   INT UNSIGNED NOT NULL,
  admin_id    INT UNSIGNED NULL,
  active      TINYINT(1)   NOT NULL DEFAULT 1,
  created_at  DATETIME     NOT NULL,
  CONSTRAINT fk_teacher_branch FOREIGN KEY (branch_id) REFERENCES branches(id),
  CONSTRAINT fk_teacher_admin  FOREIGN KEY (admin_id)  REFERENCES admins(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS teacher_hours (
  id          INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  teacher_id  INT UNSIGNED NOT NULL,
  dow         TINYINT      NOT NULL,
  start_time  TIME         NOT NULL,
  end_time    TIME         NOT NULL,
  KEY idx_teacher (teacher_id),
  CONSTRAINT fk_hours_teacher FOREIGN KEY (teacher_id) REFERENCES teachers(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

ALTER TABLE appointments
  ADD COLUMN IF NOT EXISTS teacher_id INT UNSIGNED NULL AFTER branch_id;

ALTER TABLE appointments
  ADD INDEX IF NOT EXISTS idx_teacher_slot (teacher_id, appt_date, appt_time);

-- Last step. If you see "Duplicate key name 'fk_appt_teacher'", it was already added: ignore it.
ALTER TABLE appointments
  ADD CONSTRAINT fk_appt_teacher FOREIGN KEY (teacher_id) REFERENCES teachers(id) ON DELETE SET NULL;
