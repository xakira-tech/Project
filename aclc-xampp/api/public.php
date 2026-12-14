<?php
// Public API used by index.html and slip.html (no login required).
require __DIR__ . '/bootstrap.php';

$action = $_GET['action'] ?? '';
$method = $_SERVER['REQUEST_METHOD'];

// State-changing requests must come from our own JavaScript (basic CSRF protection).
if ($method === 'POST' && ($_SERVER['HTTP_X_REQUESTED_WITH'] ?? '') !== 'XMLHttpRequest') {
    fail('Invalid request.', 403);
}

function needPost($method) {
    if ($method !== 'POST') fail('POST required.', 405);
}

function needType($type) {
    if (!in_array($type, TYPES, true)) fail('Invalid appointment type.');
    if ($type !== 'consultation' && !isset(typeSettings()[$type])) fail('Invalid appointment type.');
}

function needBranch($id) {
    if (!branchExists($id)) fail('Please choose a valid branch.');
}

// For consultations: the teacher must exist, be active and belong to the chosen branch.
function needTeacher($teacherId, $branchId) {
    $t = teacherById($teacherId);
    if (!$t || !(int)$t['active'] || (int)$t['branch_id'] !== (int)$branchId) fail('Please choose a teacher from this branch.');
    return $t;
}

function cleanDetails($type, $d, $teacher, &$err) {
    $err = null;
    if (!is_array($d)) $d = [];
    if ($type === 'enrollment') {
        $studentType = clean($d['studentType'] ?? '', 60);
        $level = $d['level'] ?? '';
        $program = clean($d['program'] ?? '', 120);
        $lastSchool = clean($d['lastSchool'] ?? '', 120);
        if (!in_array($studentType, STUDENT_TYPES, true)) { $err = 'Please select a student type.'; return []; }
        if (!in_array($level, ['shs', 'college'], true)) { $err = 'Please select a level.'; return []; }
        if ($program === '' || $lastSchool === '') { $err = 'Please complete the enrollment information.'; return []; }
        return ['studentType' => $studentType, 'level' => $level === 'shs' ? 'Senior High School' : 'College', 'program' => $program, 'lastSchool' => $lastSchool];
    }
    if ($type === 'consultation') {
        $role = clean($d['role'] ?? '', 40);
        $purpose = clean($d['purpose'] ?? '', 500);
        $student = clean($d['studentInfo'] ?? '', 120);
        if (!in_array($role, ROLES, true)) { $err = 'Please select your role.'; return []; }
        if (mb_strlen($purpose) < 5) { $err = 'Please describe what you want to discuss.'; return []; }
        $details = ['teacher' => $teacher['name'], 'department' => $teacher['department'], 'role' => $role, 'purpose' => $purpose];
        if ($student !== '') $details['studentInfo'] = $student;
        return $details;
    }
    $office = clean($d['office'] ?? '', 60);
    $role = clean($d['role'] ?? '', 40);
    $purpose = clean($d['purpose'] ?? '', 500);
    if (!in_array($office, OFFICES, true)) { $err = 'Please select the office you want to meet.'; return []; }
    if (!in_array($role, ROLES, true)) { $err = 'Please select your role.'; return []; }
    if (mb_strlen($purpose) < 5) { $err = 'Please describe the purpose of the meeting.'; return []; }
    return ['office' => $office, 'role' => $role, 'purpose' => $purpose];
}

