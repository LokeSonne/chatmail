import { normalizeSubject } from './subject.ts';
import type { Address, OutgoingAttachment } from './types.ts';

export interface OutgoingEmail {
  from: Address;
  to: Address[];
  cc: Address[];
  bcc?: Address[];
  subject: string;
  text: string;
  /** When replying: the message being answered. */
  replyTo?: { messageId: string; references: string[]; from: Address; date: number; text: string };
  attachments?: OutgoingAttachment[];
  /** Overrides the generated Message-ID (for tests). */
  messageId?: string;
  date?: number;
  domain?: string;
}

function encodeWord(value: string): string {
  // eslint-disable-next-line no-control-regex
  if (/^[\x20-\x7e]*$/.test(value)) return value;
  return `=?UTF-8?B?${base64(new TextEncoder().encode(value))}?=`;
}

function formatAddress(a: Address): string {
  if (!a.name) return a.address;
  const name = /^[\w .'-]*$/.test(a.name) ? (/[.']/.test(a.name) ? `"${a.name}"` : a.name) : encodeWord(a.name);
  return `${name} <${a.address}>`;
}

export function base64(bytes: Uint8Array): string {
  // Chunked: building one character at a time is slow for multi-megabyte messages.
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += 0x8000) parts.push(String.fromCharCode(...bytes.subarray(i, i + 0x8000)));
  return btoa(parts.join(''));
}

/** Base64url without padding, as the Gmail API expects for `raw`. */
export function base64url(bytes: Uint8Array): string {
  return base64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function wrap76(s: string): string {
  return s.replace(/.{1,76}/g, '$&\r\n').trimEnd();
}

/** Subject for a reply: `Re: <topic>` unless the user started a new topic. */
export function replySubject(topicName: string, newTopic?: string): string {
  if (newTopic && newTopic.trim()) return newTopic.trim();
  return `Re: ${normalizeSubject(topicName)}`;
}

/** The earlier message quoted below the reply, so recipients on other clients see the history. */
export function quoteBlock(from: Address, date: number, text: string): string {
  const when = new Date(date).toUTCString();
  const who = from.name ? `${from.name} <${from.address}>` : from.address;
  return `On ${when}, ${who} wrote:\n${text
    .split('\n')
    .map((l) => (l.startsWith('>') ? `>${l}` : `> ${l}`))
    .join('\n')}`;
}

/** Builds an RFC 5322 message with correct reply headers, ready to send through the provider API. */
export function buildMime(email: OutgoingEmail): string {
  const domain = email.domain ?? email.from.address.split('@')[1] ?? 'localhost';
  const messageId = email.messageId ?? `${globalThis.crypto.randomUUID()}@${domain}`;
  const body = email.replyTo ? `${email.text}\n\n${quoteBlock(email.replyTo.from, email.replyTo.date, email.replyTo.text)}` : email.text;
  const headers = [
    `From: ${formatAddress(email.from)}`,
    `To: ${email.to.map(formatAddress).join(', ')}`,
    ...(email.cc.length ? [`Cc: ${email.cc.map(formatAddress).join(', ')}`] : []),
    ...(email.bcc?.length ? [`Bcc: ${email.bcc.map(formatAddress).join(', ')}`] : []),
    `Subject: ${encodeWord(email.subject)}`,
    `Date: ${new Date(email.date ?? Date.now()).toUTCString()}`,
    `Message-ID: <${messageId}>`,
    ...(email.replyTo
      ? [`In-Reply-To: <${email.replyTo.messageId}>`, `References: ${[...email.replyTo.references, email.replyTo.messageId].map((r) => `<${r}>`).join(' ')}`]
      : []),
    'MIME-Version: 1.0',
  ];
  const textPart = ['Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', wrap76(base64(new TextEncoder().encode(body.replace(/\r?\n/g, '\r\n'))))];
  const files = email.attachments ?? [];
  if (files.length === 0) return `${[...headers, ...textPart].join('\r\n')}\r\n`;

  const boundary = `cm-${globalThis.crypto.randomUUID()}`;
  const parts = [
    textPart.join('\r\n'),
    ...files.map((f) =>
      [
        `Content-Type: ${f.mimeType || 'application/octet-stream'}; name=${quoteParam(f.filename)}`,
        `Content-Disposition: attachment; ${filenameParam(f.filename)}`,
        'Content-Transfer-Encoding: base64',
        '',
        wrap76(base64(f.content)),
      ].join('\r\n'),
    ),
  ];
  return [...headers, `Content-Type: multipart/mixed; boundary="${boundary}"`, '', ...parts.map((p) => `--${boundary}\r\n${p}`), `--${boundary}--`, ''].join('\r\n');
}

/** Gmail's limit for attachments on one message. */
export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;

export function attachmentsSize(files: { content: Uint8Array }[] | undefined): number {
  return (files ?? []).reduce((n, f) => n + f.content.byteLength, 0);
}

function quoteParam(value: string): string {
  // eslint-disable-next-line no-control-regex
  return /^[\x20-\x7e]*$/.test(value) ? `"${value.replace(/["\\]/g, '_')}"` : encodeWord(value);
}

/** RFC 2231: an ASCII fallback plus the exact UTF-8 name for non-ASCII filenames. */
function filenameParam(name: string): string {
  // eslint-disable-next-line no-control-regex
  if (/^[\x20-\x7e]*$/.test(name)) return `filename="${name.replace(/["\\]/g, '_')}"`;
  // eslint-disable-next-line no-control-regex
  const ascii = name.normalize('NFKD').replace(/[^\x20-\x7e]/g, '_');
  return `filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}
