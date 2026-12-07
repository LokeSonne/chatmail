import {
  addr,
  authorizationUrl,
  buildMime,
  buildTimeline,
  createPkce,
  exchangeCode,
  GmailClient,
  listConversations,
  materialize,
  processRaw,
  rebuildFromRaw,
  refresh,
  replyDefaults,
  replySubject,
  Store,
  syncMail,
  loadOlder,
  gmailProvider,
  GraphProvider,
  GOOGLE,
  MICROSOFT,
  type MailProvider,
  type ProviderKind,
  type OAuthServer,
  backfillState,
  type BackfillState,
  type LoadOlderResult,
  tokenProvider,
  type Address,
  type ConversationSummary,
  type FetchLike,
  type LogEvent,
  type PipelineContext,
  type RecipientChip,
  type ReplyDefaults,
  type TimelineItem,
  type TokenSet,
  type TopicRow,
  type UserEventBody,
  type ViewState,
  type OutgoingAttachment,
  extractAttachment,
  shownAttachments,
  attachmentsSize,
  MAX_ATTACHMENT_BYTES,
  base64,
  mailAlerts,
  type MailAlert,
  type ProcessResult,
} from '@chatmail/core';
import { DEMO_ARRIVAL_MS, DEMO_SELF, demoArrival, demoMail } from './demo.ts';
import { heicToJpeg, isHeic, webviewShowsHeic } from '../heic/convert.ts';
import { SqlJsDriver } from './sqljs.ts';
import { isTauri, keychainDelete, keychainGet, keychainSet, loopbackSignIn, TauriSqlDriver } from './tauri.ts';

export interface Draft {
  conversationKey: string;
  topicId: string;
  /** Set when the user starts a new topic; becomes the email subject. */
  newTopic?: string;
  chips: RecipientChip[];
  text: string;
  attachments?: OutgoingAttachment[];
}

export interface FileInfo {
  name: string;
  size: number;
  at: number;
  messageId: string;
  part: number;
}

/** Images larger than this show as a file card instead of a preview. */
const MAX_PREVIEW_BYTES = 15 * 1024 * 1024;

function checkSize(files: OutgoingAttachment[] | undefined) {
  const total = attachmentsSize(files);
  if (total > MAX_ATTACHMENT_BYTES) throw new Error(`Attachments total ${(total / 1024 / 1024).toFixed(1)} MB; the limit is 25 MB per email.`);
}

export interface TopicInfo {
  id: string;
  name: string;
  count: number;
}

function deviceId(): string {
  try {
    const existing = localStorage.getItem('chatmail.deviceId');
    if (existing) return existing;
    const id = crypto.randomUUID();
    localStorage.setItem('chatmail.deviceId', id);
    return id;
  } catch {
    return crypto.randomUUID();
  }
}

const env = (k: string) => (import.meta.env[k] as string | undefined) || undefined;

interface ProviderConfig {
  name: string;
  server: OAuthServer;
  clientId: string | undefined;
  clientSecret: string | undefined;
  /** Keychain entry for the refresh token. */
  refreshKey: string;
  /** Local database file; one per provider, so accounts never mix. */
  database: string;
  /** Loopback redirect host registered with the provider. */
  redirectHost: string;
}

export const PROVIDERS: Record<ProviderKind, ProviderConfig> = {
  google: {
    name: 'Google',
    server: GOOGLE,
    clientId: env('VITE_GOOGLE_CLIENT_ID'),
    clientSecret: env('VITE_GOOGLE_CLIENT_SECRET'),
    refreshKey: 'google.refresh',
    database: 'sqlite:chatmail.db',
    redirectHost: '127.0.0.1',
  },
  microsoft: {
    name: 'Microsoft',
    server: MICROSOFT,
    clientId: env('VITE_MICROSOFT_CLIENT_ID'),
    // Public client: Microsoft desktop apps use PKCE without a secret.
    clientSecret: undefined,
    refreshKey: 'microsoft.refresh',
    database: 'sqlite:chatmail-microsoft.db',
    // Azure matches http://localhost redirect URIs on any port.
    redirectHost: 'localhost',
  },
};
/**
 * In the desktop app, Google requests go through Tauri's HTTP plugin (Rust), so the
 * webview's cross-origin rules never apply. In a plain browser, the normal fetch.
 */
