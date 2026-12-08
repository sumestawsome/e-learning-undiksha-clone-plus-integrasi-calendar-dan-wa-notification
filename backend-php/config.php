<?php
declare(strict_types=1);

date_default_timezone_set('Asia/Makassar');

/**
 * Simple zero-dependency .env parser for PHP 8+ (shared hosting friendly).
 */
if (!function_exists('loadEnvFile')) {
    function loadEnvFile(string $path): array
    {
        static $cache = null;
        if ($cache !== null) {
            return $cache;
        }

        $vars = [];
        if (!is_file($path)) {
            $cache = $vars;
            return $cache;
        }

        $lines = file($path, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES);
        if ($lines === false) {
            $cache = $vars;
            return $cache;
        }

        foreach ($lines as $line) {
            $trimmed = trim($line);
            if ($trimmed === '' || str_starts_with($trimmed, '#')) {
                continue;
            }
            $eqPos = strpos($trimmed, '=');
            if ($eqPos === false) {
                continue;
            }
            $key = trim(substr($trimmed, 0, $eqPos));
            $val = trim(substr($trimmed, $eqPos + 1));

            // Strip matching surrounding quotes
            if (
                (str_starts_with($val, '"') && str_ends_with($val, '"')) ||
                (str_starts_with($val, "'") && str_ends_with($val, "'"))
            ) {
                $val = substr($val, 1, -1);
            }

            $vars[$key] = $val;
            if (!array_key_exists($key, $_ENV)) {
                $_ENV[$key] = $val;
            }
        }

        $cache = $vars;
        return $cache;
    }
}

$envVars = loadEnvFile(__DIR__ . '/.env');

if (!function_exists('envVal')) {
    function envVal(string $key, string $default = ''): string
    {
        global $envVars;
        if (isset($envVars[$key]) && $envVars[$key] !== '') {
            return $envVars[$key];
        }
        $val = getenv($key);
        return ($val !== false && $val !== '') ? $val : $default;
    }
}

return [
    'moodle_base_url'      => rtrim(envVal('MOODLE_BASE_URL', 'https://elearning.undiksha.ac.id'), '/'),
    'moodle_wstoken'       => envVal('MOODLE_WSTOKEN'),
    'moodle_userid'        => (int) envVal('MOODLE_USERID', '3075'),
    'app_api_token'        => envVal('APP_API_TOKEN'),
    'active_semester_code' => envVal('ACTIVE_SEMESTER_CODE', '20261'),
    'semester_start_date'  => envVal('SEMESTER_START_DATE', '2026-08-01'),
    'telegram_bot_token'   => envVal('TELEGRAM_BOT_TOKEN'),
    'telegram_chat_id'     => envVal('TELEGRAM_CHAT_ID'),
    'wa_webhook_url'       => envVal('WA_WEBHOOK_URL', 'https://api.fonnte.com/send'),
    'wa_api_token'         => envVal('WA_API_TOKEN'),
    'wa_target'            => envVal('WA_TARGET'),
    'greenapi_url'         => rtrim(envVal('GREENAPI_URL'), '/'),
    'greenapi_id_instance' => envVal('GREENAPI_ID_INSTANCE'),
    'greenapi_api_token'   => envVal('GREENAPI_API_TOKEN'),
    'greenapi_group_id'    => envVal('GREENAPI_GROUP_ID'),
    'db_path'              => __DIR__ . '/data/db.json',
];
