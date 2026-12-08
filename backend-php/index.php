<?php
declare(strict_types=1);

$config = require __DIR__ . '/config.php';
require_once __DIR__ . '/db.php';
require_once __DIR__ . '/greenapi.php';
require_once __DIR__ . '/sync.php';

// CORS headers for localhost & Cloudflare Pages / custom domains
header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Methods: GET, POST, OPTIONS');
header('Access-Control-Allow-Headers: Content-Type, Authorization, X-Requested-With');
header('Access-Control-Max-Age: 86400');

$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
if ($method === 'OPTIONS') {
    http_response_code(204);
    exit;
}

$rawPath = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/';
$scriptName = str_replace('\\', '/', $_SERVER['SCRIPT_NAME'] ?? '');
if (str_ends_with($scriptName, '/index.php')) {
    $scriptDir = rtrim(dirname($scriptName), '/');
    if ($scriptDir !== '' && $scriptDir !== '/' && str_starts_with($rawPath, $scriptDir)) {
        $rawPath = substr($rawPath, strlen($scriptDir)) ?: '/';
    }
}
$path = '/' . trim($rawPath, '/');

function jsonResponse(mixed $data, int $status = 200): never
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode($data, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    exit;
}

function getBearerToken(): string
{
    $auth = $_SERVER['HTTP_AUTHORIZATION']
        ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION']
        ?? '';

    if ($auth === '' && function_exists('getallheaders')) {
        foreach (getallheaders() as $k => $v) {
            if (strcasecmp((string) $k, 'Authorization') === 0) {
                $auth = (string) $v;
                break;
            }
        }
    }

    if (stripos($auth, 'Bearer ') === 0) {
        return trim(substr($auth, 7));
    }
    return '';
}

function requireBearerAuth(array $config): void
{
    $token = getBearerToken();
    if ($token === '' || !hash_equals($config['app_api_token'], $token)) {
        jsonResponse(['error' => 'Unauthorized: invalid or missing Bearer token'], 401);
    }
}

function escapeIcsText(string $text): string
{
    $clean = trim(strip_tags($text));
    $clean = str_replace(["\r\n", "\r", "\n"], "\\n", $clean);
    $clean = str_replace([',', ';'], ['\\,', '\\;'], $clean);
    return $clean;
}

function renderCalendarIcs(array $db): string
{
    $dash = buildDashboardResponse($db);
    $lines = [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//E-Learning Undiksha 2.0//ID',
        'CALSCALE:GREGORIAN',
        'METHOD:PUBLISH',
        'X-WR-CALNAME:E-Learning Undiksha 2.0',
        'X-WR-TIMEZONE:Asia/Makassar',
    ];

    foreach ($dash['assignments'] as $a) {
        $due = (int) ($a['duedate'] ?? 0);
        if ($due <= 0) {
            continue;
        }
        $dtStart = gmdate('Ymd\THis\Z', $due);
        $dtEnd = gmdate('Ymd\THis\Z', $due + 1800);
        $dtStamp = gmdate('Ymd\THis\Z');
        $statusLabel = $a['status'] === 'submitted' ? '[SELESAI] ' : '';

        $lines[] = 'BEGIN:VEVENT';
        $lines[] = 'UID:undiksha-assign-' . $a['id'] . '@elearning.undiksha.ac.id';
        $lines[] = 'DTSTAMP:' . $dtStamp;
        $lines[] = 'DTSTART:' . $dtStart;
        $lines[] = 'DTEND:' . $dtEnd;
        $lines[] = 'SUMMARY:' . escapeIcsText($statusLabel . $a['name'] . ' — ' . $a['courseName']);
        $lines[] = 'DESCRIPTION:' . escapeIcsText("Mata Kuliah: {$a['courseName']}\nLink: {$a['url']}\n\n" . ($a['intro'] ?? ''));
        $lines[] = 'URL:' . $a['url'];
        $lines[] = 'END:VEVENT';
    }

    $lines[] = 'END:VCALENDAR';
    return implode("\r\n", $lines) . "\r\n";
}

// --- Routing ---

if ($method === 'GET' && $path === '/api/health') {
    jsonResponse([
        'ok' => true,
        'service' => 'elearning-undiksha-backend-php',
        'php' => PHP_VERSION,
    ]);
}

if ($method === 'GET' && $path === '/api/calendar.ics') {
    $queryToken = (string) ($_GET['token'] ?? '');
    $headerToken = getBearerToken();
    $provided = $queryToken !== '' ? $queryToken : $headerToken;

    if ($provided === '' || !hash_equals($config['app_api_token'], $provided)) {
        http_response_code(401);
        header('Content-Type: text/plain; charset=utf-8');
        echo 'Unauthorized';
        exit;
    }

    $db = readDb($config['db_path']);
    header('Content-Type: text/calendar; charset=utf-8');
    header('Content-Disposition: inline; filename="undiksha-assignments.ics"');
    echo renderCalendarIcs($db);
    exit;
}

if ($method === 'GET' && $path === '/api/dashboard') {
    requireBearerAuth($config);
    $db = readDb($config['db_path']);
    jsonResponse(buildDashboardResponse($db));
}

if ($method === 'GET' && $path === '/api/courses') {
    requireBearerAuth($config);
    $db = readDb($config['db_path']);
    jsonResponse(getCoursesResponse($db));
}

if ($method === 'POST' && preg_match('#^/api/courses/(\d+)/toggle-hide$#', $path, $matches)) {
    requireBearerAuth($config);
    $courseId = (int) $matches[1];
    jsonResponse(toggleHideCourse($config['db_path'], $courseId));
}

if ($method === 'POST' && preg_match('#^/api/assignments/(\d+)/toggle-complete$#', $path, $matches)) {
    requireBearerAuth($config);
    $assignmentId = (int) $matches[1];
    jsonResponse(toggleCompleteAssignment($config['db_path'], $assignmentId));
}

if ($method === 'POST' && $path === '/api/cron/daily-digest') {
    requireBearerAuth($config);
    $db = readDb($config['db_path']);
    $res = maybeSendDailyDigest($config, $db, true);
    if (!empty($res['sent'])) {
        writeDb($config['db_path'], $db);
    }
    jsonResponse(['ok' => true, 'dailyDigest' => $res]);
}

if ($method === 'POST' && $path === '/api/webhook/greenapi') {
    $rawBody = file_get_contents('php://input') ?: '';
    $payload = json_decode($rawBody, true);
    if (!is_array($payload)) {
        jsonResponse(['ok' => false, 'error' => 'Invalid JSON payload'], 400);
    }
    jsonResponse(handleGreenApiWebhook($config, $payload));
}

if ($method === 'GET' && $path === '/api/assignments') {
    requireBearerAuth($config);
    $db = readDb($config['db_path']);
    $courseId = isset($_GET['courseId']) ? (string) $_GET['courseId'] : null;
    $status = isset($_GET['status']) ? (string) $_GET['status'] : null;
    jsonResponse(getAssignmentsResponse($db, $courseId, $status));
}

if ($method === 'POST' && $path === '/api/sync') {
    requireBearerAuth($config);
    try {
        $result = runSync($config);
        $db = readDb($config['db_path']);
        $result['dashboard'] = buildDashboardResponse($db);
        jsonResponse($result);
    } catch (Throwable $e) {
        jsonResponse(['ok' => false, 'error' => $e->getMessage()], 500);
    }
}

jsonResponse(['error' => 'Not found', 'path' => $path], 404);
