# Development

## Requirements

- Node 22 or later (the core tests use the built-in `node:sqlite`) and pnpm 10.
- For the desktop app: Rust (stable) and the [Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/) for your OS.

## Commands

Run from the repository root:

| Command | Does |
| --- | --- |
| `pnpm install` | Installs all workspace packages. |
| `pnpm test` | Runs every package's tests (Vitest). |
| `pnpm typecheck` | Type-checks every package. |
| `pnpm build` | Type-checks, and builds the desktop UI. |
| `pnpm desktop` | Starts the UI in a browser at http://localhost:1420, in demo mode. |
| `pnpm --filter @chatmail/desktop tauri dev` | Runs the real desktop app. Sign-in needs `apps/desktop/.env` (copy `.env.example`; see the [README](../README.md#running-the-desktop-app-with-your-mail)). |
| `pnpm --filter @chatmail/desktop tauri build` | Builds an installable app. |
| `pnpm --filter @chatmail/mobile bundle` | Bundles the mobile app for iOS and Android and compiles it to Hermes bytecode. Needs no phone or simulator. |
| `pnpm --filter @chatmail/mobile ios` or `android` | Builds and runs the mobile app in a simulator or on a phone (needs Xcode or Android Studio; see `apps/mobile/README.md`). |
| `cargo test` in `apps/desktop/src-tauri` | Runs the Rust tests (file names, token endpoint allow-list). |

CI (`.github/workflows/ci.yml`) runs install, typecheck, test, the Vite build and the mobile bundle on every push and pull request.

## Tests

| Where | Covers |
| --- | --- |
| `packages/core/test/rules.test.ts` | Subjects, topics, chat assignment, feed rules. |
| `trim.test.ts` | Trimming in several languages and mail clients. |
| `pipeline.test.ts` | Whole messages through the pipeline into SQLite. |
| `events.test.ts` | Materializing the event log; decision rules; encrypted segments and sync. |
| `io.test.ts` | Composing MIME, Gmail sync against a fake Gmail server, PKCE. |
| `storage.test.ts` | Schema migrations, raw cache, rebuilds. |
| `ratelimit.test.ts` | The token bucket and retries. |
| `older.test.ts`, `triage.test.ts` | Load older mail; Done, snooze, read state and labels from the provider. |
| `attachments.test.ts`, `placeholders.test.ts` | Attachment extraction, inline images, placeholders, whitespace tidying. |
| `graph.test.ts` | The Microsoft provider against a fake Graph server. |
| `aliases.test.ts` | Aliases, Bcc detection and the rebuild when your addresses change. |
| `runtime.test.ts` | `checkRuntime()`, including React Native's `Blob` and Hermes' UTF-8-only `TextDecoder`. |
| `packages/tokens/test` | The CSS rendering of tokens, and text contrast in both themes. |
| `apps/mobile/test` | The mobile polyfills give the core what it needs. |
| `apps/desktop/test` | Photo shrinking; HEIC decoding (only runs when `HEIC_SAMPLE` points at a `.heic` file). |

Helpers in `packages/core/test/helpers.ts`: `eml()` builds a raw email, `newContext()` gives an in-memory store, and `NodeSqliteDriver` adapts `node:sqlite`.

Tests never call real Google or Microsoft servers; providers are tested against small fake servers passed in as `fetch`.

**UI checks:** there are no UI tests in the repo. Changes to the UI have been checked by running `pnpm desktop` (or `vite preview` after a build) and driving the demo with Playwright: clicking through chats, checking scroll positions, taking screenshots. The demo mail in `apps/desktop/src/backend/demo.ts` is the place to add a case that shows a new feature.

## Working on the core

- **Keep it portable.** `packages/core` must not use Node-only or DOM-only APIs (except where a caller passes them in, like `fetch` and the database driver), so it runs in React Native. It may use the web-standard globals that `runtime.ts` checks; the mobile app polyfills them (`apps/mobile/src/polyfills.ts`). A new global needs a check there and a polyfill.
- **Derived data must come from the raw cache.** If you change how mail is interpreted, existing users get the change through a rebuild, not a re-download.
- **Non-deterministic results are decisions.** Anything that could differ between devices or versions (models, heuristics that will change) should be recorded as a decision event, with `RULES_VERSION` (`version.ts`) bumped when the rules change.

### Changing the database schema

`packages/core/src/db/schema.ts`:

1. Bump `SCHEMA_VERSION`.
2. Add the migration statements, and run them in `migrate()` for the versions that need them.
3. If the change adds or changes derived data, make `migrate()` return `rebuild: true` for those versions. The app then runs `rebuildFromRaw` at start.
4. Add a test to `storage.test.ts` that opens a database at the old version.

Binary data goes in as base64 text: the Tauri SQL plugin cannot store byte arrays (`TauriSqlDriver` throws if you try).

### Adding a user action

1. Add the event type to `events/types.ts` and its effect in `events/materialize.ts`.
2. Apply it in `view.ts` (or wherever it is read).
3. Add a method to the desktop backend that appends the event (and calls the provider if it changes mail state), and wire it to the UI.

## Working on the desktop app

- **Styles use design tokens.** Change the look in `packages/tokens/src/tokens.ts`; components reference `var(--cm-…)`. Light and dark values live side by side. Colours, font stacks, spacing, font sizes, radii, border widths and control heights all come from tokens. Pick a token by its meaning, not only its value. The only raw `px` values left in `styles.css` are one-off layout sizes (menu widths, max-widths, the file icon); when a value starts repeating, give it a token.
- **Long work goes through `act()`** in `App.tsx`, which shows progress and errors in the app. Don't use `alert()`: it does nothing in Tauri's webview.
- **New network hosts** need adding to the HTTP plugin scope (`src-tauri/capabilities/default.json`) and to the CSP (`src-tauri/tauri.conf.json`).
- **Sync runs one at a time** (`running` in the backend); call `backend.sync()` and let it coalesce.

## Commits and pull requests

- Small commits with a summary that says what changed for the user ("Stop the chat jumping to the bottom on every refresh").
- Work on a branch and merge through a pull request into `main`.
- Never commit `.env` files or tokens.
