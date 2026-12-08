<?php
declare(strict_types=1);

$config = require __DIR__ . '/config.php';
require_once __DIR__ . '/db.php';

function buildMoodleUrl(array $config, string $wsfunction, array $params = []): string
{
    $query = array_merge([
        'wstoken' => $config['moodle_wstoken'],
        'wsfunction' => $wsfunction,
        'moodlewsrestformat' => 'json',
    ], $params);

    return $config['moodle_base_url'] . '/webservice/rest/server.php?' . http_build_query($query);
}

function callMoodleCurl(array $config, string $wsfunction, array $params = []): mixed
{
    $url = buildMoodleUrl($config, $wsfunction, $params);
    $ch = curl_init($url);
    curl_setopt_array($ch, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => 30,
        CURLOPT_CONNECTTIMEOUT => 10,
        CURLOPT_HTTPHEADER => ['Accept: application/json'],
    ]);

    $body = curl_exec($ch);
    $errno = curl_errno($ch);
    $err = curl_error($ch);
    $httpCode = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);

    if ($errno !== 0 || $body === false) {
        throw new RuntimeException("cURL error ($wsfunction): $err");
    }
    if ($httpCode < 200 || $httpCode >= 300) {
        throw new RuntimeException("Moodle HTTP $httpCode on $wsfunction");
    }

    $data = json_decode($body, true);
    if (is_array($data) && isset($data['exception'])) {
        $code = $data['errorcode'] ?? 'unknown';
        $msg = $data['message'] ?? 'Moodle API error';
        throw new RuntimeException("Moodle API error ($wsfunction): $code - $msg");
    }
    return $data;
}

/**
 * Execute multiple Moodle REST requests concurrently in batches using curl_multi.
 */
function callMoodleMulti(array $config, array $requests, int $batchSize = 6): array
{
    $results = [];
    $chunks = array_chunk($requests, $batchSize, true);

    foreach ($chunks as $chunk) {
        $mh = curl_multi_init();
        $handles = [];

        foreach ($chunk as $key => $req) {
            $url = buildMoodleUrl($config, $req['wsfunction'], $req['params'] ?? []);
            $ch = curl_init($url);
            curl_setopt_array($ch, [
                CURLOPT_RETURNTRANSFER => true,
                CURLOPT_TIMEOUT => 30,
                CURLOPT_CONNECTTIMEOUT => 10,
                CURLOPT_HTTPHEADER => ['Accept: application/json'],
            ]);
            curl_multi_add_handle($mh, $ch);
            $handles[$key] = $ch;
        }

        do {
            $status = curl_multi_exec($mh, $active);
            if ($active) {
                curl_multi_select($mh, 0.5);
            }
        } while ($active && $status === CURLM_OK);

        foreach ($handles as $key => $ch) {
            $body = curl_multi_getcontent($ch);
            $errno = curl_errno($ch);
            $httpCode = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);

            if ($errno === 0 && $httpCode >= 200 && $httpCode < 300 && is_string($body)) {
                $decoded = json_decode($body, true);
                if (is_array($decoded) && !isset($decoded['exception'])) {
                    $results[$key] = $decoded;
                } else {
                    $results[$key] = null;
                }
            } else {
                $results[$key] = null;
            }

            curl_multi_remove_handle($mh, $ch);
            curl_close($ch);
        }

        curl_multi_close($mh);
    }

    return $results;
}

function formatDeadlineWita(int $unixSeconds): string
{
    if ($unixSeconds <= 0) {
        return 'Tanpa batas waktu';
    }
    $dt = new DateTimeImmutable('@' . $unixSeconds);
    $dt = $dt->setTimezone(new DateTimeZone('Asia/Makassar'));
    return $dt->format('d M Y, H:i') . ' WITA';
}

