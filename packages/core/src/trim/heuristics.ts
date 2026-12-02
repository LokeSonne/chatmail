import type { LineLabel, TextRange, TrimResult } from '../types.ts';

export interface Line {
  text: string;
  start: number;
  end: number;
}

export function splitLines(text: string): Line[] {
  const lines: Line[] = [];
  let start = 0;
  for (const part of text.split('\n')) {
    lines.push({ text: part, start, end: start + part.length });
    start += part.length + 1;
  }
  return lines;
}

// "On Tue, 2 Dec 2025 at 10:31, Mara <mara@x> wrote:" in several languages; may wrap onto a second line.
const QUOTE_HEADER = [
  /^\s*On\b.{0,200}\bwrote:\s*$/i,
  /^\s*Le\b.{0,200}\ba écrit\s*:\s*$/i,
  /^\s*Am\b.{0,200}\bschrieb.{0,80}:\s*$/i,
  /^\s*(Den|På)\b.{0,200}\bskrev.{0,80}:\s*$/i,
  /^\s*El\b.{0,200}\bescribió:\s*$/i,
  /^\s*Op\b.{0,200}\bschreef.{0,80}:\s*$/i,
  /^\s*-{2,}\s*Original Message\s*-{2,}\s*$/i,
  /^\s*-{2,}\s*Forwarded message\s*-{2,}\s*$/i,
  /^\s*Begin forwarded message:\s*$/i,
];
const WRAPPED_HEADER_START = /^\s*(On|Le|Am|Den|På|El|Op)\b.{0,200}$/i;
const WRAPPED_HEADER_END = /\b(wrote|a écrit|schrieb|skrev|escribió|schreef)\b.{0,80}:\s*$/i;
const OUTLOOK_FROM = /^\s*\*?(From|Fra|Von|De|Van)\s*:\*?\s+\S/i;
const OUTLOOK_FIELDS = /^\s*\*?(Sent|Date|Sendt|Gesendet|Envoyé|Verzonden|To|Til|An|À|Aan|Subject|Emne|Betreff|Objet|Onderwerp)\s*:/i;
const UNDERSCORE_RULE = /^\s*_{10,}\s*$/;
const SIG_DELIMITER = /^--\s?$/;
const MOBILE_SIG = /^\s*(Sent from my |Sent from (Outlook|Mail|Yahoo|Gmail)|Get Outlook for |Sendt fra min |Von meinem .* gesendet|Envoyé de mon )/i;
const FOOTER = /(this (e-?mail|message|communication)( and any attachments?)? (is|are|may be) (confidential|privileged|intended)|confidentiality notice|intended (solely )?(only )?for the (use of the )?(named )?(addressee|recipient)|if you (have )?received this (e-?mail|message) in error|please consider the environment before printing|denne e-?mail er (fortrolig|kun beregnet))/i;
const SIGN_OFF = /^\s*(best( regards| wishes)?|kind regards|regards|warm regards|many thanks|thanks( again| so much)?|thank you|cheers|all the best|br|mvh|med venlig hilsen|venlig hilsen|vh|hilsen|viele grüße|mit freundlichen grüßen|lg|cordialement|bien à vous|groeten|met vriendelijke groet)[,.!]?\s*$/i;
const CONTACT = /(\+?\d[\d ()-]{6,}\d|https?:\/\/|www\.|@[\w-]+\.\w|\b(tel|phone|mobile|mob|fax|direct)\b\.?\s*:?)/i;

function isQuoteHeaderAt(lines: Line[], i: number): number {
  const line = lines[i]!.text;
  if (QUOTE_HEADER.some((r) => r.test(line))) return 1;
  const next = lines[i + 1]?.text;
  if (next !== undefined && WRAPPED_HEADER_START.test(line) && !WRAPPED_HEADER_END.test(line) && WRAPPED_HEADER_END.test(next)) return 2;
  if (OUTLOOK_FROM.test(line) || (UNDERSCORE_RULE.test(line) && lines[i + 1] && OUTLOOK_FROM.test(lines[i + 1]!.text))) {
    let fields = 0;
    for (let j = i + 1; j < Math.min(lines.length, i + 6); j++) if (OUTLOOK_FIELDS.test(lines[j]!.text)) fields++;
    if (fields >= 2) return 1;
  }
  return 0;
}

export interface LineLabelling {
  labels: LineLabel[];
  /** True when only explicit markers were used (quote headers, `>`, `-- `, known footers). */
  explicit: boolean;
}

