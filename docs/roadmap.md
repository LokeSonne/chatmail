# Roadmap

## Done (phase 1)

- Design tokens with light and dark themes.
- The name Coast, its mark and app icon, brand colours and bundled fonts (see [Brand](brand.md)).
- Core pipeline: threading, topics, chats, person/feed sorting, trimming, membership changes.
- Event log with decision events; encrypted segment sync in the core (not yet used by the app).
- SQLite storage with a raw-mail cache, rebuilds, and full-text search.
- Gmail and Microsoft accounts: sign-in, first and incremental sync, Load older mail, send, aliases.
- Desktop app: chats, feeds, timeline with topics, composer, new message, Bcc warning, Move to Chats/Feeds.
- Triage: Done, snooze, read and unread, in step with the provider.
- Attachments: open, attach, drag and drop; image previews, HEIC conversion, photos sent at chat size.
- Topic panel that follows the chat and jumps to topics.
- Tidier text: no image placeholders or invisible padding.
- Faster checks for new mail (10 seconds while visible) and desktop notifications for mail from people.

## Next

- [ ] **Train and ship the feed and line models** (ONNX), for the cases the rules are unsure about ([#30](https://github.com/LokeSonne/chatmail/issues/30)).
- [ ] **Sending large files from Microsoft accounts (option B,** [#29](https://github.com/LokeSonne/chatmail/issues/29)**).** Today the app sends a whole MIME message through Graph's `/me/sendMail`, which caps a request at 4 MB, about 3 MB of message. Photos are shrunk to chat size (option A, done), so this mainly affects large PDFs, videos and photos sent with *Use original*. The fix is Graph upload sessions:
  1. Create the message as a draft: `POST /me/messages/{id}/createReply` (or `createReplyAll`) for a reply, so Outlook threads it, or `POST /me/messages` for a new email. Set the body and recipients with `PATCH`.
  2. Attach each file: `POST …/attachments` for files under 3 MB, or `POST …/attachments/createUploadSession` and `PUT` the file in chunks (multiples of 320 KiB) for files up to 150 MB.
  3. `POST /me/messages/{draftId}/send`.

  Use it only when the MIME would exceed `GRAPH_MAX_SEND_BYTES`, keep `/sendMail` for everything else, and add the flow to the fake Graph server in `packages/core/test/graph.test.ts`. Trade-offs: Outlook builds those messages (not our MIME), threading relies on `createReply`, and each send takes several requests. Recipients' servers may still reject mail over about 25–35 MB.

## With the second platform (mobile)

- [ ] Mobile app (Expo, sharing `packages/core`).
- [ ] The doorbell server for push notifications (content-free "new mail" pings).
- [ ] Sync edits between devices: the encrypted event log in Drive's or OneDrive's app folder, with the recovery-passphrase setup. Until then, edits live in each device's local log.

## Only if needed

- [ ] Merge, split and rename topics from the UI, for when the automatic topic rules get it wrong. The core already supports merge and rename.

## Before a public release

Tracked in GitHub issues, with a checklist in [#37: Production readiness for the first public release](https://github.com/LokeSonne/chatmail/issues/37). It covers Google and Microsoft verification, signing and auto-update, reliability, product gaps such as several accounts, and faster delivery with IMAP IDLE.
