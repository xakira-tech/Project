<?php
// Admin API used by admin/index.html (login required for everything except "login").
require __DIR__ . '/bootstrap.php';

const STATUSES = ['pending', 'approved', 'completed', 'cancelled', 'no_show'];

$action = $_GET['action'] ?? '';
$method = $_SERVER['REQUEST_METHOD'];

// Every state-changing request must come from our own JavaScript (basic CSRF protection).
if ($method === 'POST' && ($_SERVER['HTTP_X_REQUESTED_WITH'] ?? '') !== 'XMLHttpRequest') {
    fail('Invalid request.', 403);
}

/* ---------- who is logged in ---------- */

function currentAdmin() {
    $u = currentUser();
    return $u && in_array($u['role'], DASHBOARD_ROLES, true) ? $u : null;
}

function requireAdmin() {
    $u = currentUser();
    if (!$u) fail('Please log in.', 401);
    if (!in_array($u['role'], DASHBOARD_ROLES, true)) fail('This area is for staff, instructors and deans.', 403);
    return $u;
}

function isTeacher($admin) { return $admin['role'] === 'teacher'; }

// Admins only (main or branch). Instructors and deans are not allowed.
function requireStaff($admin) {
    if ($admin['role'] !== 'staff') fail('Only an administrator can do that.', 403);
}

// Admins and deans (reports).
function requireStaffOrDean($admin) {
    if (!in_array($admin['role'], ['staff', 'dean'], true)) fail('Not available for this account.', 403);
}

// Main administrator only.
function requireSuper($admin) {
    if ($admin['role'] !== 'staff' || $admin['branch_id']) fail('Only a main administrator can do that.', 403);
}

// Limits a query to what this account may see:
// instructor = own consultations, branch staff and dean = own branch, main admin = everything (or the chosen branch).
function scopeFilter($admin, $requestedBranch, &$where, &$args) {
    if (isTeacher($admin)) {
        if (!$admin['teacher_id']) { $where[] = '1 = 0'; return; }
        $where[] = 'a.teacher_id = ?';
        $args[] = $admin['teacher_id'];
        return;
    }
    if ($admin['role'] === 'dean' && !$admin['branch_id']) { $where[] = '1 = 0'; return; }   // dean without a branch sees nothing
    $b = $admin['branch_id'] ? (int)$admin['branch_id'] : ($requestedBranch ? (int)$requestedBranch : 0);
    if ($b) { $where[] = 'a.branch_id = ?'; $args[] = $b; }
}

function assertAccess($admin, $row) {
    if (isTeacher($admin)) {
        if (!$admin['teacher_id'] || (int)$row['teacher_id'] !== $admin['teacher_id']) fail('Not allowed.', 403);
    } elseif ($admin['role'] === 'dean' && !$admin['branch_id']) {
        fail('Not allowed.', 403);
    } elseif ($admin['branch_id'] && (int)$row['branch_id'] !== (int)$admin['branch_id']) {
        fail('Not allowed.', 403);
    }
}

function loadAppointment($id, $admin) {
    $st = db()->prepare(APPT_SELECT . ' WHERE a.id = ?');
    $st->execute([(int)$id]);
    $row = $st->fetch();
    if (!$row) fail('Appointment not found.', 404);
    assertAccess($admin, $row);
    return $row;
}

