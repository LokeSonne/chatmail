export type FetchLike = (input: string, init?: { method?: string; headers?: Record<string, string>; body?: string | Uint8Array }) => Promise<{
  ok: boolean;
  status: number;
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

/** Calls a Google/Microsoft JSON API with a bearer token, retrying 429 and 5xx with backoff. */
export async function authedFetch(fetchImpl: FetchLike, token: TokenProvider, url: string, init: Parameters<FetchLike>[1] = {}, retries = 4): Promise<Awaited<ReturnType<FetchLike>>> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetchImpl(url, { ...init, headers: { ...(init?.headers ?? {}), Authorization: `Bearer ${await token()}` } });
    if (res.ok) return res;
    if ((res.status === 429 || res.status >= 500) && attempt < retries) {
      await new Promise((r) => setTimeout(r, 2 ** attempt * 500));
      continue;
    }
    throw new HttpError(res.status, await res.text(), url);
  }
}
