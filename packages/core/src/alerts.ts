import { isSelf, shortName } from './address.ts';
import type { Store, StoredMessage } from './db/store.ts';
import type { ViewState } from './events/materialize.ts';
import { conversationTitle, labelFor, visibleText } from './view.ts';

/** One "new mail" notification. Without `conversationKey` it sums up several chats. */
export interface MailAlert {
  conversationKey?: string;
  title: string;
  body: string;
}

export interface AlertOptions {
  now: number;
  /** Mail older than this is not announced, e.g. after a long time offline. Default 24 hours. */
  maxAgeMs?: number;
  /** More chats than this are summed up in one notification. Default 3. */
  maxAlerts?: number;
}

const MAX_BODY = 200;

/**
 * Notifications for mail that just arrived (`messageIds`, from a sync). Only unread
 * mail from people, in a chat that is not snoozed, is announced. Mail that the user
 * already read elsewhere, sent, or that went to Feeds stays quiet.
 */
export async function mailAlerts(store: Store, state: ViewState, self: ReadonlySet<string>, messageIds: readonly string[], opts: AlertOptions): Promise<MailAlert[]> {
  const maxAge = opts.maxAgeMs ?? 86_400_000;
  const byChat = new Map<string, StoredMessage[]>();
  for (const id of new Set(messageIds)) {
    const m = await store.message(id);
    if (!m || m.outgoing || isSelf(m.from, self) || !m.unread || !m.inInbox) continue;
    if (labelFor(m, state) !== 'person') continue;
    if (opts.now - m.date > maxAge) continue;
    if ((state.snoozes.get(m.conversationKey) ?? 0) > opts.now) continue;
    byChat.set(m.conversationKey, [...(byChat.get(m.conversationKey) ?? []), m]);
  }

  const alerts: (MailAlert & { at: number })[] = [];
  for (const [key, messages] of byChat) {
    const c = await store.conversation(key);
    if (!c) continue;
    messages.sort((a, b) => a.date - b.date);
    const last = messages[messages.length - 1]!;
    const files = last.attachments.filter((a) => !a.inline);
    const line = visibleText(last, state).text.split('\n').find((l) => l.trim()) ?? (files[0] ? `Sent ${files[0].filename}` : last.subject);
    const text = c.kind === 'person' ? line : `${shortName(last.from)}: ${line}`;
    const body = messages.length > 1 ? `${messages.length} new messages. ${text}` : text;
    alerts.push({ conversationKey: key, title: conversationTitle(c.kind, JSON.parse(c.members_json), key), body: clip(body), at: last.date });
  }
  // Newest first.
  const shown: MailAlert[] = alerts.sort((a, b) => b.at - a.at).map(({ at: _at, ...alert }) => alert);

  const max = opts.maxAlerts ?? 3;
  if (shown.length <= max) return shown;
  const count = [...byChat.values()].reduce((n, ms) => n + ms.length, 0);
  return [{ title: `${count} new messages in ${shown.length} chats`, body: shown.map((a) => a.title).join(', ') }];
}

function clip(s: string): string {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > MAX_BODY ? `${t.slice(0, MAX_BODY - 1)}…` : t;
}
