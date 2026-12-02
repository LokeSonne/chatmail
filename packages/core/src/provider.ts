/**
 * A mail provider (Gmail, Microsoft Graph) as the rest of the core sees it.
 *
 * Read and folder state is expressed as Gmail-style labels, whatever the provider:
 * `INBOX` (in the inbox), `SENT` (sent by the user), `UNREAD`. Providers map
 * their own model onto these, so the pipeline, views and triage stay provider-free.
 */

export type ProviderKind = 'google' | 'microsoft';

export interface MessageRef {
  id: string;
  threadId?: string;
}

export interface FetchedMessage {
  id: string;
  threadId?: string;
  labels: string[];
  raw: Uint8Array;
}

export interface Changes {
  /** Messages added or modified since the cursor. Unknown ones are fetched. */
  refs: MessageRef[];
  /** Current labels of messages that changed (read, archived, moved). */
  labels: { id: string; labels: string[] }[];
  cursor: string;
}

/** Thrown by `changes` when the cursor is too old; sync then starts over. */
export class CursorExpired extends Error {
  constructor() {
    super('sync cursor expired');
  }
}

export interface MailProvider {
  readonly kind: ProviderKind;
  /** Largest MIME message the provider accepts through `send`, in bytes. */
  readonly maxSendBytes: number;
  /** The account's primary address. */
  address(): Promise<string>;
  /** Every address the user sends from (aliases), lower-cased. May be just the primary one. */
  aliases(): Promise<string[]>;
  /** Messages received in [after, before), newest first, at most `max`. Spam, trash and drafts excluded. */
  list(window: { after?: number; before?: number; max: number }): Promise<MessageRef[]>;
  fetch(ref: MessageRef): Promise<FetchedMessage>;
  /** A cursor for "changes from now on". Take it before listing, so nothing slips between. */
  startCursor(): Promise<string>;
  changes(cursor: string): Promise<Changes>;
  /** Sends MIME so it lands in the user's sent mail. The ID is unknown for some providers. */
  send(mime: string, threadId?: string): Promise<{ id?: string; threadId?: string }>;
  /** Applies label changes: remove INBOX = archive, add INBOX = back to inbox, add/remove UNREAD. */
  modify(ids: string[], add: string[], remove: string[]): Promise<void>;
}
