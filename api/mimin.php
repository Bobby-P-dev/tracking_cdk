<?php
declare(strict_types=1);

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');

const API_BASE = 'https://subcription.online/api/v1/gemini-3m';
const DATA_DIR = __DIR__ . '/../data';
const DB_PATH = DATA_DIR . '/mimin.db';
const SCHEMA_PATH = __DIR__ . '/../schema.sql';

function jsonResponse(array $payload, int $status = 200): void
{
    http_response_code($status);
    $json = json_encode($payload, JSON_UNESCAPED_UNICODE);
    echo $json !== false ? $json : '{"success":false,"message":"Gagal memformat JSON."}';
    exit;
}

function getDb(): PDO
{
    $dbHost = trim((string) getenv('DB_HOST'));

    if ($dbHost !== '') {
        $dbPort = trim((string) (getenv('DB_PORT') ?: '3306'));
        $dbName = trim((string) (getenv('DB_NAME') ?: 'g3m_mimin'));
        $dbUser = trim((string) (getenv('DB_USER') ?: 'mimin'));
        $dbPass = (string) (getenv('DB_PASS') ?: '');

        $dsn = sprintf('mysql:host=%s;port=%s;dbname=%s;charset=utf8mb4', $dbHost, $dbPort, $dbName);
        $pdo = new PDO($dsn, $dbUser, $dbPass, [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        ]);

        // Pastikan tabel tersedia meski database sudah ada sebelum schema.sql dijalankan
        $pdo->exec(
            'CREATE TABLE IF NOT EXISTS monitored_cdks (
                id INT UNSIGNED NOT NULL AUTO_INCREMENT,
                cdk VARCHAR(128) NOT NULL,
                label VARCHAR(120) NOT NULL DEFAULT "",
                created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (id),
                UNIQUE KEY uq_monitored_cdks_cdk (cdk),
                KEY idx_monitored_cdks_created_at (created_at)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci'
        );

        return $pdo;
    }

    // Fallback lokal (non-Docker) menggunakan SQLite
    if (!is_dir(DATA_DIR) && !mkdir(DATA_DIR, 0775, true) && !is_dir(DATA_DIR)) {
        jsonResponse(['success' => false, 'message' => 'Gagal membuat direktori data database.'], 500);
    }

    $pdo = new PDO('sqlite:' . DB_PATH, null, null, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
    ]);
    $pdo->exec('PRAGMA journal_mode = WAL;');
    $pdo->exec(
        'CREATE TABLE IF NOT EXISTS monitored_cdks (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            cdk TEXT NOT NULL UNIQUE,
            label TEXT NOT NULL DEFAULT "",
            created_at TEXT NOT NULL DEFAULT (datetime("now"))
        )'
    );

    return $pdo;
}

function apiPost(string $path, array $body): array
{
    $ch = curl_init(API_BASE . $path);
    curl_setopt_array($ch, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_POST => true,
        CURLOPT_TIMEOUT => 15,
        CURLOPT_CONNECTTIMEOUT => 6,
        CURLOPT_HTTPHEADER => [
            'Content-Type: application/json',
            'Accept: application/json',
        ],
        CURLOPT_POSTFIELDS => json_encode($body),
    ]);

    $raw = curl_exec($ch);
    $httpCode = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
    $err = curl_error($ch);
    curl_close($ch);

    if ($raw === false) {
        return ['ok' => false, 'status' => 502, 'data' => null, 'error' => $err ?: 'Gagal menghubungi API'];
    }

    $decoded = json_decode($raw, true);
    return [
        'ok' => $httpCode >= 200 && $httpCode < 300 && is_array($decoded),
        'status' => $httpCode,
        'data' => is_array($decoded) ? $decoded : null,
        'error' => is_array($decoded) ? ($decoded['message'] ?? '') : 'Respons API tidak valid',
    ];
}

function parseJsonBody(): array
{
    $raw = file_get_contents('php://input');
    if ($raw === false || trim($raw) === '') {
        return [];
    }
    $decoded = json_decode($raw, true);
    return is_array($decoded) ? $decoded : [];
}

