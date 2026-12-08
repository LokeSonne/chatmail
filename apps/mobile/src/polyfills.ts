import { TextDecoder } from '@exodus/bytes/encoding.js';
import { install } from 'react-native-quick-crypto';

/**
 * Globals that `@chatmail/core` needs and React Native does not provide.
 * `checkRuntime()` from the core verifies them at start.
 *
 * - `crypto`: Hermes has no WebCrypto. react-native-quick-crypto provides
 *   `getRandomValues`, `randomUUID` and `subtle` (SHA-256 for PKCE; PBKDF2 and
 *   AES-GCM for the event log). It also sets a global `Buffer`.
 * - `TextDecoder`: Hermes' decoder only knows UTF-8, but mail arrives in
 *   ISO-8859-x, windows-125x, Shift_JIS and more.
 *
 * Expo already provides `URL`, `URLSearchParams` and `fetch`; Hermes has `atob`,
 * `btoa` and `TextEncoder`. React Native's `Blob` cannot hold bytes, which is why
 * postal-mime is patched (`patches/postal-mime@*.patch`).
 */
install();
globalThis.TextDecoder = TextDecoder as typeof globalThis.TextDecoder;
