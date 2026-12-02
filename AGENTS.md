# AGENTS.md

Instructions for AI coding agents working in this repository. People should start with the [README](README.md) and [docs/](docs/README.md).

## What this is

A desktop email client that shows mail as chats. **Everything runs on the user's device:** the app calls Gmail and Microsoft Graph directly with the user's own OAuth token, and no server we run may ever see mail content. Don't add a feature that sends mail content, addresses or tokens anywhere else.

Read [docs/architecture.md](docs/architecture.md) before changing the core.

## Layout

- `packages/tokens`: design tokens, rendered to `--cm-*` CSS variables.
- `packages/core`: the pipeline, SQLite store, views, event log, providers (Gmail, Graph), OAuth helpers. Platform-neutral TypeScript.
- `apps/desktop`: React + Vite UI and backend (`src/backend/backend.ts`), Tauri 2 shell in `src-tauri` (Rust).
- `apps/mobile`, `services/doorbell`: placeholders.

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

Run the typecheck, tests and build before you commit; CI runs the same. `pnpm desktop` serves the demo at http://localhost:1420. Rust tests: `cargo test` in `apps/desktop/src-tauri`.

Node 22+ is required (tests use `node:sqlite`).

## Rules

**Core**
- `packages/core` must stay portable: no Node-only or DOM-only APIs. Take `fetch`, the database driver and clocks as parameters.
- Everything in the derived tables must be computable from `raw_message`. If you change how mail is interpreted, bump `SCHEMA_VERSION` in `db/schema.ts` and return `rebuild: true` for the affected versions, rather than asking users to re-download.
- Store binary data as base64 text. The Tauri SQL plugin cannot store byte arrays.
- Results that can differ between devices or versions (feed sorting, trimming, models) are recorded as decision events. Bump `rulesVersion` when the rules change.
- User actions are events (`events/types.ts`), applied in `events/materialize.ts`. Don't write user state anywhere else.
- Providers express state as labels: `INBOX`, `SENT`, `UNREAD`. Don't branch on provider outside `gmail/` and `microsoft/`.
- All provider requests go through the rate limiter and `authedFetch` (`http.ts`).

**Desktop UI**
- Styles use design tokens only: `var(--cm-…)`. No raw colours, sizes or font stacks in components or CSS. New values go in `packages/tokens/src/tokens.ts`, with light and dark variants.
- Report progress and errors through `act()` in `App.tsx`. Never use `alert()`; it does nothing in the Tauri webview.
- A new network host must be added to `src-tauri/capabilities/default.json` (HTTP scope) and the CSP in `src-tauri/tauri.conf.json`.
- Token requests go through the Rust `oauth_token` command, which has an endpoint allow-list.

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
- Commit summaries describe the change for the user, in the imperative ("Show attached images in the chat").
- Update the docs (`README.md`, `docs/`) in the same change when behaviour, setup or the roadmap changes.
