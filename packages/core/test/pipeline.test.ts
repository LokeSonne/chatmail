import { describe, expect, it } from 'vitest';
import { materialize } from '../src/events/materialize.ts';
import type { UserEvent } from '../src/events/types.ts';
import type { FeedModel } from '../src/models.ts';
import { ingestRemoteEvents, processRaw } from '../src/pipeline.ts';
import { buildTimeline, listConversations, replyDefaults } from '../src/view.ts';
import { eml, ME, newContext, SELF } from './helpers.ts';

const d = (day: number, hh = 10) => `Tue, ${day} Dec 2025 ${String(hh).padStart(2, '0')}:00:00 +0000`;
const MARA = 'Mara Lindqvist <mara@a.dk>';
const ERIK = 'Erik Holm <erik@a.dk>';

async function maraScenario() {
  const ctx = await newContext();
  await processRaw(eml({ id: 'm1@a.dk', from: MARA, to: [ME], cc: ['erik@a.dk'], subject: 'Lease start', date: d(1), body: 'Keys on 1 February?' }), ctx);
  await processRaw(eml({ id: 'm2@a.dk', from: MARA, to: [ME], cc: ['erik@a.dk'], subject: 'Re: Lease start date', date: d(1, 11), inReplyTo: 'm1@a.dk', references: ['m1@a.dk'], body: 'Confirmed.' }), ctx);
  await processRaw(eml({ id: 'm3@a.dk', from: MARA, to: [ME], cc: ['erik@a.dk'], subject: 'Revised floor plan — 4th floor', date: d(2), body: 'Here is rev 3.' }), ctx);
  await processRaw(
    eml({
      id: 'm4@a.dk',
      from: ERIK,
      to: [ME],
      cc: ['mara@a.dk'],
      subject: 'Kitchen — glass or open?',
      date: d(2, 11),
      inReplyTo: 'm3@a.dk',
      references: ['m3@a.dk'],
      body: 'Glass or open?\n\nOn Tue, 2 Dec 2025 at 10:00, Mara <mara@a.dk> wrote:\n> Here is rev 3.',
    }),
    ctx,
  );
  return ctx;
}