function queryAppointments($admin, $q) {
    $where = [];
    $args = [];
    scopeFilter($admin, $q['branch'] ?? 0, $where, $args);
    if (!empty($q['type']) && in_array($q['type'], TYPES, true)) { $where[] = 'a.type = ?'; $args[] = $q['type']; }
    if (!empty($q['status']) && in_array($q['status'], STATUSES, true)) { $where[] = 'a.status = ?'; $args[] = $q['status']; }
    if (!empty($q['from']) && validDate($q['from'])) { $where[] = 'a.appt_date >= ?'; $args[] = $q['from']; }
    if (!empty($q['to']) && validDate($q['to'])) { $where[] = 'a.appt_date <= ?'; $args[] = $q['to']; }
    if (!empty($q['q'])) {
        $like = '%' . str_replace(['%', '_'], ['\\%', '\\_'], clean($q['q'], 80)) . '%';
        $where[] = '(a.full_name LIKE ? OR a.email LIKE ? OR a.phone LIKE ? OR a.ref LIKE ?)';
        array_push($args, $like, $like, $like, $like);
    }
    $sql = APPT_SELECT . ($where ? ' WHERE ' . implode(' AND ', $where) : '') . ' ORDER BY a.appt_date ASC, a.appt_time ASC LIMIT 1000';
    $st = db()->prepare($sql);
    $st->execute($args);
    return array_map('formatAppointment', $st->fetchAll());
}

function validTimeSetting($t) {
    return is_string($t) && preg_match('/^([01]\d|2[0-3]):[0-5]\d$/', $t);
}

// Consultation hours as a flat list: [{dow, start, end}, ...]
function hoursList($teacherId) {
    $list = [];
    foreach (teacherHours($teacherId) as $dow => $ranges) {
        foreach ($ranges as $r) $list[] = ['dow' => (int)$dow, 'start' => $r[0], 'end' => $r[1]];
    }
    return $list;
}

function topList($counts, $n = 8) {
    arsort($counts);
    $out = [];
    foreach (array_slice($counts, 0, $n, true) as $label => $count) $out[] = ['label' => (string)$label, 'count' => $count];
    return $out;
}

