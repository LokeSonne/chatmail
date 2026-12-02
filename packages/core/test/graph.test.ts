import { describe, expect, it } from 'vitest';
import { addr } from '../src/address.ts';
import { buildMime } from '../src/compose.ts';
import { materialize } from '../src/events/materialize.ts';
import type { FetchLike } from '../src/http.ts';
import { GraphProvider } from '../src/microsoft/graph.ts';
import { processRaw } from '../src/pipeline.ts';
import { RateLimiter } from '../src/ratelimit.ts';
import { backfillState, loadOlder, syncMail } from '../src/sync.ts';
import { listConversations } from '../src/view.ts';
import { eml, newContext } from './helpers.ts';

const ME = 'me@outlook.com';
const DAY = 86_400_000;
const NOW = Date.UTC(2025, 11, 1, 12);
const FOLDERS = { inbox: 'F-in', sentitems: 'F-sent', archive: 'F-arch', junkemail: 'F-junk', deleteditems: 'F-del', drafts: 'F-drafts' } as const;

interface Msg {
  id: string;
  folder: keyof typeof FOLDERS;
  isRead: boolean;
  received: number;
  modified: number;
  conversationId: string;
  raw: string;
}

/** A small Microsoft Graph: folders, $filter on dates, $orderby, $top paging, $value, move, PATCH, sendMail. */
class FakeGraph {
  msgs: Msg[] = [];
  clock = NOW;
  sent: string[] = [];
  private seq = 0;

  add(m: Omit<Msg, 'modified'> & { modified?: number }) {
    this.msgs.push({ ...m, modified: m.modified ?? m.received });
  }

  touch(id: string, change: Partial<Msg>) {
    const m = this.msgs.find((x) => x.id === id)!;
    Object.assign(m, change, { modified: (this.clock += 1000) });
  }

  fetch: FetchLike = async (url, init) => {
    if (init?.headers?.['Prefer'] !== 'IdType="ImmutableId"') throw new Error(`missing ImmutableId header on ${url}`);
    const u = new URL(url);
    const path = decodeURIComponent(u.pathname.replace('/v1.0', ''));
    const ok = (body: unknown, status = 200) => ({
      ok: true,
      status,
      json: async () => body,
      text: async () => (body === undefined ? '' : JSON.stringify(body)),
      arrayBuffer: async () => new ArrayBuffer(0),
    });
    const shape = (m: Msg) => ({
      id: m.id,
      conversationId: m.conversationId,
      parentFolderId: FOLDERS[m.folder],
      isRead: m.isRead,
      receivedDateTime: new Date(m.received).toISOString(),
      lastModifiedDateTime: new Date(m.modified).toISOString(),
    });

    if (path === '/me') return ok({ mail: ME, userPrincipalName: ME });
    const folder = path.match(/^\/me\/mailFolders\/(\w+)$/);
    if (folder) return ok({ id: FOLDERS[folder[1] as keyof typeof FOLDERS] });
    if (path === '/me/sendMail' && init?.method === 'POST') {
      const mime = atob(String(init.body));
      this.sent.push(mime);
      const id = `sent-${++this.seq}`;
      this.add({ id, folder: 'sentitems', isRead: true, received: (this.clock += 1000), conversationId: 'c-sent', raw: mime });
      return ok(undefined, 202);
    }
    const move = path.match(/^\/me\/messages\/([^/]+)\/move$/);
    if (move) {
      const dest = JSON.parse(String(init!.body)).destinationId as keyof typeof FOLDERS;
      this.touch(move[1]!, { folder: dest });
      return ok(shape(this.msgs.find((m) => m.id === move[1])!));
    }
    const value = path.match(/^\/me\/messages\/([^/]+)\/\$value$/);
    if (value) {
      const m = this.msgs.find((x) => x.id === value[1])!;
      return { ...ok(undefined), arrayBuffer: async () => new TextEncoder().encode(m.raw).buffer as ArrayBuffer };
    }
    const one = path.match(/^\/me\/messages\/([^/]+)$/);
    if (one) {
      if (init?.method === 'PATCH') this.touch(one[1]!, JSON.parse(String(init.body)));
      return ok(shape(this.msgs.find((m) => m.id === one[1])!));
    }
    if (path === '/me/messages') {
      const filter = u.searchParams.get('$filter') ?? '';
      const top = Number(u.searchParams.get('$top'));
      const skip = Number(u.searchParams.get('$skip') ?? 0);
      const ge = filter.match(/receivedDateTime ge (\S+)/)?.[1];
      const lt = filter.match(/receivedDateTime lt (\S+)/)?.[1];
      const mod = filter.match(/lastModifiedDateTime ge (\S+)/)?.[1];
      let hits = this.msgs.filter(
        (m) => (!ge || m.received >= Date.parse(ge)) && (!lt || m.received < Date.parse(lt)) && (!mod || m.modified >= Date.parse(mod)),
      );
      hits = mod ? hits.sort((a, b) => a.modified - b.modified) : hits.sort((a, b) => b.received - a.received);
      const page = hits.slice(skip, skip + top);
      const next = skip + top < hits.length ? (() => { const n = new URL(url); n.searchParams.set('$skip', String(skip + top)); return n.toString(); })() : undefined;
      return ok({ value: page.map(shape), ...(next ? { '@odata.nextLink': next } : {}) });
    }
    throw new Error(`unexpected ${init?.method ?? 'GET'} ${path}`);
  };
}

