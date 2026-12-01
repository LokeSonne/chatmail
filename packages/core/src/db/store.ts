import type { ConversationKind } from '../conversation.ts';
import type { DecisionEvent, LogEvent } from '../events/types.ts';
import type { Address, AttachmentMeta, FeedLabel, TextRange, TrimResult } from '../types.ts';
import { first, type SqlDriver } from './driver.ts';
import { migrate, type DbCapabilities } from './schema.ts';

export interface TopicRow {
  id: string;
  conversation_key: string;
  name: string;
  parent_topic_id: string | null;
  created_at: number;
  last_message_at: number;
}

export interface ConversationRow {
  key: string;
  kind: ConversationKind;
  members_json: string;
  feed_label: FeedLabel;
  last_message_at: number;
}

export interface MessageRow {
  id: string;
  message_id: string;
  provider_thread_id: string | null;
  topic_id: string;
  conversation_key: string;
  from_json: string;
  to_json: string;
  cc_json: string;
  subject: string;
  date: number;
  text: string;
  kept_json: string;
  hidden_json: string;
  feed_label: FeedLabel;
  outgoing: number;
  bcc: number;
  attachments_json: string;
  provisional: number;
}

export interface MembershipRow {
  id: string;
  topic_id: string;
  conversation_key: string;
  kind: 'added' | 'removed' | 'renamed';
  actor_json: string;
  detail: string;
  at: number;
}

export interface StoredMessage {
  id: string;
  messageId: string;
  providerThreadId?: string;
  topicId: string;
  conversationKey: string;
  from: Address;
  to: Address[];
  cc: Address[];
  subject: string;
  date: number;
  text: string;
  kept: TextRange[];
  hidden: TrimResult['hidden'];
  feedLabel: FeedLabel;
  outgoing: boolean;
  bcc: boolean;
  attachments: AttachmentMeta[];
  provisional: boolean;
}

export function toStoredMessage(r: MessageRow): StoredMessage {
  return {
    id: r.id,
    messageId: r.message_id,
    ...(r.provider_thread_id ? { providerThreadId: r.provider_thread_id } : {}),
    topicId: r.topic_id,
    conversationKey: r.conversation_key,
    from: JSON.parse(r.from_json),
    to: JSON.parse(r.to_json),
    cc: JSON.parse(r.cc_json),
    subject: r.subject,
    date: r.date,
    text: r.text,
    kept: JSON.parse(r.kept_json),
    hidden: JSON.parse(r.hidden_json),
    feedLabel: r.feed_label,
    outgoing: !!r.outgoing,
    bcc: !!r.bcc,
    attachments: JSON.parse(r.attachments_json),
    provisional: !!r.provisional,
  };
}

/** Typed access to the local database. All writes go through here. */
export class Store {
  constructor(
    readonly db: SqlDriver,
    readonly capabilities: DbCapabilities = { fts: true },
  ) {}

  /** Migrates the database and returns a store that knows which features it has. */
  static async open(db: SqlDriver): Promise<Store> {
    return new Store(db, await migrate(db));
  }

  async hasMessage(id: string): Promise<boolean> {
    return !!(await first(this.db, `SELECT 1 AS x FROM message WHERE id = ?`, [id]));
  }

  async topicForMessageIds(messageIds: string[]): Promise<TopicRow | undefined> {
    for (const mid of messageIds) {
      const row = await first<TopicRow>(this.db, `SELECT t.* FROM message m JOIN topic t ON t.id = m.topic_id WHERE m.message_id = ? ORDER BY m.date DESC LIMIT 1`, [mid]);
      if (row) return row;
    }
    return undefined;
  }

  async topicForProviderThread(threadId: string): Promise<TopicRow | undefined> {
    return first<TopicRow>(this.db, `SELECT t.* FROM message m JOIN topic t ON t.id = m.topic_id WHERE m.provider_thread_id = ? ORDER BY m.date DESC LIMIT 1`, [threadId]);
  }

  async topic(id: string): Promise<TopicRow | undefined> {
    return first<TopicRow>(this.db, `SELECT * FROM topic WHERE id = ?`, [id]);
  }

  async topicsInConversation(key: string): Promise<TopicRow[]> {
    return this.db.all<TopicRow>(`SELECT * FROM topic WHERE conversation_key = ? ORDER BY created_at`, [key]);
  }

  async insertTopic(t: TopicRow): Promise<void> {
    await this.db.run(`INSERT INTO topic (id, conversation_key, name, parent_topic_id, created_at, last_message_at) VALUES (?, ?, ?, ?, ?, ?)`, [
      t.id,
      t.conversation_key,
      t.name,
      t.parent_topic_id,
      t.created_at,
      t.last_message_at,
    ]);
  }

  async renameTopic(id: string, name: string): Promise<void> {
    await this.db.run(`UPDATE topic SET name = ? WHERE id = ?`, [name, id]);
  }

