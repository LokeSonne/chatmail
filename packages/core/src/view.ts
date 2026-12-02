import { displayName, isSelf, shortName, uniqueAddresses } from './address.ts';
import type { Store, StoredMessage, TopicRow } from './db/store.ts';
import { decisionKey, effectiveTopic, roleKey, type ViewState } from './events/materialize.ts';
import { applyTrim } from './trim/heuristics.ts';
import { shownAttachments, stripImagePlaceholders, tidyWhitespace } from './placeholders.ts';
import type { Address, AttachmentMeta, FeedLabel } from './types.ts';

export interface ConversationSummary {
  key: string;
  kind: 'person' | 'group' | 'list';
  title: string;
  members: Address[];
  label: FeedLabel;
  lastMessageAt: number;
  preview: string;
  currentTopic: string;
  bcc: boolean;
  snoozedUntil?: number;
  /** Why the chat is where it is: the user's own choice, or the signals behind the latest decision. */
  placement: { byUser: boolean; signals: string[] };
  /** Everyone who has written to the user in this chat; "Move to Chats/Feeds" applies to them. */
  senders: string[];
  /** Incoming messages not yet read. */
  unread: number;
  /**
   * Done: the user marked it done and nothing newer arrived, or every incoming
   * message was archived (here or in Gmail). Done and snoozed chats live in the Done tab.
   */
  done: boolean;
  snoozed: boolean;
}

export type TimelineItem =
  | { type: 'topic'; topicId: string; name: string; at: number; parent?: { topicId: string; name: string }; startedBy?: Address }
  | { type: 'event'; id: string; kind: 'added' | 'removed' | 'renamed'; text: string; at: number }
  | {
      type: 'message';
      id: string;
      from: Address;
      mine: boolean;
      at: number;
      text: string;
      showsOriginal: boolean;
      hidden: { quote: number; signature: number; footer: number };
      attachments: AttachmentMeta[];
      provisional: boolean;
    };

function topicName(state: ViewState, t: Pick<TopicRow, 'id' | 'name'>): string {
  return state.topicNames.get(t.id) ?? t.name;
}

/** Text shown for a message: trimmed unless the user chose to see the original. */
export function visibleText(m: StoredMessage, state: ViewState): { text: string; showsOriginal: boolean } {
  if (state.showOriginal.has(m.id)) return { text: tidyWhitespace(stripImagePlaceholders(m.text.trim())), showsOriginal: true };
  return { text: tidyWhitespace(stripImagePlaceholders(applyTrim(m.text, m.kept))), showsOriginal: false };
}

/** Chats or Feeds placement for a message, after the user's overrides. */
export function labelFor(m: Pick<StoredMessage, 'from' | 'feedLabel' | 'outgoing'>, state: ViewState): FeedLabel {
  if (m.outgoing) return 'person';
  return state.feedOverrides.get(m.from.address) ?? m.feedLabel;
}

/** Whether a chat is done: see `ConversationSummary.done`. */
export function isDone(messages: Pick<StoredMessage, 'outgoing' | 'inInbox' | 'date'>[], doneUpTo: number | undefined): boolean {
  const last = messages[messages.length - 1];
  if (!last) return false;
  if (doneUpTo !== undefined && doneUpTo >= last.date) return true;
  const incoming = messages.filter((m) => !m.outgoing);
  if (incoming.length === 0) return false;
  // Archived everywhere, and nothing arrived after the user last wrote.
  return incoming.every((m) => !m.inInbox) && (doneUpTo === undefined || doneUpTo >= incoming[incoming.length - 1]!.date);
}

