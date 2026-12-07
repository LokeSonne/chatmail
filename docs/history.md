# History

How the app got here. Most of what's below came from testing against real Gmail and Outlook.com accounts.

## Design (before code)

1. **Interface design.** A design canvas for a chat-style mail client: chat list, timeline with topic dividers, Details panel, composer. It covered topic changes within a chat, how To and Cc work in a chat, and an expanded writer for longer emails.
2. **Architecture.** First a server-based design, then a fully client-side one, so that no third party reads the user's mail. The write-up, an "architecture doc" in Claude Docs, was revised twice: the person/feed sort and trimming became recorded decisions because they aren't deterministic, and classification moved to our own small ONNX models instead of a third-party model.

## Phase 1 foundation (pull request #1)

**Scaffold.** The monorepo was set up with design tokens, the core (pipeline, event log, encrypted sync, views, Gmail client, PKCE) and the desktop UI with a demo mode. It ships in a Tauri shell, with CI.

**First real sign-in, and the bugs it found:**
- Sign-in silently fell back to demo mode. Three causes: `alert()` does nothing in Tauri, the webview blocked the token request (CORS), and the keychain entry was too large. Fixed with Tauri's HTTP plugin, storing only the refresh token, and errors shown in the app that name the failing step.
- The Gmail API had to be enabled in the Google Cloud project.
- **Gmail quota errors** (HTTP 403, quota exceeded). Sync ran twice at start and had no throttle. Fixed with one sync at a time, a rate limiter priced in Gmail quota units, retries for rate-limit 403s, and resumable downloading.
- **Every message empty** (`unknown@invalid`). The Tauri SQL plugin stored byte arrays as JSON text. Raw mail is now base64 text (schema v2), and the driver refuses byte arrays.
- **Chats empty, everything in Feeds.** Mail sent from the user's alias was taken for Bcc. This led to recognising sent mail and aliases (`SENT` label, Gmail "Send mail as"), rebuilding when your addresses change, "Why is this here?", and Move to Chats/Feeds.

**Features added after that:**
- New message, a check for new mail every minute and on focus, and Load older mail.
- Done, snooze, read and unread, in step with Gmail. Gmail's `batchModify` returns an empty 204, which WebKit's JSON parser rejected; that is now handled.
- Attachments: open, attach, drag and drop, send.

**Microsoft:**
- A provider-neutral `MailProvider` interface, then Microsoft Graph and Microsoft sign-in.
- Sign-in needed the exact redirect URI (`http://localhost` under Mobile and desktop) and token requests without an Origin header (AADSTS90023), so token requests moved to Rust.
- An Outlook.com alias (`@hotmail.com`) showed as Bcc. This was fixed by learning aliases from sent mail and adding **That's me**.

**Images:**
- Attached images show in the chat with a lightbox; HEIC photos are converted with libheif.
- Image placeholders such as `[image001.png]` are hidden. Inline images that look like content, such as iPhone photos, are shown (schema v6).
- The chat no longer jumps to the bottom on every refresh.
- Bcc warnings came back for a confirmed alias after the image update: the start-up rebuild ran before your addresses were loaded. Rebuilds now record the address set they used.
- Avatar initials were off-centre in the People list.
- Photos are sent at chat size (option A); the [Roadmap](roadmap.md) records option B, upload sessions.

## Pull request #2: topic navigation

The Topics panel highlights the topic in view, and clicking a topic scrolls the chat to it.

## Pull request #3: whitespace

Newsletter mail (for example e-Boks) pads its preview line with hundreds of invisible characters. Displayed text now drops invisible characters, normalises odd spaces and collapses blank lines.

## The name and brand: Coast

The app is renamed Coast, with a wave-and-sun mark, a new app icon, sea-blue colour tokens for both themes, and Bricolage Grotesque for headings. Fonts are now bundled instead of loaded from Google Fonts. Internal identifiers keep "chatmail" so existing installs keep their data (see [Decisions](decisions.md#the-name-is-coast)).

## Faster new mail and notifications

The app checks for new mail every 10 seconds while its window is visible (it was every minute), every minute while it is hidden, and straight away on focus, when the network returns and after the computer wakes. New mail from people shows a desktop notification while the app is in the background, through the Tauri notification plugin. The demo gets a reply that arrives after start, to show both.

## Outside the code

- **Name:** "Chatmail" is already used by Delta Chat's relay servers. The app is now called Coast (see [Brand](brand.md)).
- **"via gmail.com" in Outlook:** mail sent from Gmail as an Outlook address shows as unverified, because Outlook's domain doesn't authorise Google to send for it. This is a Gmail setting, not an app bug (see [Providers](providers.md#sending-from-an-address-the-provider-cant-sign-for)).
