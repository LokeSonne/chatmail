export type FetchLike = (input: string, init?: { method?: string; headers?: Record<string, string>; body?: string | Uint8Array }) => Promise<{
  ok: boolean;
  status: number;
  headers?: { get(name: string): string | null };
  json(): Promise<any>;
  text(): Promise<string>;
  arrayBuffer(): Promise<ArrayBuffer>;
}>;

export type TokenProvider = () => Promise<string>;

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly body: string,
    url: string,
  ) {
    super(`HTTP ${status} from ${url}: ${body.slice(0, 200)}`);
  }
}

/** Google reports per-user rate limits as 403 with one of these reasons. */
const RATE_LIMIT_403 = /rateLimitExceeded|userRateLimitExceeded|quotaExceeded|RATE_LIMIT_EXCEEDED|Quota exceeded/;

export interface RetryOptions {
  retries?: number;
  sleep?: (ms: number) => Promise<void>;
}

/** Backoff before retry `attempt` (0-based): Retry-After when given, else 1 s, 2 s, 4 s … capped at 32 s, plus jitter. */
export function backoffMs(attempt: number, retryAfter: string | null | undefined): number {
  const seconds = retryAfter ? Number(retryAfter) : NaN;
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  return Math.min(32_000, 1000 * 2 ** attempt) + Math.floor(Math.random() * 500);
}

/**
 * Calls a Google/Microsoft JSON API with a bearer token. Retries 429, 5xx and
 * rate-limit 403s with exponential backoff, honouring Retry-After.
 */
export async function authedFetch(fetchImpl: FetchLike, token: TokenProvider, url: string, init: Parameters<FetchLike>[1] = {}, options: RetryOptions = {}): Promise<Awaited<ReturnType<FetchLike>>> {
  const retries = options.retries ?? 6;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  for (let attempt = 0; ; attempt++) {
    const res = await fetchImpl(url, { ...init, headers: { ...(init?.headers ?? {}), Authorization: `Bearer ${await token()}` } });
    if (res.ok) return res;
    const body = await res.text();
    const retryable = res.status === 429 || res.status >= 500 || (res.status === 403 && RATE_LIMIT_403.test(body));
    if (retryable && attempt < retries) {
      await sleep(backoffMs(attempt, res.headers?.get('retry-after')));
      continue;
    }
    throw new HttpError(res.status, body, url);
  }
}
