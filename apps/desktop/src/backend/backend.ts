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
  refresh,
  replyDefaults,
  replySubject,
  Store,
  syncGmail,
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
const fetchImpl = ((...args: Parameters<typeof fetch>) => fetch(...args)) as unknown as FetchLike;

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
    const savedAccount = isTauri() ? await keychainGet('account') : null;
    const driver = savedAccount ? await TauriSqlDriver.open() : await SqlJsDriver.create();
    const store = await Store.open(driver);
    const id = deviceId();
    const address = savedAccount ?? DEMO_SELF;
    const backend = new Backend(store, { store, self: new Set([address]), deviceId: id }, { address, demo: !savedAccount });
    if (savedAccount) await backend.connectGmail(savedAccount);
    else if ((await store.conversations()).length === 0) await backend.loadDemo();
    await backend.refreshState();
    return backend;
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
    for (const m of demoMail()) await processRaw(m.raw, this.ctx, { id: m.id });
  }

  // ── Reads ─────────────────────────────────────────────────────────────────

  conversations(): Promise<ConversationSummary[]> {
    return listConversations(this.store, this.state, this.ctx.self);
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

  async files(key: string): Promise<{ name: string; size: number; at: number }[]> {
    const out: { name: string; size: number; at: number }[] = [];
    for (const m of await this.store.messagesInConversation(key)) for (const a of m.attachments) out.push({ name: a.filename, size: a.size, at: m.date });
    return out.reverse();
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
    const startsNewTopic = !!draft.newTopic?.trim();
    const mime = buildMime({
      from: addr(this.account.address),
      to: to.length ? to : cc,
      cc: to.length ? cc : [],
      subject: replySubject(this.state.topicNames.get(draft.topicId) ?? topic?.name ?? '', draft.newTopic),
      text: draft.text,
      ...(last
        ? { replyTo: { messageId: last.messageId, references: [], from: last.from, date: last.date, text: last.text.slice(last.kept[0]?.start ?? 0, last.kept[last.kept.length - 1]?.end ?? last.text.length) } }
        : {}),
    });
    let providerId: string | undefined;
    if (this.gmail) providerId = (await this.gmail.send(mime, startsNewTopic ? undefined : last?.providerThreadId)).id;
    await processRaw(mime, this.ctx, providerId ? { id: providerId } : {});
    await this.changed();
  }

  // ── Account ───────────────────────────────────────────────────────────────

  /** Desktop sign-in: PKCE + loopback redirect. Tokens go to the OS keychain. */
  async signIn(): Promise<void> {
    if (!this.canSignIn || !GOOGLE_CLIENT_ID) throw new Error('Sign-in needs the desktop app and VITE_GOOGLE_CLIENT_ID.');
    const pkce = await createPkce();
    const state = crypto.randomUUID();
    const { code, redirectUri, state: returned } = await loopbackSignIn((redirectUri) => authorizationUrl({ clientId: GOOGLE_CLIENT_ID, redirectUri, challenge: pkce.challenge, state }));
    if (returned !== state) throw new Error('Sign-in state mismatch.');
    const tokens = await exchangeCode(fetchImpl, { clientId: GOOGLE_CLIENT_ID, ...(GOOGLE_CLIENT_SECRET ? { clientSecret: GOOGLE_CLIENT_SECRET } : {}), code, verifier: pkce.verifier, redirectUri });
    await keychainSet('google.tokens', JSON.stringify(tokens));
    const profile = await new GmailClient(async () => tokens.accessToken, fetchImpl).profile();
    await keychainSet('account', profile.emailAddress.toLowerCase());
    // Reopen on the persistent database; the app syncs on start.
    location.reload();
  }

  private async connectGmail(address: string) {
    const saved = await keychainGet('google.tokens');
    if (!saved || !GOOGLE_CLIENT_ID) return;
    const token = tokenProvider(
      JSON.parse(saved) as TokenSet,
      (refreshToken) => refresh(fetchImpl, { clientId: GOOGLE_CLIENT_ID, ...(GOOGLE_CLIENT_SECRET ? { clientSecret: GOOGLE_CLIENT_SECRET } : {}), refreshToken }),
      (t) => void keychainSet('google.tokens', JSON.stringify(t)),
    );
    this.gmail = new GmailClient(token, fetchImpl);
    this.account = { address, demo: false };
    this.ctx = { ...this.ctx, self: new Set([address]) };
  }

  async sync(onProgress?: (fetched: number) => void): Promise<void> {
    if (!this.gmail) return;
    await syncGmail(this.gmail, this.ctx, { account: this.account.address, onProgress: (p) => onProgress?.(p.fetched) });
    await this.changed();
  }
}
