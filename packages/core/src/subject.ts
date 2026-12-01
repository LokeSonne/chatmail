const PREFIX = /^\s*((re|fwd?|fw|aw|sv|vs|wg|tr|r|rif|antw)(\[\d+\])?\s*:\s*|\[[^\]]{1,40}\]\s*)+/i;

/** Strips reply/forward prefixes (in several languages) and leading tags like `[EXT]`. */
export function normalizeSubject(subject: string): string {
  let s = subject.replace(/\s+/g, ' ').trim();
  let prev = '';
  while (prev !== s) {
    prev = s;
    s = s.replace(PREFIX, '').trim();
  }
  return s;
}

function tokens(s: string): string[] {
  return s
    .toLowerCase()
    .split(/[^\p{L}\p{N}#]+/u)
    .filter(Boolean);
}

/** Similarity between two normalised subjects in [0, 1] (Jaccard over word tokens, with a prefix bonus). */
export function subjectSimilarity(a: string, b: string): number {
  const ta = tokens(a);
  const tb = tokens(b);
  if (ta.length === 0 && tb.length === 0) return 1;
  if (ta.length === 0 || tb.length === 0) return 0;
  const A = new Set(ta);
  const B = new Set(tb);
  let inter = 0;
  for (const t of A) if (B.has(t)) inter++;
  const jaccard = inter / (A.size + B.size - inter);
  const shorter = ta.length <= tb.length ? ta : tb;
  const longer = ta.length <= tb.length ? tb : ta;
  const isPrefix = shorter.every((t, i) => longer[i] === t);
  return isPrefix ? Math.max(jaccard, 0.6) : jaccard;
}

export type SubjectChange = 'same' | 'renamed' | 'new';

/** Threshold above which a changed subject counts as a rename of the same topic. */
export const RENAME_THRESHOLD = 0.5;

/** Compares a reply's subject with its topic's current name. */
export function compareSubjects(topicName: string, replySubject: string): SubjectChange {
  const a = normalizeSubject(topicName);
  const b = normalizeSubject(replySubject);
  if (b === '' || a.toLowerCase() === b.toLowerCase()) return 'same';
  return subjectSimilarity(a, b) >= RENAME_THRESHOLD ? 'renamed' : 'new';
}
