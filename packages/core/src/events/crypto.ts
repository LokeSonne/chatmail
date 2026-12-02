/**
 * Encryption for the synced event log.
 *
 * A random 256-bit data key encrypts every segment (AES-GCM). The data key is
 * wrapped with a key derived from the user's recovery passphrase (PBKDF2-SHA-256),
 * and the wrapped key is stored next to the log. Devices keep the unwrapped key
 * in the platform keychain; the passphrase is only needed on a new device.
 */

const subtle = () => globalThis.crypto.subtle;

/** Copies into a plain ArrayBuffer-backed array, as WebCrypto's types require. */
function buf(u: Uint8Array): Uint8Array<ArrayBuffer> {
  return new Uint8Array(u);
}
const PBKDF2_ITERATIONS = 600_000;

export interface Keyring {
  v: 1;
  salt: string;
  iterations: number;
  iv: string;
  wrappedKey: string;
}

export function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

export function fromBase64(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

function random(n: number): Uint8Array {
  return globalThis.crypto.getRandomValues(new Uint8Array(n));
}

async function passphraseKey(passphrase: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const base = await subtle().importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return subtle().deriveKey({ name: 'PBKDF2', salt: buf(salt), iterations, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

async function importDataKey(raw: Uint8Array): Promise<CryptoKey> {
  return subtle().importKey('raw', buf(raw), { name: 'AES-GCM' }, true, ['encrypt', 'decrypt']);
}

/** Creates a new data key and a keyring that unlocks it with `passphrase`. */
export async function createKeyring(passphrase: string, iterations = PBKDF2_ITERATIONS): Promise<{ keyring: Keyring; key: CryptoKey }> {
  const raw = random(32);
  const salt = random(16);
  const iv = random(12);
  const wrapping = await passphraseKey(passphrase, salt, iterations);
  const wrapped = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv: buf(iv) }, wrapping, buf(raw)));
  return {
    keyring: { v: 1, salt: toBase64(salt), iterations, iv: toBase64(iv), wrappedKey: toBase64(wrapped) },
    key: await importDataKey(raw),
  };
}

/** Unwraps the data key. Throws if the passphrase is wrong. */
export async function unlockKeyring(keyring: Keyring, passphrase: string): Promise<CryptoKey> {
  const wrapping = await passphraseKey(passphrase, fromBase64(keyring.salt), keyring.iterations);
  const raw = new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: buf(fromBase64(keyring.iv)) }, wrapping, buf(fromBase64(keyring.wrappedKey))));
  return importDataKey(raw);
}

/** Exports the data key so the app can store it in the platform keychain. */
export async function exportKey(key: CryptoKey): Promise<string> {
  return toBase64(new Uint8Array(await subtle().exportKey('raw', key)));
}

export async function importKey(b64: string): Promise<CryptoKey> {
  return importDataKey(fromBase64(b64));
}

const FORMAT_VERSION = 1;

/** Encrypts bytes as [version][12-byte IV][ciphertext]. */
export async function seal(key: CryptoKey, plaintext: Uint8Array): Promise<Uint8Array> {
  const iv = random(12);
  const ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv: buf(iv) }, key, buf(plaintext)));
  const out = new Uint8Array(1 + iv.length + ct.length);
  out[0] = FORMAT_VERSION;
  out.set(iv, 1);
  out.set(ct, 13);
  return out;
}

export async function open(key: CryptoKey, sealed: Uint8Array): Promise<Uint8Array> {
  if (sealed[0] !== FORMAT_VERSION) throw new Error(`unknown segment format ${sealed[0]}`);
  return new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: buf(sealed.slice(1, 13)) }, key, buf(sealed.slice(13))));
}
