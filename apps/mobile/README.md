# Mobile app

The Coast app for iOS and Android: React Native with Expo, sharing `@chatmail/core` and `@chatmail/tokens` with desktop. Work in progress (phase 2). For now it shows one screen that runs the core's runtime check (`checkRuntime()`), so you can see that the core works on a device.

## Running it

The app uses native modules (react-native-quick-crypto), so it runs as an Expo **development build**, not in Expo Go. You need Xcode for iOS or Android Studio for Android.

```bash
pnpm --filter @chatmail/mobile ios
```

```bash
pnpm --filter @chatmail/mobile android
```

These build and install the app, then start Metro. After the first build, `pnpm --filter @chatmail/mobile start` is enough until a native dependency changes. The `android/` and `ios/` folders are generated (Expo prebuild) and not committed.

`pnpm --filter @chatmail/mobile bundle` bundles the JavaScript for both platforms and compiles it to Hermes bytecode, without a phone or simulator. CI runs it.

## What the core needs from React Native

The core uses web-standard globals. `src/polyfills.ts` installs the ones React Native lacks, before anything else loads:

| Global | Source on mobile |
| --- | --- |
| `crypto` (`getRandomValues`, `randomUUID`, `subtle`) | react-native-quick-crypto. Hermes has no WebCrypto. |
| `TextDecoder` | `@exodus/bytes`. Hermes' own decoder knows only Unicode, and mail comes in ISO-8859-x, windows-125x, Shift_JIS and more. |
| `URL`, `URLSearchParams`, `fetch` | Expo. |
| `atob`, `btoa`, `TextEncoder` | Hermes. |

React Native's `Blob` cannot be built from bytes, which postal-mime relied on to decode every quoted-printable or base64 part. `patches/postal-mime@*.patch` makes it join the bytes directly instead. Redo the patch when you upgrade postal-mime; the core test `runtime.test.ts` fails without it.

If the app shows a failed check, the core uses a global that the polyfills don't cover. Add it to `polyfills.ts`, and add a check for it to `packages/core/src/runtime.ts`.

## Planned

- SQLite through `expo-sqlite`, implementing the core's `SqlDriver` interface (#40).
- Sign-in: iOS and Android OAuth clients with PKCE, and refresh tokens in the platform keychain (#41).
- Classifiers: `onnxruntime-react-native`, through the core's `FeedModel` and `LineModel` interfaces (#46).
- Push: register for APNs/FCM with the doorbell server. On a push, fetch and process the new mail on the device (#49).

See the [phase 2 tracking issue](https://github.com/LokeSonne/chatmail/issues/54).