try {
    switch ($action) {

        case 'config':
            $types = [];
            foreach (typeSettings() as $t => $c) {
                $types[$t] = [
                    'work_days' => $c['work_days'], 'start' => $c['start_time'], 'end' => $c['end_time'],
                    'slot_minutes' => $c['slot_minutes'], 'capacity' => $c['capacity'],
                ];
            }
            $types['consultation'] = ['work_days' => [], 'start' => '', 'end' => '', 'slot_minutes' => CONSULT_SLOT_MINUTES, 'capacity' => 1];

            $teachers = [];
            $rows = db()->query('SELECT t.id, t.name, t.department, t.branch_id, (SELECT COUNT(*) FROM teacher_hours h WHERE h.teacher_id = t.id) AS hours FROM teachers t WHERE t.active = 1 ORDER BY t.name')->fetchAll();
            foreach ($rows as $r) {
                $teachers[] = ['id' => (int)$r['id'], 'name' => $r['name'], 'department' => $r['department'], 'branch_id' => (int)$r['branch_id'], 'has_hours' => (int)$r['hours'] > 0];
            }
            out(['ok' => true, 'branches' => getBranches(), 'types' => $types, 'teachers' => $teachers, 'requirements' => REQUIREMENTS, 'today' => date('Y-m-d'), 'max_date' => maxBookableDate()]);

        case 'calendar':
            $branch = (int)($_GET['branch'] ?? 0);
            $type = $_GET['type'] ?? '';
            $month = $_GET['month'] ?? '';
            $teacher = (int)($_GET['teacher'] ?? 0);
            needBranch($branch);
            needType($type);
            if ($type === 'consultation') needTeacher($teacher, $branch);
            if (!preg_match('/^\d{4}-\d{2}$/', $month) || !validDate($month . '-01')) fail('Invalid month.');
            $first = $month . '-01';
            $last = date('Y-m-t', strtotime($first));
            $cfg = scheduleCfg($type, $teacher);
            $holidays = holidaysBetween($first, $last, $branch);
            $booked = bookedCounts($branch, $type, $first, $last, $teacher);
            $days = [];
            for ($d = $first; $d <= $last; $d = date('Y-m-d', strtotime($d . ' +1 day'))) {
                $reason = closedReason($d, $cfg, $holidays);
                $full = false;
                if (!$reason) {
                    $open = 0;
                    foreach (slotTimes($cfg, $d) as $t) {
                        if (($booked[$d][$t] ?? 0) < $cfg['capacity']) $open++;
                    }
                    $full = $open === 0;
                }
                $days[$d] = ['closed' => $reason, 'full' => $full, 'holiday' => $holidays[$d] ?? null];
            }
            out(['ok' => true, 'days' => $days]);

        case 'slots':
            $branch = (int)($_GET['branch'] ?? 0);
            $type = $_GET['type'] ?? '';
            $date = $_GET['date'] ?? '';
            $teacher = (int)($_GET['teacher'] ?? 0);
            needBranch($branch);
            needType($type);
            if ($type === 'consultation') needTeacher($teacher, $branch);
            if (!validDate($date)) fail('Invalid date.');
            $cfg = scheduleCfg($type, $teacher);
            $reason = closedReason($date, $cfg, holidaysBetween($date, $date, $branch));
            if ($reason) out(['ok' => true, 'closed' => $reason, 'slots' => []]);
            $booked = bookedCounts($branch, $type, $date, $date, $teacher);
            $slots = [];
            foreach (slotTimes($cfg, $date) as $t) {
                $slots[] = ['time' => $t, 'left' => max(0, $cfg['capacity'] - ($booked[$date][$t] ?? 0)), 'capacity' => $cfg['capacity']];
            }
            out(['ok' => true, 'closed' => null, 'slots' => $slots]);

        case 'book':
            needPost($method);
            $in = body();
            if (!empty($in['website'])) out(['ok' => true, 'ref' => 'ACLC-OK-00000']);   // honeypot: bots fill this in
            $me = requireLogin();

            $branch = (int)($in['branch'] ?? 0);
            $type = $in['type'] ?? '';
            $date = $in['date'] ?? '';
            $time = $in['time'] ?? '';
            $teacherId = null;
            $teacher = null;
            needBranch($branch);
            needType($type);
            if ($type === 'enrollment' && !in_array($me['role'], ['student', 'staff'], true)) fail('Enrollment bookings are for students.', 403);
            if ($type === 'consultation') {
                $teacherId = (int)($in['teacher'] ?? 0);
                $teacher = needTeacher($teacherId, $branch);
                if ($teacher['admin_id'] && (int)$teacher['admin_id'] === $me['id']) fail('You cannot book a consultation with yourself.');
            }
            if (!validDate($date) || !validTime($time)) fail('Please choose a valid date and time.');

            // The email always comes from the account, so a booking cannot be made in someone else's name.
            $name = clean($in['fullName'] ?? '', 100) ?: (string)$me['full_name'];
            $email = $me['email'] ?: strtolower(clean($in['email'] ?? '', 150));
            $phone = normalizePhone($in['phone'] ?? '') ?: normalizePhone($me['phone'] ?? '');
            if (mb_strlen($name) < 2) fail('Please enter your full name.');
            if (!filter_var($email, FILTER_VALIDATE_EMAIL)) fail('Please enter a valid email address.');
            if (!$phone) fail('Please enter a valid Philippine mobile number (e.g., 09123456789).');

            $details = cleanDetails($type, $in['details'] ?? [], $teacher, $err);
            if ($err) fail($err);

            $st = db()->prepare('SELECT COUNT(*) FROM appointments WHERE (user_id = ? OR email = ? OR phone = ?) AND status IN ' . ACTIVE_STATUSES . ' AND appt_date >= ?');
            $st->execute([$me['id'], $email, $phone, date('Y-m-d')]);
            if ((int)$st->fetchColumn() >= MAX_ACTIVE_PER_PERSON) {
                fail('You already have ' . MAX_ACTIVE_PER_PERSON . ' upcoming appointments. Please cancel one or wait until it is completed.', 429);
            }

            $pdo = db();
            $pdo->beginTransaction();
            try {
                $problem = checkBookable($branch, $type, $date, $time, null, true, $teacherId);
                if ($problem) {
                    $pdo->rollBack();
                    fail($problem, 409);
                }
                $now = date('Y-m-d H:i:s');
                $ref = null;
                for ($try = 0; $try < 5 && !$ref; $try++) {
                    $candidate = makeRef($type);
                    try {
                        $ins = $pdo->prepare('INSERT INTO appointments (ref, branch_id, teacher_id, user_id, type, appt_date, appt_time, full_name, email, phone, details, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
                        $ins->execute([$candidate, $branch, $teacherId, $me['id'], $type, $date, $time . ':00', $name, $email, $phone, json_encode($details, JSON_UNESCAPED_UNICODE), 'pending', $now, $now]);
                        $ref = $candidate;
                    } catch (PDOException $e) {
                        if ($e->getCode() !== '23000') throw $e;   // duplicate reference: try another
                    }
                }
                if (!$ref) throw new RuntimeException('ref');
                $pdo->commit();
            } catch (Throwable $e) {
                if ($pdo->inTransaction()) $pdo->rollBack();
                fail('Could not save your appointment. Please try again.', 500);
            }

            $b = $pdo->prepare('SELECT name, address FROM branches WHERE id = ?');
            $b->execute([$branch]);
            $br = $b->fetch();
            out(['ok' => true, 'ref' => $ref, 'branch_name' => $br['name'], 'branch_address' => $br['address'], 'teacher_name' => $teacher['name'] ?? null]);

        case 'lookup':
        case 'cancel':
            needPost($method);
            $me = requireLogin();
            $in = body();
            $ref = strtoupper(clean($in['ref'] ?? '', 24));
            // You can only open your own appointments.
            $st = db()->prepare(APPT_SELECT . ' WHERE a.ref = ? AND (a.user_id = ? OR a.email = ?)');
            $st->execute([$ref, $me['id'], (string)$me['email']]);
            $row = $st->fetch();
            if (!$row) fail('No appointment found with that reference number on your account.', 404);

            if ($action === 'cancel') {
                if (!in_array($row['status'], ['pending', 'approved'], true)) fail('This appointment can no longer be cancelled.');
                if ($row['appt_date'] < date('Y-m-d')) fail('Past appointments cannot be cancelled.');
                $up = db()->prepare("UPDATE appointments SET status = 'cancelled', updated_at = ? WHERE id = ?");
                $up->execute([date('Y-m-d H:i:s'), $row['id']]);
                $row['status'] = 'cancelled';
            }
            $a = formatAppointment($row);
            unset($a['id'], $a['admin_note']);
            out(['ok' => true, 'appointment' => $a]);

        case 'mine':
            $me = requireLogin();
            $st = db()->prepare(APPT_SELECT . ' WHERE a.user_id = ? OR a.email = ? ORDER BY a.appt_date DESC, a.appt_time DESC LIMIT 100');
            $st->execute([$me['id'], (string)$me['email']]);
            $list = [];
            foreach ($st->fetchAll() as $r) {
                $a = formatAppointment($r);
                unset($a['id'], $a['admin_note']);
                $list[] = $a;
            }
            out(['ok' => true, 'appointments' => $list]);

        default:
            fail('Unknown action.', 404);
    }
} catch (Throwable $e) {
    fail('Something went wrong on the server. Please try again.', 500);
}