export async function listConversations(store: Store, state: ViewState, self: ReadonlySet<string>, now: number = Date.now()): Promise<ConversationSummary[]> {
  const out: ConversationSummary[] = [];
  for (const c of await store.conversations()) {
    const messages = await store.messagesInConversation(c.key);
    const last = messages[messages.length - 1];
    if (!last) continue;
    const lastIncoming = [...messages].reverse().find((m) => !m.outgoing);
    const label = lastIncoming ? labelFor(lastIncoming, state) : 'person';
    const members: Address[] = JSON.parse(c.members_json);
    const topic = await store.topic(last.topicId);
    const shownTopicId = effectiveTopic(state, last.topicId);
    const shownTopic = shownTopicId === last.topicId ? topic : await store.topic(shownTopicId);
    const files = last.attachments.filter((a) => !a.inline);
    const fileNote = files.length ? (files.length === 1 ? files[0]!.filename : `${files[0]!.filename} and ${files.length - 1} more`) : '';
    // A message with only a file previews as the file's name.
    const preview = visibleText(last, state).text.split('\n').find((l) => l.trim()) ?? fileNote;
    const snooze = state.snoozes.get(c.key);
    const senders = [...new Set(messages.filter((m) => !m.outgoing).map((m) => m.from.address))];
    const byUser = !!lastIncoming && state.feedOverrides.has(lastIncoming.from.address);
    const decided = lastIncoming ? state.decisions.get(decisionKey(lastIncoming.id, 'feed')) : undefined;
    const signals = decided?.step === 'feed' ? (decided.result.signals ?? []) : [];
    out.push({
      key: c.key,
      kind: c.kind,
      title: conversationTitle(c.kind, members, c.key),
      members,
      label,
      lastMessageAt: last.date,
      preview: last.outgoing ? `You: ${preview}` : c.kind === 'person' || isSelf(last.from, self) ? preview : `${shortName(last.from)}: ${preview}`,
      currentTopic: shownTopic ? topicName(state, shownTopic) : '',
      bcc: !!lastIncoming?.bcc,
      ...(snooze ? { snoozedUntil: snooze } : {}),
      placement: { byUser, signals },
      senders,
      unread: messages.filter((m) => !m.outgoing && m.unread).length,
      done: isDone(messages, state.doneUpTo.get(c.key)),
      snoozed: snooze !== undefined && snooze > now,
    });
  }
  return out.sort((a, b) => b.lastMessageAt - a.lastMessageAt);
}

export function conversationTitle(kind: string, members: Address[], key: string): string {
  if (kind === 'list') return members[0]?.name || key.replace(/^list:/, '');
  if (members.length === 0) return key.replace(/^\w+:/, '');
  if (members.length === 1) return displayName(members[0]!);
  return members.map(shortName).join(', ');
}

/**
 * The chat timeline: topic dividers, membership lines and messages in date order.
 * Messages of merged topics appear under their target topic's divider.
 */
export async function buildTimeline(store: Store, state: ViewState, conversationKey: string, self: ReadonlySet<string>): Promise<TimelineItem[]> {
  const messages = await store.messagesInConversation(conversationKey);
  const topics = new Map((await store.topicsInConversation(conversationKey)).map((t) => [t.id, t]));
  const membership = await store.membershipInConversation(conversationKey);
  const items: TimelineItem[] = [];
  let currentTopic: string | undefined;

  const events = membership.map((r) => {
    const actor = JSON.parse(r.actor_json) as Address;
    const detail = JSON.parse(r.detail);
    const who = isSelf(actor, self) ? 'You' : shortName(actor);
    const text =
      r.kind === 'renamed'
        ? `${who} renamed “${detail.from}” to “${detail.to}”`
        : r.kind === 'added'
          ? `${who} added ${displayName(detail as Address)}`
          : `${who} removed ${displayName(detail as Address)}`;
    return { type: 'event' as const, id: r.id, kind: r.kind, text, at: r.at };
  });
  let ei = 0;

  for (const m of messages) {
    const topicId = effectiveTopic(state, m.topicId);
    if (topicId !== currentTopic) {
      const t = topics.get(topicId) ?? (await store.topic(topicId));
      if (t) {
        const parent = t.parent_topic_id ? topics.get(t.parent_topic_id) : undefined;
        items.push({
          type: 'topic',
          topicId,
          name: topicName(state, t),
          at: m.date,
          ...(parent ? { parent: { topicId: parent.id, name: topicName(state, parent) }, startedBy: m.from } : {}),
        });
      }
      currentTopic = topicId;
    }
    while (ei < events.length && events[ei]!.at <= m.date) items.push(events[ei++]!);
    const { text, showsOriginal } = visibleText(m, state);
    items.push({
      type: 'message',
      id: m.id,
      from: m.from,
      mine: m.outgoing,
      at: m.date,
      text,
      showsOriginal,
      hidden: m.hidden,
      attachments: shownAttachments(m.attachments),
      provisional: m.provisional,
    });
  }
  while (ei < events.length) items.push(events[ei++]!);
  return items;
}

