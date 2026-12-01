import type { FeedLabel } from '../types.ts';
import { compareEvents, type DecisionEvent, type LogEvent } from './types.ts';

/** The user's view state, derived by replaying the log. Pure function of the event set. */
export interface ViewState {
  topicNames: Map<string, string>;
  /** source topic → target topic, after following chains. */
  merges: Map<string, string>;
  roles: Map<string, 'to' | 'cc'>;
  bccReplyAll: Set<string>;
  feedOverrides: Map<string, FeedLabel>;
  showOriginal: Set<string>;
  snoozes: Map<string, number>;
  /** conversation key → date of the newest message the user marked done. */
  doneUpTo: Map<string, number>;
  /** Addresses the user said are theirs. */
  aliases: Set<string>;
  /** `${messageId}:${step}` → the winning decision. */
  decisions: Map<string, DecisionEvent>;
}

export function roleKey(topicId: string, address: string): string {
  return `${topicId}|${address.toLowerCase()}`;
}

export function decisionKey(messageId: string, step: 'feed' | 'trim'): string {
  return `${messageId}:${step}`;
}

/**
 * Which of two decisions for the same message and step wins.
 *
 * A higher rules version wins (rule improvements re-decide old mail). Within the
 * same rules version the earliest decision wins, so the first device to decide
 * sets the result for everyone.
 */
export function preferDecision(current: DecisionEvent | undefined, candidate: DecisionEvent): DecisionEvent {
  if (!current) return candidate;
  if (candidate.rulesVersion !== current.rulesVersion) return candidate.rulesVersion > current.rulesVersion ? candidate : current;
  return compareEvents(candidate, current) < 0 ? candidate : current;
}

function resolveMerge(merges: Map<string, string>, topicId: string): string {
  const seen = new Set<string>();
  let id = topicId;
  while (merges.has(id) && !seen.has(id)) {
    seen.add(id);
    id = merges.get(id)!;
  }
  return id;
}

export function materialize(events: LogEvent[]): ViewState {
  const state: ViewState = {
    topicNames: new Map(),
    merges: new Map(),
    roles: new Map(),
    bccReplyAll: new Set(),
    feedOverrides: new Map(),
    showOriginal: new Set(),
    snoozes: new Map(),
    doneUpTo: new Map(),
    aliases: new Set(),
    decisions: new Map(),
  };
  const directMerges = new Map<string, string>();
  for (const e of [...events].sort(compareEvents)) {
    switch (e.kind) {
      case 'decision': {
        const key = decisionKey(e.messageId, e.step);
        state.decisions.set(key, preferDecision(state.decisions.get(key), e));
        break;
      }
      case 'topic.rename':
        state.topicNames.set(e.topicId, e.name);
        break;
      case 'topic.merge':
        if (e.sourceTopicId !== e.targetTopicId && resolveMerge(directMerges, e.targetTopicId) !== e.sourceTopicId) {
          directMerges.set(e.sourceTopicId, e.targetTopicId);
        }
        break;
      case 'topic.unmerge':
        directMerges.delete(e.sourceTopicId);
        break;
      case 'recipient.role':
        state.roles.set(roleKey(e.topicId, e.address), e.role);
        break;
      case 'bcc.replyAll':
        if (e.enabled) state.bccReplyAll.add(e.topicId);
        else state.bccReplyAll.delete(e.topicId);
        break;
      case 'feed.override':
        state.feedOverrides.set(e.sender.toLowerCase(), e.label);
        break;
      case 'trim.override':
        if (e.showOriginal) state.showOriginal.add(e.messageId);
        else state.showOriginal.delete(e.messageId);
        break;
      case 'self.alias':
        if (e.mine) state.aliases.add(e.address.toLowerCase());
        else state.aliases.delete(e.address.toLowerCase());
        break;
      case 'conversation.done':
        if (e.upTo === null) state.doneUpTo.delete(e.conversationKey);
        else state.doneUpTo.set(e.conversationKey, e.upTo);
        break;
      case 'conversation.snooze':
        if (e.until === null) state.snoozes.delete(e.conversationKey);
        else state.snoozes.set(e.conversationKey, e.until);
        break;
    }
  }
  for (const source of directMerges.keys()) state.merges.set(source, resolveMerge(directMerges, source));
  return state;
}

/** The topic a message's topic is shown under, after merges. */
export function effectiveTopic(state: ViewState, topicId: string): string {
  return state.merges.get(topicId) ?? topicId;
}
