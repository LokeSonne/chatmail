import { describe, expect, it } from 'vitest';
import { base64url } from '../src/compose.ts';
import { materialize } from '../src/events/materialize.ts';
import { GmailClient } from '../src/gmail/client.ts';
import { loadOlderGmail, syncGmail } from '../src/gmail/sync.ts';
import { backfillState } from '../src/sync.ts';
import type { FetchLike } from '../src/http.ts';
import { RateLimiter } from '../src/ratelimit.ts';
import { buildTimeline } from '../src/view.ts';
import { eml, ME, newContext } from './helpers.ts';

const DAY = 86_400_000;
const NOW = Date.UTC(2025, 11, 1, 12);

interface FakeMsg {
  id: string;
  daysAgo: number;
  raw: string;
  threadId: string;
}

/** A Gmail that honours `before:` / `after:` (epoch seconds), lists newest first, and pages. */
function fakeGmail(msgs: FakeMsg[], calls: string[]): GmailClient {
  const time = (m: FakeMsg) => NOW - m.daysAgo * DAY;
  const fetchImpl: FetchLike = async (url) => {
    const u = new URL(url);
    const json = (body: unknown) => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body), arrayBuffer: async () => new ArrayBuffer(0) });
    if (u.pathname.endsWith('/profile')) return json({ emailAddress: ME, historyId: '1' });
    if (u.pathname.endsWith('/messages')) {
      const q = u.searchParams.get('q') ?? '';
      calls.push(q);
      const before = Number(q.match(/before:(\d+)/)?.[1] ?? Infinity) * 1000;
      const after = Number(q.match(/after:(\d+)/)?.[1] ?? -Infinity) * 1000;
      const max = Number(u.searchParams.get('maxResults') ?? 100);
      const start = Number(u.searchParams.get('pageToken') ?? 0);
      const hits = msgs.filter((m) => time(m) < before && time(m) > after).sort((a, b) => time(b) - time(a));
      const page = hits.slice(start, start + max);
      return json({ messages: page.map((m) => ({ id: m.id, threadId: m.threadId })), ...(start + max < hits.length ? { nextPageToken: String(start + max) } : {}) });
    }
    const id = u.pathname.split('/').pop()!;
    const m = msgs.find((x) => x.id === id)!;
    return json({ id, threadId: m.threadId, labelIds: ['INBOX'], historyId: '1', raw: base64url(new TextEncoder().encode(m.raw)) });
  };
  return new GmailClient(async () => 't', fetchImpl, new RateLimiter(1e9, 1e9), { sleep: async () => undefined });
}

const mail = (id: string, daysAgo: number, subject: string, extra: { inReplyTo?: string } = {}): FakeMsg => ({
  id,
  daysAgo,
  threadId: subject.replace(/^Re: /, ''),
  raw: eml({ id: `${id}@x`, from: 'Sofie Hansen <sofie@g.com>', subject, date: new Date(NOW - daysAgo * DAY).toUTCString(), body: `${subject} body`, ...extra }),
});

describe('loading older mail', () => {
  it('fetches 90 days at a time, threads old mail with newer replies, skips empty gaps, and knows when it is done', async () => {
    const msgs = [
      mail('recent', 10, 'Re: Lisbon trip', { inReplyTo: 'orig@x' }),
      mail('orig', 100, 'Lisbon trip'),
      mail('ancient', 400, 'Old news'),
    ];
    const calls: string[] = [];
    const gmail = fakeGmail(msgs, calls);
    const ctx = await newContext('dev-a', { now: () => NOW });

    await syncGmail(gmail, ctx, { account: ME });
    expect((await ctx.store.stats()).messages).toBe(1);
    expect(await backfillState(ctx, ME)).toEqual({ before: NOW - 90 * DAY, hasOlder: true });

    // Days 90–180: the original of the reply we already have.
    const r1 = await loadOlderGmail(gmail, ctx, { account: ME });
    expect(r1).toEqual({ fetched: 1, before: NOW - 180 * DAY, hasOlder: true });
    const state = materialize(await ctx.store.events());
    const timeline = await buildTimeline(ctx.store, state, 'person:sofie@g.com', ctx.self);
    expect(timeline.map((i) => (i.type === 'message' ? i.text : i.type === 'topic' ? `# ${i.name}` : i.text))).toEqual(['# Lisbon trip', 'Lisbon trip body', 'Re: Lisbon trip body']);
    expect(timeline.filter((i) => i.type === 'event')).toEqual([]);

    // Days 180–270 are empty: jump to the next mail before them (day 400), then nothing is older.
    const r2 = await loadOlderGmail(gmail, ctx, { account: ME });
    expect(r2).toMatchObject({ fetched: 1, hasOlder: false });
    expect(r2.before).toBe(NOW - 400 * DAY);
    expect((await ctx.store.stats()).messages).toBe(3);
    expect(await backfillState(ctx, ME)).toMatchObject({ hasOlder: false });
  });

  it('continues from the oldest fetched message when a window holds more than the cap', async () => {
    const msgs = Array.from({ length: 5 }, (_, i) => mail(`m${i}`, 100 + i * 10, `Topic ${i}`));
    const gmail = fakeGmail(msgs, []);
    const ctx = await newContext('dev-a', { now: () => NOW });
    await syncGmail(gmail, ctx, { account: ME });

    const r1 = await loadOlderGmail(gmail, ctx, { account: ME, max: 2 });
    expect(r1).toMatchObject({ fetched: 2, before: NOW - 110 * DAY, hasOlder: true });
    const r2 = await loadOlderGmail(gmail, ctx, { account: ME, max: 2 });
    expect(r2).toMatchObject({ fetched: 2, before: NOW - 130 * DAY, hasOlder: true });
    const r3 = await loadOlderGmail(gmail, ctx, { account: ME, max: 2 });
    expect(r3).toMatchObject({ fetched: 1, hasOlder: false });
    expect((await ctx.store.stats()).messages).toBe(5);
  });

  it('falls back to the oldest stored message on installs that never recorded where to continue', async () => {
    const ctx = await newContext('dev-a', { now: () => NOW });
    expect(await backfillState(ctx, ME)).toBeUndefined();
  });
});
