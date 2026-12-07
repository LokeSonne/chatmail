# Architecture

Coast is an email client that shows mail as chats. All mail is read and processed on the user's own device; no server we run ever sees message content.

## The client-only design

```mermaid
flowchart LR
  subgraph Device["User's device"]
    UI["Desktop UI<br/>(React)"] --> Backend["Backend<br/>(apps/desktop/src/backend)"]
    Backend --> Core["@chatmail/core<br/>pipeline, views, sync"]
    Core --> DB[("SQLite<br/>one file per provider")]
    Backend --> Rust["Tauri (Rust)<br/>keychain, OAuth, files"]
  end
  Core <-->|"mail, labels, send<br/>(user's own token)"| Provider["Gmail API /<br/>Microsoft Graph"]
  Core -.->|"encrypted event log<br/>(later)"| Cloud["User's Drive /<br/>OneDrive app folder"]
```

- **The provider is the source of truth for mail.** The app keeps a local copy (the raw MIME of every downloaded message) and builds everything else from it.
- **Tokens never leave the device.** Sign-in uses OAuth with PKCE; the refresh token lives in the OS keychain; access tokens live in memory.
- **Our only planned server** is the "doorbell" (phase 2), which would relay content-free "new mail" pings for push notifications. It does not exist yet; the app checks for mail every 10 seconds while its window is visible, and every minute while it is hidden, instead.

## Repository layout

| Path | Contents |
| --- | --- |
| `packages/tokens` | Design tokens (colours, type, spacing, radii, shadows, sizes) and their CSS rendering. |
| `packages/core` | Everything that is not UI: MIME parsing, the pipeline, the SQLite store, views, the event log and its encrypted sync, providers (Gmail, Microsoft Graph), OAuth helpers, rate limiting. Runs in browsers, Node and React Native. |
| `apps/desktop` | The desktop app: a React + Vite UI and its backend, in a Tauri 2 shell (`src-tauri`). Also runs in a plain browser as a demo. |
| `apps/mobile` | The Expo app for iOS and Android (phase 2, in progress). Installs the web-standard globals the core needs in `src/polyfills.ts`. |
| `services/doorbell` | Placeholder for phase 2. |

## The processing pipeline

`processMessage` in `packages/core/src/pipeline.ts` turns one email into chat state. `processRaw` is the entry point from raw MIME.

1. **Parse** (`mime/parse.ts`, using postal-mime): headers, text, HTML, attachments. Attachments are flagged *inline* when they are part of `multipart/related` or referenced by `cid:` in the HTML.
2. **Thread** (`topics.ts`): find the parent through `In-Reply-To` and `References`, falling back to the provider's thread ID.
3. **Topic** (`topics.ts`, `subject.ts`): the same subject (after stripping `Re:`, `Fwd:`, tags) continues the parent's topic; a small edit renames it; a clearly different subject starts a new topic linked to its parent.
4. **Chat** (`conversation.ts`): replies stay in their topic's chat. A new thread goes to a mailing-list chat (List-Id), the sender's chat if the user was Bcc'd, a group chat when two or more other people are addressed directly, or else the one person's chat.
5. **Person or feed** (`classify/feed.ts`): header rules (List-Unsubscribe, Precedence, bulk-sender headers, no-reply addresses, …) score the message; unclear cases can go to a model (`models.ts`, none shipped yet). The signals are kept so the UI can explain the choice.
6. **Trim** (`trim/heuristics.ts`): each line is labelled reply, quote, signature or footer; only reply lines are shown. Low-confidence cases can go to a line model (none shipped yet).
7. **Membership** (`membership.ts`): compares recipients with the previous message in the topic to produce "added" and "removed" lines.
8. **Write** to the store, plus the message's read and Inbox state from the provider's labels.

Steps 5 and 6 are not deterministic across devices or app versions, so their results are recorded as **decision events** (see below) and reused instead of recomputed.

At display time, `view.ts` applies the user's edits and tidies text: image placeholders such as `[image001.png]` are removed and invisible characters and blank-line runs are collapsed (`placeholders.ts`).

## Storage

SQLite, behind a small async driver interface (`db/driver.ts`), so the same code runs on Node's `node:sqlite` (tests), sql.js (browser demo) and the Tauri SQL plugin (desktop). Schema and migrations are in `db/schema.ts` (currently version 6); typed access is in `db/store.ts`.

