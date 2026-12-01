import { compareSubjects, normalizeSubject } from './subject.ts';
import type { ParsedMessage } from './types.ts';

export interface TopicRef {
  id: string;
  name: string;
  conversationKey: string;
}

export type TopicDecision =
  | { kind: 'existing'; topicId: string; conversationKey: string }
  | { kind: 'renamed'; topicId: string; conversationKey: string; from: string; to: string }
  | { kind: 'new'; name: string; parent?: TopicRef };

/** Message IDs to look up when threading, most specific first. */
export function threadLookupIds(message: ParsedMessage): string[] {
  const ids: string[] = [];
  if (message.inReplyTo) ids.push(message.inReplyTo);
  for (let i = message.references.length - 1; i >= 0; i--) {
    const id = message.references[i]!;
    if (!ids.includes(id)) ids.push(id);
  }
  return ids;
}

export function topicNameFor(subject: string): string {
  return normalizeSubject(subject) || '(no subject)';
}

/**
 * Decides the topic for a message, given the topic its reply headers point to (if any).
 *
 * Same subject → same topic. A small edit → same topic, renamed. A clearly
 * different subject on a reply → a new topic linked to its parent, in the same chat.
 * No parent → a new topic.
 */
export function decideTopic(message: ParsedMessage, parent: TopicRef | undefined): TopicDecision {
  if (!parent) return { kind: 'new', name: topicNameFor(message.subject) };
  switch (compareSubjects(parent.name, message.subject)) {
    case 'same':
      return { kind: 'existing', topicId: parent.id, conversationKey: parent.conversationKey };
    case 'renamed':
      return { kind: 'renamed', topicId: parent.id, conversationKey: parent.conversationKey, from: parent.name, to: topicNameFor(message.subject) };
    case 'new':
      return { kind: 'new', name: topicNameFor(message.subject), parent };
  }
}
