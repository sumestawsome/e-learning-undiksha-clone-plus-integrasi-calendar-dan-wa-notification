<?php
declare(strict_types=1);

function defaultDb(): array
{
    return [
        'lastSyncAt' => null,
        'syncStatus' => 'idle',
        'lastError' => null,
        'hiddenCourseIds' => [],
        'completedAssignmentIds' => [],
        'sentReminders' => [],
        'lastDailyDigestDate' => null,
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

function deriveStatus(string $submissionStatus, int $duedate, int $nowSec, bool $completedManually = false): string
{
    if ($submissionStatus === 'submitted' || $completedManually) {
        return 'submitted';
    }
    if ($duedate > 0 && $duedate < $nowSec) {
        return 'overdue';
    }
    return 'pending';
}

function enrichAssignmentsWithOrder(array $db): array
{
    $nowSec = time();
    $hiddenSet = array_flip(array_map('intval', $db['hiddenCourseIds'] ?? []));
    $completedSet = array_flip(array_map('intval', $db['completedAssignmentIds'] ?? []));

    $visible = [];
    foreach ($db['assignments'] ?? [] as $a) {
        if (isset($hiddenSet[(int) $a['courseId']])) {
            continue;
        }
        $subStatus = (string) ($a['submissionStatus'] ?? 'new');
        $duedate = (int) ($a['duedate'] ?? 0);
        $completedManually = isset($completedSet[(int) $a['id']]);
        $isDone = ($subStatus === 'submitted') || $completedManually;

        $a['completedManually'] = $completedManually;
        $a['isDone'] = $isDone;
        $a['status'] = deriveStatus($subStatus, $duedate, $nowSec, $completedManually);
        $a['orderNumber'] = null;
        $visible[] = $a;
    }

    // Active & undone assignments sorted by nearest deadline for consistent #1, #2, #3 numbering
    $activePending = [];
    foreach ($visible as $idx => $a) {
        $due = (int) ($a['duedate'] ?? 0);
        if (!$a['isDone'] && ($due === 0 || $due >= $nowSec)) {
            $activePending[] = $idx;
        }
    }

    usort($activePending, static function (int $idxA, int $idxB) use ($visible): int {
        $dueA = (int) ($visible[$idxA]['duedate'] ?? 0);
        $dueB = (int) ($visible[$idxB]['duedate'] ?? 0);
        $aKey = $dueA > 0 ? $dueA : PHP_INT_MAX;
        $bKey = $dueB > 0 ? $dueB : PHP_INT_MAX;
        if ($aKey !== $bKey) {
            return $aKey <=> $bKey;
        }
        return (int) $visible[$idxA]['id'] <=> (int) $visible[$idxB]['id'];
    });

    $order = 1;
    foreach ($activePending as $idx) {
        $visible[$idx]['orderNumber'] = $order++;
    }

    return $visible;
}

/**
 * Returns active, non-hidden, undone assignments sorted by nearest deadline with orderNumber = 1, 2, ...
 */
function getOrderedActivePendingAssignments(array $db): array
{
    $enriched = enrichAssignmentsWithOrder($db);
    $list = array_values(array_filter(
        $enriched,
        static fn(array $a): bool => $a['orderNumber'] !== null
    ));
    usort($list, static fn(array $a, array $b): int => $a['orderNumber'] <=> $b['orderNumber']);
    return $list;
}

function findAssignmentByRef(array $db, string $ref): ?array
{
    $clean = ltrim(trim($ref), '#');
    if ($clean === '' || !ctype_digit($clean)) {
        return null;
    }

    $num = (int) $clean;
    $ordered = getOrderedActivePendingAssignments($db);
    foreach ($ordered as $a) {
        if ((int) $a['orderNumber'] === $num) {
            return $a;
        }
    }

    // Fallback: match by Moodle assignment ID
    foreach (enrichAssignmentsWithOrder($db) as $a) {
        if ((int) $a['id'] === $num) {
            return $a;
        }
    }

    return null;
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

    $assignments = enrichAssignmentsWithOrder($db);

    $activeAssignments = array_values(array_filter(
        $assignments,
        static fn(array $a): bool => (int) $a['duedate'] === 0 || (int) $a['duedate'] >= $nowSec
    ));

    $unsubmittedActive = array_values(array_filter(
        $activeAssignments,
        static fn(array $a): bool => !$a['isDone']
    ));

    $submittedAll = array_values(array_filter(
        $assignments,
        static fn(array $a): bool => (bool) $a['isDone']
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

function toggleCompleteAssignment(string $dbPath, int $assignmentId, ?bool $forceState = null): array
{
    $db = readDb($dbPath);
    $completed = array_map('intval', $db['completedAssignmentIds'] ?? []);
    $exists = in_array($assignmentId, $completed, true);

    if ($forceState === true) {
        if (!$exists) {
            $completed[] = $assignmentId;
        }
        $isCompleted = true;
    } elseif ($forceState === false) {
        $completed = array_values(array_filter($completed, static fn(int $id): bool => $id !== $assignmentId));
        $isCompleted = false;
    } else {
        if ($exists) {
            $completed = array_values(array_filter($completed, static fn(int $id): bool => $id !== $assignmentId));
            $isCompleted = false;
        } else {
            $completed[] = $assignmentId;
            $isCompleted = true;
        }
    }

    $db['completedAssignmentIds'] = array_values(array_unique($completed));
    writeDb($dbPath, $db);

    return [
        'ok' => true,
        'assignmentId' => $assignmentId,
        'completed' => $isCompleted,
        'completedAssignmentIds' => $db['completedAssignmentIds'],
    ];
}
