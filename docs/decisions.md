# Decisions

The main design decisions, why they were made, and what they cost.

## Everything runs on the device

**Decision:** No server reads mail. The app talks to Gmail and Microsoft Graph directly with the user's own token, and all processing (threading, topics, sorting, trimming) happens locally.

**Why:** The user should not have to trust a third party with their email.

**Cost:** No server-side push (the app checks every 10 seconds while visible, and every minute while hidden, until the doorbell exists), each device does its own processing, and sync between devices needs the encrypted event log. Google requires a security assessment for restricted Gmail scopes before a public release; while the app is in Testing, only listed users can sign in.

## Keep the raw mail, derive the rest

**Decision:** Store every message's raw MIME and treat all chat data as derived from it.

**Why:** Fixing a rule or adding a feature (inline images, alias detection) reaches existing mail with a rebuild instead of a re-download, which would cost quota and time.

**Cost:** Disk space, roughly the size of the mail downloaded.

## Non-deterministic steps are recorded as decisions

**Decision:** The person/feed sort and the trimming are recorded as decision events. A newer rules version replaces older decisions; within a version the earliest decision wins.

**Why:** Models and heuristics can differ between devices and versions. Without recorded decisions, the same email could appear as a chat on one device and in Feeds on another.

## Header rules first, our own small models later

**Decision:** Sorting and trimming use rules, with an optional small ONNX model for unclear cases. Models would be our own, trained on public and synthetic data and run with ONNX Runtime on the device.

**Why:** Rules are fast, explainable ("Why is this here?") and good enough for most mail. A local model keeps the privacy promise.

**Status:** The model interfaces exist; no model is trained yet.

## One label model for every provider

**Decision:** Express read and folder state as Gmail-style labels (`INBOX`, `SENT`, `UNREAD`) for all providers.

**Why:** The pipeline, views and triage don't need to know which provider the mail came from. Adding Microsoft only needed a provider class.

## Your addresses decide what Bcc means

**Decision:** "You" is the signed-in address plus provider aliases, addresses you've sent from, and addresses you confirm with **That's me**. When this set changes, the chats are rebuilt.

**Why:** Mail to an alias looked like Bcc (you weren't on To or Cc under your main address), which put it in the wrong chat and showed a false warning.

## Photos are sent at chat size (option A)

**Decision:** Resize photos to at most 2560 px before sending, with **Use original** to opt out.

**Why:** Microsoft's `sendMail` takes about 3 MB per message, and full-size phone photos are larger. Chat apps resize too.

**Deferred:** Graph upload sessions (option B) for large files from Microsoft accounts. The steps are in the [Roadmap](roadmap.md).

## HEIC through libheif

**Decision:** Decode HEIC with libheif compiled to WebAssembly, in a Web Worker, loaded only when needed.

**Why:** Only Safari/WebKit on macOS decodes HEIC natively; Windows and Linux webviews don't.

**Cost:** libheif is LGPL-3.0, so it ships as a separate, replaceable file. HEVC has patent licensing to check before commercial distribution.

## Token requests go through Rust

**Decision:** OAuth token requests are made by a Rust command rather than from the webview.

**Why:** Microsoft rejects token requests that carry an Origin header from apps registered as desktop apps (AADSTS90023), and a webview always adds one. The command only accepts Google's and Microsoft's token endpoints.

## The name is Coast

**Decision:** The app is called Coast. User-facing text, the window title, the app icon and the product name use it. Internal identifiers keep "chatmail": the bundle identifier `dev.chatmail.desktop`, the database file names, the keychain service, local storage keys, the `@chatmail/*` packages and the Rust crate names.

**Why:** "Chatmail" is also the name of Delta Chat's relay servers. Coast fits the light, easy feel the app aims for (see [Brand](brand.md)). Changing the bundle identifier would move the app's data folder and keychain entries, so existing installs would lose their mail cache and sign-ins.

**Cost:** The code and the product have different names. Trademarks and domains for "Coast" still need checking before a public release. The app name shown on Google's and Microsoft's sign-in consent screens is set in their developer consoles, not in this repository.

## Fonts are bundled

**Decision:** Inter and Bricolage Grotesque ship with the app as `@fontsource-variable` packages instead of loading from Google Fonts.

**Why:** The app should work offline and make no requests that aren't needed to fetch mail. The CSP now allows fonts only from the app itself.

**Cost:** A larger bundle (a few hundred KB of font files).

## Polyfill web globals on mobile

**Decision:** The core keeps using web-standard globals (WebCrypto, `TextDecoder`, `atob`/`btoa`, `URLSearchParams`), and the mobile app installs the missing ones at start: react-native-quick-crypto for `crypto`, `@exodus/bytes` for `TextDecoder`. postal-mime is patched to stop building `Blob`s from bytes, which React Native can't do. `checkRuntime()` in the core runs the core's own code paths to show that everything is there.

**Why:** The same globals exist in browsers, Node and Tauri's webview, so desktop and tests need nothing extra. Passing crypto and text decoding in as parameters would touch most of the core for one platform, and postal-mime would still use the globals.

**Cost:** A native crypto module, so the mobile app needs development builds instead of Expo Go. The postal-mime patch has to be redone on each upgrade, until it is sent upstream.

## Deferred by choice

- **Edit sync between devices** waits until there is a second platform (mobile). The core supports it; the app doesn't use it yet.
- **Topic merge, split and rename UI** is only built if the automatic topics turn out to need correcting.

