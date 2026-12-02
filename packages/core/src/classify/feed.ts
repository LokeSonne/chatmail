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
  const signals: string[] = [];
  let score = 0;
  const hit = (on: boolean, points: number, why: string) => {
    if (!on) return;
    score += points;
    signals.push(why);
  };
  hit(f.listUnsubscribe, 3, 'has an unsubscribe link (List-Unsubscribe)');
  hit(f.precedenceBulk, 3, 'marked as bulk mail (Precedence)');
  hit(f.bulkSenderHeader, 3, 'sent by a bulk-email service');
  hit(f.feedbackId, 2, 'has a bulk-sender Feedback-ID');
  hit(f.autoSubmitted, 2, 'sent automatically (Auto-Submitted)');
  hit(f.noReplySender, 2, `sent from a no-reply or notification address`);
  hit(f.listId, 1, 'sent to a mailing list (List-Id)');
  hit(f.hasHtmlOnly, 1, 'HTML only, no plain-text part');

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
  return { label, confidence, signals };
}
