# AGENTS.md

Instructions for AI coding agents working in this repository. People should start with the [README](README.md) and [docs/](docs/README.md).

## What this is

Coast, a desktop email client that shows mail as chats. **Everything runs on the user's device:** the app calls Gmail and Microsoft Graph directly with the user's own OAuth token, and no server we run may ever see mail content. Don't add a feature that sends mail content, addresses or tokens anywhere else.

Read [docs/architecture.md](docs/architecture.md) before changing the core.

## Layout

- `packages/tokens`: design tokens, rendered to `--cm-*` CSS variables.
- `packages/core`: the pipeline, SQLite store, views, event log, providers (Gmail, Graph), OAuth helpers. Platform-neutral TypeScript.
- `apps/desktop`: React + Vite UI and backend (`src/backend/backend.ts`), Tauri 2 shell in `src-tauri` (Rust).
- `apps/mobile`: Expo app (React Native), in progress. `src/polyfills.ts` installs the globals the core needs.
- `services/doorbell`: placeholder.

## Commands

```bash
pnpm install
```

```bash
pnpm typecheck
```

```bash
pnpm test
```

```bash
pnpm --filter @chatmail/desktop exec vite build
```

```bash
pnpm --filter @chatmail/mobile bundle
```

Run the typecheck, tests and builds before you commit; CI runs the same. The mobile bundle compiles the app to Hermes bytecode and needs no phone or simulator. `pnpm desktop` serves the demo at http://localhost:1420. Rust tests: `cargo test` in `apps/desktop/src-tauri`. They need the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) (Rust, plus WebKitGTK on Linux); if those aren't installed, say that you didn't run them. CI doesn't run them either.

Node 22+ is required (tests use `node:sqlite`).

## Rules

These are the hard rules. The reasons, and step-by-step guides for common changes, are in [docs/development.md](docs/development.md).

**Core**
- `packages/core` must stay portable: no Node-only or DOM-only APIs. Take `fetch`, the database driver and clocks as parameters.
- The core may use the web-standard globals that `runtime.ts` checks (WebCrypto, `TextDecoder`, `atob`/`btoa`, `URLSearchParams`). If you use another global, add a check there and a polyfill in `apps/mobile/src/polyfills.ts`.
- Everything in the derived tables must be computable from `raw_message`. If you change how mail is interpreted, existing users get the change through a rebuild, not a re-download. In `db/schema.ts`:
  1. Bump `SCHEMA_VERSION`.
  2. Add the migration statements to `migrate()` for the versions that need them.
  3. Return `rebuild: true` from `migrate()` for the versions whose derived data changed.
  4. Add a test to `storage.test.ts` that opens a database at the old version.
- Store binary data as base64 text. The Tauri SQL plugin cannot store byte arrays.
- Results that can differ between devices or versions (feed sorting, trimming, models) are recorded as decision events. Bump `RULES_VERSION` in `version.ts` when the rules change; each decision records it as `rulesVersion`.
- User actions are events (`events/types.ts`), applied in `events/materialize.ts`. Don't write user state anywhere else.
- Providers express state as labels: `INBOX`, `SENT`, `UNREAD`. Don't branch on provider outside `gmail/` and `microsoft/`.
- All provider requests go through the rate limiter and `authedFetch` (`http.ts`).

**Desktop UI**
- The brand (name, mark, colours, fonts) is in [docs/brand.md](docs/brand.md). The mark exists in three copies (`CoastMark`, `public/favicon.svg`, `src-tauri/icons/icon.svg`); keep them in sync.
- Colours and font stacks come from design tokens only: `var(--cm-…)`, never raw values in components or CSS. New colours go in `packages/tokens/src/tokens.ts`, with light and dark variants.
- Spacing, font sizes, radii, border widths and control heights use tokens too: `--cm-space-*` (including the half steps `0-5`, `1-5`, `2-5`, `3-5`), `--cm-font-size-*`, `--cm-radius-*`, `--cm-border-width-*` and `--cm-size-*`. Choose a token by what it means, not only by its value: don't use `--cm-size-avatar-md` for a 40px button just because both are 40px.
- Raw `px` is only for one-off layout sizes with no reusable meaning, such as a menu's width or a max-width. If a value starts repeating, add a token for it instead.
- Report progress and errors through `act()` in `App.tsx`. Never use `alert()`; it does nothing in the Tauri webview.
- A new network host must be added to `src-tauri/capabilities/default.json` (HTTP scope) and the CSP in `src-tauri/tauri.conf.json`.
- Token requests go through the Rust `oauth_token` command, which has an endpoint allow-list.
- Sync runs one at a time (`running` in the backend). Call `backend.sync()` and let it coalesce; don't start a second sync loop.

**Tests**
- Add tests in `packages/core/test` for core changes. Use `eml()` and `newContext()` from `helpers.ts`.
- Never call real Google or Microsoft servers from tests; use fake servers passed as `fetch`, as in `io.test.ts` and `graph.test.ts`.
- For UI changes, add a case to the demo mail (`apps/desktop/src/backend/demo.ts`) and check it in the browser.

**Safety**
- Never commit `.env` files, client secrets, tokens or real mail. `.env.example` holds placeholders only.
- Don't log message content or tokens.
- New dependencies must work offline on the device. Check their licence; LGPL code must stay a separately loaded file, as libheif is.

## Git

- Branch from `main`; merge through pull requests.
- Keep commits small. Summaries describe the change for the user, in the imperative ("Show attached images in the chat").
- Update the docs (`README.md`, `docs/`) in the same change when behaviour, setup or the roadmap changes.
