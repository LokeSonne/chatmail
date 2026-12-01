import type { FeedLabel, FeedResult, ParsedMessage } from '../types.ts';

/** Header and sender signals used by the feed heuristics and as model inputs. */
export interface FeedFeatures {
  listUnsubscribe: boolean;
  listId: boolean;
  precedenceBulk: boolean;
  autoSubmitted: boolean;
  noReplySender: boolean;
  bulkSenderHeader: boolean;
  feedbackId: boolean;
  recipientCount: number;
  hasHtmlOnly: boolean;
  /** First few hundred characters of the plain-text body, for the model. */
  bodyStart: string;
  subject: string;
  fromAddress: string;
}

const BULK_HEADERS = ['x-mailgun-sid', 'x-sg-eid', 'x-ses-outgoing', 'x-campaign', 'x-campaignid', 'x-mc-user', 'x-mailchimp-id', 'x-mailer-recptid', 'x-postmark-message-id', 'x-sfmc-stack', 'x-marketo-id', 'x-hubspot-id'];
const NO_REPLY = /^(no-?reply|do-?not-?reply|notifications?|notify|alerts?|mailer-daemon|newsletter|news|updates?|info|marketing|billing|invoices?|receipts?)([+.-].*)?@/i;

export function feedFeatures(message: ParsedMessage): FeedFeatures {
  const h = message.headers;
  const precedence = (h['precedence'] ?? '').toLowerCase();
  const autoSubmitted = (h['auto-submitted'] ?? 'no').toLowerCase();
  return {
    listUnsubscribe: 'list-unsubscribe' in h,
    listId: 'list-id' in h,
    precedenceBulk: ['bulk', 'list', 'junk'].includes(precedence),
    autoSubmitted: autoSubmitted !== 'no',
    noReplySender: NO_REPLY.test(message.from.address),
    bulkSenderHeader: BULK_HEADERS.some((k) => k in h),
    feedbackId: 'feedback-id' in h,
    recipientCount: message.to.length + message.cc.length,
    hasHtmlOnly: !!message.html && message.text.trim().length === 0,
    bodyStart: message.text.slice(0, 400),
    subject: message.subject,
    fromAddress: message.from.address,
  };
}

/**
 * Rule-based person-vs-feed decision.
 *
 * Strong signals (List-Unsubscribe, bulk precedence, bulk-sender headers) decide
 * with high confidence. A single weak signal gives a low-confidence answer that
 * the pipeline sends on to the feed classifier when one is installed.
 */
export function classifyFeedHeuristic(f: FeedFeatures): FeedResult {
  let score = 0;
  if (f.listUnsubscribe) score += 3;
  if (f.precedenceBulk) score += 3;
  if (f.bulkSenderHeader) score += 3;
  if (f.feedbackId) score += 2;
  if (f.autoSubmitted) score += 2;
  if (f.noReplySender) score += 2;
  if (f.listId) score += 1;
  if (f.hasHtmlOnly) score += 1;

  let label: FeedLabel;
  let confidence: number;
  if (score >= 3) {
    label = 'feed';
    confidence = Math.min(0.99, 0.8 + 0.04 * (score - 3));
  } else if (score === 0) {
    label = 'person';
    confidence = 0.9;
  } else {
    label = score >= 2 ? 'feed' : 'person';
    confidence = 0.6;
  }
  return { label, confidence };
}