const fetchImpl: FetchLike = async (url, init) => {
  if (isTauri()) {
    if (isTokenEndpoint(url)) return rustTokenRequest(url, String(init?.body ?? ''));
    const { fetch: tauriFetch } = await import('@tauri-apps/plugin-http');
    return tauriFetch(url, init as RequestInit) as never;
  }
  return fetch(url, init as RequestInit) as never;
};

function isTokenEndpoint(url: string): boolean {
  return url === GOOGLE.token || url === MICROSOFT.token;
}

/**
 * OAuth token requests (sign-in and refresh) go through a Rust command: Tauri's HTTP
 * plugin adds the webview's Origin header, and Microsoft refuses token requests with an
 * Origin for desktop apps (AADSTS90023).
 */
async function rustTokenRequest(url: string, body: string): ReturnType<FetchLike> {
  const { invoke } = await import('@tauri-apps/api/core');
  const reply = await invoke<{ status: number; body: string }>('oauth_token', { url, body });
  return {
    ok: reply.status >= 200 && reply.status < 300,
    status: reply.status,
    json: async () => JSON.parse(reply.body),
    text: async () => reply.body,
    arrayBuffer: async () => new TextEncoder().encode(reply.body).buffer as ArrayBuffer,
  };
}

/** Keychain entries. Only small values: Windows Credential Manager caps a secret at 2.5 KB. */
const KEY_ACCOUNT = 'account';
const KEY_PROVIDER = 'provider';
const KEY_LEGACY_TOKENS = 'google.tokens';

/**
 * Everything the UI needs, on top of @chatmail/core. One instance per app window.
 * Demo mode runs the real pipeline over sample mail in an in-memory database.
 */
export class Backend {
  private state: ViewState = materialize([]);
  private mail: MailProvider | undefined;
  private listeners = new Set<() => void>();
  private mailListeners = new Set<(alerts: MailAlert[]) => void>();
  /** Demo mode: when the sample mail was loaded, and whether the late message has arrived. */
  private demoArrival: { due: number; done: boolean } | undefined;

  private constructor(
    readonly store: Store,
    private ctx: PipelineContext,
    public account: { address: string; demo: boolean; provider?: ProviderKind },
  ) {}

  static async create(): Promise<Backend> {
    // Signed in: the persistent database. Otherwise: demo mail in memory, so it never mixes with real mail.
    let savedAccount = isTauri() ? (await keychainGet(KEY_ACCOUNT)) || null : null;
    // Accounts from before Microsoft support are Google.
    const kind: ProviderKind = ((isTauri() && (await keychainGet(KEY_PROVIDER))) as ProviderKind | null) || 'google';
    let notice: string | undefined;
    if (savedAccount && !(await Backend.savedRefreshToken(kind))) {
      notice = `Signed in as ${savedAccount}, but the saved sign-in is missing from the system keychain. Sign in again.`;
      savedAccount = null;
    }
    const driver = savedAccount ? await TauriSqlDriver.open(PROVIDERS[kind].database) : await SqlJsDriver.create();
    const store = await Store.open(driver);
    const id = deviceId();
    const address = savedAccount ?? DEMO_SELF;
    const backend = new Backend(store, { store, self: new Set([address]), deviceId: id }, { address, demo: !savedAccount });
    // The user's addresses (incl. aliases they confirmed) must be known before anything is rebuilt.
    await backend.refreshState();
    await backend.loadSavedSelf();
    // A schema upgrade that adds derived fields rebuilds the chats from the raw cache.
    if (store.capabilities.rebuild) await backend.rebuild();
    if (savedAccount) await backend.connect(kind, savedAccount);
    else if ((await store.conversations()).length === 0) await backend.loadDemo();
    backend.notice = notice;
    await backend.refreshState();
    return backend;
  }

  /** A problem the UI should show, e.g. a sign-in that could not be restored. */
  notice: string | undefined;

