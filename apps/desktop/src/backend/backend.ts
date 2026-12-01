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
  syncGmail,
  loadOlderGmail,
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
  attachmentsSize,
  MAX_ATTACHMENT_BYTES,
  base64,
} from '@chatmail/core';
import { DEMO_SELF, demoMail } from './demo.ts';
import { SqlJsDriver } from './sqljs.ts';
import { isTauri, keychainGet, keychainSet, loopbackSignIn, TauriSqlDriver } from './tauri.ts';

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

function checkSize(files: OutgoingAttachment[] | undefined) {
  const total = attachmentsSize(files);
  if (total > MAX_ATTACHMENT_BYTES) throw new Error(`Attachments total ${(total / 1024 / 1024).toFixed(1)} MB; Gmail allows 25 MB per email.`);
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

const GOOGLE_CLIENT_ID = import.meta.env['VITE_GOOGLE_CLIENT_ID'] as string | undefined;
const GOOGLE_CLIENT_SECRET = import.meta.env['VITE_GOOGLE_CLIENT_SECRET'] as string | undefined;
/**
 * In the desktop app, Google requests go through Tauri's HTTP plugin (Rust), so the
 * webview's cross-origin rules never apply. In a plain browser, the normal fetch.
 */
const fetchImpl: FetchLike = async (url, init) => {
  if (isTauri()) {
    const { fetch: tauriFetch } = await import('@tauri-apps/plugin-http');
    return tauriFetch(url, init as RequestInit) as never;
  }
  return fetch(url, init as RequestInit) as never;
};

/** Keychain entries. Only small values: Windows Credential Manager caps a secret at 2.5 KB. */
const KEY_ACCOUNT = 'account';
const KEY_REFRESH = 'google.refresh';
const KEY_LEGACY_TOKENS = 'google.tokens';

/**
 * Everything the UI needs, on top of @chatmail/core. One instance per app window.
 * Demo mode runs the real pipeline over sample mail in an in-memory database.
 */
export class Backend {
  private state: ViewState = materialize([]);
  private gmail: GmailClient | undefined;
  private listeners = new Set<() => void>();

  private constructor(
    readonly store: Store,
    private ctx: PipelineContext,
    public account: { address: string; demo: boolean },
  ) {}

  static async create(): Promise<Backend> {
    // Signed in: the persistent database. Otherwise: demo mail in memory, so it never mixes with real mail.
    let savedAccount = isTauri() ? await keychainGet(KEY_ACCOUNT) : null;
    let notice: string | undefined;
    if (savedAccount && !(await Backend.savedRefreshToken())) {
      notice = `Signed in as ${savedAccount}, but the saved sign-in is missing from the system keychain. Sign in again.`;
      savedAccount = null;
    }
    const driver = savedAccount ? await TauriSqlDriver.open() : await SqlJsDriver.create();
    const store = await Store.open(driver);
    const id = deviceId();
    const address = savedAccount ?? DEMO_SELF;
    const backend = new Backend(store, { store, self: new Set([address]), deviceId: id }, { address, demo: !savedAccount });
    // A schema upgrade that adds derived fields rebuilds the chats from the raw cache.
    if (store.capabilities.rebuild) await rebuildFromRaw(backend.ctx);
    if (savedAccount) await backend.connectGmail(savedAccount);
    else if ((await store.conversations()).length === 0) await backend.loadDemo();
    backend.notice = notice;
    await backend.refreshState();
    return backend;
  }

  /** A problem the UI should show, e.g. a sign-in that could not be restored. */
  notice: string | undefined;

  private static async savedRefreshToken(): Promise<string | undefined> {
    const refreshToken = await keychainGet(KEY_REFRESH);
    if (refreshToken) return refreshToken;
    // Builds before this fix stored the whole token set.
    const legacy = await keychainGet(KEY_LEGACY_TOKENS);
    return legacy ? (JSON.parse(legacy) as TokenSet).refreshToken : undefined;
  }

  get self(): ReadonlySet<string> {
    return this.ctx.self;
  }

  get canSignIn(): boolean {
    return isTauri() && !!GOOGLE_CLIENT_ID;
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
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
      for (const a of m.attachments) if (!a.inline && a.part !== undefined) out.push({ name: a.filename, size: a.size, at: m.date, messageId: m.id, part: a.part });
    }
    return out.reverse();
  }

  /**
   * Opens an attachment straight from the cached raw mail (no Gmail request).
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
   * Changes labels locally first (so the UI responds at once), then in Gmail.
   * If Gmail fails, the error surfaces and the next sync's label changes correct the local copy.
   */
  private async relabel(ids: string[], add: string[], remove: string[]): Promise<void> {
    if (ids.length === 0) return;
    for (const id of ids) await this.store.changeLabels(id, add, remove);
    await this.changed();
    if (this.gmail) await this.gmail.batchModify(ids, add, remove);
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
    if (this.gmail) {
      const sent = await this.gmail.send(mime, startsNewTopic ? undefined : last?.providerThreadId);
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
    if (this.gmail) {
      const sent = await this.gmail.send(mime);
      providerId = sent.id;
      threadId = sent.threadId;
    }
    const result = await processRaw(mime, this.ctx, { ...(providerId ? { id: providerId } : {}), ...(threadId ? { providerThreadId: threadId } : {}), labels: ['SENT'] });
    await this.changed();
    return result.conversationKey;
  }

  // ── Account ───────────────────────────────────────────────────────────────

  /** Desktop sign-in: PKCE + loopback redirect. Tokens go to the OS keychain. */
  async signIn(): Promise<void> {
    if (!this.canSignIn || !GOOGLE_CLIENT_ID) throw new Error('Sign-in needs the desktop app and VITE_GOOGLE_CLIENT_ID.');
    const pkce = await createPkce();
    const state = crypto.randomUUID();
    const { code, redirectUri, state: returned } = await loopbackSignIn((redirectUri) => authorizationUrl({ clientId: GOOGLE_CLIENT_ID, redirectUri, challenge: pkce.challenge, state }));
    if (returned !== state) throw new Error('Sign-in state mismatch.');
    const tokens = await step('Exchanging the sign-in code with Google', () =>
      exchangeCode(fetchImpl, { clientId: GOOGLE_CLIENT_ID, ...(GOOGLE_CLIENT_SECRET ? { clientSecret: GOOGLE_CLIENT_SECRET } : {}), code, verifier: pkce.verifier, redirectUri }),
    );
    if (!tokens.refreshToken) throw new Error('Google did not return a refresh token. Remove Chatmail from your Google account’s third-party access and sign in again.');
    const profile = await step('Reading your Gmail profile', () => new GmailClient(async () => tokens.accessToken, fetchImpl).profile());
    const address = profile.emailAddress.toLowerCase();
    await step('Saving the sign-in to the system keychain', async () => {
      await keychainSet(KEY_REFRESH, tokens.refreshToken!);
      await keychainSet(KEY_ACCOUNT, address);
      if ((await keychainGet(KEY_ACCOUNT)) !== address || (await keychainGet(KEY_REFRESH)) !== tokens.refreshToken) {
        throw new Error('the keychain did not return what was saved');
      }
    });
    // Reopen on the persistent database; the app syncs on start.
    location.reload();
  }

  private async connectGmail(address: string) {
    const refreshToken = await Backend.savedRefreshToken();
    if (!refreshToken || !GOOGLE_CLIENT_ID) return;
    // Access tokens live in memory only; the first request refreshes one.
    const token = tokenProvider(
      { accessToken: '', refreshToken, expiresAt: 0 },
      (rt) => refresh(fetchImpl, { clientId: GOOGLE_CLIENT_ID, ...(GOOGLE_CLIENT_SECRET ? { clientSecret: GOOGLE_CLIENT_SECRET } : {}), refreshToken: rt }),
      (t) => {
        if (t.refreshToken && t.refreshToken !== refreshToken) void keychainSet(KEY_REFRESH, t.refreshToken);
      },
    );
    this.gmail = new GmailClient(token, fetchImpl);
    this.account = { address, demo: false };
    this.ctx = { ...this.ctx, self: new Set([address]) };
  }

  private running: Promise<void> | undefined;

  /**
   * Syncs with Gmail. Only one sync runs at a time: a second call while one is
   * running joins it, so the user's Gmail quota is never spent twice.
   */
  private aliasesChecked = false;

  /**
   * Learns the user's own addresses (Gmail "Send mail as" aliases) once per session.
   * If they changed since the chats were built, rebuilds the chats from the raw cache,
   * so mail sent from an alias shows as the user's and not as a Bcc from someone else.
   */
  private async checkAliases(): Promise<void> {
    if (this.aliasesChecked || !this.gmail) return;
    this.aliasesChecked = true;
    let aliases: string[] = [];
    try {
      aliases = await this.gmail.sendAs();
    } catch {
      // Keep going with the account address; SENT labels still identify the user's mail.
    }
    const self = [...new Set([this.account.address, ...aliases])].sort();
    this.ctx = { ...this.ctx, self: new Set(self) };
    const saved = await this.store.getMeta('self_addresses');
    if (saved !== JSON.stringify(self)) {
      if ((await this.store.stats()).messages > 0) await rebuildFromRaw(this.ctx);
      await this.store.setMeta('self_addresses', JSON.stringify(self));
    }
  }

  /** Where older mail would load from, or undefined in demo mode / before the first sync. */
  async backfill(): Promise<BackfillState | undefined> {
    if (!this.gmail) return undefined;
    return backfillState(this.ctx, this.account.address);
  }

  /**
   * Fetches the next window of older mail and rebuilds the chats.
   * Waits for any running sync first, so the two never spend quota at once.
   */
  async loadOlder(onProgress?: (fetched: number) => void): Promise<LoadOlderResult | undefined> {
    if (!this.gmail) return undefined;
    while (this.running) await this.running.catch(() => undefined);
    let result: LoadOlderResult | undefined;
    this.running = (async () => {
      try {
        await this.checkAliases();
        result = await loadOlderGmail(this.gmail!, this.ctx, { account: this.account.address, onProgress: (p) => onProgress?.(p.fetched) });
      } finally {
        this.running = undefined;
        await this.changed();
      }
    })();
    await this.running;
    return result;
  }

  sync(onProgress?: (fetched: number) => void): Promise<void> {
    if (!this.gmail) return Promise.resolve();
    this.running ??= (async () => {
      try {
        await this.checkAliases();
        await syncGmail(this.gmail!, this.ctx, { account: this.account.address, onProgress: (p) => onProgress?.(p.fetched) });
      } finally {
        this.running = undefined;
        await this.changed();
      }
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
