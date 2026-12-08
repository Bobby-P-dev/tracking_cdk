<?php
declare(strict_types=1);

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: public, max-age=10');

/**
 * Proxy resmi untuk GET /api/v1/gemini-3m/queue
 * - Menyimpan CDK di sisi server (tidak pernah terekspos ke JavaScript browser).
 * - Cache 10 detik agar aman dari rate limit meski banyak pengunjung bersamaan.
 *
 * Cara aktifkan:
 * 1. Set environment variable G3M_QUEUE_CDK, ATAU
 * 2. Isi langsung konstanta FALLBACK_CDK di bawah ini dengan 1 CDK Gemini 3M Anda.
 */
const API_QUEUE_URL = 'https://subcription.online/api/v1/gemini-3m/queue';
const FALLBACK_CDK = ''; // Contoh: 'G3M-XXXX-XXXX-XXXX'
const CACHE_TTL_SECONDS = 10;
const CACHE_FILE = '/tmp/g3m_queue_cache.json';

$cdk = trim((string) (getenv('G3M_QUEUE_CDK') ?: FALLBACK_CDK));

// Fallback otomatis: jika env belum diisi, ambil 1 CDK tersimpan dari database /mimin jika tersedia
if ($cdk === '') {
    try {
        $dbHost = trim((string) getenv('DB_HOST'));
        if ($dbHost !== '') {
            $dsn = sprintf(
                'mysql:host=%s;port=%s;dbname=%s;charset=utf8mb4',
                $dbHost,
                trim((string) (getenv('DB_PORT') ?: '3306')),
                trim((string) (getenv('DB_NAME') ?: 'g3m_mimin'))
            );
            $pdo = new PDO($dsn, trim((string) (getenv('DB_USER') ?: 'mimin')), (string) (getenv('DB_PASS') ?: ''));
            $row = $pdo->query('SELECT cdk FROM monitored_cdks ORDER BY id DESC LIMIT 1')->fetch(PDO::FETCH_ASSOC);
            if (is_array($row) && !empty($row['cdk'])) {
                $cdk = trim((string) $row['cdk']);
            }
        } elseif (is_file(__DIR__ . '/data/mimin.db')) {
            $pdo = new PDO('sqlite:' . __DIR__ . '/data/mimin.db');
            $row = $pdo->query('SELECT cdk FROM monitored_cdks ORDER BY id DESC LIMIT 1')->fetch(PDO::FETCH_ASSOC);
            if (is_array($row) && !empty($row['cdk'])) {
                $cdk = trim((string) $row['cdk']);
            }
        }
    } catch (Throwable $e) {
        // Abaikan jika DB belum siap
    }
}

if ($cdk === '') {
    echo json_encode([
        'success' => false,
        'configured' => false,
        'message' => 'CDK server untuk live queue belum dikonfigurasi di queue.php.',
    ]);
    exit;
}

// Gunakan cache jika masih baru (< 10 detik)
if (is_file(CACHE_FILE) && (time() - (int) filemtime(CACHE_FILE)) < CACHE_TTL_SECONDS) {
    $cached = file_get_contents(CACHE_FILE);
    if ($cached !== false && $cached !== '') {
        echo $cached;
        exit;
    }
}

$ch = curl_init(API_QUEUE_URL);
curl_setopt_array($ch, [
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_TIMEOUT => 10,
    CURLOPT_CONNECTTIMEOUT => 5,
    CURLOPT_HTTPHEADER => [
        'Authorization: Bearer ' . $cdk,
        'Accept: application/json',
    ],
]);

$body = curl_exec($ch);
$httpCode = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
$curlErr = curl_error($ch);
curl_close($ch);

if ($body === false || $httpCode !== 200) {
    // Fallback ke cache lama jika upstream sementara gagal
    if (is_file(CACHE_FILE)) {
        $stale = file_get_contents(CACHE_FILE);
        if ($stale !== false && $stale !== '') {
            echo $stale;
            exit;
        }
    }

    http_response_code($httpCode >= 400 ? $httpCode : 502);
    echo json_encode([
        'success' => false,
        'configured' => true,
        'message' => $curlErr !== '' ? 'Gagal terhubung ke API queue.' : 'Gagal memuat antrean server.',
    ]);
    exit;
}

$decoded = json_decode($body, true);
if (!is_array($decoded) || empty($decoded['success']) || empty($decoded['queue'])) {
    http_response_code(502);
    echo json_encode([
        'success' => false,
        'configured' => true,
        'message' => 'Respons API queue tidak valid.',
    ]);
    exit;
}

$payload = json_encode([
    'success' => true,
    'configured' => true,
    'queue' => [
        'queued' => (int) ($decoded['queue']['queued'] ?? 0),
        'subscribing' => (int) ($decoded['queue']['subscribing'] ?? 0),
        'updated_at' => (int) ($decoded['queue']['updated_at'] ?? time()),
    ],
]);

if ($payload !== false) {
    @file_put_contents(CACHE_FILE, $payload, LOCK_EX);
    echo $payload;
}

