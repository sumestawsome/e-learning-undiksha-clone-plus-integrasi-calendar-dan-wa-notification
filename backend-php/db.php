<?php
declare(strict_types=1);

function defaultDb(): array
{
    return [
        'lastSyncAt' => null,
        'syncStatus' => 'idle',
        'lastError' => null,
        'hiddenCourseIds' => [],
        'courses' => [],
        'assignments' => [],
        'notifiedAssignmentIds' => [],
    ];
}

function readDb(string $dbPath): array
{
    if (!is_file($dbPath)) {
        return defaultDb();
    }

    $fp = @fopen($dbPath, 'rb');
    if ($fp === false) {
        return defaultDb();
    }

    $content = '';
    if (flock($fp, LOCK_SH)) {
        $size = filesize($dbPath);
        if ($size > 0) {
            $content = fread($fp, $size) ?: '';
        }
        flock($fp, LOCK_UN);
    }
    fclose($fp);

    if ($content === '') {
        return defaultDb();
    }

    $decoded = json_decode($content, true);
    if (!is_array($decoded)) {
        return defaultDb();
    }

    return array_merge(defaultDb(), $decoded);
}

function writeDb(string $dbPath, array $data): void
{
    $dir = dirname($dbPath);
    if (!is_dir($dir)) {
        mkdir($dir, 0755, true);
    }

    $json = json_encode($data, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    if ($json === false) {
        throw new RuntimeException('Failed to encode database JSON.');
    }

    if (file_put_contents($dbPath, $json, LOCK_EX) === false) {
        throw new RuntimeException('Failed to write database file.');
    }
}

function deriveStatus(string $submissionStatus, int $duedate, int $nowSec): string
{
    if ($submissionStatus === 'submitted') {
        return 'submitted';
    }
    if ($duedate > 0 && $duedate < $nowSec) {
        return 'overdue';
    }
    return 'pending';
}

function buildDashboardResponse(array $db): array
{
    $nowSec = time();
    $hiddenSet = array_flip(array_map('intval', $db['hiddenCourseIds'] ?? []));

    $courses = [];
    foreach ($db['courses'] ?? [] as $c) {
        unset($c['sections']);
        $c['hidden'] = isset($hiddenSet[(int) $c['id']]);
        if (!$c['hidden']) {
            $courses[] = $c;
        }
    }

    $assignments = [];
    foreach ($db['assignments'] ?? [] as $a) {
        if (isset($hiddenSet[(int) $a['courseId']])) {
            continue;
        }
        $a['status'] = deriveStatus((string) ($a['submissionStatus'] ?? 'new'), (int) ($a['duedate'] ?? 0), $nowSec);
        $assignments[] = $a;
    }

    $activeAssignments = array_values(array_filter(
        $assignments,
        static fn(array $a): bool => (int) $a['duedate'] === 0 || (int) $a['duedate'] >= $nowSec
    ));

    $unsubmittedActive = array_values(array_filter(
        $activeAssignments,
        static fn(array $a): bool => $a['status'] !== 'submitted'
    ));

    $submittedAll = array_values(array_filter(
        $assignments,
        static fn(array $a): bool => $a['status'] === 'submitted'
    ));

    $upcomingUnsubmitted = array_values(array_filter(
        $unsubmittedActive,
        static fn(array $a): bool => (int) $a['duedate'] > 0
    ));
    usort($upcomingUnsubmitted, static fn(array $a, array $b): int => (int) $a['duedate'] <=> (int) $b['duedate']);

    return [
        'lastSyncAt' => $db['lastSyncAt'],
        'syncStatus' => $db['syncStatus'],
        'lastError' => $db['lastError'],
        'stats' => [
            'totalActive' => count($activeAssignments),
            'unsubmitted' => count($unsubmittedActive),
            'submitted' => count($submittedAll),
            'totalAll' => count($assignments),
            'nearestDeadline' => $upcomingUnsubmitted[0] ?? null,
        ],
        'courses' => $courses,
        'assignments' => $assignments,
    ];
}

function getCoursesResponse(array $db): array
{
    $hiddenSet = array_flip(array_map('intval', $db['hiddenCourseIds'] ?? []));
    $courses = [];
    foreach ($db['courses'] ?? [] as $c) {
        $c['hidden'] = isset($hiddenSet[(int) $c['id']]);
        $courses[] = $c;
    }

    return [
        'lastSyncAt' => $db['lastSyncAt'],
        'courses' => $courses,
    ];
}

function getAssignmentsResponse(array $db, ?string $courseId = null, ?string $status = null): array
{
    $dash = buildDashboardResponse($db);
    $filtered = $dash['assignments'];

    if ($courseId !== null && $courseId !== '' && $courseId !== 'all') {
        $cid = (int) $courseId;
        $filtered = array_values(array_filter($filtered, static fn(array $a): bool => (int) $a['courseId'] === $cid));
    }

    if ($status !== null && $status !== '' && $status !== 'all') {
        $filtered = array_values(array_filter($filtered, static fn(array $a): bool => $a['status'] === $status));
    }

    return [
        'lastSyncAt' => $dash['lastSyncAt'],
        'count' => count($filtered),
        'assignments' => $filtered,
    ];
}

function toggleHideCourse(string $dbPath, int $courseId): array
{
    $db = readDb($dbPath);
    $hidden = array_map('intval', $db['hiddenCourseIds'] ?? []);

    if (in_array($courseId, $hidden, true)) {
        $hidden = array_values(array_filter($hidden, static fn(int $id): bool => $id !== $courseId));
        $isHidden = false;
    } else {
        $hidden[] = $courseId;
        $isHidden = true;
    }

    $db['hiddenCourseIds'] = $hidden;
    writeDb($dbPath, $db);

    return [
        'ok' => true,
        'courseId' => $courseId,
        'hidden' => $isHidden,
        'hiddenCourseIds' => $hidden,
    ];
}
