-- Vexnar landing page orders intake (Cloudflare D1 / SQLite)
-- Orders are stored first in D1, then synced to Google Sheets by sync-worker.

CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  submission_id TEXT NOT NULL UNIQUE,
  order_id TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  created_at_local TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'جديد',
  full_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  wilaya_code TEXT NOT NULL,
  wilaya TEXT NOT NULL,
  daira TEXT NOT NULL,
  commune TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  utm_source TEXT NOT NULL DEFAULT '',
  utm_medium TEXT NOT NULL DEFAULT '',
  utm_campaign TEXT NOT NULL DEFAULT '',
  page_url TEXT NOT NULL DEFAULT '',
  visitor_id TEXT NOT NULL DEFAULT '',
  session_id TEXT NOT NULL DEFAULT '',
  synced_at TEXT,
  sync_attempts INTEGER NOT NULL DEFAULT 0,
  sync_error TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS order_counters (
  day_key TEXT PRIMARY KEY,
  last_seq INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_orders_phone_created ON orders(phone, created_at);
CREATE INDEX IF NOT EXISTS idx_orders_unsynced ON orders(synced_at, id);
CREATE INDEX IF NOT EXISTS idx_orders_created ON orders(created_at);
