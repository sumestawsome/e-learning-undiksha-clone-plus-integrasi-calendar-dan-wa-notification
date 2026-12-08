<?php
declare(strict_types=1);

/**
 * Send a WhatsApp text message via Green-API.
 */
function sendGreenApiMessage(string $chatId, string $message, ?array $configOverride = null): array
{
    $cfg = $configOverride ?? ($GLOBALS['config'] ?? require __DIR__ . '/config.php');

    $baseUrl = rtrim((string) ($cfg['greenapi_url'] ?? ''), '/');
    $instanceId = trim((string) ($cfg['greenapi_id_instance'] ?? ''));
    $apiToken = trim((string) ($cfg['greenapi_api_token'] ?? ''));

    if ($baseUrl === '' || $instanceId === '' || $apiToken === '' || trim($chatId) === '') {
        return ['sent' => false, 'reason' => 'not_configured'];
    }

    $endpoint = sprintf('%s/waInstance%s/sendMessage/%s', $baseUrl, $instanceId, $apiToken);
    $payload = json_encode([
        'chatId' => $chatId,
        'message' => $message,
    ], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);

    $ch = curl_init($endpoint);
    curl_setopt_array($ch, [
        CURLOPT_POST => true,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_CONNECTTIMEOUT => 8,
        CURLOPT_TIMEOUT => 15,
        CURLOPT_HTTPHEADER => ['Content-Type: application/json'],
        CURLOPT_POSTFIELDS => $payload,
    ]);

    $resp = curl_exec($ch);
    $errno = curl_errno($ch);
    $err = curl_error($ch);
    $httpCode = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);

    if ($errno !== 0 || $httpCode < 200 || $httpCode >= 300) {
        error_log(sprintf('[GreenAPI] Failed sending to %s (HTTP %d, errno %d): %s | %s', $chatId, $httpCode, $errno, $err, (string) $resp));
        return ['sent' => false, 'status' => $httpCode, 'error' => $err !== '' ? $err : (string) $resp];
    }

    return ['sent' => true, 'status' => $httpCode, 'response' => $resp];
}

