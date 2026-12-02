import { describe, expect, it } from 'vitest';
import type { SqlDriver, SqlValue } from '../src/db/driver.ts';
import { SCHEMA_VERSION } from '../src/db/schema.ts';
import { Store } from '../src/db/store.ts';
import { materialize } from '../src/events/materialize.ts';
import { processRaw } from '../src/pipeline.ts';
import { listConversations } from '../src/view.ts';
import { eml, ME, NodeSqliteDriver, SELF } from './helpers.ts';

/** Behaves like tauri-plugin-sql: byte arrays are bound as JSON text, so binary data never round-trips. */
class TauriLikeDriver implements SqlDriver {
  constructor(readonly inner = new NodeSqliteDriver()) {}
  private bind(params: SqlValue[] = []) {
    return params.map((p) => (p instanceof Uint8Array ? JSON.stringify(Array.from(p)) : p));
  }
  exec(sql: string) {
    return this.inner.exec(sql);
  }
  run(sql: string, params?: SqlValue[]) {
    return this.inner.run(sql, this.bind(params));
  }
  all<T>(sql: string, params?: SqlValue[]) {
    return this.inner.all<T>(sql, this.bind(params));
  }
}

const mail = eml({ id: 'a@x', from: 'Sofie Hansen <sofie@g.com>', subject: 'Dinner on Friday?', date: 'Mon, 1 Dec 2025 18:00:00 +0000', body: 'Æble? Friday at 19:00.' });

describe('raw mail storage', () => {
  it('round-trips raw MIME through a driver that cannot store bytes', async () => {
    const store = await Store.open(new TauriLikeDriver());
    const bytes = new TextEncoder().encode(mail);
    await store.putRaw('g1', bytes, 1);
    expect(await store.raw('g1')).toEqual(bytes);

    const ctx = { store, self: SELF, deviceId: 'd' };
    await processRaw((await store.raw('g1'))!, ctx, { id: 'g1' });
    const [chat] = await listConversations(store, materialize(await store.events()), SELF);
    expect(await store.stats()).toMatchObject({ messages: 1, sent: 0, fromPeople: 1, feeds: 0, rawCached: 1 });
    expect(chat).toMatchObject({ title: 'Sofie Hansen', currentTopic: 'Dinner on Friday?', preview: 'Æble? Friday at 19:00.' });
  });

  it('refuses to store a message with no headers instead of showing an empty one', async () => {
    const store = await Store.open(new NodeSqliteDriver());
    await expect(processRaw('[70,114,111,109]', { store, self: SELF, deviceId: 'd' }, { id: 'g1' })).rejects.toThrow(/Could not read message g1/);
    expect(await store.conversations()).toEqual([]);
  });
});

describe('migration from schema 1', () => {
  it('drops damaged mail, its decisions and the sync cursor, but keeps user edits', async () => {
    const driver = new NodeSqliteDriver();
    // A version-1 database as the first desktop build left it.
    await driver.exec(`
      CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      INSERT INTO meta VALUES ('schema_version', '1');
      CREATE TABLE raw_message (id TEXT PRIMARY KEY, mime BLOB NOT NULL, fetched_at INTEGER NOT NULL);
      INSERT INTO raw_message VALUES ('g1', '[70,114]', 1);
      CREATE TABLE sync_cursor (account TEXT PRIMARY KEY, cursor TEXT NOT NULL);
      INSERT INTO sync_cursor VALUES ('${ME}', '123');
      CREATE TABLE conversation (key TEXT PRIMARY KEY, kind TEXT NOT NULL, members_json TEXT NOT NULL, feed_label TEXT NOT NULL DEFAULT 'person', last_message_at INTEGER NOT NULL);
      INSERT INTO conversation VALUES ('person:unknown@invalid', 'person', '[]', 'person', 0);
      CREATE TABLE event (id TEXT PRIMARY KEY, device_id TEXT NOT NULL, ts INTEGER NOT NULL, kind TEXT NOT NULL, body_json TEXT NOT NULL, synced INTEGER NOT NULL DEFAULT 0);
      INSERT INTO event VALUES ('d1', 'dev', 1, 'decision', '{"step":"feed","messageId":"g1"}', 0);
      INSERT INTO event VALUES ('u1', 'dev', 2, 'topic.rename', '{"topicId":"t","name":"Mine"}', 0);
    `);
    const store = await Store.open(driver);
    expect(await store.conversations()).toEqual([]);
    expect(await store.raw('g1')).toBeUndefined();
    expect(await store.cursor(ME)).toBeUndefined();
    expect((await store.events()).map((e) => e.id)).toEqual(['u1']);
    expect(await driver.all(`SELECT value FROM meta WHERE key = 'schema_version'`)).toEqual([{ value: String(SCHEMA_VERSION) }]);

    // And the cache works afterwards.
    await store.putRaw('g2', new TextEncoder().encode(mail), 1);
    expect(new TextDecoder().decode(await store.raw('g2'))).toBe(mail);
  });

  it('leaves a current database alone', async () => {
    const driver = new NodeSqliteDriver();
    const store = await Store.open(driver);
    await store.setCursor(ME, '5');
    const again = await Store.open(driver);
    expect(await again.cursor(ME)).toBe('5');
  });
});
