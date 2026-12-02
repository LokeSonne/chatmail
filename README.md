# Chatmail

An email client with a chat interface, where all mail is read and processed on the user's own devices. No server we run ever sees message content.

- Mail shows as conversations by person (or group, or list), with email subjects as **topics** inside each chat.
- Quoted replies, signatures and legal footers are trimmed, with "Show original" one click away.
- Newsletters and notifications go to **Feeds**, away from people.
- Replies are normal emails with correct threading headers, so recipients never need this app.

See the architecture doc for the reasoning behind the design.

## Repository layout

| Path | What it is |
| --- | --- |
| `packages/tokens` | Design tokens: colours, type, spacing, radii, shadows, sizes. The single source of truth for the look. |
| `packages/core` | The shared TypeScript core: MIME parsing, the processing pipeline, the event log and its sync, SQLite schema and store, views, Gmail and Drive clients, OAuth (PKCE). |
| `apps/desktop` | Desktop app: React + Vite UI in a Tauri shell. Runs in a browser too, in demo mode. |
| `apps/mobile` | Placeholder for the Expo app (phase 2). |
| `services/doorbell` | Placeholder for the content-free push relay (phase 2). |

## Getting started

Requires Node 22+ and pnpm 10.

```bash
pnpm install
```

```bash
pnpm test
```

```bash
pnpm desktop
```

`pnpm desktop` starts the UI at http://localhost:1420 in **demo mode**: sample mail run through the real pipeline in an in-memory database.

### Running the desktop app with your mail

The app works with Gmail and with Microsoft accounts (Outlook.com, Hotmail, Microsoft 365). Set up whichever you use:

**Gmail**

1. In Google Cloud, create an OAuth client of type **Desktop app**, and enable the Gmail API and Google Drive API.
2. Put its client ID and secret in `apps/desktop/.env` (copy `apps/desktop/.env.example`).

**Microsoft**

1. In the Azure portal (Microsoft Entra ID → App registrations), create a registration. Under supported account types, choose **Any Entra ID Tenant + Personal Microsoft accounts** (older portals: "Accounts in any organizational directory and personal Microsoft accounts"). The app signs in through the `common` endpoint, which needs this option; "Personal accounts only" would reject it.
2. Under **Authentication**, add the platform **Mobile and desktop applications** with the redirect URI `http://localhost`. Microsoft accepts any port on localhost, which the app picks at sign-in.
3. Under **API permissions**, add the Microsoft Graph delegated permissions `Mail.ReadWrite`, `Mail.Send`, `User.Read`, `Files.ReadWrite.AppFolder` and `offline_access`.
4. Put the **Application (client) ID** in `apps/desktop/.env` as `VITE_MICROSOFT_CLIENT_ID`. No secret is needed.

**Then**

1. Install the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your OS (Rust, plus WebKitGTK on Linux).
2. Run the app, choose **Sign in** in the left rail, and pick Google or Microsoft:

```bash
pnpm --filter @chatmail/desktop tauri dev
```

Sign-in opens your browser, and the app catches the redirect on a loopback port. Tokens are stored in the OS keychain, and mail is stored in a local SQLite file, one per provider. To switch accounts, click your avatar and choose **Sign out**.

The first sync fetches the last 90 days of mail, up to 500 messages. After that the app checks for new mail every minute and whenever its window gets focus, because push notifications need the doorbell server (phase 2). Mail Gmail labels as sent, and mail from any of your "Send mail as" addresses, counts as yours. On Microsoft accounts, mail in Sent Items counts as yours.

