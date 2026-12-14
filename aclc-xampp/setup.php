<?php
// One-time setup: creates the first (main) administrator account.
// DELETE THIS FILE from the server as soon as you have created your account.
require __DIR__ . '/api/bootstrap.php';
header('Content-Type: text/html; charset=utf-8');

$message = '';
$done = false;

$count = (int)db()->query('SELECT COUNT(*) FROM admins')->fetchColumn();
$locked = $count > 0;

if (!$locked && $_SERVER['REQUEST_METHOD'] === 'POST') {
    $name = clean($_POST['full_name'] ?? '', 100);
    $username = strtolower(clean($_POST['username'] ?? '', 150));
    $password = (string)($_POST['password'] ?? '');
    if (mb_strlen($name) < 2) {
        $message = 'Please enter your full name.';
    } elseif (!validLogin($username)) {
        $message = 'Use your email address as the username (or 3-50 letters, numbers, dots, dashes or underscores).';
    } elseif (strlen($password) < 8) {
        $message = 'Password must be at least 8 characters.';
    } elseif ($password !== ($_POST['confirm'] ?? '')) {
        $message = 'Passwords do not match.';
    } else {
        db()->prepare("INSERT INTO admins (username, email, full_name, password_hash, branch_id, role, created_at) VALUES (?, ?, ?, ?, NULL, 'staff', ?)")
            ->execute([$username, emailOrNull($username), $name, password_hash($password, PASSWORD_DEFAULT), date('Y-m-d H:i:s')]);
        $done = true;
    }
}
?><!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>ACLC Appointment – Setup</title>
  <link rel="stylesheet" href="css/styles.css">
</head>
<body>
  <main class="container" style="max-width:460px;padding-top:40px">
    <section class="card">
      <h2>First-time setup</h2>
      <?php if ($done): ?>
        <p><strong>Main administrator created.</strong></p>
        <p style="color:#c62828"><strong>Important:</strong> delete <code>setup.php</code> from your server now.</p>
        <p><a class="btn btn-primary" href="index.html" style="display:inline-block;text-decoration:none">Go to the login page</a></p>
      <?php elseif ($locked): ?>
        <p>Setup is already complete. For safety, please delete <code>setup.php</code> from your server.</p>
      <?php else: ?>
        <p>Create the main administrator account (can manage both branches, schedules and staff).</p>
        <?php if ($message): ?><p class="form-error"><?= htmlspecialchars($message) ?></p><?php endif; ?>
        <form method="post" class="form-grid" style="grid-template-columns:1fr">
          <label>Full name <input name="full_name" required minlength="2" autocomplete="name"></label>
          <label>Email (this is your login) <input name="username" required autocomplete="username"></label>
          <label>Password (min. 8 characters) <input type="password" name="password" required minlength="8" autocomplete="new-password"></label>
          <label>Confirm password <input type="password" name="confirm" required minlength="8" autocomplete="new-password"></label>
          <button class="btn btn-primary" type="submit">Create administrator</button>
        </form>
      <?php endif; ?>
    </section>
  </main>
</body>
</html>
