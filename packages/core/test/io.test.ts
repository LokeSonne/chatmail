import { describe, expect, it } from 'vitest';
import { addr } from '../src/address.ts';
import { base64url, buildMime, replySubject } from '../src/compose.ts';
import { GmailClient } from '../src/gmail/client.ts';
import { syncGmail } from '../src/gmail/sync.ts';
import type { FetchLike } from '../src/http.ts';
import { parseMime } from '../src/mime/parse.ts';
import { authorizationUrl, createPkce, tokenProvider } from '../src/oauth/pkce.ts';
import { processRaw } from '../src/pipeline.ts';
import { eml, ME, newContext } from './helpers.ts';

describe('composing', () => {
  it('builds a reply that threads back into the same topic', async () => {
    const ctx = await newContext();
    const first = await processRaw(eml({ id: 'k1@a.dk', from: 'Erik Holm <erik@a.dk>', cc: ['mara@a.dk'], subject: 'Kitchen', date: 'Tue, 2 Dec 2025 10:00:00 +0000', body: 'Glass?' }), ctx);
    const mime = buildMime({
      from: addr(ME, 'Me'),
      to: [addr('erik@a.dk', 'Erik Holm')],
      cc: [addr('mara@a.dk')],
      subject: replySubject('Kitchen'),
      text: 'Glass, please. Æble.',
      replyTo: { messageId: 'k1@a.dk', references: [], from: addr('erik@a.dk', 'Erik Holm'), date: Date.UTC(2025, 11, 2, 10), text: 'Glass?' },
      messageId: 'r1@example.com',
      date: Date.UTC(2025, 11, 2, 11),
    });
    const parsed = await parseMime(mime);
    expect(parsed).toMatchObject({ subject: 'Re: Kitchen', inReplyTo: 'k1@a.dk', references: ['k1@a.dk'] });
    expect(parsed.text).toContain('Glass, please. Æble.');
    expect(parsed.text).toContain('> Glass?');

    const reply = await processRaw(mime, ctx);
    expect(reply.topicId).toBe(first.topicId);
    const stored = (await ctx.store.message('r1@example.com'))!;
    expect(stored.outgoing).toBe(true);
    expect(stored.text.slice(stored.kept[0]!.start, stored.kept[0]!.end)).toBe('Glass, please. Æble.');
  });

  it('uses a new subject when the user starts a new topic', () => {
    expect(replySubject('Kitchen', 'Extractor fan')).toBe('Extractor fan');
    expect(replySubject('Re: Kitchen')).toBe('Re: Kitchen');
  });
});

function fakeGmail(messages: Record<string, { threadId: string; raw: string }>, historyAdds: string[] = []): FetchLike {
  return async (url) => {
    const json = (body: unknown) => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body), arrayBuffer: async () => new ArrayBuffer(0) });
    const u = new URL(url);
    if (u.pathname.endsWith('/profile')) return json({ emailAddress: ME, historyId: '100' });
    if (u.pathname.endsWith('/messages')) return json({ messages: Object.keys(messages).reverse().map((id) => ({ id, threadId: messages[id]!.threadId })) });
    if (u.pathname.endsWith('/history')) return json({ historyId: '200', history: [{ messagesAdded: historyAdds.map((id) => ({ message: { id, threadId: messages[id]!.threadId } })) }] });
    const id = decodeURIComponent(u.pathname.split('/').pop()!);
    const m = messages[id]!;
    return json({ id, threadId: m.threadId, labelIds: ['INBOX'], historyId: '100', raw: base64url(new TextEncoder().encode(m.raw)) });
  };
}

describe('Gmail sync', () => {
  it('syncs recent mail oldest first, then only new mail from the history cursor', async () => {
    const ctx = await newContext();
    const msgs: Record<string, { threadId: string; raw: string }> = {
      g1: { threadId: 't1', raw: eml({ id: 'a@x', from: 'sofie@g.com', subject: 'Dinner', date: 'Mon, 1 Dec 2025 18:00:00 +0000', body: 'Friday?' }) },
      // Reply without In-Reply-To: Gmail's thread ID still threads it.
      g2: { threadId: 't1', raw: eml({ id: 'b@x', from: 'sofie@g.com', subject: 'Re: Dinner', date: 'Mon, 1 Dec 2025 18:30:00 +0000', body: 'Booked.' }) },
    };
    const gmail = new GmailClient(async () => 'token', fakeGmail(msgs));
    const results = await syncGmail(gmail, ctx, { account: ME });
    expect(results.map((r) => r.messageId)).toEqual(['g1', 'g2']);
    expect(results[1]!.topicId).toBe(results[0]!.topicId);
    expect(await ctx.store.cursor(ME)).toBe('100');

    msgs['g3'] = { threadId: 't1', raw: eml({ id: 'c@x', from: 'sofie@g.com', subject: 'Re: Dinner', date: 'Tue, 2 Dec 2025 09:00:00 +0000', body: 'See you!' }) };
    const gmail2 = new GmailClient(async () => 'token', fakeGmail(msgs, ['g3']));
    const more = await syncGmail(gmail2, ctx, { account: ME });
    expect(more.map((r) => r.messageId)).toEqual(['g3']);
    expect(await ctx.store.cursor(ME)).toBe('200');
  });
});

describe('sign-in', () => {
  it('creates a PKCE pair and an authorization URL', async () => {
    const { verifier, challenge } = await createPkce();
    expect(verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const url = new URL(authorizationUrl({ clientId: 'cid', redirectUri: 'http://127.0.0.1:5555', challenge, state: 's' }));
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('scope')).toContain('gmail.modify');
    expect(url.searchParams.get('scope')).toContain('drive.appdata');
  });

  it('refreshes once, a minute before expiry, for concurrent callers', async () => {
    let now = 0;
    let refreshes = 0;
    const get = tokenProvider({ accessToken: 'a1', refreshToken: 'r', expiresAt: 120_000 }, async () => (refreshes++, { accessToken: 'a2', expiresAt: 10_000_000 }), undefined, () => now);
    expect(await get()).toBe('a1');
    now = 70_000;
    expect(await Promise.all([get(), get()])).toEqual(['a2', 'a2']);
    expect(refreshes).toBe(1);
  });
});