  async touchTopic(id: string, at: number): Promise<void> {
    await this.db.run(`UPDATE topic SET last_message_at = MAX(last_message_at, ?) WHERE id = ?`, [at, id]);
  }

  async conversation(key: string): Promise<ConversationRow | undefined> {
    return first<ConversationRow>(this.db, `SELECT * FROM conversation WHERE key = ?`, [key]);
  }

  async conversations(): Promise<ConversationRow[]> {
    return this.db.all<ConversationRow>(`SELECT * FROM conversation ORDER BY last_message_at DESC`);
  }

  async upsertConversation(c: { key: string; kind: ConversationKind; members: Address[]; at: number; feedLabel?: FeedLabel }): Promise<void> {
    await this.db.run(
      `INSERT INTO conversation (key, kind, members_json, feed_label, last_message_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET last_message_at = MAX(conversation.last_message_at, excluded.last_message_at)`,
      [c.key, c.kind, JSON.stringify(c.members), c.feedLabel ?? 'person', c.at],
    );
  }

  /** A chat's Chats/Feeds placement follows its most recent incoming message. */
  async refreshConversationLabel(key: string): Promise<void> {
    const row = await first<{ feed_label: FeedLabel }>(this.db, `SELECT feed_label FROM message WHERE conversation_key = ? AND outgoing = 0 ORDER BY date DESC LIMIT 1`, [key]);
    if (row) await this.db.run(`UPDATE conversation SET feed_label = ? WHERE key = ?`, [row.feed_label, key]);
  }

  async upsertPerson(a: Address): Promise<void> {
    await this.db.run(
      `INSERT INTO person (address, name) VALUES (?, ?) ON CONFLICT(address) DO UPDATE SET name = CASE WHEN excluded.name <> '' THEN excluded.name ELSE person.name END`,
      [a.address, a.name],
    );
  }

