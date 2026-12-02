import { describe, expect, it } from 'vitest';
import { base64url } from '../src/compose.ts';
import { Store } from '../src/db/store.ts';
import { materialize } from '../src/events/materialize.ts';
import type { UserEventBody } from '../src/events/types.ts';
import { GmailClient } from '../src/gmail/client.ts';
import { syncGmail } from '../src/gmail/sync.ts';
import type { FetchLike } from '../src/http.ts';
import { processRaw, rebuildFromRaw, type PipelineContext } from '../src/pipeline.ts';
import { RateLimiter } from '../src/ratelimit.ts';
import { listConversations } from '../src/view.ts';
import { eml, ME, newContext, NodeSqliteDriver } from './helpers.ts';

const at = (day: number, hh = 10) => `Mon, ${day} Dec 2025 ${String(hh).padStart(2, '0')}:00:00 +0000`;
const fromSofie = (id: string, day: number, extra: { inReplyTo?: string } = {}) =>
  eml({ id: `${id}@x`, from: 'Sofie Hansen <sofie@g.com>', subject: 'Dinner', date: at(day), body: `msg ${id}`, ...extra });

let seq = 0;
async function log(ctx: PipelineContext, body: UserEventBody, ts = 10_000 + ++seq) {
  await ctx.store.appendEvents([{ id: `u${seq}`, deviceId: 'dev-a', ts, ...body } as never], false);
}
async function chat(ctx: PipelineContext, now = Date.UTC(2025, 11, 5)) {
  return (await listConversations(ctx.store, materialize(await ctx.store.events()), ctx.self, now))[0]!;
}

describe('unread', () => {
  it('counts incoming messages Gmail marks UNREAD, and clears them when read', async () => {
    const ctx = await newContext();
    await processRaw(fromSofie('a', 1), ctx, { id: 'a', labels: ['INBOX', 'UNREAD'] });
    await processRaw(fromSofie('b', 2, { inReplyTo: 'a@x' }), ctx, { id: 'b', labels: ['INBOX', 'UNREAD'] });
    expect((await chat(ctx)).unread).toBe(2);
    await ctx.store.changeLabels('a', [], ['UNREAD']);
    await ctx.store.changeLabels('b', [], ['UNREAD']);
    expect((await chat(ctx)).unread).toBe(0);
    expect(await ctx.store.rawMeta('a')).toMatchObject({ labels: ['INBOX'] });
  });
});

describe('done', () => {
  it('stays done until something newer arrives', async () => {
    const ctx = await newContext();
    await processRaw(fromSofie('a', 1), ctx, { id: 'a', labels: ['INBOX'] });
    expect((await chat(ctx)).done).toBe(false);
    await log(ctx, { kind: 'conversation.done', conversationKey: 'person:sofie@g.com', upTo: Date.parse(at(1)) });
    expect((await chat(ctx)).done).toBe(true);
    await processRaw(fromSofie('b', 3, { inReplyTo: 'a@x' }), ctx, { id: 'b', labels: ['INBOX', 'UNREAD'] });
    expect((await chat(ctx)).done).toBe(false);
  });

  it('can be undone', async () => {
    const ctx = await newContext();
    await processRaw(fromSofie('a', 1), ctx, { id: 'a', labels: ['INBOX'] });
    await log(ctx, { kind: 'conversation.done', conversationKey: 'person:sofie@g.com', upTo: Date.parse(at(1)) });
    await log(ctx, { kind: 'conversation.done', conversationKey: 'person:sofie@g.com', upTo: null });
    expect((await chat(ctx)).done).toBe(false);
  });

  it('counts mail archived in Gmail as done, but not mail whose labels are unknown', async () => {
    const archived = await newContext();
    await processRaw(fromSofie('a', 1), archived, { id: 'a', labels: ['CATEGORY_PERSONAL'] });
    expect((await chat(archived)).done).toBe(true);

    const unknown = await newContext();
    await processRaw(fromSofie('a', 1), unknown, { id: 'a' });
    expect((await chat(unknown)).done).toBe(false);
  });

  it('does not count a chat the user only wrote in as done', async () => {
    const ctx = await newContext();
    await processRaw(eml({ id: 's@x', from: ME, to: ['sofie@g.com'], subject: 'Hi', date: at(1), body: 'Hi' }), ctx, { id: 's', labels: ['SENT'] });
    expect((await chat(ctx)).done).toBe(false);
  });
});

describe('snooze', () => {
  it('hides a chat until the snooze time passes', async () => {
    const ctx = await newContext();
    await processRaw(fromSofie('a', 1), ctx, { id: 'a', labels: ['INBOX'] });
    const until = Date.UTC(2025, 11, 6, 9);
    await log(ctx, { kind: 'conversation.snooze', conversationKey: 'person:sofie@g.com', until });
    expect((await chat(ctx, until - 1)).snoozed).toBe(true);
    expect((await chat(ctx, until + 1)).snoozed).toBe(false);
  });
});

