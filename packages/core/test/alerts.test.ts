import { describe, expect, it } from 'vitest';
import { mailAlerts } from '../src/alerts.ts';
import { materialize } from '../src/events/materialize.ts';
import type { UserEventBody } from '../src/events/types.ts';
import { processRaw, type PipelineContext } from '../src/pipeline.ts';
import { eml, ME, newContext } from './helpers.ts';

const NOW = Date.UTC(2025, 11, 5, 12);
const at = (minutesAgo: number) => new Date(NOW - minutesAgo * 60_000).toUTCString();
const UNREAD = ['INBOX', 'UNREAD'];

async function add(ctx: PipelineContext, id: string, from: string, body: string, opts: { labels?: string[]; minutesAgo?: number; to?: string[]; headers?: Record<string, string> } = {}) {
  await processRaw(eml({ id: `${id}@x`, from, subject: 'Hello', date: at(opts.minutesAgo ?? 1), body, ...(opts.to ? { to: opts.to } : {}), ...(opts.headers ? { headers: opts.headers } : {}) }), ctx, {
    id,
    labels: opts.labels ?? UNREAD,
  });
  return id;
}

async function alerts(ctx: PipelineContext, ids: string[], maxAlerts?: number) {
  return mailAlerts(ctx.store, materialize(await ctx.store.events()), ctx.self, ids, { now: NOW, ...(maxAlerts ? { maxAlerts } : {}) });
}

let seq = 0;
async function log(ctx: PipelineContext, body: UserEventBody) {
  await ctx.store.appendEvents([{ id: `u${++seq}`, deviceId: 'dev-a', ts: 10_000 + seq, ...body } as never], false);
}

describe('new mail alerts', () => {
  it('announces unread mail from a person with the trimmed first line', async () => {
    const ctx = await newContext();
    const id = await add(ctx, 'a', 'Sofie Hansen <sofie@g.com>', 'Are you free Friday?\n\nSent from my iPhone');
    expect(await alerts(ctx, [id])).toEqual([{ conversationKey: 'person:sofie@g.com', title: 'Sofie Hansen', body: 'Are you free Friday?' }]);
  });

  it('stays quiet for read, archived, sent, old and feed mail', async () => {
    const ctx = await newContext();
    const ids = [
      await add(ctx, 'read', 'Sofie <sofie@g.com>', 'read elsewhere', { labels: ['INBOX'] }),
      await add(ctx, 'archived', 'Sofie <sofie@g.com>', 'archived elsewhere', { labels: ['UNREAD'] }),
      await add(ctx, 'mine', `Me <${ME}>`, 'from me', { labels: ['SENT'], to: ['sofie@g.com'] }),
      await add(ctx, 'old', 'Sofie <sofie@g.com>', 'from last week', { minutesAgo: 7 * 24 * 60 }),
      await add(ctx, 'news', 'Brew <crew@news.example.com>', 'Good morning', { headers: { 'List-Unsubscribe': '<mailto:u@x>', Precedence: 'bulk' } }),
    ];
    expect(await alerts(ctx, ids)).toEqual([]);
  });

  it('follows Move to Chats and snooze', async () => {
    const ctx = await newContext();
    const news = await add(ctx, 'news', 'Brew <crew@news.example.com>', 'Good morning', { headers: { 'List-Unsubscribe': '<mailto:u@x>', Precedence: 'bulk' } });
    await log(ctx, { kind: 'feed.override', sender: 'crew@news.example.com', label: 'person' });
    expect(await alerts(ctx, [news])).toHaveLength(1);

    const sofie = await add(ctx, 'a', 'Sofie <sofie@g.com>', 'hi');
    await log(ctx, { kind: 'conversation.snooze', conversationKey: 'person:sofie@g.com', until: NOW + 3_600_000 });
    expect(await alerts(ctx, [sofie])).toEqual([]);
  });

  it('groups messages per chat and names the sender in groups', async () => {
    const ctx = await newContext();
    const group = [ME, 'jonas@n.io', 'anna@n.io'];
    const ids = [
      await add(ctx, 'a', 'Sofie <sofie@g.com>', 'first', { minutesAgo: 3 }),
      await add(ctx, 'b', 'Sofie <sofie@g.com>', 'second', { minutesAgo: 2 }),
      await add(ctx, 'g', 'Jonas Berg <jonas@n.io>', 'Comments by Thursday?', { to: group }),
    ];
    const result = await alerts(ctx, ids);
    expect(result.map((a) => a.body)).toEqual(['Jonas: Comments by Thursday?', '2 new messages. second']);
  });

  it('sums up many chats in one notification', async () => {
    const ctx = await newContext();
    const ids = [await add(ctx, 'a', 'Ann <ann@x.dk>', '1'), await add(ctx, 'b', 'Bo <bo@x.dk>', '2'), await add(ctx, 'c', 'Cy <cy@x.dk>', '3')];
    expect(await alerts(ctx, ids, 2)).toEqual([{ title: '3 new messages in 3 chats', body: expect.stringContaining('Ann') }]);
  });
});
