import { isSelf, uniqueAddresses } from './address.ts';
import type { Address, ParsedMessage } from './types.ts';

export interface MembershipChange {
  kind: 'added' | 'removed';
  /** Who made the change: the sender of the message. */
  actor: Address;
  person: Address;
}

/** Everyone on a message other than the user. */
export function participantsOf(message: ParsedMessage, self: ReadonlySet<string>): Address[] {
  return uniqueAddresses([message.from, ...message.to, ...message.cc]).filter((a) => !isSelf(a, self));
}

/**
 * Compares a message's participants with the previous message in its topic.
 *
 * Added: someone on this message who was not on the previous one.
 * Removed: someone on the previous message missing from this one, but only when
 * this message looks like a reply-all (two or more recipients). A plain reply to
 * one person is not treated as removing everyone else.
 */
export function diffMembership(previous: Address[] | undefined, message: ParsedMessage, self: ReadonlySet<string>): MembershipChange[] {
  if (!previous) return [];
  const current = participantsOf(message, self);
  const prevSet = new Set(previous.map((a) => a.address));
  const curSet = new Set(current.map((a) => a.address));
  const changes: MembershipChange[] = [];
  for (const p of current) if (!prevSet.has(p.address)) changes.push({ kind: 'added', actor: message.from, person: p });
  const recipients = uniqueAddresses([...message.to, ...message.cc]);
  if (recipients.length >= 2) {
    for (const p of previous) if (!curSet.has(p.address) && p.address !== message.from.address) changes.push({ kind: 'removed', actor: message.from, person: p });
  }
  return changes;
}