const mail = (id: string, from: string, subject: string, received: number, extra: { to?: string[]; inReplyTo?: string } = {}) =>
  eml({ id: `${id}@x`, from, to: extra.to ?? [ME], subject, date: new Date(received).toUTCString(), body: `${subject} body`, ...(extra.inReplyTo ? { inReplyTo: extra.inReplyTo } : {}) });

function setup() {
  const graph = new FakeGraph();
  const provider = new GraphProvider(async () => 't', graph.fetch, new RateLimiter(1e9, 1e9), { sleep: async () => undefined }, () => graph.clock);
  return { graph, provider };
}

async function chats(ctx: Awaited<ReturnType<typeof newContext>>) {
  return listConversations(ctx.store, materialize(await ctx.store.events()), ctx.self, NOW + 10 * DAY);
}

describe('Microsoft Graph', () => {
  it('syncs the inbox and sent mail, skips junk, and maps folders and read state to labels', async () => {
    const { graph, provider } = setup();
    graph.add({ id: 'm1', folder: 'inbox', isRead: false, received: NOW - DAY, conversationId: 'c1', raw: mail('m1', 'Mara <mara@a.dk>', 'Floor plan', NOW - DAY) });
    graph.add({ id: 'm2', folder: 'sentitems', isRead: true, received: NOW - DAY / 2, conversationId: 'c1', raw: mail('m2', `Me <${ME}>`, 'Re: Floor plan', NOW - DAY / 2, { to: ['mara@a.dk'], inReplyTo: 'm1@x' }) });
    graph.add({ id: 'spam', folder: 'junkemail', isRead: false, received: NOW - 2 * DAY, conversationId: 'c9', raw: mail('spam', 'x@spam.biz', 'Win', NOW - 2 * DAY) });
    const ctx = await newContext('dev-a', { self: new Set([ME]), now: () => graph.clock });

    expect(await provider.address()).toBe(ME);
    await syncMail(provider, ctx, { account: ME });
    const list = await chats(ctx);
    expect(list.map((c) => c.key)).toEqual(['person:mara@a.dk']);
    expect(list[0]).toMatchObject({ unread: 1, done: false, preview: 'You: Re: Floor plan body' });
    expect(await ctx.store.rawMeta('m1')).toMatchObject({ threadId: 'c1', labels: ['FOLDER:inbox', 'INBOX', 'UNREAD'] });
    expect((await ctx.store.message('m2'))!.outgoing).toBe(true);
    expect(await ctx.store.hasMessage('spam')).toBe(false);
  });

  it('archives for Done, reads changes made in Outlook, and picks up new mail', async () => {
    const { graph, provider } = setup();
    graph.add({ id: 'm1', folder: 'inbox', isRead: false, received: NOW - DAY, conversationId: 'c1', raw: mail('m1', 'Mara <mara@a.dk>', 'Floor plan', NOW - DAY) });
    const ctx = await newContext('dev-a', { self: new Set([ME]), now: () => graph.clock });
    await syncMail(provider, ctx, { account: ME });

    // Read in Outlook on the phone.
    graph.touch('m1', { isRead: true });
    await syncMail(provider, ctx, { account: ME });
    expect((await chats(ctx))[0]).toMatchObject({ unread: 0, done: false });

    // Done in the app: moved to Archive in Outlook, with the same (immutable) ID.
    await provider.modify(['m1'], [], ['INBOX']);
    expect(graph.msgs.find((m) => m.id === 'm1')!.folder).toBe('archive');
    await syncMail(provider, ctx, { account: ME });
    expect((await chats(ctx))[0]).toMatchObject({ done: true });

    // A reply arrives.
    graph.clock += 60_000;
    graph.add({ id: 'm3', folder: 'inbox', isRead: false, received: graph.clock, conversationId: 'c1', raw: mail('m3', 'Mara <mara@a.dk>', 'Re: Floor plan', graph.clock, { inReplyTo: 'm1@x' }) });
    await syncMail(provider, ctx, { account: ME });
    expect((await chats(ctx))[0]).toMatchObject({ done: false, unread: 1 });

    // Mark unread / read go through isRead.
    await provider.modify(['m3'], [], ['UNREAD']);
    expect(graph.msgs.find((m) => m.id === 'm3')!.isRead).toBe(true);
  });

  it('adopts the sent copy of mail sent from the app instead of showing it twice', async () => {
    const { graph, provider } = setup();
    graph.add({ id: 'm1', folder: 'inbox', isRead: true, received: NOW - DAY, conversationId: 'c1', raw: mail('m1', 'Mara <mara@a.dk>', 'Floor plan', NOW - DAY) });
    const ctx = await newContext('dev-a', { self: new Set([ME]), now: () => graph.clock });
    await syncMail(provider, ctx, { account: ME });

    const mime = buildMime({ from: addr(ME), to: [addr('mara@a.dk')], cc: [], subject: 'Re: Floor plan', text: 'Looks good.', messageId: 'reply1@outlook.com', date: graph.clock, replyTo: { messageId: 'm1@x', references: [], from: addr('mara@a.dk'), date: NOW - DAY, text: 'Floor plan body' } });
    expect(await provider.send(mime)).toEqual({});
    await processRaw(mime, ctx, { labels: ['SENT'] });
    expect(await ctx.store.hasMessage('reply1@outlook.com')).toBe(true);

    await syncMail(provider, ctx, { account: ME });
    expect(await ctx.store.hasMessage('reply1@outlook.com')).toBe(false);
    const adopted = (await ctx.store.message('sent-1'))!;
    expect(adopted).toMatchObject({ outgoing: true, text: expect.stringContaining('Looks good.') });
    expect((await ctx.store.messagesInConversation('person:mara@a.dk')).length).toBe(2);
    expect(await ctx.store.rawMeta('sent-1')).toMatchObject({ labels: ['FOLDER:sentitems', 'SENT'] });
  });

  it('loads older mail by date window', async () => {
    const { graph, provider } = setup();
    graph.add({ id: 'new', folder: 'inbox', isRead: true, received: NOW - 10 * DAY, conversationId: 'c1', raw: mail('new', 'Sofie <s@g.com>', 'Recent', NOW - 10 * DAY) });
    graph.add({ id: 'old', folder: 'archive', isRead: true, received: NOW - 120 * DAY, conversationId: 'c2', raw: mail('old', 'Sofie <s@g.com>', 'Old', NOW - 120 * DAY) });
    const ctx = await newContext('dev-a', { self: new Set([ME]), now: () => NOW });
    await syncMail(provider, ctx, { account: ME });
    expect((await ctx.store.stats()).messages).toBe(1);
    const r = await loadOlder(provider, ctx, { account: ME });
    expect(r).toMatchObject({ fetched: 1, hasOlder: false });
    expect((await backfillState(ctx, ME))!.hasOlder).toBe(false);
    expect((await ctx.store.stats()).messages).toBe(2);
  });

  it('refuses mail over the 3 MB Graph send limit with a clear message', async () => {
    const { provider } = setup();
    const big = buildMime({ from: addr(ME), to: [addr('a@b.c')], cc: [], subject: 'Big', text: 'x', attachments: [{ filename: 'big.bin', mimeType: 'application/octet-stream', content: new Uint8Array(3 * 1024 * 1024) }] });
    await expect(provider.send(big)).rejects.toThrow(/up to 3 MB/);
  });
});

describe('aliases', () => {
  it('reads work-account aliases from proxyAddresses, and falls back to the primary address', async () => {
    const answer = (body: unknown, ok = true) =>
      ({ ok, status: ok ? 200 : 403, json: async () => body, text: async () => JSON.stringify(body), arrayBuffer: async () => new ArrayBuffer(0) }) as Awaited<ReturnType<FetchLike>>;
    let proxies: unknown = ['SMTP:Loke@Work.dk', 'smtp:loke.sonne@work.dk', 'X500:/o=whatever'];
    const fetchImpl: FetchLike = async (url) => (url.includes('proxyAddresses') && proxies === 'forbidden' ? answer({ error: {} }, false) : answer({ mail: 'Loke@Work.dk', proxyAddresses: proxies }));
    const p = new GraphProvider(async () => 't', fetchImpl, new RateLimiter(1e9, 1e9), { retries: 0, sleep: async () => undefined });
    expect(await p.aliases()).toEqual(['loke@work.dk', 'loke.sonne@work.dk']);
    proxies = 'forbidden';
    expect(await p.aliases()).toEqual(['loke@work.dk']);
  });
});