  private static async savedRefreshToken(kind: ProviderKind): Promise<string | undefined> {
    const refreshToken = await keychainGet(PROVIDERS[kind].refreshKey);
    if (refreshToken) return refreshToken;
    if (kind !== 'google') return undefined;
    // Early builds stored Google's whole token set.
    const legacy = await keychainGet(KEY_LEGACY_TOKENS);
    return legacy ? (JSON.parse(legacy) as TokenSet).refreshToken : undefined;
  }

  get self(): ReadonlySet<string> {
    return this.ctx.self;
  }

  /** Providers the user can sign in with: desktop app, and a client ID configured. */
  get signInProviders(): ProviderKind[] {
    if (!isTauri()) return [];
    return (Object.keys(PROVIDERS) as ProviderKind[]).filter((k) => !!PROVIDERS[k].clientId);
  }

  get canSignIn(): boolean {
    return this.signInProviders.length > 0;
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Called after a sync that brought new mail worth a notification. */
  onNewMail(listener: (alerts: MailAlert[]) => void): () => void {
    this.mailListeners.add(listener);
    return () => this.mailListeners.delete(listener);
  }

  /** Tells the listeners about new mail from `results`. Not called for the first sync or Load older mail. */
  private async announce(results: ProcessResult[]) {
    const ids = results.filter((r) => !r.skipped).map((r) => r.messageId);
    if (ids.length === 0 || this.mailListeners.size === 0) return;
    const alerts = await mailAlerts(this.store, this.state, this.ctx.self, ids, { now: Date.now() });
    if (alerts.length) for (const l of this.mailListeners) l(alerts);
  }

  private async changed() {
    await this.refreshState();
    for (const l of this.listeners) l();
  }

  private async refreshState() {
    this.state = materialize(await this.store.events());
  }

  private async loadDemo() {
    for (const m of demoMail()) await processRaw(m.raw, this.ctx, { id: m.id, labels: m.labels });
    this.demoArrival = { due: Date.now() + DEMO_ARRIVAL_MS, done: false };
  }

  /** Demo mode's "sync": delivers the late sample message once it is due. */
  private async syncDemo(): Promise<void> {
    const arrival = this.demoArrival;
    if (!arrival || arrival.done || Date.now() < arrival.due) return;
    arrival.done = true;
    const m = demoArrival(Date.now());
    const result = await processRaw(m.raw, this.ctx, { id: m.id, labels: m.labels });
    await this.changed();
    await this.announce([result]);
  }

  // ── Reads ─────────────────────────────────────────────────────────────────

  conversations(): Promise<ConversationSummary[]> {
    return listConversations(this.store, this.state, this.ctx.self, Date.now());
  }

  timeline(key: string): Promise<TimelineItem[]> {
    return buildTimeline(this.store, this.state, key, this.ctx.self);
  }

  replyDefaults(topicId: string): Promise<ReplyDefaults> {
    return replyDefaults(this.store, this.state, topicId, this.ctx.self);
  }

  async topics(key: string): Promise<TopicInfo[]> {
    const rows: TopicRow[] = await this.store.topicsInConversation(key);
    const shown = new Map<string, TopicInfo>();
    for (const t of rows) {
      const target = this.state.merges.get(t.id) ?? t.id;
      const targetRow = rows.find((r) => r.id === target) ?? t;
      const count = (await this.store.messagesInTopic(t.id)).length;
      const info = shown.get(target) ?? { id: target, name: this.state.topicNames.get(target) ?? targetRow.name, count: 0 };
      info.count += count;
      shown.set(target, info);
    }
    return [...shown.values()].reverse();
  }

  async people(key: string): Promise<Address[]> {
    const seen = new Map<string, Address>();
    for (const m of await this.store.messagesInConversation(key)) {
      for (const a of [m.from, ...m.to, ...m.cc]) if (!this.ctx.self.has(a.address) && !seen.has(a.address)) seen.set(a.address, a);
    }
    return [...seen.values()];
  }

  async files(key: string): Promise<FileInfo[]> {
    const out: FileInfo[] = [];
    for (const m of await this.store.messagesInConversation(key)) {
      for (const a of shownAttachments(m.attachments)) if (a.part !== undefined) out.push({ name: a.filename, size: a.size, at: m.date, messageId: m.id, part: a.part });
    }
    return out.reverse();
  }

  private imageUrls = new Map<string, Promise<string | undefined>>();

  /**
   * A blob: URL for an image attachment, read from the cached raw mail and kept for
   * the session. Undefined when the message is not downloaded or the file is too big
   * to preview (the chat shows a file card instead).
   */
  imageUrl(messageId: string, part: number, size: number): Promise<string | undefined> {
    if (size > MAX_PREVIEW_BYTES) return Promise.resolve(undefined);
    const key = `${messageId}:${part}`;
    let url = this.imageUrls.get(key);
    if (!url) {
      url = (async () => {
        const raw = await this.store.raw(messageId);
        if (!raw) return undefined;
        const file = await extractAttachment(raw, part);
        // HEIC: shown natively on macOS; elsewhere converted to JPEG for viewing (Open still saves the original).
        if (isHeic(file.mimeType, file.filename) && !webviewShowsHeic()) return URL.createObjectURL(await heicToJpeg(file.content));
        return URL.createObjectURL(new Blob([file.content as BlobPart], { type: file.mimeType }));
      })().catch(() => undefined);
      this.imageUrls.set(key, url);
    }
    return url;
  }

  /**
   * Opens an attachment straight from the cached raw mail (no request to the mail provider).
   * Desktop: saved to Downloads under a free name, then opened with its default app.
   * Browser: downloaded.
   */
  async openAttachment(messageId: string, part: number): Promise<string | undefined> {
    const raw = await this.store.raw(messageId);
    if (!raw) throw new Error('This message is not downloaded yet. Sync, then try again.');
    const file = await extractAttachment(raw, part);
    if (isTauri()) {
      const { invoke } = await import('@tauri-apps/api/core');
      return invoke<string>('save_attachment', { name: file.filename, dataBase64: base64(file.content), open: true });
    }
    const url = URL.createObjectURL(new Blob([file.content as BlobPart], { type: file.mimeType }));
    const a = document.createElement('a');
    a.href = url;
    a.download = file.filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    return undefined;
  }

  stats() {
    return this.store.stats();
  }

  // ── Triage: Done, snooze, read state ────────────────────────────────────

  /**
   * Changes labels locally first (so the UI responds at once), then at the mail provider.
   * If Gmail fails, the error surfaces and the next sync's label changes correct the local copy.
   */
  private async relabel(ids: string[], add: string[], remove: string[]): Promise<void> {
    if (ids.length === 0) return;
    for (const id of ids) await this.store.changeLabels(id, add, remove);
    await this.changed();
    if (this.mail) await this.mail.modify(ids, add, remove);
  }

  private async incoming(key: string) {
    return (await this.store.messagesInConversation(key)).filter((m) => !m.outgoing);
  }

  /** Done: leaves Chats until something newer arrives, and archives the chat in Gmail. */
  async markDone(key: string): Promise<void> {
    const messages = await this.store.messagesInConversation(key);
    const last = messages[messages.length - 1];
    if (!last) return;
    await this.log({ kind: 'conversation.done', conversationKey: key, upTo: last.date });
    await this.log({ kind: 'conversation.snooze', conversationKey: key, until: null });
    await this.relabel(
      messages.filter((m) => !m.outgoing && m.inInbox).map((m) => m.id),
      [],
      ['INBOX'],
    );
  }

  /** Back to Chats: undoes Done and snooze, and puts the latest message back in the Gmail Inbox. */
  async moveToInbox(key: string): Promise<void> {
    await this.log({ kind: 'conversation.done', conversationKey: key, upTo: null });
    await this.log({ kind: 'conversation.snooze', conversationKey: key, until: null });
    const last = (await this.incoming(key)).at(-1);
    if (last && !last.inInbox) await this.relabel([last.id], ['INBOX'], []);
  }

  /** Hides the chat until `until`. Gmail's snooze has no public API, so this lives in the synced event log. */
  async snooze(key: string, until: number | null): Promise<void> {
    await this.log({ kind: 'conversation.snooze', conversationKey: key, until });
  }

  async markRead(key: string): Promise<void> {
    await this.relabel(
      (await this.incoming(key)).filter((m) => m.unread).map((m) => m.id),
      [],
      ['UNREAD'],
    );
  }

  async markUnread(key: string): Promise<void> {
    const last = (await this.incoming(key)).at(-1);
    if (last) await this.relabel([last.id], ['UNREAD'], []);
  }

  /** Moves everyone who wrote in a chat to Chats or Feeds. Synced as the user's own choice. */
  async moveSenders(senders: string[], label: 'person' | 'feed'): Promise<void> {
    const ts = Date.now();
    const events = senders.map((sender, i) => ({ id: crypto.randomUUID(), deviceId: this.ctx.deviceId, ts: ts + i, kind: 'feed.override', sender, label }) as LogEvent);
    await this.store.appendEvents(events, false);
    await this.changed();
  }

  async searchConversations(query: string): Promise<Set<string>> {
    return new Set((await this.store.search(query)).map((m) => m.conversationKey));
  }

  // ── Writes ────────────────────────────────────────────────────────────────

  /** Logs a user edit (synced to the user's other devices) and refreshes views. */
  async log(body: UserEventBody): Promise<void> {
    const event = { id: crypto.randomUUID(), deviceId: this.ctx.deviceId, ts: Date.now(), ...body } as LogEvent;
    await this.store.appendEvents([event], false);
    await this.changed();
  }

  /** Builds the email, sends it through Gmail when signed in, and shows it in the chat right away. */
  async send(draft: Draft): Promise<void> {
    const messages = await this.store.messagesInTopic(draft.topicId);
    const last = messages[messages.length - 1];
    const topic = await this.store.topic(draft.topicId);
    const to = draft.chips.filter((c) => c.role === 'to').map((c) => c.address);
    const cc = draft.chips.filter((c) => c.role === 'cc').map((c) => c.address);
    if (to.length === 0 && cc.length === 0) throw new Error('Add at least one recipient.');
    checkSize(draft.attachments);
    const startsNewTopic = !!draft.newTopic?.trim();
    const mime = buildMime({
      from: addr(this.account.address),
      to: to.length ? to : cc,
      cc: to.length ? cc : [],
      subject: replySubject(this.state.topicNames.get(draft.topicId) ?? topic?.name ?? '', draft.newTopic),
      ...(draft.attachments?.length ? { attachments: draft.attachments } : {}),
      text: draft.text,
      ...(last
        ? { replyTo: { messageId: last.messageId, references: [], from: last.from, date: last.date, text: last.text.slice(last.kept[0]?.start ?? 0, last.kept[last.kept.length - 1]?.end ?? last.text.length) } }
        : {}),
    });
    let providerId: string | undefined;
    let threadId: string | undefined;
    if (this.mail) {
      const sent = await this.mail.send(mime, startsNewTopic ? undefined : last?.providerThreadId);
      providerId = sent.id;
      threadId = sent.threadId;
    }
    await processRaw(mime, this.ctx, { ...(providerId ? { id: providerId } : {}), ...(threadId ? { providerThreadId: threadId } : {}), labels: ['SENT'] });
    await this.changed();
  }

  /** Starts a new conversation: a fresh email with its own subject. Returns the chat it landed in. */
  async sendNew(mail: { to: Address[]; cc: Address[]; subject: string; text: string; attachments?: OutgoingAttachment[] }): Promise<string> {
    if (mail.to.length === 0) throw new Error('Add at least one recipient.');
    if (!mail.subject.trim()) throw new Error('Add a subject: it becomes the topic name.');
    checkSize(mail.attachments);
    const mime = buildMime({
      from: addr(this.account.address),
      to: mail.to,
      cc: mail.cc,
      subject: mail.subject.trim(),
      text: mail.text,
      ...(mail.attachments?.length ? { attachments: mail.attachments } : {}),
    });
    let providerId: string | undefined;
    let threadId: string | undefined;
    if (this.mail) {
      const sent = await this.mail.send(mime);
      providerId = sent.id;
      threadId = sent.threadId;
    }
    const result = await processRaw(mime, this.ctx, { ...(providerId ? { id: providerId } : {}), ...(threadId ? { providerThreadId: threadId } : {}), labels: ['SENT'] });
    await this.changed();
    return result.conversationKey;
  }

  // ── Account ───────────────────────────────────────────────────────────────

  /** Desktop sign-in: PKCE + loopback redirect. Tokens go to the OS keychain. */
  async signIn(kind: ProviderKind): Promise<void> {
    const p = PROVIDERS[kind];
    if (!isTauri() || !p.clientId) throw new Error(`Sign-in with ${p.name} needs the desktop app and its client ID in apps/desktop/.env.`);
    const clientId = p.clientId;
    const pkce = await createPkce();
    const state = crypto.randomUUID();
    const { code, redirectUri, state: returned } = await loopbackSignIn(
      (redirectUri) => authorizationUrl({ clientId, redirectUri, challenge: pkce.challenge, state, server: p.server }),
      p.redirectHost,
    );
    if (returned !== state) throw new Error('Sign-in state mismatch.');
    const tokens = await step(`Exchanging the sign-in code with ${p.name}`, () =>
      exchangeCode(fetchImpl, { clientId, ...(p.clientSecret ? { clientSecret: p.clientSecret } : {}), code, verifier: pkce.verifier, redirectUri, server: p.server }),
    );
    if (!tokens.refreshToken) throw new Error(`${p.name} did not return a refresh token. Remove Coast from your account’s connected apps and sign in again.`);
    const address = await step(`Reading your ${p.name} profile`, () => Backend.makeProvider(kind, async () => tokens.accessToken).address());
    await step('Saving the sign-in to the system keychain', async () => {
      await keychainSet(p.refreshKey, tokens.refreshToken!);
      await keychainSet(KEY_PROVIDER, kind);
      await keychainSet(KEY_ACCOUNT, address);
      if ((await keychainGet(KEY_ACCOUNT)) !== address || (await keychainGet(p.refreshKey)) !== tokens.refreshToken) {
        throw new Error('the keychain did not return what was saved');
      }
    });
    // Reopen on this account's database; the app syncs on start.
    location.reload();
  }

  /** Forgets the account on this device (its mail stays in the local database until you sign in again). */
  async signOut(): Promise<void> {
    if (!isTauri()) return;
    for (const key of [KEY_ACCOUNT, KEY_PROVIDER, KEY_LEGACY_TOKENS, ...Object.values(PROVIDERS).map((p) => p.refreshKey)]) await keychainDelete(key);
    location.reload();
  }

  private static makeProvider(kind: ProviderKind, token: () => Promise<string>): MailProvider {
    return kind === 'google' ? gmailProvider(new GmailClient(token, fetchImpl)) : new GraphProvider(token, fetchImpl);
  }

  private async connect(kind: ProviderKind, address: string) {
    const p = PROVIDERS[kind];
    const refreshToken = await Backend.savedRefreshToken(kind);
    if (!refreshToken || !p.clientId) return;
    const clientId = p.clientId;
    // Access tokens live in memory only; the first request refreshes one.
    const token = tokenProvider(
      { accessToken: '', refreshToken, expiresAt: 0 },
      (rt) => refresh(fetchImpl, { clientId, ...(p.clientSecret ? { clientSecret: p.clientSecret } : {}), refreshToken: rt, server: p.server }),
      // Microsoft rotates refresh tokens: keep the newest.
      (t) => {
        if (t.refreshToken && t.refreshToken !== refreshToken) void keychainSet(p.refreshKey, t.refreshToken);
      },
    );
    this.mail = Backend.makeProvider(kind, token);
    this.account = { address, demo: false, provider: kind };
    // Keep the addresses already loaded (aliases); only add the account's.
    this.ctx = { ...this.ctx, self: new Set([...this.ctx.self, address]) };
  }

  private running: Promise<void> | undefined;

  /**
   * Syncs with the mail provider. Only one sync runs at a time: a second call while one is
   * running joins it, so the provider's quota is never spent twice.
   */
  private aliasesChecked = false;

  /**
   * Learns the user's own addresses (Gmail "Send mail as" aliases) once per session.
   * If they changed since the chats were built, rebuilds the chats from the raw cache,
   * so mail sent from an alias shows as the user's and not as a Bcc from someone else.
   */
  private async checkAliases(): Promise<void> {
    if (this.aliasesChecked || !this.mail) return;
    this.aliasesChecked = true;
    try {
      this.providerAliases = await this.mail.aliases();
    } catch {
      // Keep going: sent mail and the user's own choices still identify their addresses.
    }
    await this.refreshSelf();
  }

  private providerAliases: string[] = [];

  /**
   * The user's addresses: the account, aliases the provider lists, addresses they have
   * sent from, and addresses they marked as theirs. If the set changed since the chats
   * were built, rebuilds them, so mail to an alias is not mistaken for a Bcc.
   */
  private async refreshSelf(): Promise<void> {
    const self = [...new Set([this.account.address, ...this.providerAliases, ...(await this.store.sentFromAddresses()), ...this.state.aliases])].sort();
    this.ctx = { ...this.ctx, self: new Set(self) };
    await this.store.setMeta('self_addresses', JSON.stringify(self));
    // Rebuild if the chats were built with a different set of addresses (or it is not known which).
    if ((await this.store.getMeta('built_self')) !== JSON.stringify(self)) {
      if ((await this.store.stats()).messages > 0) await this.rebuild();
      else await this.store.setMeta('built_self', JSON.stringify(self));
    }
  }

  /** At startup: the addresses saved last time, plus aliases the user confirmed and addresses they sent from. */
  private async loadSavedSelf(): Promise<void> {
    const saved = JSON.parse((await this.store.getMeta('self_addresses')) ?? '[]') as string[];
    this.ctx = { ...this.ctx, self: new Set([...this.ctx.self, ...saved, ...this.state.aliases, ...(await this.store.sentFromAddresses())]) };
  }

  /** Rebuilds every chat from the raw cache, and records which addresses it used. */
  private async rebuild(): Promise<void> {
    await rebuildFromRaw(this.ctx);
    await this.store.setMeta('built_self', JSON.stringify([...this.ctx.self].sort()));
  }

  /** The user says an address is theirs (e.g. an alias the provider does not list). Synced with their other edits. */
  async markAsMine(address: string): Promise<void> {
    // Rebuild before telling the UI, so it never reads the chats half-rebuilt.
    const event = { id: crypto.randomUUID(), deviceId: this.ctx.deviceId, ts: Date.now(), kind: 'self.alias', address, mine: true } as LogEvent;
    await this.store.appendEvents([event], false);
    await this.refreshState();
    await this.refreshSelf();
    await this.changed();
  }

  /** Where older mail would load from, or undefined in demo mode / before the first sync. */
  async backfill(): Promise<BackfillState | undefined> {
    if (!this.mail) return undefined;
    return backfillState(this.ctx, this.account.address);
  }

  /**
   * Fetches the next window of older mail and rebuilds the chats.
   * Waits for any running sync first, so the two never spend quota at once.
   */
  async loadOlder(onProgress?: (fetched: number) => void): Promise<LoadOlderResult | undefined> {
    if (!this.mail) return undefined;
    while (this.running) await this.running.catch(() => undefined);
    let result: LoadOlderResult | undefined;
    this.running = (async () => {
      try {
        await this.checkAliases();
        result = await loadOlder(this.mail!, this.ctx, { account: this.account.address, onProgress: (p) => onProgress?.(p.fetched) });
      } finally {
        this.running = undefined;
        await this.changed();
      }
    })();
    await this.running;
    return result;
  }

  sync(onProgress?: (fetched: number) => void): Promise<void> {
    if (!this.mail) return this.account.demo ? this.syncDemo() : Promise.resolve();
    this.running ??= (async () => {
      let results: ProcessResult[] = [];
      // The first sync downloads up to 90 days of mail: none of it is news.
      const firstSync = !(await this.store.cursor(this.account.address));
      try {
        await this.checkAliases();
        results = await syncMail(this.mail!, this.ctx, { account: this.account.address, onProgress: (p) => onProgress?.(p.fetched) });
        // New sent mail can reveal an alias.
        await this.refreshSelf();
      } finally {
        this.running = undefined;
        await this.changed();
      }
      if (!firstSync) await this.announce(results);
    })();
    return this.running;
  }
}

/** Runs one sign-in step and names it in the error, so failures say where they happened. */
async function step<T>(what: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (e) {
    throw new Error(`${what} failed: ${e instanceof Error ? e.message : String(e)}`);
  }
}
