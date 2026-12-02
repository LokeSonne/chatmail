import { describe, expect, it } from 'vitest';
import { Store } from '../src/db/store.ts';
import { materialize } from '../src/events/materialize.ts';
import { processRaw, rebuildFromRaw } from '../src/pipeline.ts';
import { listConversations } from '../src/view.ts';
import { eml, ME, newContext, NodeSqliteDriver } from './helpers.ts';

// The user's Gmail is ME, with loke_sonne@hotmail.com as a Send-as alias.
const fromAlias = eml({
  id: 'a1@hotmail.com',
  from: 'loke sonne <loke_sonne@hotmail.com>',
  to: ['loke.sonne@outlook.com'],
  subject: 'Testing chat',
  date: 'Tue, 2 Dec 2025 11:31:00 +0000',
  body: 'This is a chat message',
});

describe('mail sent from an alias', () => {
  it('counts as sent by the user when Gmail labels it SENT, not as a Bcc', async () => {
    const ctx = await newContext();
    const r = await processRaw(fromAlias, ctx, { id: 'g1', labels: ['SENT'] });
    const m = (await ctx.store.message('g1'))!;
    expect(m).toMatchObject({ outgoing: true, bcc: false });
    expect(r.conversationKey).toBe('person:loke.sonne@outlook.com');
    const [chat] = await listConversations(ctx.store, materialize(await ctx.store.events()), ctx.self);
    expect(chat).toMatchObject({ title: 'loke.sonne@outlook.com', bcc: false, preview: 'You: This is a chat message', label: 'person' });
  });

  it('without the SENT label, looks like a Bcc from someone else (the bug)', async () => {
    const ctx = await newContext();
    await processRaw(fromAlias, ctx, { id: 'g1' });
    expect((await ctx.store.message('g1'))!).toMatchObject({ outgoing: false, bcc: true });
  });

  it('rebuilds chats from the raw cache once the alias is known, keeping decisions and edits', async () => {
    const ctx = await newContext();
    await processRaw(fromAlias, ctx, { id: 'g1' });
    await ctx.store.appendEvents([{ id: 'u1', deviceId: 'dev-a', ts: 1, kind: 'topic.rename', topicId: 'x', name: 'Mine' }], false);
    const eventsBefore = (await ctx.store.events()).length;

    const withAlias = { ...ctx, self: new Set([ME, 'loke_sonne@hotmail.com']) };
    expect(await rebuildFromRaw(withAlias)).toBe(1);
    expect((await ctx.store.message('g1'))!).toMatchObject({ outgoing: true, bcc: false });
    expect((await ctx.store.events()).length).toBe(eventsBefore);
    expect((await ctx.store.conversations()).map((c) => c.key)).toEqual(['person:loke.sonne@outlook.com']);
  });

  it('keeps the thread ID and labels with the raw mail', async () => {
    const ctx = await newContext();
    await processRaw(fromAlias, ctx, { id: 'g1', providerThreadId: 't9', labels: ['SENT', 'INBOX'] });
    expect(await ctx.store.rawMeta('g1')).toEqual({ threadId: 't9', labels: ['SENT', 'INBOX'] });
  });
});

describe('migration from schema 2', () => {
  it('adds the thread and label columns to the raw cache', async () => {
    const driver = new NodeSqliteDriver();
    await driver.exec(`
      CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      INSERT INTO meta VALUES ('schema_version', '2');
      CREATE TABLE raw_message (id TEXT PRIMARY KEY, mime_b64 TEXT NOT NULL, fetched_at INTEGER NOT NULL);
      INSERT INTO raw_message VALUES ('g1', '${Buffer.from(fromAlias).toString('base64')}', 1);
    `);
    const store = await Store.open(driver);
    expect(await store.rawMeta('g1')).toEqual({ labels: [] });
    expect(new TextDecoder().decode(await store.raw('g1'))).toBe(fromAlias);
  });
});
