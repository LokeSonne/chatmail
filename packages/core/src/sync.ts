import { parseMime } from './mime/parse.ts';
import { processRaw, rebuildFromRaw, type PipelineContext, type ProcessResult } from './pipeline.ts';
import { CursorExpired, type MailProvider, type MessageRef } from './provider.ts';

export interface SyncProgress {
  fetched: number;
  phase: 'initial' | 'incremental' | 'older';
}

const DAY = 86_400_000;
/** Size of the first sync and of each "Load older mail" step. */
export const WINDOW_DAYS = 90;
export const WINDOW_MAX = 500;

/** Meta key for the date (ms) before which mail has not been fetched yet. */
const backfillKey = (account: string) => `backfill_before:${account}`;
const doneKey = (account: string) => `backfill_done:${account}`;

export interface SyncOptions {
  account: string;
  maxInitial?: number;
  onProgress?: (p: SyncProgress) => void;
}

/**
 * Brings the local store up to date with the provider.
 *
 * First run: lists the last 90 days (newest first, at most 500), processes them
 * oldest first so threads build in order, and keeps a change cursor. Later runs:
 * only what changed since the cursor, including read and archive changes made elsewhere.
 */
export async function syncMail(provider: MailProvider, ctx: PipelineContext, opts: SyncOptions): Promise<ProcessResult[]> {
  const cursor = await ctx.store.cursor(opts.account);
  if (cursor) {
    try {
      return await incremental(provider, ctx, opts, cursor);
    } catch (e) {
      if (!(e instanceof CursorExpired)) throw e;
    }
  }
  return initial(provider, ctx, opts);
}

/**
 * Downloads the listed messages and runs them through the pipeline.
 *
 * Each download is saved as raw MIME before anything else happens, so if sync
 * stops (rate limit, network, app closed) a retry only fetches what is missing.
 * `refs` are newest first; processing runs oldest first so parents exist before replies.
 */
async function fetchAndProcess(provider: MailProvider, ctx: PipelineContext, refs: MessageRef[], opts: SyncOptions, phase: SyncProgress['phase']) {
  const store = ctx.store;
  const pending: MessageRef[] = [];
  let fetched = 0;
  for (const ref of refs) {
    if (await store.hasMessage(ref.id)) continue;
    if (!(await store.raw(ref.id))) {
      const m = await provider.fetch(ref);
      const meta = { ...(m.threadId ? { threadId: m.threadId } : {}), labels: m.labels };
      fetched++;
      opts.onProgress?.({ fetched, phase });
      // Mail the app sent without learning its ID is stored under its Message-ID: adopt the provider's copy.
      const messageId = (await parseMime(m.raw, { id: m.id })).messageId;
      if (messageId && messageId !== m.id && (await store.hasMessage(messageId))) {
        await store.rekeyMessage(messageId, m.id, m.raw, meta, (ctx.now ?? Date.now)());
        continue;
      }
      await store.putRaw(m.id, m.raw, (ctx.now ?? Date.now)(), meta);
    }
    pending.push(ref);
  }
  const results: ProcessResult[] = [];
  for (const ref of pending.reverse()) {
    const raw = (await store.raw(ref.id))!;
    const meta = await store.rawMeta(ref.id);
    results.push(await processRaw(raw, ctx, { id: ref.id, ...(meta?.threadId ? { providerThreadId: meta.threadId } : {}), labels: meta?.labels ?? [] }));
  }
  return results;
}

