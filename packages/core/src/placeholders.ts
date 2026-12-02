import type { AttachmentMeta } from './types.ts';

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|heic|heif|bmp|tiff?|svg)$/i;

/** Is the text inside [...] or <...> an image placeholder rather than words? */
function isPlaceholder(inner: string, bracket: '[' | '<'): boolean {
  const t = inner.trim();
  if (/^cid:\S+$/i.test(t)) return true;
  // Gmail: "[image: Company logo]".
  if (bracket === '[' && /^image:/i.test(t)) return true;
  // A bare image file name: "[image001.png]", "<group-poll.png>", "[01b689c0-d2f4-….png]".
  // Not an address or a link, and short enough to be a name.
  return IMAGE_EXT.test(t) && !/[@\s]|:\/\//.test(t) && t.length <= 120;
}

/**
 * Removes the image placeholders that mail programs write into the plain-text
 * version of an email (Outlook "[image001.png]", Apple Mail "<photo.png>",
 * Gmail "[image: logo]", "[cid:…]"). Lines left empty are dropped.
 */
export function stripImagePlaceholders(text: string): string {
  const strip = (line: string) =>
    line
      .replace(/\[([^\]\n]{1,200})\]/g, (m, inner: string) => (isPlaceholder(inner, '[') ? '' : m))
      .replace(/<([^>\n]{1,200})>/g, (m, inner: string) => (isPlaceholder(inner, '<') ? '' : m));
  let changed = false;
  const lines: string[] = [];
  for (const original of text.split('\n')) {
    const line = strip(original);
    if (line === original) {
      lines.push(original);
      continue;
    }
    changed = true;
    // A line that held only placeholders goes away entirely.
    if (line.trim() !== '') lines.push(line.replace(/[ \t]+$/, ''));
  }
  if (!changed) return text;
  // Collapse runs of blank lines left behind.
  return lines
    .filter((l, i) => l.trim() !== '' || (i > 0 && lines[i - 1]!.trim() !== ''))
    .join('\n')
    .trim();
}

/** Embedded images at least this big are content (screenshots, photos, polls); smaller ones are logos and icons. */
export const CONTENT_IMAGE_BYTES = 20 * 1024;

/**
 * The attachments to show with a message: everything attached, plus images
 * embedded in the body that are big enough to be content. The same image
 * embedded several times shows once.
 */
export function shownAttachments(attachments: AttachmentMeta[]): AttachmentMeta[] {
  const seen = new Set<string>();
  return attachments.filter((a) => {
    if (a.inline && !(a.mimeType.startsWith('image/') && a.size >= CONTENT_IMAGE_BYTES)) return false;
    if (!a.inline) return true;
    const key = `${a.filename}|${a.size}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Characters that never show: zero-width space/joiners, word joiner, BOM, soft hyphen,
 * combining grapheme joiner, Mongolian vowel separator. Newsletters pad their hidden
 * preview line with hundreds of these (often between non-breaking spaces).
 */
const INVISIBLE = /[​-‍⁠-⁤﻿­͏᠎]/g;
/** Spaces that look like a space: non-breaking, en/em, thin, ideographic and similar. */
const ODD_SPACES = /[   -   　]/g;

/**
 * Tidies whitespace for display: removes invisible characters, turns unusual
 * spaces into plain ones, drops trailing spaces, and collapses runs of blank
 * lines into one. Visible text is never changed.
 */
export function tidyWhitespace(text: string): string {
  const lines = text
    .replace(INVISIBLE, '')
    .replace(ODD_SPACES, ' ')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.replace(/[ \t]+$/, ''));
  const out: string[] = [];
  for (const l of lines) {
    if (l.trim() === '') {
      if (out.length > 0 && out[out.length - 1] !== '') out.push('');
    } else out.push(l);
  }
  while (out.length && out[out.length - 1] === '') out.pop();
  return out.join('\n');
}