**Microsoft accounts.** Mail comes through Microsoft Graph as raw MIME, so threading, trimming and attachments behave exactly as with Gmail. Done moves mail to the Archive folder; read state follows Outlook. Junk, Deleted Items and Drafts are left out. Sending from Chatmail is limited to about 3 MB per email for now (Graph's limit for sending a whole message at once). Photos are shrunk before sending (see below), so most fit; larger files need Graph upload sessions, which are not built yet (see *Sending large files from Microsoft accounts* under Status).

**Triage.** Done archives a chat in Gmail and moves it to the Done tab until someone writes again; archiving in Gmail itself counts too. Opening a chat marks it read in Gmail, and Mark unread undoes that. Read and archive changes made in Gmail elsewhere arrive with the next sync. Attachments open straight from the downloaded mail: the desktop app saves them to Downloads (never overwriting a file) and opens them.

**Photos are sent at chat size.** Attached JPEG, PNG and WebP images larger than 2560 px on the longest side, or over 2 MB, are resized to at most 2560 px (JPEG quality 85; PNG screenshots stay PNG when small enough). The file chip shows both sizes, and *Use original* sends the untouched file instead. Re-encoding also drops photo metadata such as location. GIFs and SVGs are never changed.

Attached images show as previews in the chat (click for a full view); other files show as cards. HEIC photos (iPhone) display natively on macOS; on Windows and Linux they are converted to JPEG for viewing, and attached HEIC photos are sent as JPEG so every recipient can open them. Open still saves the original file. Signature logos and other images placed inside the email's text are left out. Snooze hides a chat until a chosen time; Gmail's own snooze has no public API, so snoozes live in the app's synced event log.

## Design tokens

Every colour, size and font in the UI comes from `packages/tokens/src/tokens.ts`:

- `palette` holds raw colours. Components never use it directly.
- `themes.light` and `themes.dark` map semantic roles (`text`, `surface`, `accent`, `bubbleMine`, …) to palette colours.
- Type, spacing, radii, shadows and fixed sizes are shared by both themes.

At startup the desktop app turns the tokens into CSS custom properties (`--cm-color-accent`, `--cm-space-4`, `--cm-radius-bubble`, …), and `apps/desktop/src/styles.css` uses only those. To change the look, edit `tokens.ts`. To get a static stylesheet for other consumers:

```bash
pnpm --filter @chatmail/tokens build
```

That writes `packages/tokens/dist/tokens.css`. React Native will use the same `tokens` object directly.

## How the core works

`processMessage` in `packages/core/src/pipeline.ts` runs each message through eight steps:

1. **Parse** the MIME (`mime/parse.ts`).
2. **Thread** using `In-Reply-To` / `References`, falling back to the provider's thread ID.
3. **Assign a topic** (`topics.ts`, `subject.ts`). The same subject continues the topic, a small edit renames it, and a clearly different subject starts a new linked topic.
4. **Assign a chat** (`conversation.ts`). One person on To means that person's chat; two or more people addressed directly means a group chat; a mailing list means a list chat; Bcc'd mail goes to the sender's chat. Replies stay in their topic's chat.
5. **Sort person vs feed** (`classify/feed.ts`) from header rules, plus a feed model when the rules are unsure.
6. **Trim** quotes, signatures and footers (`trim/heuristics.ts`), plus a line model when the rules are unsure.
7. **Diff membership** to produce "added" and "removed" lines (`membership.ts`).
8. **Write** to SQLite (`db/`).

Steps 5 and 6 are not deterministic across devices. Their results are recorded as **decision events** and synced, so every device shows the same thing. The rules are in `events/materialize.ts`: a newer rules version wins; otherwise the earliest decision wins.

The user's edits (topic renames and merges, To/Cc moves, feed overrides, Show original, snoozes) are also events. All events sync as AES-GCM–encrypted, append-only segment files in the user's own cloud folder (`events/sync.ts`, `gmail/drive.ts`). The data key is unlocked with a recovery passphrase (`events/crypto.ts`).

The models in `models.ts` are interfaces plus an ONNX Runtime adapter. No trained models ship yet, so the heuristics run alone.

## Status

Phase 1 foundation:

- [x] Design tokens with light and dark themes
- [x] Core pipeline, event log, decision sync, encrypted segments
- [x] SQLite schema with FTS5 search, and a LIKE fallback where FTS5 is missing
- [x] Gmail client and sync (initial and incremental), Drive app folder, PKCE sign-in
- [x] Desktop UI: chats, feeds, timeline, composer, topic picker, new topics, Bcc warning, full email writer, new message, Move to Chats/Feeds
- [x] Tauri shell: SQL plugin, loopback OAuth, OS keychain
- [x] Done (archive in Gmail), snooze, read and unread, with changes made in Gmail flowing back
- [ ] Train and ship the feed and line ONNX models
- [x] Attachments: open from the cached mail, attach by button or drag-and-drop, send up to Gmail's 25 MB
- [x] Load older mail, 90 days (up to 500 messages) at a time
- [x] Microsoft accounts through Microsoft Graph (sending limited to 3 MB per email)
- [ ] **Sending large files from Microsoft accounts (option B).** Today the app sends a whole MIME message through Graph's `/me/sendMail`, which caps a request at 4 MB, about 3 MB of message. Photos are shrunk to chat size (option A, done), so this mainly affects large PDFs, videos and photos sent with *Use original*. The fix is Graph upload sessions:
  1. Create the message as a draft: `POST /me/messages/{id}/createReply` (or `createReplyAll`) for a reply, so Outlook threads it, or `POST /me/messages` for a new email. Set the body and recipients with `PATCH`.
  2. Attach each file: `POST …/attachments` for files under 3 MB, or `POST …/attachments/createUploadSession` and `PUT` the file in chunks (multiples of 320 KiB) for files up to 150 MB.
  3. `POST /me/messages/{draftId}/send`.

  Use it only when the MIME would exceed `GRAPH_MAX_SEND_BYTES`, keep `/sendMail` for everything else, and add the flow to the fake Graph server in `packages/core/test/graph.test.ts`. Trade-offs: Outlook builds those messages (not our MIME), threading relies on `createReply`, and each send takes several requests. Recipients' servers may still reject mail over about 25–35 MB.

**With the second platform (mobile):**

- [ ] Mobile app (Expo) and the doorbell server for push
- [ ] Sync edits between devices: the encrypted event log in Drive's or OneDrive's app folder, with the recovery-passphrase setup. Until then, edits live in each device's local log.

**Only if needed:**

- [ ] Merge, split and rename topics from the UI, for when the automatic topic rules get it wrong (the core already supports merge and rename)

## Third-party code

HEIC decoding uses [libheif](https://github.com/strukturag/libheif) via [libheif-js](https://github.com/catdad-experiments/libheif-js), both LGPL-3.0. It is loaded on demand as a separate file (`libheif-bundle`), so it can be replaced independently of the app, as the LGPL requires. HEIC images use the HEVC codec, which is covered by patents in some countries; check the licensing position before distributing the app commercially.