describe('label changes from Gmail', () => {
  it('applies read and archive changes made elsewhere during incremental sync', async () => {
    const raw = fromSofie('a', 1);
    let historyLabels: string[] | undefined;
    const fetchImpl: FetchLike = async (url) => {
      const u = new URL(url);
      const json = (body: unknown) => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body), arrayBuffer: async () => new ArrayBuffer(0) });
      if (u.pathname.endsWith('/profile')) return json({ emailAddress: ME, historyId: '1' });
      if (u.pathname.endsWith('/messages')) return json({ messages: [{ id: 'g1', threadId: 't' }] });
      if (u.pathname.endsWith('/history')) {
        expect(u.searchParams.getAll('historyTypes')).toEqual(['messageAdded', 'labelAdded', 'labelRemoved']);
        return json({ historyId: '2', history: [{ labelsRemoved: [{ message: { id: 'g1', threadId: 't', labelIds: historyLabels }, labelIds: ['INBOX', 'UNREAD'] }] }] });
      }
      return json({ id: 'g1', threadId: 't', labelIds: ['INBOX', 'UNREAD'], historyId: '1', raw: base64url(new TextEncoder().encode(raw)) });
    };
    const gmail = new GmailClient(async () => 't', fetchImpl, new RateLimiter(1e9, 1e9), { sleep: async () => undefined });
    const ctx = await newContext();
    await syncGmail(gmail, ctx, { account: ME });
    expect(await chat(ctx)).toMatchObject({ unread: 1, done: false });

    historyLabels = ['CATEGORY_PERSONAL'];
    await syncGmail(gmail, ctx, { account: ME });
    expect(await chat(ctx)).toMatchObject({ unread: 0, done: true });
  });
});

describe('migration from schema 3', () => {
  it('recreates the message table and asks for a rebuild that restores read state from labels', async () => {
    const driver = new NodeSqliteDriver();
    const v3 = await Store.open(driver);
    const ctx = { store: v3, self: new Set([ME]), deviceId: 'd' };
    await processRaw(fromSofie('a', 1), ctx, { id: 'a', labels: ['INBOX', 'UNREAD'] });
    // Pretend the database is version 3, from before read state was kept.
    await driver.exec(`UPDATE meta SET value = '3' WHERE key = 'schema_version'`);

    const store = await Store.open(driver);
    expect(store.capabilities.rebuild).toBe(true);
    expect(await store.stats()).toMatchObject({ messages: 0, rawCached: 1 });
    await rebuildFromRaw({ ...ctx, store });
    const [c] = await listConversations(store, materialize(await store.events()), ctx.self);
    expect(c).toMatchObject({ unread: 1, done: false });
  });
});

describe('Gmail calls with empty responses', () => {
  it('accepts batchModify answering 204 No Content', async () => {
    const calls: { url: string; body: string }[] = [];
    const fetchImpl: FetchLike = async (url, init) => {
      calls.push({ url, body: String(init?.body) });
      return {
        ok: true,
        status: 204,
        json: async () => {
          throw new SyntaxError('The string did not match the expected pattern.');
        },
        text: async () => '',
        arrayBuffer: async () => new ArrayBuffer(0),
      };
    };
    const gmail = new GmailClient(async () => 't', fetchImpl, new RateLimiter(1e9, 1e9), { sleep: async () => undefined });
    await expect(gmail.batchModify(['a', 'b'], [], ['UNREAD'])).resolves.toBeUndefined();
    expect(calls[0]!.url).toMatch(/messages\/batchModify$/);
    expect(JSON.parse(calls[0]!.body)).toEqual({ ids: ['a', 'b'], addLabelIds: [], removeLabelIds: ['UNREAD'] });
  });
});

describe('aliases the provider does not list', () => {
  it('shows where a "Bcc" message went, and a self.alias event makes the address the user’s', async () => {
    const ctx = await newContext();
    const raw = eml({ id: 'j@x', from: 'Niels <niels@x.dk>', to: ['loke_sonne@hotmail.com'], subject: 'Julefrokost', date: at(1), body: 'Kommer du?' });
    const r = await processRaw(raw, ctx, { id: 'j', labels: ['INBOX'] });
    const { replyDefaults } = await import('../src/view.ts');
    let d = await replyDefaults(ctx.store, materialize(await ctx.store.events()), r.topicId, ctx.self);
    expect(d).toMatchObject({ bccWarning: true });
    expect(d.bccSentTo.map((a) => a.address)).toEqual(['loke_sonne@hotmail.com']);

    await log(ctx, { kind: 'self.alias', address: 'Loke_Sonne@hotmail.com', mine: true });
    const state = materialize(await ctx.store.events());
    expect([...state.aliases]).toEqual(['loke_sonne@hotmail.com']);
    const withAlias = { ...ctx, self: new Set([...ctx.self, ...state.aliases]) };
    await rebuildFromRaw(withAlias);
    // A rebuild gives topics new IDs; look the topic up again, as the app does.
    d = await replyDefaults(ctx.store, state, (await ctx.store.message('j'))!.topicId, withAlias.self);
    expect(d).toMatchObject({ bccWarning: false, bccSentTo: [] });
    expect(d.chips.map((c) => c.address.address)).toEqual(['niels@x.dk']);
  });

  it('learns addresses the user has sent from', async () => {
    const ctx = await newContext();
    await processRaw(eml({ id: 's@x', from: 'Loke <Loke_Sonne@hotmail.com>', to: ['a@b.c'], subject: 'Hi', date: at(1), body: 'Hi' }), ctx, { id: 's', labels: ['SENT'] });
    expect(await ctx.store.sentFromAddresses()).toEqual(['loke_sonne@hotmail.com']);
  });
});

describe('likely own address first', () => {
  it('puts an address that looks like the user’s ahead of the others', async () => {
    const { likelySelfFirst } = await import('../src/view.ts');
    const { addr } = await import('../src/address.ts');
    const list = [addr('manquizzer@gmail.com', 'Lasse'), addr('mortenlaurberg@gmail.com', 'Morten'), addr('loke_sonne@hotmail.com', 'Loke Sonne'), addr('mallaboy@hotmail.com')];
    expect(likelySelfFirst(list, new Set(['loke.sonne@outlook.com'])).map((a) => a.address)).toEqual([
      'loke_sonne@hotmail.com',
      'manquizzer@gmail.com',
      'mortenlaurberg@gmail.com',
      'mallaboy@hotmail.com',
    ]);
  });
});
