<?php
// Database settings for XAMPP (default install). Change these if you set a MySQL password.
define('DB_HOST', 'localhost');
define('DB_NAME', 'aclc');
define('DB_USER', 'root');
define('DB_PASS', '');

// App settings
define('TIMEZONE', 'Asia/Manila');
define('BOOKING_WINDOW_MONTHS', 6);   // how far ahead people can book
define('MAX_ACTIVE_PER_PERSON', 3);   // upcoming pending/approved bookings per email or phone