/** Downloads refs into the raw cache without processing them. Returns the oldest Date header seen (ms). */
async function download(provider: MailProvider, ctx: PipelineContext, refs: MessageRef[], opts: { onProgress?: (p: SyncProgress) => void }, phase: SyncProgress['phase']): Promise<{ fetched: number; oldest?: number }> {
  let fetched = 0;
  let oldest: number | undefined;
  for (const ref of refs) {
    let raw = await ctx.store.raw(ref.id);
    if (!raw) {
      const m = await provider.fetch(ref);
      await ctx.store.putRaw(m.id, m.raw, (ctx.now ?? Date.now)(), { ...(m.threadId ? { threadId: m.threadId } : {}), labels: m.labels });
      raw = m.raw;
      fetched++;
      opts.onProgress?.({ fetched, phase });
    }
    const date = (await parseMime(raw, { id: ref.id })).date;
    if (date > 0 && (oldest === undefined || date < oldest)) oldest = date;
  }
  return { fetched, ...(oldest !== undefined ? { oldest } : {}) };
}

async function initial(provider: MailProvider, ctx: PipelineContext, opts: SyncOptions): Promise<ProcessResult[]> {
  const cursor = await provider.startCursor();
  const now = (ctx.now ?? Date.now)();
  const since = now - WINDOW_DAYS * DAY;
  const max = opts.maxInitial ?? WINDOW_MAX;
  const refs = await provider.list({ after: since, max });
  const results = await fetchAndProcess(provider, ctx, refs, opts, 'initial');
  // If the window held more than `max`, older mail starts at the oldest message fetched.
  let before = since;
  if (refs.length >= max) {
    const dates = (await Promise.all(results.map((r) => ctx.store.message(r.messageId)))).map((m) => m?.date ?? now).filter((d) => d > 0);
    if (dates.length) before = Math.min(...dates);
  }
  await ctx.store.setMeta(backfillKey(opts.account), String(before));
  await ctx.store.setCursor(opts.account, cursor);
  return results;
}

async function incremental(provider: MailProvider, ctx: PipelineContext, opts: SyncOptions, cursor: string): Promise<ProcessResult[]> {
  const changes = await provider.changes(cursor);
  // Read and archive changes made anywhere flow into messages we already have.
  for (const c of changes.labels) if (await ctx.store.raw(c.id)) await ctx.store.setLabels(c.id, c.labels);
  // Changes come oldest first; fetchAndProcess expects newest first.
  const fresh: MessageRef[] = [];
  for (const ref of changes.refs) if (!(await ctx.store.hasMessage(ref.id))) fresh.push(ref);
  const results = await fetchAndProcess(provider, ctx, fresh.reverse(), opts, 'incremental');
  await ctx.store.setCursor(opts.account, changes.cursor);
  return results;
}

export interface BackfillState {
  /** Mail before this date (ms) has not been fetched. */
  before: number;
  /** False once the provider has nothing older. */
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
export async function loadOlder(provider: MailProvider, ctx: PipelineContext, opts: { account: string; days?: number; max?: number; onProgress?: (p: SyncProgress) => void }): Promise<LoadOlderResult> {
  const state = await backfillState(ctx, opts.account);
  const before = state?.before ?? (ctx.now ?? Date.now)();
  const days = opts.days ?? WINDOW_DAYS;
  const max = opts.max ?? WINDOW_MAX;
  const after = before - days * DAY;

  let refs = await provider.list({ before, after, max });
  let windowStart = after;
  if (refs.length === 0) {
    // Nothing in this window: jump straight to the next mail before it, wherever it is.
    refs = await provider.list({ before, max });
    windowStart = Number.NEGATIVE_INFINITY;
  }
  const { fetched, oldest } = await download(provider, ctx, refs, opts, 'older');

  // Continue from the window start, or from the oldest message when the window was cut short.
  let next = refs.length >= max || windowStart === Number.NEGATIVE_INFINITY ? (oldest ?? before) : windowStart;
  if (next >= before) next = before - 1;
  const hasOlder = (await provider.list({ before: next, max: 1 })).length > 0;

  if (fetched > 0) await rebuildFromRaw(ctx);
  await ctx.store.setMeta(backfillKey(opts.account), String(next));
  await ctx.store.setMeta(doneKey(opts.account), hasOlder ? '0' : '1');
  return { fetched, before: next, hasOlder };
}