try {
    $pdo = getDb();
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    $action = $_GET['action'] ?? '';

    // GET /api/mimin.php?action=list -> ambil daftar CDK + status live via /batch/check & /batch/status
    if ($method === 'GET') {
        $stmt = $pdo->query('SELECT id, cdk, label, created_at FROM monitored_cdks ORDER BY id DESC');
        $rows = $stmt->fetchAll();

        if ($action === 'raw' || count($rows) === 0) {
            jsonResponse([
                'success' => true,
                'items' => array_map(static fn(array $r): array => [
                    'id' => (int) $r['id'],
                    'cdk' => $r['cdk'],
                    'label' => $r['label'],
                    'created_at' => $r['created_at'],
                    'check' => null,
                    'task' => null,
                ], $rows),
                'synced_at' => time(),
            ]);
        }

        // Batch check maksimal 200 CDK per request sesuai dokumentasi API
        $checkByCdk = [];
        $activeTaskPairs = [];
        $chunks = array_chunk($rows, 200);

        foreach ($chunks as $chunk) {
            $cdkList = array_column($chunk, 'cdk');
            $res = apiPost('/batch/check', ['cdks' => $cdkList, 'cursor' => 0]);

            if ($res['ok'] && !empty($res['data']['results']) && is_array($res['data']['results'])) {
                foreach ($res['data']['results'] as $entry) {
                    $lineIndex = isset($entry['line']) ? ((int) $entry['line'] - 1) : -1;
                    if (!isset($cdkList[$lineIndex])) {
                        continue;
                    }
                    $cdkKey = $cdkList[$lineIndex];
                    $checkByCdk[$cdkKey] = $entry;

                    if (!empty($entry['ok']) && !empty($entry['latest_task']['task_id'])) {
                        $activeTaskPairs[] = [
                            'cdk' => $cdkKey,
                            'task_id' => (int) $entry['latest_task']['task_id'],
                        ];
                    }
                }
            }
        }

        // Batch status untuk mendapatkan queue_position, queue_total, error_code, status_text, refunded
        $statusByTaskId = [];
        if (count($activeTaskPairs) > 0) {
            $cursor = max(0, (int) ($_GET['cursor'] ?? 0));
            $statusChunks = array_chunk($activeTaskPairs, 200);
            $nextCursor = 0;

            foreach ($statusChunks as $idx => $pairChunk) {
                $res = apiPost('/batch/status', [
                    'tasks' => $pairChunk,
                    'cursor' => $idx === 0 ? $cursor : 0,
                ]);
                if ($res['ok'] && !empty($res['data']['tasks']) && is_array($res['data']['tasks'])) {
                    if ($idx === 0 && isset($res['data']['next_cursor'])) {
                        $nextCursor = (int) $res['data']['next_cursor'];
                    }
                    foreach ($res['data']['tasks'] as $taskItem) {
                        if (isset($taskItem['task_id'])) {
                            $statusByTaskId[(int) $taskItem['task_id']] = $taskItem;
                        }
                    }
                }
            }
        }

        $items = [];
        foreach ($rows as $r) {
            $cdkKey = $r['cdk'];
            $check = $checkByCdk[$cdkKey] ?? null;
            $latest = $check['latest_task'] ?? null;
            $taskId = isset($latest['task_id']) ? (int) $latest['task_id'] : null;
            $detailedTask = ($taskId !== null && isset($statusByTaskId[$taskId]))
                ? array_merge($latest, $statusByTaskId[$taskId])
                : $latest;

            $items[] = [
                'id' => (int) $r['id'],
                'cdk' => $cdkKey,
                'label' => $r['label'],
                'created_at' => $r['created_at'],
                'check' => $check,
                'task' => $detailedTask,
            ];
        }

        jsonResponse([
            'success' => true,
            'items' => $items,
            'next_cursor' => $nextCursor ?? 0,
            'synced_at' => time(),
        ]);
    }

    // POST /api/mimin.php -> tambah 1 atau banyak CDK sekaligus
    if ($method === 'POST') {
        $body = parseJsonBody();
        $label = trim((string) ($body['label'] ?? ''));

        $rawCdks = [];
        if (isset($body['cdks']) && is_array($body['cdks'])) {
            $rawCdks = $body['cdks'];
        } elseif (isset($body['cdk'])) {
            $rawCdks = preg_split('/[\r\n,;]+/', (string) $body['cdk']) ?: [];
        }

        $cleanCdks = [];
        foreach ($rawCdks as $item) {
            $val = trim((string) $item);
            if ($val !== '' && strlen($val) <= 128) {
                $cleanCdks[$val] = true;
            }
        }
        $uniqueCdks = array_keys($cleanCdks);

        if (count($uniqueCdks) === 0) {
            jsonResponse(['success' => false, 'message' => 'Masukkan minimal 1 nomor CDK yang valid.'], 400);
        }

        $driver = $pdo->getAttribute(PDO::ATTR_DRIVER_NAME);
        if ($driver === 'mysql') {
            $stmt = $pdo->prepare(
                'INSERT INTO monitored_cdks (cdk, label) VALUES (:cdk, :label)
                 ON DUPLICATE KEY UPDATE label = IF(VALUES(label) != "", VALUES(label), label)'
            );
        } else {
            $stmt = $pdo->prepare(
                'INSERT INTO monitored_cdks (cdk, label) VALUES (:cdk, :label)
                 ON CONFLICT(cdk) DO UPDATE SET label = CASE WHEN excluded.label != "" THEN excluded.label ELSE monitored_cdks.label END'
            );
        }

        $added = 0;
        $pdo->beginTransaction();
        foreach ($uniqueCdks as $cdkVal) {
            $stmt->execute([':cdk' => $cdkVal, ':label' => $label]);
            $added++;
        }
        $pdo->commit();

        jsonResponse([
            'success' => true,
            'added' => $added,
            'message' => "Berhasil menyimpan {$added} CDK ke daftar monitoring.",
        ], 201);
    }

    // DELETE /api/mimin.php?id=123 atau ?action=clear_done
    if ($method === 'DELETE') {
        if ($action === 'clear_all') {
            $pdo->exec('DELETE FROM monitored_cdks');
            jsonResponse(['success' => true, 'message' => 'Semua CDK berhasil dihapus dari monitoring.']);
        }

        $id = (int) ($_GET['id'] ?? 0);
        if ($id <= 0) {
            $body = parseJsonBody();
            $id = (int) ($body['id'] ?? 0);
        }

        if ($id <= 0) {
            jsonResponse(['success' => false, 'message' => 'ID CDK tidak valid.'], 400);
        }

        $stmt = $pdo->prepare('DELETE FROM monitored_cdks WHERE id = :id');
        $stmt->execute([':id' => $id]);

        jsonResponse([
            'success' => true,
            'deleted' => $stmt->rowCount(),
        ]);
    }

    jsonResponse(['success' => false, 'message' => 'Method tidak didukung.'], 405);
} catch (Throwable $e) {
    jsonResponse([
        'success' => false,
        'message' => 'Terjadi kesalahan server: ' . $e->getMessage(),
    ], 500);
}

