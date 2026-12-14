<?php
// Shared helpers and booking rules. Written to run on PHP 7.4 or newer.
require __DIR__ . '/config.php';

date_default_timezone_set(TIMEZONE);
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');

// One login session shared by the booking page, the dashboard and the APIs.
session_name('aclc_session');
session_set_cookie_params([
    'lifetime' => 0,
    'path' => '/',
    'secure' => !empty($_SERVER['HTTPS']),
    'httponly' => true,
    'samesite' => 'Lax',
]);
session_start();

const TYPES = ['enrollment', 'meeting', 'consultation'];
const STUDENT_TYPES = ['New student (Freshman)', 'Transferee', 'Returning / Continuing student', 'Senior High School graduate'];
const OFFICES = ['Registrar', 'Accounting / Cashier', 'Admissions', 'Guidance Office', 'Program Head', 'Academic Affairs'];
const ROLES = ['Student', 'Parent / Guardian', 'Prospective student', 'Instructor', 'Dean', 'Other'];
const DASHBOARD_ROLES = ['staff', 'teacher', 'dean'];   // accounts allowed into /admin/
const ACTIVE_STATUSES = "('pending','approved')";
const CONSULT_SLOT_MINUTES = 30;   // length of one teacher consultation

// What to bring, by student type. These are general examples: please edit this list
// so it matches the school's official enrollment requirements.
const REQUIREMENTS = [
    'New student (Freshman)' => [
        'Report card (Form 138)',
        'PSA birth certificate (original and photocopy)',
        'Certificate of good moral character',
        '2x2 ID pictures (2 pcs.)',
        'Long brown envelope',
    ],
    'Transferee' => [
        'Transcript of records or certificate of grades',
        'Honorable dismissal / transfer certificate',
        'PSA birth certificate (original and photocopy)',
        'Certificate of good moral character',
        '2x2 ID pictures (2 pcs.)',
        'Long brown envelope',
    ],
    'Returning / Continuing student' => [
        'Valid school ID',
        'Grades or clearance from the previous term',
        'Updated contact details',
    ],
    'Senior High School graduate' => [
        'Senior High School diploma or certificate of completion',
        'Report card (Form 138)',
        'PSA birth certificate (original and photocopy)',
        'Certificate of good moral character',
        '2x2 ID pictures (2 pcs.)',
        'Long brown envelope',
    ],
];

/* ---------- basic helpers ---------- */

function out($data, $code = 200) {
    http_response_code($code);
    echo json_encode($data, JSON_UNESCAPED_UNICODE);
    exit;
}

function fail($msg, $code = 400) {
    out(['ok' => false, 'error' => $msg], $code);
}

function body() {
    $data = json_decode(file_get_contents('php://input'), true);
    return is_array($data) ? $data : [];
}

function db() {
    static $pdo = null;
    if ($pdo === null) {
        try {
            $pdo = new PDO(
                'mysql:host=' . DB_HOST . ';dbname=' . DB_NAME . ';charset=utf8mb4',
                DB_USER,
                DB_PASS,
                [
                    PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
                    PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
                    PDO::ATTR_EMULATE_PREPARES => false,
                ]
            );
        } catch (PDOException $e) {
            fail('Cannot connect to the database. Please check api/config.php.', 500);
        }
    }
    return $pdo;
}

function clean($value, $max) {
    return mb_substr(trim(strip_tags((string)$value)), 0, $max);
}

function validDate($d) {
    if (!is_string($d) || !preg_match('/^(\d{4})-(\d{2})-(\d{2})$/', $d, $m)) return false;
    return checkdate((int)$m[2], (int)$m[3], (int)$m[1]);
}

function validTime($t) {
    return is_string($t) && preg_match('/^([01]\d|2[0-3]):[0-5]\d$/', $t);
}

function mins($t) {
    $p = explode(':', $t);
    return ((int)$p[0]) * 60 + (int)$p[1];
}

function normalizePhone($p) {
    $p = preg_replace('/[\s\-()]/', '', (string)$p);
    if (preg_match('/^\+639\d{9}$/', $p)) $p = '0' . substr($p, 3);
    return preg_match('/^09\d{9}$/', $p) ? $p : null;
}

/* ---------- accounts ---------- */

// The logged-in account (any role), or null.
function currentUser() {
    if (empty($_SESSION['uid'])) return null;
    $st = db()->prepare(
        'SELECT a.id, a.username, a.email, a.full_name, a.phone, a.branch_id, a.role,
                a.requested_role, a.request_branch_id, a.request_note,
                b.name AS branch_name, t.id AS teacher_id, t.name AS teacher_name
         FROM admins a
         LEFT JOIN branches b ON b.id = a.branch_id
         LEFT JOIN teachers t ON t.admin_id = a.id AND t.active = 1
         WHERE a.id = ?'
    );
    $st->execute([(int)$_SESSION['uid']]);
    $r = $st->fetch();
    if (!$r) return null;
    $r['id'] = (int)$r['id'];
    $r['branch_id'] = $r['branch_id'] !== null ? (int)$r['branch_id'] : null;
    $r['teacher_id'] = $r['teacher_id'] !== null ? (int)$r['teacher_id'] : null;
    $r['display_name'] = $r['full_name'] ?: $r['username'];
    return $r;
}