function sendTelegramNotification(array $config, array $assignment): array
{
    $botToken = $config['telegram_bot_token'];
    $chatId = $config['telegram_chat_id'];
    if ($botToken === '' || $chatId === '') {
        return ['sent' => false, 'reason' => 'not_configured'];
    }

    $text = implode("\n", [
        '<b>TUGAS BARU E-LEARNING UNDIKSHA</b>',
        '<b>Mata Kuliah:</b> ' . htmlspecialchars($assignment['courseName'], ENT_QUOTES, 'UTF-8'),
        '<b>Judul Tugas:</b> ' . htmlspecialchars($assignment['name'], ENT_QUOTES, 'UTF-8'),
        '<b>Deadline:</b> ' . htmlspecialchars(formatDeadlineWita((int) $assignment['duedate']), ENT_QUOTES, 'UTF-8'),
        '<a href="' . htmlspecialchars($assignment['url'], ENT_QUOTES, 'UTF-8') . '">Buka Halaman Tugas</a>',
    ]);

    $ch = curl_init("https://api.telegram.org/bot{$botToken}/sendMessage");
    curl_setopt_array($ch, [
        CURLOPT_POST => true,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => 15,
        CURLOPT_HTTPHEADER => ['Content-Type: application/json'],
        CURLOPT_POSTFIELDS => json_encode([
            'chat_id' => $chatId,
            'text' => $text,
            'parse_mode' => 'HTML',
            'disable_web_page_preview' => true,
        ]),
    ]);
    $resp = curl_exec($ch);
    $httpCode = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);

    return ['sent' => $httpCode >= 200 && $httpCode < 300, 'status' => $httpCode, 'response' => $resp];
}

function sendWhatsAppNotification(array $config, array $assignment): array
{
    $url = $config['wa_webhook_url'];
    $token = $config['wa_api_token'];
    $target = $config['wa_target'];
    if ($url === '' || $token === '' || $target === '') {
        return ['sent' => false, 'reason' => 'not_configured'];
    }

    $message = implode("\n", [
        '*TUGAS BARU E-LEARNING UNDIKSHA*',
        'Mata Kuliah : ' . $assignment['courseName'],
        'Judul Tugas : ' . $assignment['name'],
        'Deadline    : ' . formatDeadlineWita((int) $assignment['duedate']),
        'Link        : ' . $assignment['url'],
    ]);

    $ch = curl_init($url);
    curl_setopt_array($ch, [
        CURLOPT_POST => true,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => 15,
        CURLOPT_HTTPHEADER => [
            'Content-Type: application/json',
            'Authorization: ' . $token,
        ],
        CURLOPT_POSTFIELDS => json_encode([
            'target' => $target,
            'message' => $message,
        ]),
    ]);
    $resp = curl_exec($ch);
    $httpCode = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);

    return ['sent' => $httpCode >= 200 && $httpCode < 300, 'status' => $httpCode, 'response' => $resp];
}

function isCourseActive(array $course, string $activeCode, int $nowSec): bool
{
    $endDate = (int) ($course['enddate'] ?? 0);
    if ($endDate > 0 && $endDate < $nowSec) {
        return false;
    }

    if ($activeCode !== '') {
        $shortname = (string) ($course['shortname'] ?? '');
        $fullname = (string) ($course['fullname'] ?? '');
        if (stripos($shortname, $activeCode) === false && stripos($fullname, $activeCode) === false) {
            return false;
        }
    }

    return true;
}

function isAssignmentValid(array $assign, int $semesterStartTs): bool
{
    $name = (string) ($assign['name'] ?? '');
    if (stripos($name, 'template') !== false) {
        return false;
    }

    $duedate = (int) ($assign['duedate'] ?? 0);
    if ($duedate === 0) {
        return false;
    }

    if ($semesterStartTs > 0) {
        if ($duedate < $semesterStartTs) {
            return false;
        }
        $timemodified = (int) ($assign['timemodified'] ?? 0);
        if ($timemodified > 0 && $timemodified < $semesterStartTs) {
            return false;
        }
    }

    return true;
}

