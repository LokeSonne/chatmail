import type { Store } from '../db/store.ts';
import { HttpError } from '../http.ts';
import { parseMime } from '../mime/parse.ts';
import { processRaw, rebuildFromRaw, type PipelineContext, type ProcessResult } from '../pipeline.ts';
import type { GmailClient } from './client.ts';

export interface SyncProgress {
  fetched: number;
  phase: 'initial' | 'incremental' | 'older';
}

const DAY = 86_400_000;
/** Size of the first sync and of each "Load older mail" step. */
export const WINDOW_DAYS = 90;
export const WINDOW_MAX = 500;
const seconds = (ms: number) => Math.floor(ms / 1000);

/** Meta key for the date (ms) before which mail has not been fetched yet. */
const backfillKey = (account: string) => `backfill_before:${account}`;
const doneKey = (account: string) => `backfill_done:${account}`;

export interface GmailSyncOptions {
  account: string;
  /** First-run window, in Gmail search syntax. Recent mail first; older mail is fetched later. */
  initialQuery?: string;
  maxInitial?: number;
  onProgress?: (p: SyncProgress) => void;
}

/**
 * Brings the local store up to date with Gmail.
 *
 * First run: lists recent messages (newest first), processes them oldest first so
 * threads build in order, and stores Gmail's history ID. Later runs: only the
 * messages added since that history ID.
 */
export async function syncGmail(gmail: GmailClient, ctx: PipelineContext, opts: GmailSyncOptions): Promise<ProcessResult[]> {
  const store: Store = ctx.store;
  const cursor = await store.cursor(opts.account);
  if (cursor) {
    try {
      return await incremental(gmail, ctx, opts, cursor);
    } catch (e) {
      if (!(e instanceof HttpError && e.status === 404)) throw e;
    }
  }
  return initial(gmail, ctx, opts);
}

/**
 * Downloads the listed messages and runs them through the pipeline.
 *
 * Each download is saved as raw MIME before anything else happens, so if sync
 * stops (rate limit, network, app closed) a retry only fetches what is missing.
 * `refs` are newest first, as Gmail lists them; processing runs oldest first so
 * parents exist before their replies.
 */
async function fetchAndProcess(gmail: GmailClient, ctx: PipelineContext, refs: { id: string; threadId: string }[], opts: GmailSyncOptions, phase: SyncProgress['phase']) {
  const store = ctx.store;
  const pending: { id: string; threadId: string }[] = [];
  let fetched = 0;
  for (const ref of refs) {
    if (await store.hasMessage(ref.id)) continue;
    if (!(await store.raw(ref.id))) {
      const m = await gmail.getRaw(ref.id);
      await store.putRaw(m.id, m.raw, (ctx.now ?? Date.now)(), { threadId: m.threadId, labels: m.labelIds });
      fetched++;
      opts.onProgress?.({ fetched, phase });
    }
    pending.push(ref);
  }
  const results: ProcessResult[] = [];
  for (const ref of pending.reverse()) {
    const raw = (await store.raw(ref.id))!;
    const meta = await store.rawMeta(ref.id);
    results.push(await processRaw(raw, ctx, { id: ref.id, providerThreadId: ref.threadId, labels: meta?.labels ?? [] }));
  }
  return results;
}

/** Lists up to `max` message refs for a query, newest first. */
async function listUpTo(gmail: GmailClient, query: string, max: number): Promise<{ id: string; threadId: string }[]> {
  const refs: { id: string; threadId: string }[] = [];
  let pageToken: string | undefined;
  do {
    const page = await gmail.listMessages(query, pageToken, Math.min(100, max));
    refs.push(...page.messages);
    pageToken = page.nextPageToken;
  } while (pageToken && refs.length < max);
  return refs.slice(0, max);
}

/** Downloads refs into the raw cache without processing them. Returns the oldest Date header seen (ms). */
async function download(gmail: GmailClient, ctx: PipelineContext, refs: { id: string; threadId: string }[], opts: { onProgress?: (p: SyncProgress) => void }, phase: SyncProgress['phase']): Promise<{ fetched: number; oldest?: number }> {
  let fetched = 0;
  let oldest: number | undefined;
  for (const ref of refs) {
    let raw = await ctx.store.raw(ref.id);
    if (!raw) {
      const m = await gmail.getRaw(ref.id);
      await ctx.store.putRaw(m.id, m.raw, (ctx.now ?? Date.now)(), { threadId: m.threadId, labels: m.labelIds });
      raw = m.raw;
      fetched++;
      opts.onProgress?.({ fetched, phase });
    }
    const date = (await parseMime(raw, { id: ref.id })).date;
    if (date > 0 && (oldest === undefined || date < oldest)) oldest = date;
  }
  return { fetched, ...(oldest !== undefined ? { oldest } : {}) };
}

