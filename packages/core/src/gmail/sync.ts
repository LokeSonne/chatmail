import type { Store } from '../db/store.ts';
import { HttpError } from '../http.ts';
import { processRaw, type PipelineContext, type ProcessResult } from '../pipeline.ts';
import type { GmailClient } from './client.ts';

export interface SyncProgress {
  fetched: number;
  phase: 'initial' | 'incremental';
}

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

async function fetchAndProcess(gmail: GmailClient, ctx: PipelineContext, refs: { id: string; threadId: string }[], opts: GmailSyncOptions, phase: SyncProgress['phase']) {
  const results: ProcessResult[] = [];
  const fetched: { raw: Uint8Array; id: string; threadId: string; internal: number }[] = [];
  for (const ref of refs) {
    if (await ctx.store.hasMessage(ref.id)) continue;
    const m = await gmail.getRaw(ref.id);
    fetched.push({ raw: m.raw, id: m.id, threadId: m.threadId, internal: fetched.length });
    opts.onProgress?.({ fetched: fetched.length, phase });
  }
  // Gmail lists newest first; process oldest first so parents exist before replies.
  for (const f of fetched.reverse()) results.push(await processRaw(f.raw, ctx, { id: f.id, providerThreadId: f.threadId }));
  return results;
}

async function initial(gmail: GmailClient, ctx: PipelineContext, opts: GmailSyncOptions): Promise<ProcessResult[]> {
  const profile = await gmail.profile();
  const refs: { id: string; threadId: string }[] = [];
  let pageToken: string | undefined;
  const max = opts.maxInitial ?? 500;
  do {
    const page = await gmail.listMessages(opts.initialQuery ?? 'newer_than:90d -in:chats', pageToken);
    refs.push(...page.messages);
    pageToken = page.nextPageToken;
  } while (pageToken && refs.length < max);
  const results = await fetchAndProcess(gmail, ctx, refs.slice(0, max), opts, 'initial');
  await ctx.store.setCursor(opts.account, profile.historyId);
  return results;
}

async function incremental(gmail: GmailClient, ctx: PipelineContext, opts: GmailSyncOptions, startHistoryId: string): Promise<ProcessResult[]> {
  const refs: { id: string; threadId: string }[] = [];
  let pageToken: string | undefined;
  let historyId = startHistoryId;
  do {
    const page = await gmail.history(startHistoryId, pageToken);
    refs.push(...page.added);
    historyId = page.historyId;
    pageToken = page.nextPageToken;
  } while (pageToken);
  // history lists oldest first; fetchAndProcess expects newest first.
  const results = await fetchAndProcess(gmail, ctx, refs.reverse(), opts, 'incremental');
  await ctx.store.setCursor(opts.account, historyId);
  return results;
}
