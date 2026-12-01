import { base64url } from '../compose.ts';
import { authedFetch, type FetchLike, type TokenProvider } from '../http.ts';

const BASE = 'https://gmail.googleapis.com/gmail/v1/users/me';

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
  ) {}

  private async get(path: string): Promise<any> {
    return (await authedFetch(this.fetchImpl, this.token, `${BASE}${path}`)).json();
  }

  private async post(path: string, body: unknown): Promise<any> {
    return (await authedFetch(this.fetchImpl, this.token, `${BASE}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();
  }

  async profile(): Promise<{ emailAddress: string; historyId: string }> {
    return this.get('/profile');
  }

  /** One page of message IDs, newest first. `query` uses Gmail search syntax, e.g. `newer_than:90d`. */
  async listMessages(query: string, pageToken?: string, maxResults = 100): Promise<{ messages: GmailMessageRef[]; nextPageToken?: string }> {
    const params = new URLSearchParams({ q: query, maxResults: String(maxResults) });
    if (pageToken) params.set('pageToken', pageToken);
    const res = await this.get(`/messages?${params}`);
    return { messages: res.messages ?? [], ...(res.nextPageToken ? { nextPageToken: res.nextPageToken } : {}) };
  }

  async getRaw(id: string): Promise<RawGmailMessage> {
    const res = await this.get(`/messages/${encodeURIComponent(id)}?format=raw`);
    return { id: res.id, threadId: res.threadId, labelIds: res.labelIds ?? [], historyId: res.historyId, raw: decodeBase64url(res.raw) };
  }

  /**
   * Changes since `startHistoryId`. Throws HttpError 404 when the ID is too old;
   * the caller then falls back to a fresh sync.
   */
  async history(startHistoryId: string, pageToken?: string): Promise<{ added: GmailMessageRef[]; historyId: string; nextPageToken?: string }> {
    const params = new URLSearchParams({ startHistoryId, historyTypes: 'messageAdded' });
    if (pageToken) params.set('pageToken', pageToken);
    const res = await this.get(`/history?${params}`);
    const added: GmailMessageRef[] = [];
    for (const h of res.history ?? []) for (const a of h.messagesAdded ?? []) added.push({ id: a.message.id, threadId: a.message.threadId });
    return { added, historyId: res.historyId, ...(res.nextPageToken ? { nextPageToken: res.nextPageToken } : {}) };
  }

  /** Sends a MIME message so it lands in the user's Sent folder. */
  async send(mime: string, threadId?: string): Promise<GmailMessageRef> {
    return this.post('/messages/send', { raw: base64url(new TextEncoder().encode(mime)), ...(threadId ? { threadId } : {}) });
  }

  /** "Done" = archive: remove the INBOX label from every message in a thread. */
  async archiveThread(threadId: string): Promise<void> {
    await this.post(`/threads/${encodeURIComponent(threadId)}/modify`, { removeLabelIds: ['INBOX'] });
  }

  async markRead(id: string): Promise<void> {
    await this.post(`/messages/${encodeURIComponent(id)}/modify`, { removeLabelIds: ['UNREAD'] });
  }

  /** Asks Gmail to notify the doorbell's Pub/Sub topic of new mail. Expires after 7 days; renew on app open. */
  async watch(topicName: string): Promise<{ historyId: string; expiration: string }> {
    return this.post('/watch', { topicName, labelIds: ['INBOX'] });
  }
}
