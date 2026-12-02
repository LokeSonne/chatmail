/** A mailbox address as it appears in a header. `address` is always lower-cased. */
export interface Address {
  name: string;
  address: string;
}

/** The parts of an email the pipeline needs, extracted from raw MIME. */
export interface ParsedMessage {
  /** Our stable ID: the provider's message ID. */
  id: string;
  /** Provider thread ID, when the provider has one (Gmail does). */
  providerThreadId?: string;
  /** The provider says the user sent this (Gmail's SENT label), whatever address it was sent from. */
  sentByUser?: boolean;
  /** Provider labels when known (Gmail: INBOX, UNREAD, SENT, …). Empty = unknown. */
  labels?: string[];
  /** RFC 5322 Message-ID without angle brackets, lower-cased. */
  messageId: string;
  inReplyTo?: string;
  references: string[];
  subject: string;
  from: Address;
  to: Address[];
  cc: Address[];
  replyTo: Address[];
  date: number;
  /** All header names lower-cased; repeated headers keep the first value. */
  headers: Record<string, string>;
  text: string;
  html?: string;
  attachments: AttachmentMeta[];
}

export interface AttachmentMeta {
  filename: string;
  mimeType: string;
  size: number;
  contentId?: string;
  /** Position among the message's MIME attachments; used to extract it from the raw mail. */
  part?: number;
  /** Shown inside the HTML body (signature logos, pasted images), not a file the sender attached. */
  inline?: boolean;
}

/** A file to send. */
export interface OutgoingAttachment {
  filename: string;
  mimeType: string;
  content: Uint8Array;
}

export type FeedLabel = 'person' | 'feed';
export type LineLabel = 'reply' | 'quote' | 'signature' | 'footer';

/** Character range [start, end) in a message's plain text. */
export interface TextRange {
  start: number;
  end: number;
}

export interface TrimResult {
  /** Ranges of the text to show. Everything else sits behind "Show original". */
  kept: TextRange[];
  /** What was hidden, for the "… · Show original" label. */
  hidden: { quote: number; signature: number; footer: number };
  confidence: number;
}

export interface FeedResult {
  label: FeedLabel;
  confidence: number;
  /** Why: the signals that fired, in plain words. Shown to the user and kept in the decision. */
  signals?: string[];
}
