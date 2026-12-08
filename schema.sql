-- Schema MySQL / MariaDB untuk halaman monitoring /mimin
-- Otomatis dijalankan saat container MariaDB pertama kali dibuat (/docker-entrypoint-initdb.d)

CREATE TABLE IF NOT EXISTS monitored_cdks (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT,
    cdk VARCHAR(128) NOT NULL,
    label VARCHAR(120) NOT NULL DEFAULT '',
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_monitored_cdks_cdk (cdk),
    KEY idx_monitored_cdks_created_at (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
