# Providers

Chatmail talks to the mail provider directly from the device, using the user's own OAuth token. Each provider implements `MailProvider` (`packages/core/src/provider.ts`) and maps its read and folder state to the labels `INBOX`, `SENT` and `UNREAD`.

Setup steps for both providers are in the [README](../README.md#running-the-desktop-app-with-your-mail).

## Gmail

Code: `packages/core/src/gmail/`.

| Need | How |
| --- | --- |
| Sign-in | Google OAuth (PKCE) with a loopback redirect on `127.0.0.1`. Scopes: `gmail.modify` (read, label and send), `drive.appdata` (for the future event-log sync), `openid`, `email`. Google also needs the "Desktop app" client secret; for installed apps this is not a real secret. |
| List and fetch | `users.messages.list` per date window, then `messages.get?format=raw`. |
| Changes | `users.history.list` from the stored history ID: `messageAdded`, `labelAdded`, `labelRemoved`. If the history ID has expired, a fresh window sync runs. |
| Read, Done | `messages.batchModify` (adds or removes `UNREAD`, `INBOX`). |
| Send | `messages.send` on the upload endpoint (up to 35 MB of MIME; the app allows 25 MB of attachments). |
| Aliases | `settings.sendAs`. |

**Quota:** Gmail allows 15,000 quota units per user per minute, and each call has a price (`messages.get` costs 5). The rate limiter (`ratelimit.ts`) runs a token bucket priced in units (burst 500, 150 per second) and retries 429s, 5xx and rate-limit 403s with backoff, honouring `Retry-After`.

**Quirks learned:**
- `batchModify` returns 204 with an empty body; parsing it as JSON threw "The string did not match the expected pattern" in WebKit. `jsonBody` in `gmail/client.ts` tolerates empty bodies.
- The Gmail API has to be enabled in the Google Cloud project, otherwise every call returns 403 "has not been used in project".
- While the Google app is in Testing, only listed test users can sign in, and refresh tokens expire after 7 days.

## Microsoft (Outlook.com, Hotmail, Microsoft 365)

Code: `packages/core/src/microsoft/graph.ts`.

| Need | How |
| --- | --- |
| Sign-in | Microsoft identity platform (PKCE), `common` tenant, loopback redirect on `http://localhost`. Scopes: `Mail.ReadWrite`, `Mail.Send`, `User.Read`, `offline_access`, and `Files.ReadWrite.AppFolder` (for the future event-log sync). |
| IDs | Every request sends `Prefer: IdType="ImmutableId"`, so IDs survive moves between folders. |
| List and fetch | `/me/messages` filtered by `receivedDateTime`, then `/me/messages/{id}/$value` for raw MIME. |
| Changes | Messages with `lastModifiedDateTime ge` the stored cursor. This catches new mail and read and folder changes. |
| Labels | The Inbox folder maps to `INBOX`, Sent Items to `SENT`, `isRead: false` to `UNREAD`; every message also gets `FOLDER:<name>` (for example `FOLDER:archive`), so a read message in Archive is known to be out of the Inbox. |
| Read | `PATCH isRead`. |
| Done | Move to the Archive folder; "Move to Inbox" moves it back. |
| Send | `POST /me/sendMail` with the base64 MIME. Graph returns no message ID, so the app keeps its local copy and adopts the Sent Items copy when it arrives (`store.rekeyMessage`). |
| Aliases | `proxyAddresses` from `/me` (work and school accounts). Personal accounts don't expose aliases; mail you have sent from an alias teaches the app it, or use **That's me**. |

**Rate limit:** Graph throttles per mailbox at around 10,000 requests per 10 minutes; the limiter uses a burst of 50 and 10 per second, with the same retries.

**Quirks learned:**
- **Token requests must not carry an Origin header.** An app registered as "Mobile and desktop" rejects cross-origin token redemption (AADSTS90023), and a webview always adds Origin. Token requests therefore go through the Rust `oauth_token` command, for both providers.
- The redirect URI must be added under **Mobile and desktop applications** as exactly `http://localhost`; Microsoft accepts any port on it.
- The account type must be "Any Entra ID Tenant + Personal Microsoft accounts" for Outlook.com and Hotmail addresses.
- **Send limit 3 MB.** `sendMail` with MIME accepts at most about 4 MB of request, so the app limits attachments to 3 MB (`GRAPH_MAX_SEND_BYTES`). Larger files need upload sessions; see "Option B" in the [Roadmap](roadmap.md).

## Sending from an address the provider can't sign for

If a Gmail account sends as an address at another domain (for example an Outlook address added as "Send mail as" without that domain's SMTP server), the receiving server sees mail from that domain sent by Google. Outlook then shows "via gmail.com" or marks it as unverified, because the domain's SPF and DKIM don't cover Google. The fix is in Gmail's settings (send through the other provider's SMTP server), not in the app.

## Adding a provider

1. Implement `MailProvider` (`provider.ts`), mapping folders and read state to the label model in `labels.ts`.
2. Add its OAuth server to `oauth/pkce.ts`, and its token endpoint to the allow-list in `oauth_token` (`src-tauri/src/lib.rs`).
3. Add its API host to the HTTP plugin scope (`capabilities/default.json`) and the CSP `connect-src` (`tauri.conf.json`).
4. Add a `PROVIDERS` entry in `apps/desktop/src/backend/backend.ts`, with its own database file.
5. Write tests against a fake server, like `test/graph.test.ts`.
