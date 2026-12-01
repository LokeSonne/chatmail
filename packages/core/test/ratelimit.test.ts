import { describe, expect, it } from 'vitest';
import { GmailClient } from '../src/gmail/client.ts';
import { syncGmail } from '../src/gmail/sync.ts';
import { authedFetch, backoffMs, HttpError, type FetchLike } from '../src/http.ts';
import { RateLimiter } from '../src/ratelimit.ts';
import { base64url } from '../src/compose.ts';
import { toBytes } from '../src/db/store.ts';
import { eml, ME, newContext } from './helpers.ts';

type Res = Awaited<ReturnType<FetchLike>>;
const res = (status: number, body: unknown, headers: Record<string, string> = {}): Res => ({
  ok: status < 400,
  status,
  headers: { get: (n: string) => headers[n.toLowerCase()] ?? null },
  json: async () => body,
  text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  arrayBuffer: async () => new ArrayBuffer(0),
});
const quota403 = { error: { code: 403, message: "Quota exceeded for quota metric 'Total Query Cost' and limit 'Units per minute per user'", errors: [{ reason: 'rateLimitExceeded' }] } };

describe('rate limiter', () => {
  it('lets a burst through, then spaces requests by the refill rate', async () => {
    let t = 0;
    const slept: number[] = [];
    const limiter = new RateLimiter(10, 5, () => t, async (ms) => (slept.push(ms), void (t += ms)));
    await limiter.take(5);
    await limiter.take(5);
    expect(slept).toEqual([]);
    await limiter.take(5);
    expect(slept).toEqual([1000]);
  });

  it('serves callers in order when they arrive together', async () => {
    let t = 0;
    const limiter = new RateLimiter(5, 5, () => t, async (ms) => void (t += ms));
    const order: number[] = [];
    await Promise.all([1, 2, 3].map((i) => limiter.take(5).then(() => order.push(i))));
    expect(order).toEqual([1, 2, 3]);
    expect(t).toBe(2000);
  });
});

describe('retries', () => {
  it('retries a rate-limit 403, honouring Retry-After', async () => {
    const sleeps: number[] = [];
    let calls = 0;
    const fetchImpl: FetchLike = async () => (++calls < 3 ? res(403, quota403, calls === 1 ? { 'retry-after': '7' } : {}) : res(200, { ok: true }));
    const r = await authedFetch(fetchImpl, async () => 't', 'https://x', {}, { sleep: async (ms) => void sleeps.push(ms) });
    expect(r.status).toBe(200);
    expect(sleeps[0]).toBe(7000);
    expect(sleeps[1]).toBeGreaterThanOrEqual(2000);
  });

  it('does not retry other 403s, such as a disabled API', async () => {
    let calls = 0;
    const fetchImpl: FetchLike = async () => (calls++, res(403, { error: { message: 'Gmail API has not been used in project 1 before or it is disabled.' } }));
    await expect(authedFetch(fetchImpl, async () => 't', 'https://x', {}, { sleep: async () => undefined })).rejects.toBeInstanceOf(HttpError);
    expect(calls).toBe(1);
  });

  it('caps exponential backoff at 32 seconds', () => {
    expect(backoffMs(10, null)).toBeGreaterThanOrEqual(32_000);
    expect(backoffMs(10, null)).toBeLessThan(32_500);
  });
});

describe('resumable sync', () => {
  it('keeps what it downloaded when sync stops, and fetches only the rest on retry', async () => {
    const ctx = await newContext();
    const ids = ['g1', 'g2', 'g3'];
    const raw = (i: number) => eml({ id: `m${i}@x`, from: 'sofie@g.com', subject: `S${i}`, date: `Mon, ${i} Dec 2025 10:00:00 +0000`, body: `Hi ${i}` });
    const gets: string[] = [];
    let failOn: string | undefined = 'g1';
    const fetchImpl: FetchLike = async (url) => {
      const u = new URL(url);
      if (u.pathname.endsWith('/profile')) return res(200, { emailAddress: ME, historyId: '9' });
      if (u.pathname.endsWith('/messages')) return res(200, { messages: [...ids].reverse().map((id) => ({ id, threadId: id })) });
      const id = u.pathname.split('/').pop()!;
      gets.push(id);
      if (id === failOn) return res(403, { error: { message: 'Gmail API has not been used' } });
      return res(200, { id, threadId: id, labelIds: [], historyId: '9', raw: base64url(new TextEncoder().encode(raw(Number(id.slice(1))))) });
    };
    const gmail = new GmailClient(async () => 't', fetchImpl, new RateLimiter(1e6, 1e6), { sleep: async () => undefined });
    await expect(syncGmail(gmail, ctx, { account: ME })).rejects.toBeInstanceOf(HttpError);
    expect(gets).toEqual(['g3', 'g2', 'g1']);

    failOn = undefined;
    gets.length = 0;
    const results = await syncGmail(gmail, ctx, { account: ME });
    expect(gets).toEqual(['g1']);
    expect(results.map((r) => r.messageId)).toEqual(['g1', 'g2', 'g3']);
  });

  it('reads BLOBs from every driver shape', () => {
    expect(toBytes([104, 105])).toEqual(new Uint8Array([104, 105]));
    expect(toBytes(new Uint8Array([1]))).toEqual(new Uint8Array([1]));
    expect(new TextDecoder().decode(toBytes('hi'))).toBe('hi');
  });
});
