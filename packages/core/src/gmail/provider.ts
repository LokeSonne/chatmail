import { HttpError } from '../http.ts';
import { CursorExpired, type MailProvider, type MessageRef } from '../provider.ts';
import type { GmailClient } from './client.ts';

const seconds = (ms: number) => Math.floor(ms / 1000);

/** Gmail as a MailProvider. Gmail's own labels already match the core's label model. */
export function gmailProvider(gmail: GmailClient): MailProvider {
  return {
    kind: 'google',
    // The upload endpoint takes up to 35 MB; Gmail caps attachments at 25 MB.
    maxSendBytes: 35 * 1024 * 1024,

    async address() {
      return (await gmail.profile()).emailAddress.toLowerCase();
    },

    async aliases() {
      return gmail.sendAs();
    },

    async list({ after, before, max }) {
      const terms = [before !== undefined ? `before:${seconds(before)}` : '', after !== undefined ? `after:${seconds(after)}` : '', '-in:chats'].filter(Boolean);
      const refs: MessageRef[] = [];
      let pageToken: string | undefined;
      do {
        const page = await gmail.listMessages(terms.join(' '), pageToken, Math.min(100, max));
        refs.push(...page.messages);
        pageToken = page.nextPageToken;
      } while (pageToken && refs.length < max);
      return refs.slice(0, max);
    },

    async fetch(ref) {
      const m = await gmail.getRaw(ref.id);
      return { id: m.id, threadId: m.threadId, labels: m.labelIds, raw: m.raw };
    },

    async startCursor() {
      return (await gmail.profile()).historyId;
    },

    async changes(cursor) {
      const refs: MessageRef[] = [];
      const labels = new Map<string, string[]>();
      let pageToken: string | undefined;
      let historyId = cursor;
      try {
        do {
          const page = await gmail.history(cursor, pageToken);
          refs.push(...page.added);
          for (const c of page.labels) labels.set(c.id, c.labelIds);
          historyId = page.historyId;
          pageToken = page.nextPageToken;
        } while (pageToken);
      } catch (e) {
        // Gmail forgets history after about a week.
        if (e instanceof HttpError && e.status === 404) throw new CursorExpired();
        throw e;
      }
      return { refs, labels: [...labels].map(([id, l]) => ({ id, labels: l })), cursor: historyId };
    },

    async send(mime, threadId) {
      return gmail.send(mime, threadId);
    },

    async modify(ids, add, remove) {
      await gmail.batchModify(ids, add, remove);
    },
  };
}