function formatWitaFull(int $unixSeconds): string
{
    if ($unixSeconds <= 0) {
        return 'Tanpa batas waktu';
    }
    $days = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
    $months = [1 => 'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];

    $dt = (new DateTimeImmutable('@' . $unixSeconds))->setTimezone(new DateTimeZone('Asia/Makassar'));
    $dayName = $days[(int) $dt->format('w')];
    $monthName = $months[(int) $dt->format('n')];

    return sprintf('%s, %d %s %s %s WITA', $dayName, (int) $dt->format('j'), $monthName, $dt->format('Y'), $dt->format('H:i'));
}

function formatRemainingTime(int $duedate, ?int $nowSec = null): string
{
    if ($duedate <= 0) {
        return 'Tanpa deadline';
    }
    $now = $nowSec ?? time();
    $diff = $duedate - $now;
    if ($diff <= 0) {
        $ago = abs($diff);
        $d = intdiv($ago, 86400);
        $h = intdiv($ago % 86400, 3600);
        return $d > 0 ? "Lewat {$d} hari {$h} jam" : "Lewat {$h} jam";
    }

    $d = intdiv($diff, 86400);
    $h = intdiv($diff % 86400, 3600);
    $m = intdiv($diff % 3600, 60);

    if ($d > 0) {
        return "{$d} hari {$h} jam lagi";
    }
    if ($h > 0) {
        return "{$h} jam {$m} menit lagi";
    }
    return "{$m} menit lagi";
}

function cleanCourseShortLabel(string $fullname): string
{
    $parts = explode('-', $fullname);
    if (count($parts) >= 4) {
        return trim(implode('-', array_slice($parts, 3)));
    }
    return trim($fullname);
}

function cleanIntroText(string $html, int $maxLen = 1200): string
{
    $withBreaks = preg_replace('/<\/(p|div|li|br|h[1-6])>/i', "\n", $html) ?? $html;
    $text = strip_tags($withBreaks);
    $text = html_entity_decode($text, ENT_QUOTES | ENT_HTML5, 'UTF-8');
    $text = str_replace("\xc2\xa0", ' ', $text);
    $text = preg_replace("/[ \t]+/", ' ', $text) ?? $text;
    $text = preg_replace("/\n{3,}/", "\n\n", $text) ?? $text;
    $text = trim($text);

    if ($text === '') {
        return '(Tidak ada deskripsi instruksi)';
    }

    if (mb_strlen($text, 'UTF-8') > $maxLen) {
        return rtrim(mb_substr($text, 0, $maxLen, 'UTF-8')) . '...';
    }
    return $text;
}

function formatBotAssignmentList(array $list, string $title, int $nowSec): string
{
    if (count($list) === 0) {
        return "✅ *{$title}*\nSemua tugas sudah beres / tidak ada tanggungan tugas aktif saat ini.";
    }

    $lines = ["📌 *{$title} (" . count($list) . "):*", ''];
    foreach ($list as $a) {
        $no = $a['orderNumber'] ?? $a['id'];
        $courseLabel = cleanCourseShortLabel($a['courseName']);
        $due = (int) ($a['duedate'] ?? 0);
        $lines[] = "*#{$no}* — {$a['name']}";
        $lines[] = "   📚 {$courseLabel}";
        $lines[] = '   ⏰ ' . formatWitaFull($due) . ' (' . formatRemainingTime($due, $nowSec) . ')';
    }
    $lines[] = '';
    $lines[] = 'Ketik */detail 1* untuk instruksi atau */selesai 1* jika sudah dikerjakan.';
    return implode("\n", $lines);
}

/**
 * Handle incoming Green-API webhook payload with loop prevention and bot commands.
 */
function handleGreenApiWebhook(array $config, array $payload): array
{
    $type = (string) ($payload['typeWebhook'] ?? '');
    // Loop prevention: ignore outgoing messages, statuses, and non-incoming events
    if ($type !== 'incomingMessageReceived') {
        return ['ok' => true, 'ignored' => true, 'reason' => 'not_incoming_message', 'typeWebhook' => $type];
    }

    $chatId = trim((string) ($payload['senderData']['chatId'] ?? ''));
    $rawText = $payload['messageData']['textMessageData']['textMessage']
        ?? $payload['messageData']['extendedTextMessageData']['text']
        ?? '';
    $text = trim((string) $rawText);

    if ($chatId === '' || $text === '' || !str_starts_with($text, '/')) {
        return ['ok' => true, 'ignored' => true, 'reason' => 'not_a_command'];
    }

    $parts = preg_split('/\s+/', $text, 2);
    $cmd = strtolower((string) ($parts[0] ?? ''));
    $arg = trim((string) ($parts[1] ?? ''));

    // /cekid works in any chat/group
    if ($cmd === '/cekid') {
        $send = sendGreenApiMessage($chatId, "Chat ID: {$chatId}", $config);
        return ['ok' => true, 'command' => '/cekid', 'chatId' => $chatId, 'send' => $send];
    }

    // All other commands only work in the configured GREENAPI_GROUP_ID
    $allowedGroup = trim((string) ($config['greenapi_group_id'] ?? ''));
    if ($allowedGroup === '' || $chatId !== $allowedGroup) {
        return ['ok' => true, 'ignored' => true, 'reason' => 'unauthorized_chat', 'chatId' => $chatId];
    }

    $dbPath = $config['db_path'];
    $nowSec = time();
    $reply = null;

    switch ($cmd) {
        case '/help':
        case '/menu':
            $reply = implode("\n", [
                '🤖 *BOT E-LEARNING UNDIKSHA 2.0*',
                'Daftar perintah yang tersedia:',
                '',
                '• */tugas* — Daftar tugas aktif yang belum selesai',
                '• */deadline* atau */besok* — Tugas dengan deadline ≤ 48 jam',
                '• */detail <nomor|id>* — Instruksi & link lengkap (contoh: */detail 1*)',
                '• */selesai <nomor|id>* — Tandai tugas selesai (contoh: */selesai 1*)',
                '• */batal <nomor|id>* — Batalkan tanda selesai (contoh: */batal 1*)',
                '• */sync* — Sinkronkan data terbaru dari Moodle',
                '• */cekid* — Cek Chat ID grup/chat ini',
            ]);
            break;

        case '/tugas':
            $db = readDb($dbPath);
            $ordered = getOrderedActivePendingAssignments($db);
            $reply = formatBotAssignmentList($ordered, 'DAFTAR TUGAS AKTIF BELUM SELESAI', $nowSec);
            break;

        case '/deadline':
        case '/besok':
            $db = readDb($dbPath);
            $ordered = getOrderedActivePendingAssignments($db);
            $limit = $nowSec + (48 * 3600);
            $soon = array_values(array_filter(
                $ordered,
                static fn(array $a): bool => (int) ($a['duedate'] ?? 0) > 0 && (int) $a['duedate'] <= $limit
            ));
            $reply = formatBotAssignmentList($soon, 'DEADLINE 48 JAM KE DEPAN', $nowSec);
            break;

        case '/detail':
            if ($arg === '') {
                $reply = '⚠️ Sertakan nomor urut atau ID tugas. Contoh: */detail 1*';
                break;
            }
            $db = readDb($dbPath);
            $task = findAssignmentByRef($db, $arg);
            if ($task === null) {
                $reply = "❌ Tugas `{$arg}` tidak ditemukan. Ketik */tugas* untuk melihat daftar nomor urut.";
                break;
            }
            $noLabel = $task['orderNumber'] !== null ? "#{$task['orderNumber']}" : '-';
            $courseLabel = cleanCourseShortLabel($task['courseName']);
            $statusLabel = ($task['submissionStatus'] ?? '') === 'submitted'
                ? 'Submitted di Moodle'
                : (!empty($task['completedManually']) ? 'Sudah dicentang selesai' : 'Belum dikerjakan');
            $intro = cleanIntroText((string) ($task['intro'] ?? ''), 1200);

            $reply = implode("\n", [
                "📄 *DETAIL TUGAS ({$noLabel} | ID: {$task['id']})*",
                "📚 *Mata Kuliah:* {$courseLabel}",
                "📝 *Judul:* {$task['name']}",
                '⏰ *Deadline:* ' . formatWitaFull((int) $task['duedate']),
                '⏳ *Sisa Waktu:* ' . formatRemainingTime((int) $task['duedate'], $nowSec),
                "📌 *Status:* {$statusLabel}",
                '',
                '*Instruksi:*',
                $intro,
                '',
                "🔗 *Link E-Learning:* {$task['url']}",
            ]);
            break;

        case '/selesai':
            if ($arg === '') {
                $reply = '⚠️ Sertakan nomor urut atau ID tugas. Contoh: */selesai 1*';
                break;
            }
            $db = readDb($dbPath);
            $task = findAssignmentByRef($db, $arg);
            if ($task === null) {
                $reply = "❌ Tugas `{$arg}` tidak ditemukan. Ketik */tugas* untuk melihat daftar nomor urut.";
                break;
            }
            toggleCompleteAssignment($dbPath, (int) $task['id'], true);
            $courseLabel = cleanCourseShortLabel($task['courseName']);
            $reply = implode("\n", [
                '✅ *TUGAS DITANDAI SELESAI*',
                "📝 {$task['name']} ({$courseLabel})",
                "🆔 ID: {$task['id']}",
                '',
                'Pengingat WA otomatis untuk tugas ini telah dimatikan. Ketik */batal ' . $task['id'] . '* jika ingin mengaktifkan lagi.',
            ]);
            break;

        case '/batal':
            if ($arg === '') {
                $reply = '⚠️ Sertakan nomor urut atau ID tugas. Contoh: */batal 1* atau */batal <id>*';
                break;
            }
            $db = readDb($dbPath);
            $task = findAssignmentByRef($db, $arg);
            if ($task === null) {
                $reply = "❌ Tugas `{$arg}` tidak ditemukan.";
                break;
            }
            toggleCompleteAssignment($dbPath, (int) $task['id'], false);
            $courseLabel = cleanCourseShortLabel($task['courseName']);
            $reply = implode("\n", [
                '🔄 *TANDA SELESAI DIBATALKAN*',
                "📝 {$task['name']} ({$courseLabel})",
                'Tugas kembali berstatus aktif dan akan masuk jadwal pengingat.',
            ]);
            break;

        case '/sync':
            try {
                $syncRes = runSync($config);
                $reply = implode("\n", [
                    '🔄 *SINKRONISASI MOODLE SELESAI*',
                    "📚 Mata kuliah aktif: {$syncRes['coursesCount']}",
                    "📌 Tugas aktif belum selesai: {$syncRes['activePendingCount']}",
                    "🆕 Tugas baru terdeteksi: {$syncRes['newAssignmentsCount']}",
                ]);
            } catch (Throwable $e) {
                $reply = '❌ Gagal sinkronisasi Moodle: ' . $e->getMessage();
            }
            break;

        default:
            return ['ok' => true, 'ignored' => true, 'reason' => 'unknown_command', 'command' => $cmd];
    }

    $send = $reply !== null ? sendGreenApiMessage($chatId, $reply, $config) : ['sent' => false];
    return ['ok' => true, 'command' => $cmd, 'chatId' => $chatId, 'send' => $send];
}
