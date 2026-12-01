import { base64 } from '../compose.ts';
import { jsonBody } from '../gmail/client.ts';
import { authedFetch, type FetchLike, type RetryOptions, type TokenProvider } from '../http.ts';
import type { Changes, MailProvider, MessageRef } from '../provider.ts';
import { RateLimiter } from '../ratelimit.ts';

const GRAPH = 'https://graph.microsoft.com/v1.0';

/** Folders the app knows by Graph's well-known names. */
const WELL_KNOWN = ['inbox', 'sentitems', 'archive', 'junkemail', 'deleteditems', 'drafts'] as const;
type WellKnown = (typeof WELL_KNOWN)[number];
/** Never synced: spam, trash, drafts. */
const SKIPPED: readonly WellKnown[] = ['junkemail', 'deleteditems', 'drafts'];

interface GraphMessage {
  id: string;
  conversationId?: string;
  parentFolderId?: string;
  isRead?: boolean;
  receivedDateTime?: string;
  lastModifiedDateTime?: string;
}

const SELECT = 'id,conversationId,parentFolderId,isRead,receivedDateTime,lastModifiedDateTime';

/**
 * Graph allows 10,000 requests per 10 minutes per mailbox. Budget about 60%:
 * 10 requests a second, bursts of 50.
 */
export function graphLimiter(): RateLimiter {
  return new RateLimiter(50, 10);
}

/**
 * Sending MIME through /sendMail is limited to 4 MB of base64, about 3 MB of
 * message. Larger mail needs Graph upload sessions, not supported yet.
 */
export const GRAPH_MAX_SEND_BYTES = 3 * 1024 * 1024;

/**
 * Microsoft 365 / Outlook.com through Microsoft Graph, as a MailProvider.
 *
 * - IDs are immutable (`Prefer: IdType="ImmutableId"`), so moving mail between folders keeps its ID.
 * - Labels are derived: INBOX (in Inbox), SENT (in Sent Items), UNREAD, plus a FOLDER:<name> label
 *   so a read message in Archive is known to be out of the inbox.
 * - Done = move to Archive; back to inbox = move to Inbox; read state = isRead.
 * - Changes = everything modified since the cursor (a timestamp), across folders.
 */
export class GraphProvider implements MailProvider {
  readonly kind = 'microsoft' as const;
  readonly maxSendBytes = GRAPH_MAX_SEND_BYTES;
  private folders: Promise<Map<string, WellKnown>> | undefined;

  constructor(
    private readonly token: TokenProvider,
    private readonly fetchImpl: FetchLike = globalThis.fetch as unknown as FetchLike,
    private readonly limiter: RateLimiter = graphLimiter(),
    private readonly retry: RetryOptions = {},
    private readonly now: () => number = Date.now,
  ) {}

  private async call(url: string, init: Parameters<FetchLike>[1] = {}) {
    await this.limiter.take(1);
    const full = url.startsWith('https://') ? url : `${GRAPH}${url}`;
    return authedFetch(this.fetchImpl, this.token, full, { ...init, headers: { Prefer: 'IdType="ImmutableId"', ...(init?.headers ?? {}) } }, this.retry);
  }

  private async json(url: string, init?: Parameters<FetchLike>[1]): Promise<any> {
    return jsonBody(await this.call(url, init));
  }

  /** Folder ID → well-known name, looked up once. */
  private folderNames(): Promise<Map<string, WellKnown>> {
    this.folders ??= (async () => {
      const map = new Map<string, WellKnown>();
      for (const name of WELL_KNOWN) {
        try {
          const f = await this.json(`/me/mailFolders/${name}?$select=id`);
          map.set(f.id, name);
        } catch {
          // Some mailboxes have no Archive folder until first used; skip it.
        }
      }
      return map;
    })();
    return this.folders;
  }

  private async labelsOf(m: GraphMessage): Promise<string[]> {
    const folder = m.parentFolderId ? (await this.folderNames()).get(m.parentFolderId) : undefined;
    const labels = [`FOLDER:${folder ?? 'other'}`];
    if (folder === 'inbox') labels.push('INBOX');
    if (folder === 'sentitems') labels.push('SENT');
    if (m.isRead === false && folder !== 'sentitems') labels.push('UNREAD');
    return labels;
  }

  private async skipped(m: GraphMessage): Promise<boolean> {
    const folder = m.parentFolderId ? (await this.folderNames()).get(m.parentFolderId) : undefined;
    return !!folder && SKIPPED.includes(folder);
  }

  /** Follows @odata.nextLink until `max` items (or all). */
  private async page(first: string, max = Infinity): Promise<GraphMessage[]> {
    const out: GraphMessage[] = [];
    let url: string | undefined = first;
    while (url && out.length < max) {
      const res: { value?: GraphMessage[]; '@odata.nextLink'?: string } = await this.json(url);
      out.push(...(res.value ?? []));
      url = res['@odata.nextLink'];
    }
    return out;
  }