function runSync(array $config): array
{
    $dbPath = $config['db_path'];
    $prevDb = readDb($dbPath);
    $isInitialSync = empty($prevDb['lastSyncAt']);
    $nowSec = time();
    $activeCode = $config['active_semester_code'];
    $semesterStartTs = strtotime($config['semester_start_date'] . ' 00:00:00') ?: 0;

    try {
        $assignPayload = callMoodleCurl($config, 'mod_assign_get_assignments');
        $rawCourses = $assignPayload['courses'] ?? [];
        if (!is_array($rawCourses)) {
            $rawCourses = [];
        }

        // Filter out old semester courses
        $activeCourses = array_values(array_filter(
            $rawCourses,
            static fn(array $c): bool => isCourseActive($c, $activeCode, $nowSec)
        ));

        // Fetch core_course_get_contents concurrently
        $contentRequests = [];
        foreach ($activeCourses as $idx => $course) {
            $contentRequests[$idx] = [
                'wsfunction' => 'core_course_get_contents',
                'params' => ['courseid' => (int) $course['id']],
            ];
        }
        $contentResults = callMoodleMulti($config, $contentRequests, 6);

        $flatAssignments = [];
        $courses = [];

        foreach ($activeCourses as $idx => $course) {
            $courseAssignments = is_array($course['assignments'] ?? null) ? $course['assignments'] : [];
            $validCourseAssignCount = 0;

            foreach ($courseAssignments as $a) {
                if (!isAssignmentValid($a, $semesterStartTs)) {
                    continue;
                }
                $validCourseAssignCount++;

                $attachments = [];
                if (is_array($a['introattachments'] ?? null)) {
                    foreach ($a['introattachments'] as $f) {
                        $attachments[] = [
                            'filename' => $f['filename'] ?? '',
                            'fileurl' => $f['fileurl'] ?? '',
                            'filesize' => (int) ($f['filesize'] ?? 0),
                        ];
                    }
                }

                $flatAssignments[] = [
                    'id' => (int) $a['id'],
                    'cmid' => (int) $a['cmid'],
                    'courseId' => (int) $course['id'],
                    'courseName' => (string) $course['fullname'],
                    'courseShortName' => (string) $course['shortname'],
                    'name' => (string) $a['name'],
                    'intro' => (string) ($a['intro'] ?? ''),
                    'introAttachments' => $attachments,
                    'duedate' => (int) ($a['duedate'] ?? 0),
                    'allowsubmissionsfromdate' => (int) ($a['allowsubmissionsfromdate'] ?? 0),
                    'cutoffdate' => (int) ($a['cutoffdate'] ?? 0),
                    'timemodified' => (int) ($a['timemodified'] ?? 0),
                    'url' => $config['moodle_base_url'] . '/mod/assign/view.php?id=' . (int) $a['cmid'],
                ];
            }

            $rawSections = $contentResults[$idx] ?? [];
            $sections = [];
            $moduleCount = 0;

            if (is_array($rawSections)) {
                foreach ($rawSections as $sec) {
                    $mods = [];
                    if (is_array($sec['modules'] ?? null)) {
                        foreach ($sec['modules'] as $m) {
                            $mods[] = [
                                'id' => (int) $m['id'],
                                'name' => (string) ($m['name'] ?? ''),
                                'modname' => (string) ($m['modname'] ?? ''),
                                'url' => $m['url'] ?? null,
                            ];
                        }
                    }
                    $moduleCount += count($mods);
                    $sections[] = [
                        'id' => (int) ($sec['id'] ?? 0),
                        'name' => (string) ($sec['name'] ?? ''),
                        'section' => (int) ($sec['section'] ?? 0),
                        'modules' => $mods,
                    ];
                }
            }

            $courses[] = [
                'id' => (int) $course['id'],
                'fullname' => (string) $course['fullname'],
                'shortname' => (string) $course['shortname'],
                'assignmentCount' => $validCourseAssignCount,
                'moduleCount' => $moduleCount,
                'sections' => $sections,
            ];
        }

        // Fetch mod_assign_get_submission_status concurrently
        $statusRequests = [];
        foreach ($flatAssignments as $idx => $assign) {
            $statusRequests[$idx] = [
                'wsfunction' => 'mod_assign_get_submission_status',
                'params' => [
                    'assignid' => $assign['id'],
                    'userid' => $config['moodle_userid'],
                ],
            ];
        }
        $statusResults = callMoodleMulti($config, $statusRequests, 6);

        $enrichedAssignments = [];
        foreach ($flatAssignments as $idx => $assign) {
            $statusData = $statusResults[$idx] ?? null;
            if (is_array($statusData)) {
                $subStatus = $statusData['lastattempt']['submission']['status']
                    ?? $statusData['lastattempt']['teamsubmission']['status']
                    ?? 'new';
                $gradingStatus = $statusData['lastattempt']['gradingstatus'] ?? 'notgraded';
                $submittedAt = (int) (
                    $statusData['lastattempt']['submission']['timemodified']
                    ?? $statusData['lastattempt']['teamsubmission']['timemodified']
                    ?? 0
                );
            } else {
                $subStatus = 'unknown';
                $gradingStatus = 'unknown';
                $submittedAt = 0;
            }

            $assign['submissionStatus'] = (string) $subStatus;
            $assign['gradingStatus'] = (string) $gradingStatus;
            $assign['submittedAt'] = $submittedAt;
            $assign['status'] = deriveStatus((string) $subStatus, (int) $assign['duedate'], $nowSec);
            $enrichedAssignments[] = $assign;
        }

        // Sort: upcoming deadlines first, then past
        usort($enrichedAssignments, static function (array $a, array $b) use ($nowSec): int {
            $aFuture = $a['duedate'] >= $nowSec ? 0 : 1;
            $bFuture = $b['duedate'] >= $nowSec ? 0 : 1;
            if ($aFuture !== $bFuture) {
                return $aFuture <=> $bFuture;
            }
            if ($aFuture === 0) {
                return $a['duedate'] <=> $b['duedate'];
            }
            return $b['duedate'] <=> $a['duedate'];
        });

        // Diff Checker
        $seenSet = array_flip(array_map('intval', $prevDb['notifiedAssignmentIds'] ?? []));
        $newAssignments = array_values(array_filter(
            $enrichedAssignments,
            static fn(array $a): bool => !isset($seenSet[(int) $a['id']])
        ));

        $notificationResults = [];
        if (!$isInitialSync && count($newAssignments) > 0) {
            foreach ($newAssignments as $newAssign) {
                $notificationResults[] = [
                    'assignmentId' => $newAssign['id'],
                    'telegram' => sendTelegramNotification($config, $newAssign),
                    'whatsapp' => sendWhatsAppNotification($config, $newAssign),
                ];
            }
        }

        foreach ($enrichedAssignments as $a) {
            $seenSet[(int) $a['id']] = true;
        }

        $nextDb = [
            'lastSyncAt' => gmdate('c'),
            'syncStatus' => 'ok',
            'lastError' => null,
            'hiddenCourseIds' => $prevDb['hiddenCourseIds'] ?? [],
            'courses' => $courses,
            'assignments' => $enrichedAssignments,
            'notifiedAssignmentIds' => array_keys($seenSet),
        ];

        writeDb($dbPath, $nextDb);

        return [
            'ok' => true,
            'lastSyncAt' => $nextDb['lastSyncAt'],
            'rawCoursesCount' => count($rawCourses),
            'coursesCount' => count($courses),
            'assignmentsCount' => count($enrichedAssignments),
            'newAssignmentsCount' => $isInitialSync ? 0 : count($newAssignments),
            'notificationResults' => $notificationResults,
        ];
    } catch (Throwable $e) {
        $prevDb['syncStatus'] = 'error';
        $prevDb['lastError'] = $e->getMessage();
        writeDb($dbPath, $prevDb);
        throw $e;
    }
}

// Allow direct execution via CLI (e.g., cPanel Cron Job: php /path/to/backend-php/sync.php)
if (PHP_SAPI === 'cli' && realpath($_SERVER['SCRIPT_FILENAME'] ?? '') === __FILE__) {
    try {
        $res = runSync($config);
        echo json_encode($res, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES) . PHP_EOL;
        exit(0);
    } catch (Throwable $e) {
        fwrite(STDERR, '[Sync Error] ' . $e->getMessage() . PHP_EOL);
        exit(1);
    }
}
