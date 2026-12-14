<?php
// Accounts: sign up, log in, log out, "who am I", change password, request instructor/dean role.
require __DIR__ . '/bootstrap.php';

$action = $_GET['action'] ?? '';
$method = $_SERVER['REQUEST_METHOD'];

// State-changing requests must come from our own JavaScript (basic CSRF protection).
if ($method === 'POST' && ($_SERVER['HTTP_X_REQUESTED_WITH'] ?? '') !== 'XMLHttpRequest') {
    fail('Invalid request.', 403);
}

function userPayload($u) {
    return [
        'id' => $u['id'],
        'email' => $u['email'],
        'username' => $u['username'],
        'name' => $u['display_name'],
        'phone' => $u['phone'],
        'role' => $u['role'],
        'branch_id' => $u['branch_id'],
        'branch_name' => $u['branch_name'],
        'teacher_id' => $u['teacher_id'],
        'teacher_name' => $u['teacher_name'],
        'requested_role' => $u['requested_role'],
        'home' => homeFor($u['role']),
    ];
}

// Validates the optional "I am an instructor or dean" request. Returns [role, branch, note].
function cleanRoleRequest($in) {
    $role = $in['requestedRole'] ?? '';
    if ($role === '' || $role === null) return [null, null, null];
    if (!in_array($role, ['teacher', 'dean'], true)) fail('Please choose Instructor or Dean.');
    $branch = (int)($in['requestBranch'] ?? 0);
    if (!branchExists($branch)) fail('Please choose the branch where you work.');
    $note = clean($in['requestNote'] ?? '', 200);
    if ($note === '') fail('Please enter your department or position.');
    return [$role, $branch, $note];
}

try {
    switch ($action) {

        case 'register':
            if ($method !== 'POST') fail('POST required.', 405);
            $in = body();
            if (!empty($in['website'])) out(['ok' => true]);   // honeypot: bots fill this in
            $name = clean($in['fullName'] ?? '', 100);
            $email = strtolower(clean($in['email'] ?? '', 150));
            $phone = normalizePhone($in['phone'] ?? '');
            $password = (string)($in['password'] ?? '');
            if (mb_strlen($name) < 2) fail('Please enter your full name.');
            if (!filter_var($email, FILTER_VALIDATE_EMAIL)) fail('Please enter a valid email address.');
            if (!$phone) fail('Please enter a valid Philippine mobile number (e.g., 09123456789).');
            if (strlen($password) < 8) fail('Password must be at least 8 characters.');
            if (strlen($password) > 72) fail('Password must be 72 characters or fewer.');
            list($reqRole, $reqBranch, $reqNote) = cleanRoleRequest($in);

            // Everyone starts as a student. Instructor/dean needs an admin to approve the request.
            try {
                db()->prepare(
                    "INSERT INTO admins (username, email, full_name, phone, password_hash, role, requested_role, request_branch_id, request_note, created_at)
                     VALUES (?, ?, ?, ?, ?, 'student', ?, ?, ?, ?)"
                )->execute([$email, $email, $name, $phone, password_hash($password, PASSWORD_DEFAULT), $reqRole, $reqBranch, $reqNote, date('Y-m-d H:i:s')]);
            } catch (PDOException $e) {
                if ($e->getCode() === '23000') fail('An account with this email already exists. Please log in.', 409);
                throw $e;
            }
            session_regenerate_id(true);
            $_SESSION['uid'] = (int)db()->lastInsertId();
            out(['ok' => true, 'user' => userPayload(currentUser())]);

        case 'login':
            if ($method !== 'POST') fail('POST required.', 405);
            $in = body();
            $ip = $_SERVER['REMOTE_ADDR'] ?? '0.0.0.0';
            $pdo = db();
            $pdo->prepare('DELETE FROM login_attempts WHERE created_at < ?')->execute([date('Y-m-d H:i:s', strtotime('-1 day'))]);
            $cnt = $pdo->prepare('SELECT COUNT(*) FROM login_attempts WHERE ip = ? AND created_at > ?');
            $cnt->execute([$ip, date('Y-m-d H:i:s', strtotime('-15 minutes'))]);
            if ((int)$cnt->fetchColumn() >= 20) fail('Too many failed attempts. Please wait 15 minutes and try again.', 429);

            $login = strtolower(clean($in['email'] ?? '', 150));
            $st = $pdo->prepare('SELECT id, password_hash FROM admins WHERE email = ? OR username = ?');
            $st->execute([$login, $login]);
            $row = $st->fetch();
            if (!$row || !password_verify((string)($in['password'] ?? ''), $row['password_hash'])) {
                $pdo->prepare('INSERT INTO login_attempts (ip, created_at) VALUES (?, ?)')->execute([$ip, date('Y-m-d H:i:s')]);
                usleep(600000);
                fail('Incorrect email or password.', 401);
            }
            session_regenerate_id(true);
            $_SESSION['uid'] = (int)$row['id'];
            out(['ok' => true, 'user' => userPayload(currentUser())]);

        case 'logout':
            $_SESSION = [];
            session_destroy();
            out(['ok' => true]);

        case 'me':
            $u = requireLogin();
            out(['ok' => true, 'user' => userPayload($u)]);

        case 'change_password':
            $u = requireLogin();
            $in = body();
            $st = db()->prepare('SELECT password_hash FROM admins WHERE id = ?');
            $st->execute([$u['id']]);
            if (!password_verify((string)($in['current'] ?? ''), $st->fetchColumn())) fail('Your current password is incorrect.');
            $new = (string)($in['new'] ?? '');
            if (strlen($new) < 8 || strlen($new) > 72) fail('The new password must be 8 to 72 characters.');
            db()->prepare('UPDATE admins SET password_hash = ? WHERE id = ?')->execute([password_hash($new, PASSWORD_DEFAULT), $u['id']]);
            out(['ok' => true]);

        case 'request_role':
            // A student asks to become an instructor or dean; an admin approves it in the dashboard.
            $u = requireLogin();
            if ($u['role'] !== 'student') fail('Your account already has a role.');
            list($reqRole, $reqBranch, $reqNote) = cleanRoleRequest(body());
            if (!$reqRole) fail('Please choose Instructor or Dean.');
            db()->prepare('UPDATE admins SET requested_role = ?, request_branch_id = ?, request_note = ? WHERE id = ?')
                ->execute([$reqRole, $reqBranch, $reqNote, $u['id']]);
            out(['ok' => true]);

        default:
            fail('Unknown action.', 404);
    }
} catch (Throwable $e) {
    fail('Something went wrong on the server.', 500);
}