async function initial(gmail: GmailClient, ctx: PipelineContext, opts: GmailSyncOptions): Promise<ProcessResult[]> {
  const profile = await gmail.profile();
  const now = (ctx.now ?? Date.now)();
  const since = now - WINDOW_DAYS * DAY;
  const max = opts.maxInitial ?? WINDOW_MAX;
  const refs = await listUpTo(gmail, opts.initialQuery ?? `after:${seconds(since)} -in:chats`, max);
  const results = await fetchAndProcess(gmail, ctx, refs, opts, 'initial');
  // If the window held more than `max`, older mail starts at the oldest message fetched.
  let before = since;
  if (refs.length >= max) {
    const dates = (await Promise.all(results.map((r) => ctx.store.message(r.messageId)))).map((m) => m?.date ?? now).filter((d) => d > 0);
    if (dates.length) before = Math.min(...dates);
  }
  await ctx.store.setMeta(backfillKey(opts.account), String(before));
  await ctx.store.setCursor(opts.account, profile.historyId);
  return results;
}

export interface BackfillState {
  /** Mail before this date (ms) has not been fetched. */
  before: number;
  /** False once Gmail has nothing older. */
  hasOlder: boolean;
}

/** Where loading older mail would continue from. Installs from before this feature fall back to the oldest stored message. */
export async function backfillState(ctx: PipelineContext, account: string): Promise<BackfillState | undefined> {
  const saved = await ctx.store.getMeta(backfillKey(account));
  const before = saved ? Number(saved) : (await ctx.store.stats()).oldest ?? undefined;
  if (before === undefined || before === null) return undefined;
  return { before, hasOlder: (await ctx.store.getMeta(doneKey(account))) !== '1' };
}

export interface LoadOlderResult extends BackfillState {
  fetched: number;
}

/**
 * Fetches the next window of older mail: the 90 days before what is already
 * stored, at most 500 messages. If those 90 days are empty, skips the gap and
 * takes the newest 500 messages before it. Then rebuilds every chat from the
 * raw cache, so old mail threads in date order with the replies already there.
 */
export async function loadOlderGmail(gmail: GmailClient, ctx: PipelineContext, opts: { account: string; days?: number; max?: number; onProgress?: (p: SyncProgress) => void }): Promise<LoadOlderResult> {
  const state = await backfillState(ctx, opts.account);
  const before = state?.before ?? (ctx.now ?? Date.now)();
  const days = opts.days ?? WINDOW_DAYS;
  const max = opts.max ?? WINDOW_MAX;
  const after = before - days * DAY;

  let refs = await listUpTo(gmail, `before:${seconds(before)} after:${seconds(after)} -in:chats`, max);
  let windowStart = after;
  if (refs.length === 0) {
    // Nothing in this window: jump straight to the next mail before it, wherever it is.
    refs = await listUpTo(gmail, `before:${seconds(before)} -in:chats`, max);
    windowStart = Number.NEGATIVE_INFINITY;
  }
  const { fetched, oldest } = await download(gmail, ctx, refs, opts, 'older');

  // Continue from the window start, or from the oldest message when the window was cut short.
  let next = refs.length >= max || windowStart === Number.NEGATIVE_INFINITY ? (oldest ?? before) : windowStart;
  if (next >= before) next = before - 1;
  const hasOlder = (await gmail.listMessages(`before:${seconds(next)} -in:chats`, undefined, 1)).messages.length > 0;

  if (fetched > 0) await rebuildFromRaw(ctx);
  await ctx.store.setMeta(backfillKey(opts.account), String(next));
  await ctx.store.setMeta(doneKey(opts.account), hasOlder ? '0' : '1');
  return { fetched, before: next, hasOlder };
}

async function incremental(gmail: GmailClient, ctx: PipelineContext, opts: GmailSyncOptions, startHistoryId: string): Promise<ProcessResult[]> {
  const refs: { id: string; threadId: string }[] = [];
  const labelChanges = new Map<string, string[]>();
  let pageToken: string | undefined;
  let historyId = startHistoryId;
  do {
    const page = await gmail.history(startHistoryId, pageToken);
    refs.push(...page.added);
    for (const c of page.labels) labelChanges.set(c.id, c.labelIds);
    historyId = page.historyId;
    pageToken = page.nextPageToken;
  } while (pageToken);
  // Read and archive changes made anywhere (Gmail web, phone) flow into messages we already have.
  for (const [id, labels] of labelChanges) if (await ctx.store.raw(id)) await ctx.store.setLabels(id, labels);
  // history lists oldest first; fetchAndProcess expects newest first.
  const results = await fetchAndProcess(gmail, ctx, refs.reverse(), opts, 'incremental');
  await ctx.store.setCursor(opts.account, historyId);
  return results;
}