| Table | Holds | Kind |
| --- | --- | --- |
| `raw_message` | Each downloaded email as base64 MIME, with the provider's thread ID and labels. | Provider data |
| `sync_cursor` | Where incremental sync continues (Gmail history ID, Graph timestamp). | Provider data |
| `message`, `topic`, `conversation`, `person`, `membership_event` | The chat view built by the pipeline. | Derived |
| `message_fts` | Full-text search (FTS5; a LIKE fallback where unavailable). | Derived |
| `event` | The user's edits and the pipeline's decisions. The one table meant to sync between devices. | User data |
| `meta` | Schema version, the user's addresses, backfill position, and similar. | Bookkeeping |

**Derived tables can be rebuilt at any time** from `raw_message` (`rebuildFromRaw`). The app does this after migrations that add derived fields, and whenever the set of the user's own addresses changes. It records the address set each rebuild used (`meta.built_self`) and rebuilds when that no longer matches.

Raw MIME is stored as base64 text, because SQLite drivers disagree about binary values (the Tauri plugin turns byte arrays into JSON text).

## The event log

Everything the user changes, and every non-deterministic pipeline result, is an event in the `event` table (`events/types.ts`).

- **User events:** `topic.rename`, `topic.merge`, `topic.unmerge`, `recipient.role`, `bcc.replyAll`, `feed.override`, `trim.override`, `conversation.snooze`, `conversation.done`, `self.alias`.
- **Decision events:** the feed and trim results for a message, with the rules and model version.

`events/materialize.ts` replays the log into a `ViewState`. Events are ordered by timestamp, then device ID, then event ID, so every device reaches the same state. User events are last-writer-wins per target. For decisions, a newer rules version wins; within one version, the earliest decision wins.

The log is designed to sync between devices as AES-GCM–encrypted, append-only segment files in the user's own cloud folder (`events/sync.ts`, `events/crypto.ts`, `gmail/drive.ts`), with the data key unlocked by a recovery passphrase. This is built and tested in the core but not yet wired into the app; it is planned for when a second platform exists.

## Providers

`provider.ts` defines `MailProvider`: list messages in a date window, fetch raw MIME, a change cursor, send, and label changes. Read and folder state is expressed as Gmail-style labels (`INBOX`, `SENT`, `UNREAD`) whatever the provider, so the pipeline, views and triage never branch on provider.

- **Gmail** (`gmail/client.ts`, `gmail/provider.ts`): Gmail labels map directly.
- **Microsoft Graph** (`microsoft/graph.ts`): folders and read state are mapped to the same labels.

`sync.ts` is provider-neutral: the first sync, incremental changes (including read and archive changes made elsewhere), and Load older mail. Every request goes through a rate limiter (`ratelimit.ts`) priced in the provider's quota units, with retries for rate-limit errors (`http.ts`). Details are in [Providers](providers.md).

## The desktop app

- **UI** (`apps/desktop/src/components`, `App.tsx`): React; styles use only design-token CSS variables (`--cm-*`).
- **Backend** (`apps/desktop/src/backend/backend.ts`): wires the UI to the core. It picks the provider and database, keeps the user's address set and rebuilds when it changes, runs sync (one at a time), and turns UI actions into events and provider calls.
- **Tauri (Rust)** (`apps/desktop/src-tauri/src/lib.rs`) does only what a webview cannot:
  - `oauth_listen` / `oauth_wait`: the loopback redirect for sign-in.
  - `oauth_token`: token requests without the webview's Origin header (Microsoft refuses them otherwise). It only accepts Google's and Microsoft's token endpoints.
  - `keychain_get` / `keychain_set` / `keychain_delete`: the OS keychain.
  - `save_attachment`: saves to Downloads under a free, sanitised file name and opens the file.
- **Network** goes through Tauri's HTTP plugin, limited to Google's and Microsoft's API hosts (`capabilities/default.json`), with a matching Content-Security-Policy (`tauri.conf.json`).
- **Media:** HEIC photos are decoded by libheif (WebAssembly, in a Web Worker, loaded on demand; `src/heic`). Photos are shrunk to chat size before sending (`src/media/shrink.ts`).
- **Demo mode:** without a sign-in, the app runs sample mail (`backend/demo.ts`) through the real pipeline in an in-memory sql.js database.

## Design tokens

`packages/tokens/src/tokens.ts` holds the palette, light and dark colour roles, type, spacing, radii, shadows and sizes. `toCss()` renders them as CSS custom properties, which the desktop app injects at start; dark mode follows the OS or `data-theme`. Components never use raw colours or sizes.