describe('pipeline', () => {
  it('builds one chat with topics, a rename line and a linked new topic', async () => {
    const ctx = await maraScenario();
    const state = materialize(await ctx.store.events());
    const list = await listConversations(ctx.store, state, SELF);
    expect(list.map((c) => c.key)).toEqual(['person:mara@a.dk']);
    expect(list[0]).toMatchObject({ title: 'Mara Lindqvist', currentTopic: 'Kitchen — glass or open?', label: 'person' });

    const timeline = await buildTimeline(ctx.store, state, 'person:mara@a.dk', SELF);
    const summary = timeline.map((i) => (i.type === 'topic' ? `# ${i.name}${i.parent ? ` (from ${i.parent.name})` : ''}` : i.type === 'event' ? `~ ${i.text}` : `${i.from.address}: ${i.text}`));
    expect(summary).toEqual([
      '# Lease start date',
      'mara@a.dk: Keys on 1 February?',
      '~ Mara renamed “Lease start” to “Lease start date”',
      'mara@a.dk: Confirmed.',
      '# Revised floor plan — 4th floor',
      'mara@a.dk: Here is rev 3.',
      '# Kitchen — glass or open? (from Revised floor plan — 4th floor)',
      'erik@a.dk: Glass or open?',
    ]);
  });

  it('logs a feed and a trim decision per incoming message and skips duplicates', async () => {
    const ctx = await newContext();
    const raw = eml({ id: 'x@a', from: MARA, subject: 'Hi', date: d(1), body: 'Hi' });
    const first = await processRaw(raw, ctx);
    expect(first.decisions.map((e) => e.step)).toEqual(['feed', 'trim']);
    expect((await processRaw(raw, ctx)).skipped).toBe('duplicate');
    expect((await ctx.store.events()).length).toBe(2);
  });

  it('puts a group thread in a group chat and shows who was added', async () => {
    const ctx = await newContext();
    await processRaw(eml({ id: 'q1@n', from: 'Jonas Berg <jonas@n.io>', to: [ME, 'anna@n.io'], subject: 'Hiring plan draft', date: d(1), body: 'Draft attached.' }), ctx);
    await processRaw(
      eml({ id: 'q2@n', from: 'Jonas Berg <jonas@n.io>', to: [ME, 'anna@n.io'], cc: ['Priya Nair <priya@n.io>'], subject: 'Re: Hiring plan draft', date: d(1, 11), inReplyTo: 'q1@n', body: 'Adding Priya.' }),
      ctx,
    );
    const state = materialize(await ctx.store.events());
    const timeline = await buildTimeline(ctx.store, state, 'group:anna@n.io,jonas@n.io', SELF);
    expect(timeline.filter((i) => i.type === 'event').map((i) => (i as { text: string }).text)).toEqual(['Jonas added Priya Nair']);
  });

  it('routes newsletters to Feeds, and a user override moves the sender back', async () => {
    const ctx = await newContext();
    await processRaw(eml({ id: 'n1@b', from: 'Brew <news@brew.com>', subject: 'Today', date: d(1), body: 'News', headers: { 'List-Unsubscribe': '<mailto:u@brew.com>' } }), ctx);
    let list = await listConversations(ctx.store, materialize(await ctx.store.events()), SELF);
    expect(list[0]!.label).toBe('feed');
    expect(list[0]!.placement).toEqual({ byUser: false, signals: ['has an unsubscribe link (List-Unsubscribe)', 'sent from a no-reply or notification address'] });
    expect(list[0]!.senders).toEqual(['news@brew.com']);
    const override: UserEvent = { id: 'u1', deviceId: 'dev-a', ts: 5_000, kind: 'feed.override', sender: 'news@brew.com', label: 'person' };
    await ctx.store.appendEvents([override], false);
    list = await listConversations(ctx.store, materialize(await ctx.store.events()), SELF);
    expect(list[0]!.label).toBe('person');
    expect(list[0]!.placement.byUser).toBe(true);
  });

  it('asks the feed model only when the heuristics are unsure', async () => {
    const calls: string[] = [];
    const model: FeedModel = { version: 'feed-test-1', predict: async (f) => (calls.push(f.fromAddress), { label: 'feed', confidence: 0.93 }) };
    const ctx = await newContext('dev-a', { feedModel: model });
    await processRaw(eml({ id: 'a@s', from: 'info@smallshop.dk', subject: 'Order', date: d(1), body: 'Shipped' }), ctx);
    await processRaw(eml({ id: 'b@s', from: 'sofie@g.com', subject: 'Dinner', date: d(1), body: 'Friday?' }), ctx);
    expect(calls).toEqual(['info@smallshop.dk']);
    const decision = (await ctx.store.decisionsFor('a@s', 'feed'))[0]!;
    expect(decision).toMatchObject({ modelVersion: 'feed-test-1', result: { label: 'feed' } });
  });
});

