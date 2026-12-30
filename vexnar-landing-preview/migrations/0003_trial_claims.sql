-- Vexnar trial claims (Cloudflare D1 / SQLite)
-- One row per computer (device_key = SHA-256 fingerprint of the hardware signal).
-- The first claim starts the 24-hour window; later claims always read the same row.

CREATE TABLE IF NOT EXISTS trial_claims (
  device_key TEXT PRIMARY KEY,
  hw_hash TEXT NOT NULL DEFAULT '',
  guid_hash TEXT NOT NULL DEFAULT '',
  started_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  revoked_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_trial_claims_expires ON trial_claims(expires_at);
