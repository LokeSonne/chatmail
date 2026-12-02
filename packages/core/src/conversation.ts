import { isSelf, uniqueAddresses } from './address.ts';
import type { Address, ParsedMessage } from './types.ts';

export type ConversationKind = 'person' | 'group' | 'list';

export interface ConversationAssignment {
  /** Stable key: `person:<address>`, `group:<a>,<b>,…` or `list:<list-id>`. */
  key: string;
  kind: ConversationKind;
  /** The people the chat is with (never the user). */
  members: Address[];
}

/** Extracts the bare list identifier from a List-Id header, e.g. `Team <team.example.com>` → `team.example.com`. */
export function listIdOf(message: ParsedMessage): string | undefined {
  const raw = message.headers['list-id'];
  if (!raw) return undefined;
  const m = raw.match(/<([^>]+)>/);
  return (m?.[1] ?? raw).trim().toLowerCase() || undefined;
}

/**
 * Decides which chat a message that starts a new conversation thread belongs to.
 *
 * - Mailing list → one chat per list.
 * - The user was Bcc'd → the sender's chat (replies go only to them by default).
 * - The people addressed directly (sender + To, minus the user) number two or more → a group chat for that set.
 * - Otherwise → the one person's chat; people on Cc are shown on the topic, not in the chat key.
 *
 * Replies inherit the chat of their topic (see pipeline.ts), so a chat does not
 * split when someone is added or dropped later.
 */
export function assignConversation(message: ParsedMessage, self: ReadonlySet<string>): ConversationAssignment {
  const listId = listIdOf(message);
  if (listId) {
    return { key: `list:${listId}`, kind: 'list', members: [message.from].filter((a) => !isSelf(a, self)) };
  }
  if (wasBcc(message, self)) {
    return { key: `person:${message.from.address}`, kind: 'person', members: [message.from] };
  }
  const outgoing = isSelf(message.from, self);
  const direct = uniqueAddresses(outgoing ? message.to : [message.from, ...message.to]).filter((a) => !isSelf(a, self));
  if (direct.length >= 2) {
    const sorted = [...direct].sort((a, b) => a.address.localeCompare(b.address));
    return { key: `group:${sorted.map((a) => a.address).join(',')}`, kind: 'group', members: sorted };
  }
  const person = direct[0] ?? message.cc.find((a) => !isSelf(a, self)) ?? message.from;
  return { key: `person:${person.address}`, kind: 'person', members: [person] };
}

/** True when the user received the message without being on To or Cc and it did not come from a list. */
export function wasBcc(message: ParsedMessage, self: ReadonlySet<string>): boolean {
  if (isSelf(message.from, self)) return false;
  if (listIdOf(message)) return false;
  return !message.to.some((a) => isSelf(a, self)) && !message.cc.some((a) => isSelf(a, self));
}