  async insertMessage(m: StoredMessage): Promise<void> {
    await this.db.run(
      `INSERT INTO message (id, message_id, provider_thread_id, topic_id, conversation_key, from_json, to_json, cc_json, subject, date, text, kept_json, hidden_json, feed_label, outgoing, bcc, attachments_json, provisional)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        m.id,
        m.messageId,
        m.providerThreadId ?? null,
        m.topicId,
        m.conversationKey,
        JSON.stringify(m.from),
        JSON.stringify(m.to),
        JSON.stringify(m.cc),
        m.subject,
        m.date,
        m.text,
        JSON.stringify(m.kept),
        JSON.stringify(m.hidden),
        m.feedLabel,
        m.outgoing ? 1 : 0,
        m.bcc ? 1 : 0,
        JSON.stringify(m.attachments),
        m.provisional ? 1 : 0,
      ],
    );
    if (!this.capabilities.fts) return;
    await this.db.run(`INSERT INTO message_fts (rowid, subject, text, sender) VALUES ((SELECT rowid FROM message WHERE id = ?), ?, ?, ?)`, [
      m.id,
      m.subject,
      m.text,
      `${m.from.name} ${m.from.address}`,
    ]);
  }

  async message(id: string): Promise<StoredMessage | undefined> {
    const r = await first<MessageRow>(this.db, `SELECT * FROM message WHERE id = ?`, [id]);
    return r && toStoredMessage(r);
  }

  async messagesInConversation(key: string): Promise<StoredMessage[]> {
    return (await this.db.all<MessageRow>(`SELECT * FROM message WHERE conversation_key = ? ORDER BY date, id`, [key])).map(toStoredMessage);
  }

  async messagesInTopic(topicId: string): Promise<StoredMessage[]> {
    return (await this.db.all<MessageRow>(`SELECT * FROM message WHERE topic_id = ? ORDER BY date, id`, [topicId])).map(toStoredMessage);
  }

  async lastMessageInTopic(topicId: string): Promise<StoredMessage | undefined> {
    const r = await first<MessageRow>(this.db, `SELECT * FROM message WHERE topic_id = ? ORDER BY date DESC, id DESC LIMIT 1`, [topicId]);
    return r && toStoredMessage(r);
  }

  async setFeedResult(messageId: string, label: FeedLabel, provisional: boolean): Promise<void> {
    await this.db.run(`UPDATE message SET feed_label = ?, provisional = ? WHERE id = ?`, [label, provisional ? 1 : 0, messageId]);
  }

  async setTrimResult(messageId: string, trim: TrimResult, provisional: boolean): Promise<void> {
    await this.db.run(`UPDATE message SET kept_json = ?, hidden_json = ?, provisional = ? WHERE id = ?`, [JSON.stringify(trim.kept), JSON.stringify(trim.hidden), provisional ? 1 : 0, messageId]);
  }

  async insertMembership(rows: MembershipRow[]): Promise<void> {
    for (const r of rows) {
      await this.db.run(`INSERT OR IGNORE INTO membership_event (id, topic_id, conversation_key, kind, actor_json, detail, at) VALUES (?, ?, ?, ?, ?, ?, ?)`, [
        r.id,
        r.topic_id,
        r.conversation_key,
        r.kind,
        r.actor_json,
        r.detail,
        r.at,
      ]);
    }
  }

  async membershipInConversation(key: string): Promise<MembershipRow[]> {
    return this.db.all<MembershipRow>(`SELECT * FROM membership_event WHERE conversation_key = ? ORDER BY at`, [key]);
  }

  async search(query: string, limit = 50): Promise<StoredMessage[]> {
    if (!this.capabilities.fts) {
      const like = `%${query.replace(/[%_]/g, (c) => `\\${c}`)}%`;
      const rows = await this.db.all<MessageRow>(`SELECT * FROM message WHERE subject LIKE ? ESCAPE '\\' OR text LIKE ? ESCAPE '\\' ORDER BY date DESC LIMIT ?`, [like, like, limit]);
      return rows.map(toStoredMessage);
    }
    const rows = await this.db.all<MessageRow>(
      `SELECT m.* FROM message_fts f JOIN message m ON m.rowid = f.rowid WHERE message_fts MATCH ? ORDER BY m.date DESC LIMIT ?`,
      [query, limit],
    );
    return rows.map(toStoredMessage);
  }

  // ── Event log ──────────────────────────────────────────────────────────────

  /** Adds events to the log. Returns the ones that were new. */
  async appendEvents(events: LogEvent[], synced: boolean): Promise<LogEvent[]> {
    const added: LogEvent[] = [];
    for (const e of events) {
      const exists = await first(this.db, `SELECT 1 AS x FROM event WHERE id = ?`, [e.id]);
      if (exists) continue;
      const { id, deviceId, ts, kind, ...body } = e;
      await this.db.run(`INSERT INTO event (id, device_id, ts, kind, body_json, synced) VALUES (?, ?, ?, ?, ?, ?)`, [id, deviceId, ts, kind, JSON.stringify(body), synced ? 1 : 0]);
      added.push(e);
    }
    return added;
  }

  async events(): Promise<LogEvent[]> {
    const rows = await this.db.all<{ id: string; device_id: string; ts: number; kind: string; body_json: string }>(`SELECT * FROM event ORDER BY ts, device_id, id`);
    return rows.map((r) => ({ id: r.id, deviceId: r.device_id, ts: r.ts, kind: r.kind, ...JSON.parse(r.body_json) }) as LogEvent);
  }

  async decisionsFor(messageId: string, step: 'feed' | 'trim'): Promise<DecisionEvent[]> {
    const all = await this.db.all<{ id: string; device_id: string; ts: number; kind: string; body_json: string }>(
      `SELECT * FROM event WHERE kind = 'decision' AND json_extract(body_json, '$.messageId') = ? AND json_extract(body_json, '$.step') = ?`,
      [messageId, step],
    );
    return all.map((r) => ({ id: r.id, deviceId: r.device_id, ts: r.ts, kind: 'decision', ...JSON.parse(r.body_json) }) as DecisionEvent);
  }

  async unsyncedEvents(): Promise<LogEvent[]> {
    const rows = await this.db.all<{ id: string; device_id: string; ts: number; kind: string; body_json: string }>(`SELECT * FROM event WHERE synced = 0 ORDER BY ts, device_id, id`);
    return rows.map((r) => ({ id: r.id, deviceId: r.device_id, ts: r.ts, kind: r.kind, ...JSON.parse(r.body_json) }) as LogEvent);
  }

  async markSynced(ids: string[]): Promise<void> {
    for (const id of ids) await this.db.run(`UPDATE event SET synced = 1 WHERE id = ?`, [id]);
  }

  // ── Raw mail and cursors ───────────────────────────────────────────────────

  async putRaw(id: string, mime: Uint8Array, at: number): Promise<void> {
    await this.db.run(`INSERT OR REPLACE INTO raw_message (id, mime, fetched_at) VALUES (?, ?, ?)`, [id, mime, at]);
  }

  async raw(id: string): Promise<Uint8Array | undefined> {
    const mime = (await first<{ mime: unknown }>(this.db, `SELECT mime FROM raw_message WHERE id = ?`, [id]))?.mime;
    return mime === undefined || mime === null ? undefined : toBytes(mime);
  }

  async cursor(account: string): Promise<string | undefined> {
    return (await first<{ cursor: string }>(this.db, `SELECT cursor FROM sync_cursor WHERE account = ?`, [account]))?.cursor;
  }

  async setCursor(account: string, cursor: string): Promise<void> {
    await this.db.run(`INSERT INTO sync_cursor (account, cursor) VALUES (?, ?) ON CONFLICT(account) DO UPDATE SET cursor = excluded.cursor`, [account, cursor]);
  }
}

/** Drivers return BLOBs differently: Uint8Array (node, sql.js), number[] (Tauri SQL plugin), or text. */
export function toBytes(value: unknown): Uint8Array {
  if (value instanceof Uint8Array) return value;
  if (Array.isArray(value)) return Uint8Array.from(value as number[]);
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  return new TextEncoder().encode(String(value));
}