/** Labels each line of a plain-text body as reply, quote, signature or footer. */
export function labelLines(lines: Line[]): LineLabelling {
  const labels: LineLabel[] = lines.map(() => 'reply');
  let explicit = true;

  // 1. Quoted history: from the first quote header to the end, plus any ">" lines.
  let bodyEnd = lines.length;
  for (let i = 0; i < lines.length; i++) {
    if (isQuoteHeaderAt(lines, i)) {
      bodyEnd = i;
      break;
    }
  }
  for (let i = bodyEnd; i < lines.length; i++) labels[i] = 'quote';
  for (let i = 0; i < bodyEnd; i++) if (/^\s*>/.test(lines[i]!.text)) labels[i] = 'quote';

  // 2. Footer: a legal notice paragraph runs to the end of the body.
  for (let i = 0; i < bodyEnd; i++) {
    if (labels[i] === 'reply' && FOOTER.test(lines[i]!.text)) {
      let start = i;
      while (start > 0 && lines[start - 1]!.text.trim() !== '' && labels[start - 1] === 'reply') start--;
      for (let j = start; j < bodyEnd; j++) if (labels[j] === 'reply') labels[j] = 'footer';
      break;
    }
  }

  // 3. Signature: "-- " delimiter or a mobile signature line, to the end of the remaining body.
  for (let i = 0; i < bodyEnd; i++) {
    if (labels[i] !== 'reply') continue;
    if (SIG_DELIMITER.test(lines[i]!.text) || MOBILE_SIG.test(lines[i]!.text)) {
      for (let j = i; j < bodyEnd; j++) if (labels[j] === 'reply') labels[j] = 'signature';
      return { labels, explicit };
    }
  }

  // 4. Sign-off heuristic: keep the sign-off and the name under it; contact lines after that are signature.
  let lastReply = -1;
  for (let i = 0; i < bodyEnd; i++) if (labels[i] === 'reply' && lines[i]!.text.trim() !== '') lastReply = i;
  for (let i = Math.max(0, lastReply - 10); i <= lastReply; i++) {
    if (labels[i] !== 'reply' || !SIGN_OFF.test(lines[i]!.text)) continue;
    let nameLine = i + 1;
    while (nameLine <= lastReply && lines[nameLine]!.text.trim() === '') nameLine++;
    const tail = lines.slice(nameLine + 1, lastReply + 1);
    if (tail.length > 0 && tail.length <= 8 && tail.every((l) => l.text.trim().length <= 60)) {
      const looksLikeSig = tail.some((l) => CONTACT.test(l.text));
      if (looksLikeSig) {
        for (let j = nameLine + 1; j <= lastReply; j++) if (labels[j] === 'reply') labels[j] = 'signature';
      }
      explicit = false;
    }
    break;
  }
  return { labels, explicit };
}

/** Merges the character ranges of `reply` lines, dropping blank lines at the edges of each block. */
export function keptRanges(lines: Line[], labels: LineLabel[]): TextRange[] {
  const ranges: TextRange[] = [];
  let i = 0;
  while (i < lines.length) {
    if (labels[i] !== 'reply') {
      i++;
      continue;
    }
    let j = i;
    while (j + 1 < lines.length && labels[j + 1] === 'reply') j++;
    let a = i;
    let b = j;
    while (a <= b && lines[a]!.text.trim() === '') a++;
    while (b >= a && lines[b]!.text.trim() === '') b--;
    if (a <= b) ranges.push({ start: lines[a]!.start, end: lines[b]!.end });
    i = j + 1;
  }
  return ranges;
}

export function summarize(lines: Line[], labels: LineLabel[]): TrimResult['hidden'] {
  const count = (l: LineLabel) => labels.filter((x, i) => x === l && lines[i]!.text.trim() !== '').length;
  return { quote: count('quote'), signature: count('signature'), footer: count('footer') };
}

/** Trims quotes, signatures and footers from a plain-text body using rules only. */
export function trimHeuristic(text: string): TrimResult {
  const lines = splitLines(text);
  const { labels, explicit } = labelLines(lines);
  let kept = keptRanges(lines, labels);
  // Never hide everything: a message that is all "quote" (e.g. a bare forward) shows in full.
  if (kept.length === 0 && text.trim()) kept = [{ start: 0, end: text.length }];
  return { kept, hidden: summarize(lines, labels), confidence: explicit ? 0.95 : 0.7 };
}

/** The visible text for a trim result. */
export function applyTrim(text: string, kept: TextRange[]): string {
  return kept.map((r) => text.slice(r.start, r.end)).join('\n\n');
}
