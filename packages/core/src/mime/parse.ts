import PostalMime from 'postal-mime';
import { addr } from '../address.ts';
import type { Address, ParsedMessage } from '../types.ts';

/** Splits a References / In-Reply-To header into bare, lower-cased message IDs. */
export function parseMessageIds(header: string | undefined): string[] {
  if (!header) return [];
  const ids = header.match(/<[^<>\s]+>/g);
  if (ids) return ids.map(stripId);
  return header.split(/\s+/).filter(Boolean).map(stripId);
}

export function stripId(id: string): string {
  return id.trim().replace(/^</, '').replace(/>$/, '').toLowerCase();
}

type PostalAddress = { name?: string; address?: string; group?: PostalAddress[] };

function toAddresses(list: PostalAddress[] | PostalAddress | undefined): Address[] {
  if (!list) return [];
  const arr = Array.isArray(list) ? list : [list];
  const out: Address[] = [];
  for (const a of arr) {
    if (a.group) out.push(...toAddresses(a.group));
    else if (a.address) out.push(addr(a.address, a.name ?? ''));
  }
  return out;
}

export interface ParseOptions {
  /** Provider message ID (e.g. Gmail's `id`). Defaults to the Message-ID header. */
  id?: string;
  providerThreadId?: string;
  sentByUser?: boolean;
  labels?: string[];
}

/** Parses raw RFC 822 bytes or text into the fields the pipeline uses. */
export async function parseMime(raw: string | ArrayBuffer | Uint8Array, options: ParseOptions = {}): Promise<ParsedMessage> {
  const email = await PostalMime.parse(raw as string | ArrayBuffer);
  const headers: Record<string, string> = {};
  for (const h of email.headers ?? []) {
    const key = h.key.toLowerCase();
    if (!(key in headers)) headers[key] = h.value;
  }
  const messageId = stripId(email.messageId ?? headers['message-id'] ?? options.id ?? '');
  const inReplyTo = parseMessageIds(email.inReplyTo ?? headers['in-reply-to'])[0];
  const references = parseMessageIds(email.references ?? headers['references']);
  const from = toAddresses(email.from as PostalAddress)[0] ?? addr('unknown@invalid');
  const parsedDate = Date.parse(email.date ?? headers['date'] ?? '');
  return {
    id: options.id ?? messageId,
    ...(options.providerThreadId ? { providerThreadId: options.providerThreadId } : {}),
    ...(options.sentByUser ? { sentByUser: true } : {}),
    ...(options.labels?.length ? { labels: options.labels } : {}),
    messageId,
    ...(inReplyTo ? { inReplyTo } : {}),
    references,
    subject: (email.subject ?? '').trim(),
    from,
    to: toAddresses(email.to as PostalAddress[]),
    cc: toAddresses(email.cc as PostalAddress[]),
    replyTo: toAddresses(email.replyTo as PostalAddress[]),
    date: Number.isNaN(parsedDate) ? 0 : parsedDate,
    headers,
    text: normalizeNewlines(email.text ?? (email.html ? htmlToText(email.html) : '')),
    ...(email.html ? { html: email.html } : {}),
    attachments: (email.attachments ?? []).map((a, part) => ({
      filename: a.filename ?? defaultName(a.mimeType, part),
      mimeType: a.mimeType ?? 'application/octet-stream',
      size: typeof a.content === 'string' ? a.content.length : (a.content as ArrayBuffer | undefined)?.byteLength ?? 0,
      ...(a.contentId ? { contentId: a.contentId } : {}),
      part,
      inline: isInline(a as PostalAttachment, email.html),
    })),
  };
}

type PostalAttachment = { disposition?: string | null; related?: boolean; contentId?: string; mimeType?: string };

/** Inline = shown in the HTML body (cid: images, signature logos), not a file the sender attached. */
/**
 * Inline = part of the body's layout, not a file someone attached: a part of
 * multipart/related, or an image the HTML places with a `cid:` reference
 * (signature logos, pasted screenshots).
 *
 * `Content-Disposition: inline` alone is not enough: iPhone and Apple Mail mark
 * attached photos inline, and those must show as photos.
 */
function isInline(a: PostalAttachment, html: string | undefined): boolean {
  if (a.related) return true;
  if (!a.contentId) return false;
  const cid = a.contentId.replace(/^<|>$/g, '');
  return !!html && html.toLowerCase().includes(`cid:${cid.toLowerCase()}`);
}

function defaultName(mimeType: string | undefined, part: number): string {
  const ext = mimeType?.split('/')[1]?.split(/[+;]/)[0];
  return `attachment-${part + 1}${ext ? `.${ext}` : ''}`;
}

/** Extracts one attachment's bytes from raw MIME. `part` is `AttachmentMeta.part`. */
export async function extractAttachment(raw: string | Uint8Array, part: number): Promise<{ filename: string; mimeType: string; content: Uint8Array }> {
  const email = await PostalMime.parse(raw as string | ArrayBuffer);
  const a = email.attachments?.[part];
  if (!a) throw new Error(`attachment ${part} not found`);
  const content = typeof a.content === 'string' ? new TextEncoder().encode(a.content) : new Uint8Array(a.content as ArrayBuffer);
  return { filename: a.filename ?? defaultName(a.mimeType, part), mimeType: a.mimeType ?? 'application/octet-stream', content };
}

export function normalizeNewlines(text: string): string {
  return text.replace(/\r\n?/g, '\n');
}

/** Minimal HTML → text for messages without a text part. Keeps line structure and `>` quoting from blockquotes. */
export function htmlToText(html: string): string {
  let s = html
    .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, '\n');
  // Prefix blockquote content with "> " so the trimmer sees it as quoted.
  s = s.replace(/<blockquote[^>]*>([\s\S]*?)<\/blockquote>/gi, (_, inner: string) =>
    inner
      .replace(/<[^>]+>/g, '')
      .split('\n')
      .map((l) => `> ${l}`)
      .join('\n'),
  );
  s = s.replace(/<[^>]+>/g, '');
  s = s.replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
  return s.replace(/\n{3,}/g, '\n\n').trim();
}