function requireLogin() {
    $u = currentUser();
    if (!$u) fail('Please log in first.', 401);
    return $u;
}

// Where each role goes right after logging in.
function homeFor($role) {
    return in_array($role, DASHBOARD_ROLES, true) ? 'admin/' : 'book.html';
}

// A login name is an email address, or a plain username (older admin accounts).
function validLogin($u) {
    return filter_var($u, FILTER_VALIDATE_EMAIL) || preg_match('/^[A-Za-z0-9_.-]{3,50}$/', $u);
}

function emailOrNull($u) {
    return filter_var($u, FILTER_VALIDATE_EMAIL) ? strtolower($u) : null;
}

/* ---------- data lookups ---------- */

function getBranches($onlyActive = true) {
    $sql = 'SELECT id, name, address, active FROM branches' . ($onlyActive ? ' WHERE active = 1' : '') . ' ORDER BY id';
    return db()->query($sql)->fetchAll();
}

function branchExists($id) {
    $st = db()->prepare('SELECT COUNT(*) FROM branches WHERE id = ? AND active = 1');
    $st->execute([(int)$id]);
    return (int)$st->fetchColumn() > 0;
}

function typeSettings() {
    static $cache = null;
    if ($cache === null) {
        $cache = [];
        foreach (db()->query('SELECT * FROM settings') as $r) {
            $r['work_days'] = array_map('intval', array_filter(explode(',', $r['work_days']), 'strlen'));
            $r['slot_minutes'] = (int)$r['slot_minutes'];
            $r['capacity'] = (int)$r['capacity'];
            foreach (['start_time', 'end_time', 'lunch_start', 'lunch_end'] as $k) $r[$k] = substr($r[$k], 0, 5);
            $cache[$r['type']] = $r;
        }
    }
    return $cache;
}

function holidaysBetween($from, $to, $branchId) {
    $st = db()->prepare('SELECT holiday_date, name FROM holidays WHERE holiday_date BETWEEN ? AND ? AND (branch_id IS NULL OR branch_id = ?)');
    $st->execute([$from, $to, (int)$branchId]);
    $map = [];
    foreach ($st as $r) $map[$r['holiday_date']] = $r['name'];
    return $map;
}

/* ---------- teachers ---------- */

function teacherById($id) {
    $st = db()->prepare('SELECT id, name, department, branch_id, admin_id, active FROM teachers WHERE id = ?');
    $st->execute([(int)$id]);
    return $st->fetch() ?: null;
}

// [dow => [[start, end], ...]] of a teacher's consultation hours
function teacherHours($teacherId) {
    $st = db()->prepare("SELECT dow, DATE_FORMAT(start_time, '%H:%i') AS s, DATE_FORMAT(end_time, '%H:%i') AS e FROM teacher_hours WHERE teacher_id = ? ORDER BY dow, start_time");
    $st->execute([(int)$teacherId]);
    $map = [];
    foreach ($st as $r) $map[(int)$r['dow']][] = [$r['s'], $r['e']];
    return $map;
}

/* ---------- booking rules ---------- */

// Schedule used for one appointment type. A consultation follows the chosen teacher's hours.
function scheduleCfg($type, $teacherId = null) {
    if ($type === 'consultation') {
        $ranges = $teacherId ? teacherHours($teacherId) : [];
        return ['work_days' => array_keys($ranges), 'ranges' => $ranges, 'slot_minutes' => CONSULT_SLOT_MINUTES, 'capacity' => 1];
    }
    return typeSettings()[$type];
}

function maxBookableDate() {
    return date('Y-m-d', strtotime('+' . BOOKING_WINDOW_MONTHS . ' months'));
}

// Returns null if the date is open, otherwise the reason it is closed.
function closedReason($date, $cfg, $holidays) {
    if ($date < date('Y-m-d')) return 'Past date';
    if ($date > maxBookableDate()) return 'Too far ahead';
    if (isset($holidays[$date])) return 'Holiday: ' . $holidays[$date];
    if (!$cfg['work_days']) return 'No consultation hours set yet';
    $dow = (int)date('w', strtotime($date));
    if (!in_array($dow, $cfg['work_days'], true)) {
        if (isset($cfg['ranges'])) return 'Teacher is not available on this day';
        return $dow === 0 ? 'Sunday - office closed' : 'Office closed for this appointment type';
    }
    return null;
}