export interface RecipientChip {
  address: Address;
  role: 'to' | 'cc';
}

export interface ReplyDefaults {
  chips: RecipientChip[];
  /** True when the user was Bcc'd and has not chosen "Reply all anyway". */
  bccWarning: boolean;
  /**
   * Where the message the user seems Bcc'd on was sent. If one of these is really
   * the user's own (an alias), saying so removes the warning.
   */
  bccSentTo: Address[];
}

/** Words of an address's local part, e.g. "loke_sonne" → loke, sonne. */
function nameParts(address: string): string[] {
  return (address.split('@')[0] ?? '').toLowerCase().split(/[^a-z\u00c0-\u024f]+/).filter((p) => p.length >= 3);
}

/**
 * Orders addresses so the ones that look like the user's own come first:
 * loke_sonne@hotmail.com shares "loke" and "sonne" with loke.sonne@outlook.com.
 * The rest keep their order.
 */
export function likelySelfFirst(addresses: Address[], self: ReadonlySet<string>): Address[] {
  const mine = new Set([...self].flatMap(nameParts));
  const score = (a: Address) => [...new Set([...nameParts(a.address), ...a.name.toLowerCase().split(/\s+/)])].filter((p) => mine.has(p)).length;
  return addresses
    .map((a, i) => ({ a, i, s: score(a) }))
    .sort((x, y) => y.s - x.s || x.i - y.i)
    .map((x) => x.a);
}

/**
 * Default recipients for a reply in a topic.
 *
 * Reply-all by default: whoever last wrote to the user goes on To, everyone else
 * on the thread on Cc. The user's To/Cc moves (logged events) override this.
 * If the user was Bcc'd, only the sender is included until they choose otherwise.
 */
export async function replyDefaults(store: Store, state: ViewState, topicId: string, self: ReadonlySet<string>): Promise<ReplyDefaults> {
  const messages = await store.messagesInTopic(topicId);
  const last = messages[messages.length - 1];
  if (!last) return { chips: [], bccWarning: false, bccSentTo: [] };
  const lastIncoming = [...messages].reverse().find((m) => !m.outgoing);
  const bccWarning = !!lastIncoming?.bcc && !state.bccReplyAll.has(topicId);

  let to: Address[];
  let cc: Address[];
  if (bccWarning && lastIncoming) {
    to = [lastIncoming.from];
    cc = [];
  } else if (last.outgoing) {
    to = last.to.filter((a) => !isSelf(a, self));
    cc = last.cc.filter((a) => !isSelf(a, self));
  } else {
    to = [last.from];
    cc = uniqueAddresses([...last.to, ...last.cc]).filter((a) => !isSelf(a, self) && a.address !== last.from.address);
  }
  const chips: RecipientChip[] = [...to.map((a) => ({ address: a, role: 'to' as const })), ...cc.map((a) => ({ address: a, role: 'cc' as const }))].map((c) => ({
    ...c,
    role: state.roles.get(roleKey(topicId, c.address.address)) ?? c.role,
  }));
  chips.sort((a, b) => (a.role === b.role ? 0 : a.role === 'to' ? -1 : 1));
  const bccSentTo = bccWarning && lastIncoming ? likelySelfFirst(uniqueAddresses([...lastIncoming.to, ...lastIncoming.cc]), self) : [];
  return { chips, bccWarning, bccSentTo };
}