  async address(): Promise<string> {
    const me = await this.json('/me?$select=mail,userPrincipalName');
    return String(me.mail || me.userPrincipalName).toLowerCase();
  }

  /**
   * Work and school accounts list their aliases in proxyAddresses ("SMTP:primary", "smtp:alias").
   * Personal accounts (Outlook.com, Hotmail) do not expose them; the app then learns aliases
   * from sent mail and from the user.
   */
  async aliases(): Promise<string[]> {
    const primary = await this.address();
    try {
      const me = await this.json('/me?$select=mail,userPrincipalName,proxyAddresses');
      const proxies = ((me.proxyAddresses ?? []) as string[]).filter((p) => /^smtp:/i.test(p)).map((p) => p.slice(5).toLowerCase());
      return [...new Set([primary, ...proxies])];
    } catch {
      return [primary];
    }
  }

  async list({ after, before, max }: { after?: number; before?: number; max: number }): Promise<MessageRef[]> {
    const filter = [after !== undefined ? `receivedDateTime ge ${new Date(after).toISOString()}` : '', before !== undefined ? `receivedDateTime lt ${new Date(before).toISOString()}` : '']
      .filter(Boolean)
      .join(' and ');
    const params = new URLSearchParams({ $select: SELECT, $orderby: 'receivedDateTime desc', $top: String(Math.min(100, max)) });
    if (filter) params.set('$filter', filter);
    const refs: MessageRef[] = [];
    let url: string | undefined = `/me/messages?${params}`;
    while (url && refs.length < max) {
      const res: { value?: GraphMessage[]; '@odata.nextLink'?: string } = await this.json(url);
      for (const m of res.value ?? []) if (!(await this.skipped(m))) refs.push({ id: m.id, ...(m.conversationId ? { threadId: m.conversationId } : {}) });
      url = res['@odata.nextLink'];
    }
    return refs.slice(0, max);
  }

  async fetch(ref: MessageRef) {
    const id = encodeURIComponent(ref.id);
    const meta: GraphMessage = await this.json(`/me/messages/${id}?$select=${SELECT}`);
    const raw = new Uint8Array(await (await this.call(`/me/messages/${id}/$value`)).arrayBuffer());
    return { id: meta.id, ...(meta.conversationId ? { threadId: meta.conversationId } : {}), labels: await this.labelsOf(meta), raw };
  }

  /** A timestamp a minute back, to allow for clock differences; repeats are harmless. */
  async startCursor(): Promise<string> {
    return new Date(this.now() - 60_000).toISOString();
  }

  async changes(cursor: string): Promise<Changes> {
    const params = new URLSearchParams({ $select: SELECT, $filter: `lastModifiedDateTime ge ${cursor}`, $orderby: 'lastModifiedDateTime asc', $top: '100' });
    const changed = await this.page(`/me/messages?${params}`);
    let next = cursor;
    const refs: MessageRef[] = [];
    const labels: Changes['labels'] = [];
    for (const m of changed) {
      if (m.lastModifiedDateTime && m.lastModifiedDateTime > next) next = m.lastModifiedDateTime;
      labels.push({ id: m.id, labels: await this.labelsOf(m) });
      if (!(await this.skipped(m))) refs.push({ id: m.id, ...(m.conversationId ? { threadId: m.conversationId } : {}) });
    }
    return { refs, labels, cursor: next };
  }

  /** Sends MIME through /sendMail (base64 text body). Graph returns no ID; the sent copy arrives with the next sync. */
  async send(mime: string): Promise<{ id?: string; threadId?: string }> {
    const bytes = new TextEncoder().encode(mime);
    if (bytes.byteLength > this.maxSendBytes) {
      throw new Error(`This email is ${(bytes.byteLength / 1024 / 1024).toFixed(1)} MB; Outlook accounts can send up to 3 MB from Chatmail for now.`);
    }
    await this.call('/me/sendMail', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: base64(bytes) });
    return {};
  }

  async modify(ids: string[], add: string[], remove: string[]): Promise<void> {
    for (const id of ids) {
      const path = `/me/messages/${encodeURIComponent(id)}`;
      if (remove.includes('INBOX')) await this.call(`${path}/move`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ destinationId: 'archive' }) });
      if (add.includes('INBOX')) await this.call(`${path}/move`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ destinationId: 'inbox' }) });
      if (add.includes('UNREAD') || remove.includes('UNREAD')) {
        await this.call(path, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ isRead: !add.includes('UNREAD') }) });
      }
    }
  }
}