function slotTimes($cfg, $date) {
    $step = $cfg['slot_minutes'];
    $now = $date === date('Y-m-d') ? ((int)date('G')) * 60 + (int)date('i') : -1;
    $starts = [];

    if (isset($cfg['ranges'])) {                       // teacher consultation hours
        $dow = (int)date('w', strtotime($date));
        foreach (($cfg['ranges'][$dow] ?? []) as $r) {
            for ($t = mins($r[0]); $t + $step <= mins($r[1]); $t += $step) $starts[$t] = true;
        }
        $starts = array_keys($starts);
        sort($starts);
    } else {                                           // office hours with a lunch break
        $ls = mins($cfg['lunch_start']);
        $le = mins($cfg['lunch_end']);
        for ($t = mins($cfg['start_time']); $t + $step <= mins($cfg['end_time']); $t += $step) {
            if ($t < $le && $t + $step > $ls) continue;
            $starts[] = $t;
        }
    }

    $slots = [];
    foreach ($starts as $t) {
        if ($t <= $now) continue;                      // already passed today
        $slots[] = sprintf('%02d:%02d', intdiv($t, 60), $t % 60);
    }
    return $slots;
}

// [date][HH:MM] => number of active bookings. Consultations are counted per teacher.
function bookedCounts($branchId, $type, $from, $to, $teacherId = null) {
    if ($type === 'consultation') {
        $where = 'teacher_id = ? AND type = ?';
        $args = [(int)$teacherId, $type, $from, $to];
    } else {
        $where = 'branch_id = ? AND type = ?';
        $args = [(int)$branchId, $type, $from, $to];
    }
    $st = db()->prepare(
        "SELECT appt_date, DATE_FORMAT(appt_time, '%H:%i') AS t, COUNT(*) AS c
         FROM appointments
         WHERE $where AND appt_date BETWEEN ? AND ? AND status IN " . ACTIVE_STATUSES . '
         GROUP BY appt_date, t'
    );
    $st->execute($args);
    $map = [];
    foreach ($st as $r) $map[$r['appt_date']][$r['t']] = (int)$r['c'];
    return $map;
}

// Returns an error message, or null when the slot can be booked.
function checkBookable($branchId, $type, $date, $time, $excludeId = null, $lock = false, $teacherId = null) {
    $cfg = scheduleCfg($type, $teacherId);
    $reason = closedReason($date, $cfg, holidaysBetween($date, $date, $branchId));
    if ($reason) return 'That date is not available (' . $reason . ').';
    if (!in_array($time, slotTimes($cfg, $date), true)) return 'That time is not available.';

    if ($type === 'consultation') {
        $sql = 'SELECT id FROM appointments WHERE teacher_id = ? AND type = ? AND appt_date = ? AND appt_time = ? AND status IN ' . ACTIVE_STATUSES;
        $args = [(int)$teacherId, $type, $date, $time . ':00'];
    } else {
        $sql = 'SELECT id FROM appointments WHERE branch_id = ? AND type = ? AND appt_date = ? AND appt_time = ? AND status IN ' . ACTIVE_STATUSES;
        $args = [(int)$branchId, $type, $date, $time . ':00'];
    }
    if ($excludeId) { $sql .= ' AND id <> ?'; $args[] = (int)$excludeId; }
    if ($lock) $sql .= ' FOR UPDATE';
    $st = db()->prepare($sql);
    $st->execute($args);
    if (count($st->fetchAll()) >= $cfg['capacity']) return 'That time slot is already fully booked.';
    return null;
}

function makeRef($type) {
    $chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    $id = '';
    for ($i = 0; $i < 5; $i++) $id .= $chars[random_int(0, strlen($chars) - 1)];
    $code = ['enrollment' => 'ENR', 'meeting' => 'MTG', 'consultation' => 'CON'][$type] ?? 'APT';
    return 'ACLC-' . $code . '-' . $id;
}

// SELECT used wherever an appointment is shown together with its branch and teacher.
const APPT_SELECT = 'SELECT a.*, b.name AS branch_name, b.address AS branch_address, t.name AS teacher_name
    FROM appointments a
    JOIN branches b ON b.id = a.branch_id
    LEFT JOIN teachers t ON t.id = a.teacher_id';

function formatAppointment($r) {
    return [
        'id' => (int)$r['id'],
        'ref' => $r['ref'],
        'type' => $r['type'],
        'branch_id' => (int)$r['branch_id'],
        'branch_name' => $r['branch_name'] ?? '',
        'branch_address' => $r['branch_address'] ?? '',
        'teacher_id' => $r['teacher_id'] !== null ? (int)$r['teacher_id'] : null,
        'teacher_name' => $r['teacher_name'] ?? null,
        'date' => $r['appt_date'],
        'time' => substr($r['appt_time'], 0, 5),
        'full_name' => $r['full_name'],
        'email' => $r['email'],
        'phone' => $r['phone'],
        'details' => json_decode($r['details'] ?: '{}', true) ?: new stdClass(),
        'status' => $r['status'],
        'admin_note' => $r['admin_note'],
        'created_at' => $r['created_at'],
    ];
}