try {
    switch ($action) {

        /* ---------------- session ---------------- */

        case 'me':
            $admin = requireAdmin();
            out(['ok' => true, 'admin' => $admin, 'branches' => getBranches(false), 'today' => date('Y-m-d')]);

        /* ---------------- appointments ---------------- */

        case 'stats':
            $admin = requireAdmin();
            $today = date('Y-m-d');
            $one = function ($extra, $args = []) use ($admin) {
                $where = [];
                $a = [];
                scopeFilter($admin, $_GET['branch'] ?? 0, $where, $a);
                $sql = 'SELECT COUNT(*) FROM appointments a WHERE ' . $extra . ($where ? ' AND ' . implode(' AND ', $where) : '');
                $st = db()->prepare($sql);
                $st->execute(array_merge($args, $a));
                return (int)$st->fetchColumn();
            };
            out(['ok' => true, 'stats' => [
                'today' => $one("a.appt_date = ? AND a.status IN ('pending','approved')", [$today]),
                'pending' => $one("a.status = 'pending' AND a.appt_date >= ?", [$today]),
                'upcoming' => $one("a.status = 'approved' AND a.appt_date >= ?", [$today]),
                'month' => $one("DATE_FORMAT(a.appt_date, '%Y-%m') = ?", [date('Y-m')]),
            ]]);

        case 'list':
            $admin = requireAdmin();
            out(['ok' => true, 'appointments' => queryAppointments($admin, $_GET)]);

        case 'export':
            $admin = requireAdmin();
            $rows = queryAppointments($admin, $_GET);
            header('Content-Type: text/csv; charset=utf-8');
            header('Content-Disposition: attachment; filename="aclc-appointments-' . date('Y-m-d') . '.csv"');
            $fh = fopen('php://output', 'w');
            fwrite($fh, "\xEF\xBB\xBF");   // so Excel reads the file as UTF-8
            fputcsv($fh, ['Reference', 'Branch', 'Type', 'Teacher', 'Date', 'Time', 'Name', 'Email', 'Phone', 'Status', 'Details', 'Admin note', 'Booked on']);
            foreach ($rows as $r) {
                $parts = [];
                foreach ((array)$r['details'] as $k => $v) $parts[] = $k . ': ' . $v;
                fputcsv($fh, [$r['ref'], $r['branch_name'], $r['type'], $r['teacher_name'], $r['date'], $r['time'], $r['full_name'], $r['email'], "'" . $r['phone'], $r['status'], implode(' | ', $parts), $r['admin_note'], $r['created_at']]);
            }
            fclose($fh);
            exit;

        case 'set_status':
            $admin = requireAdmin();
            $in = body();
            $row = loadAppointment($in['id'] ?? 0, $admin);
            $status = $in['status'] ?? '';
            if (!in_array($status, STATUSES, true)) fail('Invalid status.');
            $note = isset($in['note']) ? clean($in['note'], 500) : $row['admin_note'];
            db()->prepare('UPDATE appointments SET status = ?, admin_note = ?, updated_at = ? WHERE id = ?')
                ->execute([$status, $note, date('Y-m-d H:i:s'), $row['id']]);
            out(['ok' => true]);

        case 'checkin':
            // Staff scan or type the reference number from the student's slip.
            $admin = requireAdmin();
            $ref = strtoupper(clean(body()['ref'] ?? '', 24));
            if ($ref === '') fail('Please enter or scan a reference number.');
            $st = db()->prepare(APPT_SELECT . ' WHERE a.ref = ?');
            $st->execute([$ref]);
            $row = $st->fetch();
            if (!$row) fail('No appointment found with that reference number.', 404);
            assertAccess($admin, $row);
            if (!in_array($row['status'], ['pending', 'approved'], true)) fail('This appointment is already marked as ' . str_replace('_', ' ', $row['status']) . '.');
            if ($row['appt_date'] !== date('Y-m-d')) fail('This appointment is for ' . $row['appt_date'] . ', not today.');
            $note = trim('Checked in at ' . date('g:i A') . '. ' . ($row['admin_note'] ?? ''));
            db()->prepare("UPDATE appointments SET status = 'completed', admin_note = ?, updated_at = ? WHERE id = ?")
                ->execute([mb_substr($note, 0, 500), date('Y-m-d H:i:s'), $row['id']]);
            $row['status'] = 'completed';
            out(['ok' => true, 'appointment' => formatAppointment($row)]);

        case 'reschedule':
            $admin = requireAdmin();
            $in = body();
            $row = loadAppointment($in['id'] ?? 0, $admin);
            $date = $in['date'] ?? '';
            $time = $in['time'] ?? '';
            if (!validDate($date) || !validTime($time)) fail('Please choose a valid date and time.');
            if (!in_array($row['status'], ['pending', 'approved'], true)) fail('Only pending or approved appointments can be rescheduled.');
            $pdo = db();
            $pdo->beginTransaction();
            $teacherId = $row['teacher_id'] !== null ? (int)$row['teacher_id'] : null;
            $problem = checkBookable((int)$row['branch_id'], $row['type'], $date, $time, (int)$row['id'], true, $teacherId);
            if ($problem) { $pdo->rollBack(); fail($problem, 409); }
            $note = trim('Rescheduled from ' . $row['appt_date'] . ' ' . substr($row['appt_time'], 0, 5) . '. ' . ($row['admin_note'] ?? ''));
            $pdo->prepare('UPDATE appointments SET appt_date = ?, appt_time = ?, admin_note = ?, updated_at = ? WHERE id = ?')
                ->execute([$date, $time . ':00', mb_substr($note, 0, 500), date('Y-m-d H:i:s'), $row['id']]);
            $pdo->commit();
            out(['ok' => true]);

        /* ---------------- reports ---------------- */

        case 'report':
            $admin = requireAdmin();
            requireStaffOrDean($admin);
            $from = validDate($_GET['from'] ?? '') ? $_GET['from'] : date('Y-m-d', strtotime('-29 days'));
            $to = validDate($_GET['to'] ?? '') ? $_GET['to'] : date('Y-m-d');
            if ($from > $to) { $tmp = $from; $from = $to; $to = $tmp; }
            if (strtotime($to) - strtotime($from) > 366 * 86400) fail('Please choose a range of one year or less.');

            $where = ['a.appt_date BETWEEN ? AND ?'];
            $args = [$from, $to];
            scopeFilter($admin, $_GET['branch'] ?? 0, $where, $args);
            $st = db()->prepare(
                'SELECT a.appt_date, a.appt_time, a.type, a.status, a.details, b.name AS branch_name, t.name AS teacher_name
                 FROM appointments a JOIN branches b ON b.id = a.branch_id LEFT JOIN teachers t ON t.id = a.teacher_id
                 WHERE ' . implode(' AND ', $where) . ' LIMIT 50000'
            );
            $st->execute($args);

            $total = 0;
            $byStatus = array_fill_keys(STATUSES, 0);
            $byType = array_fill_keys(TYPES, 0);
            $byBranch = [];
            $perDay = [];
            $byHour = [];
            $programs = [];
            $offices = [];
            $teachers = [];
            foreach ($st as $r) {
                $total++;
                $byStatus[$r['status']]++;
                $byType[$r['type']]++;
                $byBranch[$r['branch_name']] = ($byBranch[$r['branch_name']] ?? 0) + 1;
                if ($r['status'] === 'cancelled') continue;          // the rest counts real activity only
                $perDay[$r['appt_date']] = ($perDay[$r['appt_date']] ?? 0) + 1;
                $h = (int)substr($r['appt_time'], 0, 2);
                $byHour[$h] = ($byHour[$h] ?? 0) + 1;
                $d = json_decode($r['details'] ?: '{}', true) ?: [];
                if ($r['type'] === 'enrollment' && !empty($d['program'])) $programs[$d['program']] = ($programs[$d['program']] ?? 0) + 1;
                if ($r['type'] === 'meeting' && !empty($d['office'])) $offices[$d['office']] = ($offices[$d['office']] ?? 0) + 1;
                if ($r['type'] === 'consultation' && $r['teacher_name']) $teachers[$r['teacher_name']] = ($teachers[$r['teacher_name']] ?? 0) + 1;
            }

            // Time series: per day for up to ~3 months, otherwise per month
            $series = [];
            $days = (int)round((strtotime($to) - strtotime($from)) / 86400) + 1;
            if ($days <= 92) {
                for ($d = $from; $d <= $to; $d = date('Y-m-d', strtotime($d . ' +1 day'))) $series[] = ['label' => $d, 'count' => $perDay[$d] ?? 0];
                $mode = 'day';
            } else {
                $months = [];
                foreach ($perDay as $d => $c) { $m = substr($d, 0, 7); $months[$m] = ($months[$m] ?? 0) + $c; }
                for ($m = substr($from, 0, 7); $m <= substr($to, 0, 7); $m = date('Y-m', strtotime($m . '-01 +1 month'))) $series[] = ['label' => $m, 'count' => $months[$m] ?? 0];
                $mode = 'month';
            }

            $hours = [];
            if ($byHour) {
                for ($h = min(array_keys($byHour)); $h <= max(array_keys($byHour)); $h++) $hours[] = ['label' => sprintf('%02d:00', $h), 'count' => $byHour[$h] ?? 0];
            }
            $served = $byStatus['completed'] + $byStatus['no_show'];
            out(['ok' => true, 'report' => [
                'from' => $from, 'to' => $to, 'total' => $total,
                'status' => $byStatus, 'type' => $byType,
                'branches' => topList($byBranch, 10),
                'series' => $series, 'series_mode' => $mode,
                'hours' => $hours,
                'programs' => topList($programs), 'offices' => topList($offices), 'teachers' => topList($teachers),
                'no_show_rate' => $served ? round($byStatus['no_show'] * 100 / $served, 1) : null,
                'cancel_rate' => $total ? round($byStatus['cancelled'] * 100 / $total, 1) : null,
            ]]);

        /* ---------------- holidays / closures ---------------- */

        case 'holidays':
            $admin = requireAdmin();
            requireStaff($admin);
            $sql = 'SELECT h.id, h.holiday_date, h.name, h.branch_id, b.name AS branch_name FROM holidays h LEFT JOIN branches b ON b.id = h.branch_id WHERE h.holiday_date >= ?';
            $args = [date('Y-m-d', strtotime('-30 days'))];
            if ($admin['branch_id']) { $sql .= ' AND (h.branch_id IS NULL OR h.branch_id = ?)'; $args[] = $admin['branch_id']; }
            $st = db()->prepare($sql . ' ORDER BY h.holiday_date, h.id');
            $st->execute($args);
            out(['ok' => true, 'holidays' => $st->fetchAll()]);

        case 'holiday_add':
            $admin = requireAdmin();
            requireStaff($admin);
            $in = body();
            $date = $in['date'] ?? '';
            $name = clean($in['name'] ?? '', 120);
            if (!validDate($date)) fail('Please choose a valid date.');
            if ($name === '') fail('Please enter a name for the holiday or closure.');
            $branch = $admin['branch_id'] ? (int)$admin['branch_id'] : (!empty($in['branch_id']) ? (int)$in['branch_id'] : null);
            if ($branch && !branchExists($branch)) fail('Invalid branch.');
            db()->prepare('INSERT INTO holidays (holiday_date, name, branch_id) VALUES (?, ?, ?)')->execute([$date, $name, $branch]);
            out(['ok' => true]);

        case 'holiday_delete':
            $admin = requireAdmin();
            requireStaff($admin);
            $in = body();
            $st = db()->prepare('SELECT branch_id FROM holidays WHERE id = ?');
            $st->execute([(int)($in['id'] ?? 0)]);
            $h = $st->fetch();
            if (!$h) fail('Not found.', 404);
            if ($admin['branch_id'] && (int)$h['branch_id'] !== (int)$admin['branch_id']) fail('You can only remove closures for your own branch.', 403);
            db()->prepare('DELETE FROM holidays WHERE id = ?')->execute([(int)$in['id']]);
            out(['ok' => true]);

        /* ---------------- schedule settings (main admin) ---------------- */

        case 'settings_get':
            requireStaff(requireAdmin());
            out(['ok' => true, 'settings' => array_values(typeSettings())]);

        case 'settings_save':
            requireSuper(requireAdmin());
            $in = body();
            $type = $in['type'] ?? '';
            if (!in_array($type, ['enrollment', 'meeting'], true)) fail('Invalid type.');
            $days = array_values(array_unique(array_filter(array_map('intval', (array)($in['work_days'] ?? [])), function ($d) { return $d >= 0 && $d <= 6; })));
            sort($days);
            if (!$days) fail('Select at least one work day.');
            foreach (['start_time', 'end_time', 'lunch_start', 'lunch_end'] as $k) {
                if (!validTimeSetting($in[$k] ?? '')) fail('Please enter valid times.');
            }
            if (mins($in['start_time']) >= mins($in['end_time'])) fail('Closing time must be after opening time.');
            if (mins($in['lunch_start']) > mins($in['lunch_end'])) fail('Lunch must end after it starts.');
            $slot = (int)($in['slot_minutes'] ?? 0);
            $cap = (int)($in['capacity'] ?? 0);
            if (!in_array($slot, [15, 20, 30, 45, 60, 90, 120], true)) fail('Invalid slot length.');
            if ($cap < 1 || $cap > 50) fail('Capacity must be between 1 and 50.');
            db()->prepare('UPDATE settings SET work_days = ?, start_time = ?, end_time = ?, lunch_start = ?, lunch_end = ?, slot_minutes = ?, capacity = ? WHERE type = ?')
                ->execute([implode(',', $days), $in['start_time'] . ':00', $in['end_time'] . ':00', $in['lunch_start'] . ':00', $in['lunch_end'] . ':00', $slot, $cap, $type]);
            out(['ok' => true]);

        /* ---------------- teachers (main admin) and consultation hours ---------------- */

        case 'teachers_list':
            requireSuper(requireAdmin());
            $rows = db()->query(
                'SELECT t.id, t.name, t.department, t.branch_id, b.name AS branch_name, a.username
                 FROM teachers t JOIN branches b ON b.id = t.branch_id LEFT JOIN admins a ON a.id = t.admin_id
                 WHERE t.active = 1 ORDER BY b.id, t.name'
            )->fetchAll();
            foreach ($rows as &$r) { $r['id'] = (int)$r['id']; $r['hours'] = hoursList($r['id']); }
            unset($r);
            out(['ok' => true, 'teachers' => $rows]);

        case 'teacher_add':
            requireSuper(requireAdmin());
            $in = body();
            $name = clean($in['name'] ?? '', 100);
            $dept = clean($in['department'] ?? '', 100);
            $branch = (int)($in['branch_id'] ?? 0);
            $username = clean($in['username'] ?? '', 50);
            $password = (string)($in['password'] ?? '');
            if (mb_strlen($name) < 2) fail('Please enter the teacher\'s name.');
            if (!branchExists($branch)) fail('Please choose a branch.');
            $withLogin = $username !== '' || $password !== '';
            if ($withLogin) {
                if (!validLogin($username)) fail('Use an email address (or a username of 3-50 letters, numbers, dots, dashes or underscores).');
                if (strlen($password) < 8) fail('Password must be at least 8 characters.');
                $username = strtolower($username);
            }
            $pdo = db();
            $pdo->beginTransaction();
            try {
                $adminId = null;
                $now = date('Y-m-d H:i:s');
                if ($withLogin) {
                    $pdo->prepare("INSERT INTO admins (username, email, full_name, password_hash, branch_id, role, created_at) VALUES (?, ?, ?, ?, NULL, 'teacher', ?)")
                        ->execute([$username, emailOrNull($username), $name, password_hash($password, PASSWORD_DEFAULT), $now]);
                    $adminId = (int)$pdo->lastInsertId();
                }
                $pdo->prepare('INSERT INTO teachers (name, department, branch_id, admin_id, active, created_at) VALUES (?, ?, ?, ?, 1, ?)')
                    ->execute([$name, $dept, $branch, $adminId, $now]);
                $pdo->commit();
            } catch (PDOException $e) {
                if ($pdo->inTransaction()) $pdo->rollBack();
                if ($e->getCode() === '23000') fail('That username is already taken.');
                throw $e;
            }
            out(['ok' => true]);

        case 'teacher_remove':
            requireSuper(requireAdmin());
            $t = teacherById(body()['id'] ?? 0);
            if (!$t || !(int)$t['active']) fail('Teacher not found.', 404);
            $pdo = db();
            $pdo->beginTransaction();
            $pdo->prepare('UPDATE teachers SET active = 0, admin_id = NULL WHERE id = ?')->execute([$t['id']]);
            if ($t['admin_id']) {
                // A real person's account goes back to being a student; old username-only logins are deleted.
                $pdo->prepare("UPDATE admins SET role = 'student' WHERE id = ? AND email IS NOT NULL")->execute([$t['admin_id']]);
                $pdo->prepare('DELETE FROM admins WHERE id = ? AND email IS NULL')->execute([$t['admin_id']]);
            }
            $pdo->prepare("UPDATE appointments SET status = 'cancelled', admin_note = ?, updated_at = ? WHERE teacher_id = ? AND status IN ('pending','approved') AND appt_date >= ?")
                ->execute(['Cancelled: teacher is no longer available.', date('Y-m-d H:i:s'), $t['id'], date('Y-m-d')]);
            $pdo->commit();
            out(['ok' => true]);

        case 'hours_get':
        case 'hours_save':
            $admin = requireAdmin();
            $in = $action === 'hours_save' ? body() : $_GET;
            if (isTeacher($admin)) {
                $teacherId = $admin['teacher_id'];
            } else {
                requireSuper($admin);
                $teacherId = (int)($in['teacher_id'] ?? 0);
            }
            $t = $teacherId ? teacherById($teacherId) : null;
            if (!$t || !(int)$t['active']) fail('Teacher not found.', 404);

            if ($action === 'hours_get') out(['ok' => true, 'teacher' => ['id' => (int)$t['id'], 'name' => $t['name']], 'hours' => hoursList($t['id'])]);

            $list = is_array($in['hours'] ?? null) ? $in['hours'] : [];
            if (count($list) > 28) fail('Too many time ranges.');
            $clean = [];
            foreach ($list as $h) {
                $dow = isset($h['dow']) ? (int)$h['dow'] : -1;
                $s = $h['start'] ?? '';
                $e = $h['end'] ?? '';
                if ($dow < 0 || $dow > 6 || !validTimeSetting($s) || !validTimeSetting($e)) fail('Please enter valid days and times.');
                if (mins($s) >= mins($e)) fail('Each range must end after it starts.');
                if (mins($e) - mins($s) < CONSULT_SLOT_MINUTES) fail('Each range must be at least ' . CONSULT_SLOT_MINUTES . ' minutes long.');
                $clean[$dow][] = [$s, $e];
            }
            foreach ($clean as $ranges) {                       // no overlapping ranges on the same day
                usort($ranges, function ($a, $b) { return mins($a[0]) - mins($b[0]); });
                for ($i = 1; $i < count($ranges); $i++) {
                    if (mins($ranges[$i][0]) < mins($ranges[$i - 1][1])) fail('Time ranges on the same day must not overlap.');
                }
            }
            $pdo = db();
            $pdo->beginTransaction();
            $pdo->prepare('DELETE FROM teacher_hours WHERE teacher_id = ?')->execute([$t['id']]);
            $ins = $pdo->prepare('INSERT INTO teacher_hours (teacher_id, dow, start_time, end_time) VALUES (?, ?, ?, ?)');
            foreach ($clean as $dow => $ranges) foreach ($ranges as $r) $ins->execute([$t['id'], $dow, $r[0] . ':00', $r[1] . ':00']);
            $pdo->commit();
            out(['ok' => true]);

        /* ---------------- staff accounts (main admin) ---------------- */

        case 'staff_list':
            requireSuper(requireAdmin());
            $where = [];
            $args = [];
            if (!empty($_GET['q'])) {
                $like = '%' . str_replace(['%', '_'], ['\\%', '\\_'], clean($_GET['q'], 80)) . '%';
                $where[] = '(a.username LIKE ? OR a.full_name LIKE ? OR a.email LIKE ?)';
                array_push($args, $like, $like, $like);
            }
            $st = db()->prepare(
                'SELECT a.id, a.username, a.email, a.full_name, a.role, a.branch_id, a.requested_role, a.request_branch_id, a.request_note, a.created_at,
                        b.name AS branch_name, rb.name AS request_branch_name
                 FROM admins a LEFT JOIN branches b ON b.id = a.branch_id LEFT JOIN branches rb ON rb.id = a.request_branch_id'
                . ($where ? ' WHERE ' . implode(' AND ', $where) : '')
                . ' ORDER BY (a.requested_role IS NULL), a.id DESC LIMIT 300'
            );
            $st->execute($args);
            $rows = $st->fetchAll();
            $pending = array_values(array_filter($rows, function ($r) { return $r['requested_role'] !== null; }));
            out(['ok' => true, 'staff' => $rows, 'requests' => $pending]);

        case 'staff_add':
            // Creates an administrator account (main admin = no branch, branch admin = one branch).
            requireSuper(requireAdmin());
            $in = body();
            $username = strtolower(clean($in['username'] ?? '', 150));
            $name = clean($in['full_name'] ?? '', 100);
            $password = (string)($in['password'] ?? '');
            $branch = !empty($in['branch_id']) ? (int)$in['branch_id'] : null;
            if (!validLogin($username)) fail('Use an email address (or a username of 3-50 letters, numbers, dots, dashes or underscores).');
            if (strlen($password) < 8) fail('Password must be at least 8 characters.');
            if ($branch && !branchExists($branch)) fail('Invalid branch.');
            try {
                db()->prepare("INSERT INTO admins (username, email, full_name, password_hash, branch_id, role, created_at) VALUES (?, ?, ?, ?, ?, 'staff', ?)")
                    ->execute([$username, emailOrNull($username), $name ?: null, password_hash($password, PASSWORD_DEFAULT), $branch, date('Y-m-d H:i:s')]);
            } catch (PDOException $e) {
                fail('That email or username is already taken.');
            }
            out(['ok' => true]);

        case 'request_decide':
            // Approve or reject someone's request to become an instructor or dean.
            requireSuper(requireAdmin());
            $in = body();
            $st = db()->prepare('SELECT * FROM admins WHERE id = ? AND requested_role IS NOT NULL');
            $st->execute([(int)($in['id'] ?? 0)]);
            $acc = $st->fetch();
            if (!$acc) fail('Request not found.', 404);
            if ($acc['role'] !== 'student') fail('This account already has a role.');
            $pdo = db();
            if (empty($in['approve'])) {
                $pdo->prepare('UPDATE admins SET requested_role = NULL, request_branch_id = NULL, request_note = NULL WHERE id = ?')->execute([$acc['id']]);
                out(['ok' => true]);
            }
            $branch = (int)$acc['request_branch_id'];
            if (!branchExists($branch)) fail('The requested branch no longer exists.');
            $pdo->beginTransaction();
            if ($acc['requested_role'] === 'teacher') {
                $pdo->prepare("UPDATE admins SET role = 'teacher', requested_role = NULL, request_branch_id = NULL, request_note = NULL WHERE id = ?")->execute([$acc['id']]);
                $pdo->prepare('INSERT INTO teachers (name, department, branch_id, admin_id, active, created_at) VALUES (?, ?, ?, ?, 1, ?)')
                    ->execute([$acc['full_name'] ?: $acc['username'], (string)$acc['request_note'], $branch, $acc['id'], date('Y-m-d H:i:s')]);
            } else {
                $pdo->prepare("UPDATE admins SET role = 'dean', branch_id = ?, requested_role = NULL, request_branch_id = NULL, request_note = NULL WHERE id = ?")->execute([$branch, $acc['id']]);
            }
            $pdo->commit();
            out(['ok' => true]);

        case 'account_set_password':
            // For people who forgot their password (there is no email reset): the admin sets a new one.
            requireSuper(requireAdmin());
            $in = body();
            $pw = (string)($in['password'] ?? '');
            if (strlen($pw) < 8 || strlen($pw) > 72) fail('The new password must be 8 to 72 characters.');
            $st = db()->prepare('UPDATE admins SET password_hash = ? WHERE id = ?');
            $st->execute([password_hash($pw, PASSWORD_DEFAULT), (int)($in['id'] ?? 0)]);
            out(['ok' => true]);

        case 'staff_delete':
            $admin = requireAdmin();
            requireSuper($admin);
            $id = (int)(body()['id'] ?? 0);
            if ($id === (int)$admin['id']) fail('You cannot delete your own account.');
            db()->prepare('DELETE FROM admins WHERE id = ?')->execute([$id]);
            out(['ok' => true]);

        default:
            fail('Unknown action.', 404);
    }
} catch (Throwable $e) {
    if (db()->inTransaction()) db()->rollBack();
    fail('Something went wrong on the server.', 500);
}
