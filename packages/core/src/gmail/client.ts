import { authedFetch, type FetchLike, type RetryOptions, type TokenProvider } from '../http.ts';
import { GMAIL_COST, gmailLimiter, type RateLimiter } from '../ratelimit.ts';

const BASE = 'https://gmail.googleapis.com/gmail/v1/users/me';

/**
 * Reads a JSON response, allowing an empty body: some calls (batchModify) answer
 * 204 No Content, and WebKit's Response.json() throws on that.
 */
export async function jsonBody(res: { text(): Promise<string> }): Promise<any> {
  const text = await res.text();
  return text.trim() ? JSON.parse(text) : {};
}

export function decodeBase64url(s: string): Uint8Array {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export interface GmailMessageRef {
  id: string;
  threadId: string;
}

export interface RawGmailMessage {
  id: string;
  threadId: string;
  labelIds: string[];
  historyId: string;
  raw: Uint8Array;
}

/** Thin Gmail REST client. Runs in browsers and apps; the token never leaves the device. */
export class GmailClient {
  constructor(
    private readonly token: TokenProvider,
    private readonly fetchImpl: FetchLike = globalThis.fetch as unknown as FetchLike,
    /** Shared by every request from this client, so the user's quota is respected. */
    private readonly limiter: RateLimiter = gmailLimiter(),
    private readonly retry: RetryOptions = {},
  ) {}

  private async get(path: string, cost: number): Promise<any> {
    await this.limiter.take(cost);
    return jsonBody(await authedFetch(this.fetchImpl, this.token, `${BASE}${path}`, {}, this.retry));
  }

  private async post(path: string, body: unknown, cost: number): Promise<any> {
    await this.limiter.take(cost);
    return jsonBody(await authedFetch(this.fetchImpl, this.token, `${BASE}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, this.retry));
  }

  async profile(): Promise<{ emailAddress: string; historyId: string }> {
    return this.get('/profile', GMAIL_COST.profile);
  }

  /** The user's own addresses: the account address and every "Send mail as" alias. */
  async sendAs(): Promise<string[]> {
    const res = await this.get('/settings/sendAs', GMAIL_COST.profile);
    return (res.sendAs ?? []).map((a: { sendAsEmail: string }) => a.sendAsEmail.toLowerCase());
  }

  /** One page of message IDs, newest first. `query` uses Gmail search syntax, e.g. `newer_than:90d`. */
  async listMessages(query: string, pageToken?: string, maxResults = 100): Promise<{ messages: GmailMessageRef[]; nextPageToken?: string }> {
    const params = new URLSearchParams({ q: query, maxResults: String(maxResults) });
    if (pageToken) params.set('pageToken', pageToken);
    const res = await this.get(`/messages?${params}`, GMAIL_COST.list);
    return { messages: res.messages ?? [], ...(res.nextPageToken ? { nextPageToken: res.nextPageToken } : {}) };
  }

  async getRaw(id: string): Promise<RawGmailMessage> {
    const res = await this.get(`/messages/${encodeURIComponent(id)}?format=raw`, GMAIL_COST.get);
    return { id: res.id, threadId: res.threadId, labelIds: res.labelIds ?? [], historyId: res.historyId, raw: decodeBase64url(res.raw) };
  }

  /**
   * Changes since `startHistoryId`: new messages, and label changes (read,
   * archived, …) made anywhere. Throws HttpError 404 when the ID is too old;
   * the caller then falls back to a fresh sync.
   */
  async history(startHistoryId: string, pageToken?: string): Promise<{ added: GmailMessageRef[]; labels: { id: string; labelIds: string[] }[]; historyId: string; nextPageToken?: string }> {
    const params = new URLSearchParams({ startHistoryId });
    for (const t of ['messageAdded', 'labelAdded', 'labelRemoved']) params.append('historyTypes', t);
    if (pageToken) params.set('pageToken', pageToken);
    const res = await this.get(`/history?${params}`, GMAIL_COST.history);
    const added: GmailMessageRef[] = [];
    // The latest label set per message wins; history entries are oldest first.
    const labels = new Map<string, string[]>();
    for (const h of res.history ?? []) {
      for (const a of h.messagesAdded ?? []) added.push({ id: a.message.id, threadId: a.message.threadId });
      for (const c of [...(h.labelsAdded ?? []), ...(h.labelsRemoved ?? [])]) if (c.message?.labelIds) labels.set(c.message.id, c.message.labelIds);
    }
    return {
      added,
      labels: [...labels].map(([id, labelIds]) => ({ id, labelIds })),
      historyId: res.historyId,
      ...(res.nextPageToken ? { nextPageToken: res.nextPageToken } : {}),
    };
  }

  /** Adds and removes labels on many messages at once (e.g. archive = remove INBOX, read = remove UNREAD). */
  async batchModify(ids: string[], addLabelIds: string[], removeLabelIds: string[]): Promise<void> {
    for (let i = 0; i < ids.length; i += 1000) {
      await this.post('/messages/batchModify', { ids: ids.slice(i, i + 1000), addLabelIds, removeLabelIds }, GMAIL_COST.batchModify);
    }
  }

  /**
   * Sends a MIME message so it lands in the user's Sent folder. Uses the upload
   * endpoint (messages up to 35 MB), as a JSON `raw` body is meant for small ones.
   */
  async send(mime: string, threadId?: string): Promise<GmailMessageRef> {
    await this.limiter.take(GMAIL_COST.send);
    const boundary = `cm-${globalThis.crypto.randomUUID()}`;
    const body = [
      `--${boundary}`,
      'Content-Type: application/json; charset=UTF-8',
      '',
      JSON.stringify(threadId ? { threadId } : {}),
      `--${boundary}`,
      'Content-Type: message/rfc822',
      '',
      mime,
      `--${boundary}--`,
      '',
    ].join('\r\n');
    const res = await authedFetch(
      this.fetchImpl,
      this.token,
      'https://gmail.googleapis.com/upload/gmail/v1/users/me/messages/send?uploadType=multipart',
      { method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body },
      this.retry,
    );
    return jsonBody(res);
  }

  /** "Done" = archive: remove the INBOX label from every message in a thread. */
  async archiveThread(threadId: string): Promise<void> {
    await this.post(`/threads/${encodeURIComponent(threadId)}/modify`, { removeLabelIds: ['INBOX'] }, GMAIL_COST.modify);
  }

  async markRead(id: string): Promise<void> {
    await this.post(`/messages/${encodeURIComponent(id)}/modify`, { removeLabelIds: ['UNREAD'] }, GMAIL_COST.modify);
  }

  /** Asks Gmail to notify the doorbell's Pub/Sub topic of new mail. Expires after 7 days; renew on app open. */
  async watch(topicName: string): Promise<{ historyId: string; expiration: string }> {
    return this.post('/watch', { topicName, labelIds: ['INBOX'] }, GMAIL_COST.watch);
  }
}
