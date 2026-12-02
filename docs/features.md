# Features

What the app does, and the rules behind each behaviour. File paths point at the code that decides.

## Chats

Every email lands in exactly one chat (`packages/core/src/conversation.ts`):

| Mail | Chat |
| --- | --- |
| A reply | The chat its topic is already in. |
| A new thread from a mailing list (`List-Id`) | One chat per list. |
| A new thread where you were only Bcc'd | The sender's chat. |
| A new thread addressed directly to two or more other people | A group chat for that set of people. |
| Anything else | The one other person's chat. |

The chat list (`ConversationList.tsx`) shows the latest message, unread state, and the senders in group chats.

## Topics

A chat holds several topics, shown as dividers in the timeline and listed in the Details panel (`topics.ts`, `subject.ts`).

- Subjects are compared after stripping prefixes (`Re:`, `Fwd:`, `SV:`, `AW:`, …) and tags such as `[ticket-123]`.
- A reply with the same subject continues the topic. A reply whose subject is at least 50% similar (`RENAME_THRESHOLD`) **renames** it; the divider shows the change. A clearly different subject starts a **new topic** linked to the old one.
- The Details panel highlights the topic being read, and clicking a topic scrolls the chat to it.
- The event log supports renaming, merging and unmerging topics, but there is no UI for it yet (see [Roadmap](roadmap.md)).

## Chats and Feeds

Mail is sorted into **Chats** (people) and **Feeds** (newsletters, notifications, receipts) by header rules in `classify/feed.ts`:

- Strong signals: `List-Unsubscribe`, `Precedence: bulk/list/junk`, headers added by bulk senders (Mailgun, SendGrid, SES, Mailchimp, Postmark, HubSpot, …), `Feedback-ID`.
- Weak signals: no-reply-style sender addresses (`noreply@`, `notifications@`, `billing@`, …), `Auto-Submitted`, HTML-only mail.
- Score 3 or more is a feed with high confidence. Score 0 is a person. In between gives a low-confidence answer, which an optional model could decide (none is shipped).

The chat's **Why is this here?** explains the signals, and **Move to Chats / Move to Feeds** overrides the choice for that sender (`feed.override`).

## Trimming

Each message is shown without quoted replies, signatures and legal footers (`trim/heuristics.ts`). Each line is labelled reply, quote, signature or footer, using:

- Quote headers in several languages ("On … wrote:", "Den … skrev:", Outlook's "From: / Sent:" blocks, underscore rules) and `>` quoting.
- Signature delimiters (`-- `), mobile signatures ("Sent from my iPhone"), sign-offs ("Best regards", "Med venlig hilsen") followed by contact lines.
- Confidentiality footers.

**Show original** shows the untrimmed text (`trim.override`).

Displayed text is also tidied (`placeholders.ts`): image placeholders like `[image001.png]` or `<group-poll.png>` are removed, and invisible characters, odd spaces and runs of blank lines are collapsed. The stored mail is not changed.

## Membership changes

When the recipients change within a topic, the timeline shows "X was added" or "Y was removed" (`membership.ts`).

## Replying and writing

- **Composer** (`Composer.tsx`): reply under the current topic or start a new topic in the same chat. Recipients appear as chips; To and Cc can be changed. An expanded writer gives more room.
- **New message** (`NewMessage.tsx`) starts a new chat.
- **Bcc warning:** if you were Bcc'd, replying only goes to the sender by default, with a banner explaining why. If the "Bcc" address is really yours, **That's me** records it as your alias (`self.alias`) and the warning goes away.
- Mail is sent through the provider, so it appears in the provider's Sent folder as usual.

## Your addresses

The app treats as "you": the signed-in address, the provider's aliases (Gmail "Send mail as", Microsoft proxy addresses), any address you have sent from, and addresses confirmed with **That's me**. When this set changes, chats are rebuilt so that mail to an alias is not mistaken for Bcc.

## Triage

- **Done** archives the chat (Gmail: removes the Inbox label; Microsoft: moves to Archive). New mail brings it back.
- **Snooze** hides the chat until later today, tomorrow or next week (local time). Snoozing is stored in the event log, not at the provider.
- **Mark unread**; opening a chat marks it read after a moment, also at the provider.
- Changes made in Gmail or Outlook (read, archive) flow back on the next sync.
- Boxes: Chats, Feeds and Done.

## Syncing

- The first sync downloads the last 90 days, up to 500 messages (`sync.ts`). **Load older mail** goes further back in steps.
- The app checks for new mail on start, every minute, and when the window gets focus. **Sync** in the account menu does it now.
- Everything is cached locally, so the app opens instantly and works offline for reading.

## Attachments and images

- Attachments show as cards; clicking one saves it to Downloads and opens it.
- Images show as previews in the chat; clicking opens a full-size lightbox. Images embedded in HTML mail (inline) are hidden when they are small (logos, icons, under 20 KB) and shown when they look like content, such as iPhone photos.
- **HEIC** photos (iPhone) are converted to JPEG for preview, and when attaching.
- **Attaching:** pick files or drop them on the composer. Photos are resized to chat size (at most 2560 px on the longest side, JPEG quality 85) unless you choose **Use original**. Attachments up to 25 MB in total for Gmail and 3 MB for Microsoft (see [Providers](providers.md)).

## Search

Full-text search over the local copy (SQLite FTS5).

## Demo mode

Without a sign-in, the app shows sample mail that exercises these features: topic renames, a group chat, a Bcc, feeds, attachments, membership changes.
