-- ACLC Online Appointment System – database schema (MySQL / MariaDB)
-- XAMPP: open http://localhost:8080/phpmyadmin > Import tab > choose this file > Go.
-- It creates the database "aclc" for you.
-- (Already imported an older version? Import upgrade.sql, then upgrade2.sql, instead of this file.)

CREATE DATABASE IF NOT EXISTS aclc CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci;
USE aclc;

SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS branches (
  id        INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  name      VARCHAR(120) NOT NULL,
  address   VARCHAR(255) NOT NULL,
  active    TINYINT(1)   NOT NULL DEFAULT 1
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS settings (
  type          VARCHAR(20)  NOT NULL PRIMARY KEY,   -- 'enrollment' or 'meeting'
  work_days     VARCHAR(20)  NOT NULL,               -- 0=Sun ... 6=Sat, comma separated
  start_time    TIME         NOT NULL,
  end_time      TIME         NOT NULL,
  lunch_start   TIME         NOT NULL,
  lunch_end     TIME         NOT NULL,
  slot_minutes  SMALLINT     NOT NULL DEFAULT 30,
  capacity      SMALLINT     NOT NULL DEFAULT 1      -- bookings allowed per time slot, per branch
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Every account lives in this table (the name is historical): students, instructors,
-- deans and admins. The role decides what the person can do.
--   student = books appointments        teacher = instructor (own consultations + hours)
--   dean    = sees/approves their branch   staff   = admin (branch_id NULL = main admin)
CREATE TABLE IF NOT EXISTS admins (
  id             INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  username       VARCHAR(150) NOT NULL UNIQUE,       -- the email address for normal accounts
  email          VARCHAR(150) NULL UNIQUE,
  full_name      VARCHAR(100) NULL,
  phone          VARCHAR(20)  NULL,
  password_hash  VARCHAR(255) NOT NULL,
  branch_id      INT UNSIGNED NULL,                  -- NULL = all branches
  role           ENUM('student','staff','teacher','dean') NOT NULL DEFAULT 'student',
  requested_role VARCHAR(20)  NULL,                  -- 'teacher' or 'dean' while waiting for admin approval
  request_branch_id INT UNSIGNED NULL,
  request_note   VARCHAR(200) NULL,                  -- department or position given by the applicant
  created_at     DATETIME     NOT NULL,
  CONSTRAINT fk_admin_branch FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS teachers (
  id          INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  name        VARCHAR(100) NOT NULL,
  department  VARCHAR(100) NOT NULL DEFAULT '',
  branch_id   INT UNSIGNED NOT NULL,
  admin_id    INT UNSIGNED NULL,                     -- the teacher's login account (optional)
  active      TINYINT(1)   NOT NULL DEFAULT 1,
  created_at  DATETIME     NOT NULL,
  CONSTRAINT fk_teacher_branch FOREIGN KEY (branch_id) REFERENCES branches(id),
  CONSTRAINT fk_teacher_admin  FOREIGN KEY (admin_id)  REFERENCES admins(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS teacher_hours (
  id          INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  teacher_id  INT UNSIGNED NOT NULL,
  dow         TINYINT      NOT NULL,                 -- 0=Sun ... 6=Sat
  start_time  TIME         NOT NULL,
  end_time    TIME         NOT NULL,
  KEY idx_teacher (teacher_id),
  CONSTRAINT fk_hours_teacher FOREIGN KEY (teacher_id) REFERENCES teachers(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS appointments (
  id          INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  ref         VARCHAR(24)  NOT NULL UNIQUE,
  branch_id   INT UNSIGNED NOT NULL,
  teacher_id  INT UNSIGNED NULL,                     -- only for type 'consultation'
  user_id     INT UNSIGNED NULL,                     -- the account that made the booking
  type        VARCHAR(20)  NOT NULL,                 -- enrollment, meeting or consultation
  appt_date   DATE         NOT NULL,
  appt_time   TIME         NOT NULL,
  full_name   VARCHAR(100) NOT NULL,
  email       VARCHAR(150) NOT NULL,
  phone       VARCHAR(20)  NOT NULL,
  details     TEXT         NULL,                     -- JSON: program, office, purpose, etc.
  status      ENUM('pending','approved','completed','cancelled','no_show') NOT NULL DEFAULT 'pending',
  admin_note  VARCHAR(500) NULL,
  created_at  DATETIME     NOT NULL,
  updated_at  DATETIME     NOT NULL,
  KEY idx_slot (branch_id, type, appt_date, appt_time),
  KEY idx_teacher_slot (teacher_id, appt_date, appt_time),
  KEY idx_user (user_id),
  KEY idx_email (email),
  KEY idx_phone (phone),
  CONSTRAINT fk_appt_branch  FOREIGN KEY (branch_id)  REFERENCES branches(id),
  CONSTRAINT fk_appt_teacher FOREIGN KEY (teacher_id) REFERENCES teachers(id) ON DELETE SET NULL,
  CONSTRAINT fk_appt_user    FOREIGN KEY (user_id)    REFERENCES admins(id)   ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS holidays (
  id            INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  holiday_date  DATE         NOT NULL,
  name          VARCHAR(120) NOT NULL,
  branch_id     INT UNSIGNED NULL,                   -- NULL = applies to all branches
  KEY idx_date (holiday_date),
  CONSTRAINT fk_hol_branch FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS login_attempts (
  id          INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  ip          VARCHAR(45) NOT NULL,
  created_at  DATETIME    NOT NULL,
  KEY idx_ip (ip, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------------------------------------------------------------
-- Starting data
-- ---------------------------------------------------------------
INSERT INTO branches (name, address) VALUES
  ('Real Street Branch',        '352 Real St, Tacloban City, Leyte'),
  ('M.H. Del Pilar Street Branch', 'M.H. Del Pilar St, Tacloban City, Leyte');

INSERT INTO settings (type, work_days, start_time, end_time, lunch_start, lunch_end, slot_minutes, capacity) VALUES
  ('enrollment', '1,2,3,4,5,6', '08:00:00', '17:00:00', '12:00:00', '13:00:00', 30, 3),
  ('meeting',    '1,2,3,4,5',   '09:00:00', '16:00:00', '12:00:00', '13:00:00', 30, 1);

-- National holidays (apply to all branches). Please verify against official
-- proclamations and add local Tacloban/Leyte holidays from the admin dashboard.
INSERT INTO holidays (holiday_date, name, branch_id) VALUES
  ('2026-12-24', 'Christmas Eve', NULL),
  ('2026-12-25', 'Christmas Day', NULL),
  ('2026-12-30', 'Rizal Day', NULL),
  ('2026-12-31', 'New Year''s Eve', NULL),
  ('2027-01-01', 'New Year''s Day', NULL),
  ('2027-02-06', 'Chinese New Year', NULL),
  ('2027-02-25', 'EDSA People Power Anniversary', NULL),
  ('2027-03-25', 'Maundy Thursday', NULL),
  ('2027-03-26', 'Good Friday', NULL),
  ('2027-03-27', 'Black Saturday', NULL),
  ('2027-04-09', 'Araw ng Kagitingan', NULL),
  ('2027-05-01', 'Labor Day', NULL),
  ('2027-06-12', 'Independence Day', NULL);
