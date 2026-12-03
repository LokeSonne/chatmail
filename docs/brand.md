# Brand

The app is called **Coast**. The tagline is *Coast through your email.*

The name has two meanings. A coast is where the waves land, and "coasting" is moving along without effort. Both fit an email client that should feel light and easy rather than clunky. The look is stylised summer: a low sun over overlapping layers of sea.

## Name

- Write it **Coast**, with a capital C, in text. The wordmark is lower case: **coast**.
- Internal identifiers keep the old name, so existing installs keep their data: the bundle identifier `dev.chatmail.desktop`, the database files `chatmail.db` and `chatmail-microsoft.db`, the keychain service, the `chatmail.deviceId` key, the `@chatmail/*` packages and the Rust crate names. See [Decisions](decisions.md#the-name-is-coast).

## Mark

A round window onto the sea: a pale sky, a low sun, and three wave layers (lagoon, surf, deep), each shifted half a wave from the one behind it.

| Where | File |
| --- | --- |
| In the app (sidebar rail) | `CoastMark` in `apps/desktop/src/components/ui.tsx`, coloured by the `logo*` colour roles |
| Browser tab in the demo | `apps/desktop/public/favicon.svg` |
| App icon | `apps/desktop/src-tauri/icons/icon.svg`, rendered to `icon.png` (512 × 512, transparent corners) |

The three copies use the same paths and colours. If you change one, change all three, then render `icon.png` again from `icon.svg` at 512 × 512 with a transparent background.

## Colours

The colours are in `packages/tokens/src/tokens.ts`. Components use them only through colour roles (`var(--cm-color-…)`), never directly.

| Name | Value | Used for |
| --- | --- | --- |
| Foam | `#D4F3FA` | Selected rows, the mark's sky |
| Lagoon | `#8DCDE0` | The accent in dark mode, the mark's back wave |
| Deep | `#0B7FA3` | The accent: buttons, links, your own bubbles |
| Dusk | `#2F7182` | Feeds |
| Sun | `#EBC06A` | The one warm colour: the mark's sun. Never use it for text. |
| Ink | `#133447` | Text |

Surfaces use cool, near-white neutrals (`coast50` to `coast300`). The dark theme uses "night" blues (`night100` to `night950`) with Lagoon as the accent. A test in `packages/tokens/test` checks that text roles meet WCAG AA (4.5:1) in both themes.

## Type

- **Bricolage Grotesque** (weight 600, tight letter spacing) for headings and the wordmark.
- **Inter** for everything else.

Both fonts are bundled with the app through `@fontsource-variable` packages (SIL Open Font License), so the app loads no fonts from the network and works offline.

## The wave pattern

Overlapping rows of rounded waves in alternating light and deep blues. Use it at edges, on empty states and in marketing. Never put it behind text.
