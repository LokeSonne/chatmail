import type { FeedLabel, FeedResult, TrimResult } from '../types.ts';

/** Fields every logged event carries. */
export interface EventEnvelope {
  /** Globally unique (UUID). Used to de-duplicate when logs from several devices meet. */
  id: string;
  deviceId: string;
  /** Milliseconds since epoch on the writing device. */
  ts: number;
}

/** Changes the user makes to the chat view. All are last-writer-wins per target unless noted. */
export type UserEventBody =
  | { kind: 'topic.rename'; topicId: string; name: string }
  /** Shows the source topic's messages under the target. Applied in log order. */
  | { kind: 'topic.merge'; sourceTopicId: string; targetTopicId: string }
  /** Undoes a merge. */
  | { kind: 'topic.unmerge'; sourceTopicId: string }
  | { kind: 'recipient.role'; topicId: string; address: string; role: 'to' | 'cc' }
  | { kind: 'bcc.replyAll'; topicId: string; enabled: boolean }
  /** Moves a sender between Chats and Feeds. Overrides any decision for their messages. */
  | { kind: 'feed.override'; sender: string; label: FeedLabel }
  | { kind: 'trim.override'; messageId: string; showOriginal: boolean }
  | { kind: 'conversation.snooze'; conversationKey: string; until: number | null }
  /** Done up to a message date: the chat leaves Chats until something newer arrives. `upTo: null` undoes it. */
  | { kind: 'conversation.done'; conversationKey: string; upTo: number | null }
  /** The user says an address is (or is not) one of theirs, e.g. an alias the provider does not list. */
  | { kind: 'self.alias'; address: string; mine: boolean };

/** A synced result of a non-deterministic pipeline step (5: feed, 6: trim). */
export type DecisionBody =
  | { kind: 'decision'; step: 'feed'; messageId: string; rulesVersion: number; modelVersion?: string; result: FeedResult }
  | { kind: 'decision'; step: 'trim'; messageId: string; rulesVersion: number; modelVersion?: string; result: TrimResult };

export type UserEvent = EventEnvelope & UserEventBody;
export type DecisionEvent = EventEnvelope & DecisionBody;
export type LogEvent = UserEvent | DecisionEvent;

export function isDecision(e: LogEvent): e is DecisionEvent {
  return e.kind === 'decision';
}

/** Total order shared by every device: timestamp, then device ID, then event ID. */
export function compareEvents(a: EventEnvelope, b: EventEnvelope): number {
  return a.ts - b.ts || (a.deviceId < b.deviceId ? -1 : a.deviceId > b.deviceId ? 1 : 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/** Merges event lists from several sources: de-duplicated by ID and sorted in the shared order. */
export function mergeLogs(...logs: LogEvent[][]): LogEvent[] {
  const byId = new Map<string, LogEvent>();
  for (const log of logs) for (const e of log) if (!byId.has(e.id)) byId.set(e.id, e);
  return [...byId.values()].sort(compareEvents);
}
