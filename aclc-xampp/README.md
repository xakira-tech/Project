# ACLC College – Online Appointment System (MySQL + phpMyAdmin, XAMPP) – v3

Branches: Real Street Branch (352 Real St, Tacloban City, Leyte) and
M.H. Del Pilar Street Branch (M.H. Del Pilar St, Tacloban City, Leyte).

## New in v3: one login for everyone
- The **first page is the login / create-account page** (`/aclc/`). The **email address is the username**; the password is made in this system.
- **Students** create an account and book (enrollment, meeting, teacher consultation). Their name and email are filled in automatically.
- **Instructors and deans** create an account the same way and tick "I am an instructor or dean". A main administrator **approves** the request in Dashboard > Accounts.
  - Instructor: sees only their own consultations and sets their consultation hours.
  - Dean: sees appointments and reports of their branch.
  - They can also book their own meetings from "Book an appointment".
- **Administrators** cannot sign up. The main admin creates them in Dashboard > Accounts. Existing admins keep logging in with their old username.
- Nobody can sign up as admin. There is **no email verification and no "forgot password" email** (needs a mail server). A forgotten password is reset by the main admin: Accounts > Reset password.

## Install (first time)
1. XAMPP Control Panel: start **Apache** and **MySQL**.
2. Copy this folder to `C:\xampp\htdocs\aclc`.
3. phpMyAdmin > **Import** > `schema.sql` > Go.
4. Open `http://localhost:8080/aclc/setup.php` (use your own Apache port), create the main admin (name, email, password), then **delete `setup.php`**.

## Upgrading a database you already imported
Do NOT import `schema.sql` again. In phpMyAdmin > **Import**, run **`upgrade.sql` and then `upgrade2.sql`**, each once, in that order
(skip `upgrade.sql` if you already ran it for v2). If the last statement says "Duplicate key name", you ran it twice: ignore it.
Then replace the project files (keep your `api/config.php` if you changed it).

## Pages
- Login / create account: `/aclc/`     - Booking: `/aclc/book.html`     - Slip: opened from the confirmation or "My appointments"
- Dashboard (admins, instructors, deans): `/aclc/admin/`

## Who can do what
| Role | Can do |
|---|---|
| Main admin | Everything: Teachers, Accounts (approve requests, create admins, reset passwords), settings, holidays, all branches |
| Branch admin | Appointments, reports, closures of their own branch |
| Dean | Appointments and reports of their branch |
| Instructor | Their own consultations and hours |
| Student | Book, see and cancel their own appointments |

## Edit the requirements list
`api/bootstrap.php`, constant `REQUIREMENTS`. It is only an example: replace it with the school's official list.

## See the stored data
phpMyAdmin > database `aclc` > tables: appointments, admins (all accounts), teachers, teacher_hours, branches, holidays, settings.
