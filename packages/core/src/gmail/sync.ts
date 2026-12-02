import type { PipelineContext, ProcessResult } from '../pipeline.ts';
import { loadOlder, syncMail, type LoadOlderResult, type SyncOptions, type SyncProgress } from '../sync.ts';
import type { GmailClient } from './client.ts';
import { gmailProvider } from './provider.ts';

/** Gmail shorthands for the provider-neutral sync in ../sync.ts. */

export function syncGmail(gmail: GmailClient, ctx: PipelineContext, opts: SyncOptions): Promise<ProcessResult[]> {
  return syncMail(gmailProvider(gmail), ctx, opts);
}

export function loadOlderGmail(gmail: GmailClient, ctx: PipelineContext, opts: { account: string; days?: number; max?: number; onProgress?: (p: SyncProgress) => void }): Promise<LoadOlderResult> {
  return loadOlder(gmailProvider(gmail), ctx, opts);
}
