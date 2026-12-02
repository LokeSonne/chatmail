import type { SqlDriver } from './driver.ts';

export const SCHEMA_VERSION = 6;

/**
 * Tables marked "derived" are rebuilt from raw mail plus the event log and can be
 * dropped at any time. `event` is the user's log (user events and decisions) and
 * is the only table that is synced.
 */
export const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);

-- Provider data
-- Raw MIME as base64 text: SQLite drivers disagree on BLOBs (the Tauri plugin stores byte arrays as JSON text).
CREATE TABLE IF NOT EXISTS raw_message (id TEXT PRIMARY KEY, mime_b64 TEXT NOT NULL, fetched_at INTEGER NOT NULL, thread_id TEXT, labels_json TEXT NOT NULL DEFAULT '[]');
CREATE TABLE IF NOT EXISTS sync_cursor (account TEXT PRIMARY KEY, cursor TEXT NOT NULL);

-- Derived
CREATE TABLE IF NOT EXISTS person (address TEXT PRIMARY KEY, name TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS conversation (
  key TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  members_json TEXT NOT NULL,
  feed_label TEXT NOT NULL DEFAULT 'person',
  last_message_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS topic (
  id TEXT PRIMARY KEY,
  conversation_key TEXT NOT NULL,
  name TEXT NOT NULL,
  parent_topic_id TEXT,
  created_at INTEGER NOT NULL,
  last_message_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS topic_by_conversation ON topic (conversation_key);
CREATE TABLE IF NOT EXISTS message (
  id TEXT PRIMARY KEY,
  message_id TEXT NOT NULL,
  provider_thread_id TEXT,
  topic_id TEXT NOT NULL,
  conversation_key TEXT NOT NULL,
  from_json TEXT NOT NULL,
  to_json TEXT NOT NULL,
  cc_json TEXT NOT NULL,
  subject TEXT NOT NULL,
  date INTEGER NOT NULL,
  text TEXT NOT NULL,
  kept_json TEXT NOT NULL,
  hidden_json TEXT NOT NULL,
  feed_label TEXT NOT NULL,
  outgoing INTEGER NOT NULL,
  bcc INTEGER NOT NULL,
  attachments_json TEXT NOT NULL,
  provisional INTEGER NOT NULL DEFAULT 0,
  unread INTEGER NOT NULL DEFAULT 0,
  in_inbox INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS message_by_message_id ON message (message_id);
CREATE INDEX IF NOT EXISTS message_by_thread ON message (provider_thread_id);
CREATE INDEX IF NOT EXISTS message_by_topic ON message (topic_id, date);
CREATE INDEX IF NOT EXISTS message_by_conversation ON message (conversation_key, date);
CREATE TABLE IF NOT EXISTS membership_event (
  id TEXT PRIMARY KEY,
  topic_id TEXT NOT NULL,
  conversation_key TEXT NOT NULL,
  kind TEXT NOT NULL,
  actor_json TEXT NOT NULL,
  detail TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS membership_by_conversation ON membership_event (conversation_key, at);

-- The user's log: user events and decisions. Synced.
CREATE TABLE IF NOT EXISTS event (
  id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL,
  ts INTEGER NOT NULL,
  kind TEXT NOT NULL,
  body_json TEXT NOT NULL,
  synced INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS event_by_kind ON event (kind);
CREATE INDEX IF NOT EXISTS event_unsynced ON event (synced);
`;

/** Full-text search over cached mail. Optional: some SQLite builds (e.g. sql.js) lack FTS5. */
export const FTS_SCHEMA = `CREATE VIRTUAL TABLE IF NOT EXISTS message_fts USING fts5(subject, text, sender, content='', tokenize='unicode61 remove_diacritics 2');`;

export interface DbCapabilities {
  fts: boolean;
  /** Derived tables need rebuilding from the raw cache (after a migration that adds derived fields). */
  rebuild?: boolean;
}

/**
 * Schema version 1 stored raw MIME as a BLOB, which the Tauri SQL plugin wrote
 * as JSON text, so every synced message parsed as empty. Version 2 drops the
 * raw cache, everything derived from it, the sync cursor (so mail is fetched
 * again) and the decisions computed from the bad data. User edits are kept.
 */
const V1_TO_V2 = [
  'DROP TABLE IF EXISTS raw_message',
  'DROP TABLE IF EXISTS message_fts',
  'DROP TABLE IF EXISTS message',
  'DROP TABLE IF EXISTS topic',
  'DROP TABLE IF EXISTS conversation',
  'DROP TABLE IF EXISTS membership_event',
  'DROP TABLE IF EXISTS person',
  'DELETE FROM sync_cursor',
  "DELETE FROM event WHERE kind = 'decision'",
];

/** Version 3 keeps the provider's thread ID and labels with the raw mail, so chats can be rebuilt from the cache alone. */
const V2_TO_V3 = ['ALTER TABLE raw_message ADD COLUMN thread_id TEXT', "ALTER TABLE raw_message ADD COLUMN labels_json TEXT NOT NULL DEFAULT '[]'"];

/** Version 4 keeps read and Inbox state on each message. Values come from the raw cache's labels, so chats are rebuilt. */
const V3_TO_V4 = ['DROP TABLE IF EXISTS message_fts', 'DROP TABLE IF EXISTS message'];

async function currentVersion(db: SqlDriver): Promise<number> {
  try {
    const row = (await db.all<{ value: string }>(`SELECT value FROM meta WHERE key = 'schema_version'`))[0];
    return row ? Number(row.value) : 0;
  } catch {
    return 0;
  }
}

export async function migrate(db: SqlDriver): Promise<DbCapabilities> {
  const from = await currentVersion(db);
  if (from === 1) for (const stmt of V1_TO_V2) await db.exec(stmt);
  if (from === 2) for (const stmt of V2_TO_V3) await db.exec(stmt);
  if (from === 2 || from === 3) for (const stmt of V3_TO_V4) await db.exec(stmt);
  await db.exec(SCHEMA);
  let fts = true;
  try {
    await db.exec(FTS_SCHEMA);
  } catch {
    fts = false;
  }
  await db.run(`INSERT INTO meta (key, value) VALUES ('schema_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`, [String(SCHEMA_VERSION)]);
  // 5: attachments record whether they are inline images, which needs re-parsing the raw cache.
  // 6: the inline-image rule changed (Apple Mail photos are attachments), so attachment flags are re-derived.
  return { fts, rebuild: from >= 2 && from <= 5 };
}
