-- Personal Gmail tracker schema (D1 / SQLite).
-- Times are integer milliseconds since the epoch (UTC).

CREATE TABLE IF NOT EXISTS messages (
  id               TEXT PRIMARY KEY,          -- opaque 128-bit random id (base64url), the only thing in tracking URLs
  status           TEXT NOT NULL DEFAULT 'draft', -- draft | sent | scheduled | untrackable
  created_at       INTEGER NOT NULL,
  sent_at          INTEGER,                   -- when Gmail actually sent it (after undo window) or scheduled time
  scheduled_at     INTEGER,
  subject          TEXT NOT NULL DEFAULT '',
  recipients       TEXT NOT NULL DEFAULT '[]', -- JSON [{email,type}]
  recipient_count  INTEGER NOT NULL DEFAULT 0,
  to_self          INTEGER NOT NULL DEFAULT 0, -- every recipient is the sender
  track_clicks     INTEGER NOT NULL DEFAULT 0,
  links            TEXT NOT NULL DEFAULT '[]', -- JSON [{hash,url}] links rewritten at send
  thread_id        TEXT,                      -- Gmail thread id once the extension learns it
  sender_ip_hash   TEXT,                      -- HMAC of the IP the extension used when registering/sending
  untrackable_reason TEXT,
  updated_at       INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_messages_created ON messages(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_messages_thread ON messages(thread_id);

CREATE TABLE IF NOT EXISTS events (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  message_id      TEXT NOT NULL,
  kind            TEXT NOT NULL,              -- open | click
  ts              INTEGER NOT NULL,
  link_hash       TEXT,                       -- click only: short hash of the destination
  link_url        TEXT,                       -- click only: destination (my own link, stored in my own account)
  method          TEXT NOT NULL DEFAULT 'GET',
  ip_hash         TEXT,
  country         TEXT,
  asn             INTEGER,
  as_org          TEXT,
  user_agent      TEXT,
  device          TEXT,
  classification  TEXT NOT NULL,              -- real | self | bot | proxy | apple_mpp
  reason          TEXT NOT NULL,
  forwarded_suspect INTEGER NOT NULL DEFAULT 0,
  reclassified_at INTEGER,
  FOREIGN KEY (message_id) REFERENCES messages(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_events_message_ts ON events(message_id, ts);
CREATE INDEX IF NOT EXISTS idx_events_ts ON events(ts);

CREATE TABLE IF NOT EXISTS self_views (
  message_id TEXT NOT NULL,
  ts         INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_self_views ON self_views(message_id, ts);