describe('decisions across devices', () => {
  const newsletter = eml({ id: 'n@b', from: 'info@smallshop.dk', subject: 'Order', date: d(1), body: 'Shipped\n\nBest,\nShop\n+45 12 34 56 78' });

  it('reuses a synced decision instead of deciding again', async () => {
    const a = await newContext('dev-a');
    const resultA = await processRaw(newsletter, a);
    const b = await newContext('dev-b');
    await ingestRemoteEvents(b.store, resultA.decisions);
    const resultB = await processRaw(newsletter, b);
    expect(resultB.decisions).toEqual([]);
    expect((await b.store.message('n@b'))!.provisional).toBe(false);
  });

  it('settles on the earliest decision when two devices decided before syncing', async () => {
    const feedSaysFeed: FeedModel = { version: 'm1', predict: async () => ({ label: 'feed', confidence: 0.9 }) };
    const feedSaysPerson: FeedModel = { version: 'm1', predict: async () => ({ label: 'person', confidence: 0.9 }) };
    const a = await newContext('dev-a', { feedModel: feedSaysFeed, now: () => 100 });
    const b = await newContext('dev-b', { feedModel: feedSaysPerson, now: () => 200 });
    const ra = await processRaw(newsletter, a);
    const rb = await processRaw(newsletter, b);

    const changedOnB = await ingestRemoteEvents(b.store, ra.decisions);
    await ingestRemoteEvents(a.store, rb.decisions);
    expect(changedOnB).toContain('n@b');
    expect((await a.store.message('n@b'))!.feedLabel).toBe('feed');
    expect((await b.store.message('n@b'))!.feedLabel).toBe('feed');
  });

  it('lets a newer rules version replace an older decision', async () => {
    const a = await newContext('dev-a');
    const ra = await processRaw(newsletter, a);
    const old = ra.decisions.find((e) => e.step === 'feed')!;
    const newer = { ...old, id: 'newer', ts: old.ts + 1_000_000, rulesVersion: old.rulesVersion + 1, result: { label: 'person' as const, confidence: 0.99 } };
    await ingestRemoteEvents(a.store, [newer]);
    expect((await a.store.message('n@b'))!.feedLabel).toBe('person');
  });
});

describe('reply defaults', () => {
  it('puts the last sender on To and everyone else on Cc, honouring moves', async () => {
    const ctx = await maraScenario();
    const kitchen = (await ctx.store.message('m4@a.dk'))!.topicId;
    let state = materialize(await ctx.store.events());
    let r = await replyDefaults(ctx.store, state, kitchen, SELF);
    expect(r.chips.map((c) => `${c.role}:${c.address.address}`)).toEqual(['to:erik@a.dk', 'cc:mara@a.dk']);

    await ctx.store.appendEvents([{ id: 'r1', deviceId: 'dev-a', ts: 9e9, kind: 'recipient.role', topicId: kitchen, address: 'mara@a.dk', role: 'to' }], false);
    state = materialize(await ctx.store.events());
    r = await replyDefaults(ctx.store, state, kitchen, SELF);
    expect(r.chips.map((c) => `${c.role}:${c.address.address}`)).toEqual(['to:erik@a.dk', 'to:mara@a.dk']);
  });

  it('replies only to the sender when the user was Bcc’d, until they choose reply all', async () => {
    const ctx = await newContext();
    const res = await processRaw(eml({ id: 'h1@n', from: 'Henrik Dahl <henrik@n.io>', to: ['board@n.io'], subject: 'Board update', date: d(1), body: 'Deck attached.' }), ctx);
    let r = await replyDefaults(ctx.store, materialize(await ctx.store.events()), res.topicId, SELF);
    expect(r).toMatchObject({ bccWarning: true });
    expect(r.chips.map((c) => c.address.address)).toEqual(['henrik@n.io']);

    await ctx.store.appendEvents([{ id: 'b1', deviceId: 'dev-a', ts: 9e9, kind: 'bcc.replyAll', topicId: res.topicId, enabled: true }], false);
    r = await replyDefaults(ctx.store, materialize(await ctx.store.events()), res.topicId, SELF);
    expect(r.bccWarning).toBe(false);
    expect(r.chips.map((c) => `${c.role}:${c.address.address}`)).toEqual(['to:henrik@n.io', 'cc:board@n.io']);
  });
});

describe('search', () => {
  it('finds cached mail by words in the body', async () => {
    const ctx = await maraScenario();
    expect((await ctx.store.search('kitchen')).map((m) => m.id)).toEqual(['m4@a.dk']);
  });

  it('falls back to LIKE when the SQLite build has no FTS5', async () => {
    const ctx = await maraScenario();
    const plain = new (ctx.store.constructor as typeof import('../src/db/store.ts').Store)(ctx.store.db, { fts: false });
    expect((await plain.search('Kitchen')).map((m) => m.id)).toEqual(['m4@a.dk']);
  });
});
