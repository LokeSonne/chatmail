import { addr } from './address.ts';
import { buildMime } from './compose.ts';
import { createKeyring, exportKey, fromBase64, importKey, open, seal, toBase64, unlockKeyring } from './events/crypto.ts';
import { extractAttachment, parseMime } from './mime/parse.ts';
import { authorizationUrl, createPkce } from './oauth/pkce.ts';
import { normalizeSubject, subjectSimilarity } from './subject.ts';

/**
 * Checks that the JavaScript runtime gives the core everything it needs, by running
 * the core's own code paths. The core relies on web-standard globals (WebCrypto,
 * TextDecoder with legacy charsets, atob/btoa, URLSearchParams, Blob for bytes);
 * React Native lacks some of them until the app installs polyfills.
 */

export interface RuntimeCheck {
  name: string;
  ok: boolean;
  error?: string;
}

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

const ALL_BYTES = Uint8Array.from({ length: 256 }, (_, i) => i);

const LEGACY_CHARSETS = [
  'From: =?iso-8859-1?Q?S=F8ren?= <soren@example.com>',
  'To: me@example.com',
  'Subject: =?windows-1252?Q?Caf=E9_=96_m=F8de?=',
  'Date: Mon, 1 Dec 2025 10:00:00 +0000',
  'Message-ID: <legacy@example.com>',
  'MIME-Version: 1.0',
  'Content-Type: text/plain; charset=iso-8859-2',
  'Content-Transfer-Encoding: quoted-printable',
  '',
  'Za=BF=F3=B3=E6 g=EA=B6l=B1 ja=BC=F1',
  '',
].join('\r\n');

const checks: { name: string; run: () => Promise<void> | void }[] = [
  {
    name: 'Random values and UUIDs',
    run: () => {
      assert(globalThis.crypto.getRandomValues(new Uint8Array(16)).some((b) => b !== 0), 'getRandomValues returned zeros');
      assert(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(globalThis.crypto.randomUUID()), 'randomUUID is not a v4 UUID');
    },
  },
  {
    name: 'Base64',
    run: () => assert(sameBytes(fromBase64(toBase64(ALL_BYTES)), ALL_BYTES), 'base64 round trip changed the bytes'),
  },
  {
    name: 'Sign-in URL and PKCE (SHA-256)',
    run: async () => {
      const { challenge, verifier } = await createPkce();
      assert(/^[A-Za-z0-9_-]{43}$/.test(challenge) && challenge !== verifier, 'unexpected PKCE challenge');
      const url = authorizationUrl({ clientId: 'id', redirectUri: 'app:/cb', challenge, state: 's', scopes: ['a b', 'c'] });
      assert(new URL(url).searchParams.get('scope') === 'a b c', 'URLSearchParams did not encode the scopes');
    },
  },
  {
    name: 'Event log encryption (PBKDF2, AES-GCM)',
    run: async () => {
      const { keyring, key } = await createKeyring('correct horse', 1000);
      const sealed = await seal(key, ALL_BYTES);
      assert(sameBytes(await open(await unlockKeyring(keyring, 'correct horse'), sealed), ALL_BYTES), 'unlocked key did not open the segment');
      assert(sameBytes(await open(await importKey(await exportKey(key)), sealed), ALL_BYTES), 'exported key did not open the segment');
    },
  },
  {
    name: 'Unicode text (normalize, \\p{L})',
    run: () => {
      assert('é'.normalize('NFKD').length === 2, 'String.normalize does not decompose');
      assert(subjectSimilarity(normalizeSubject('SV: Ærø – møde'), 'ærø møde') === 1, 'non-ASCII subject words did not match');
    },
  },
  {
    name: 'Mail in legacy charsets',
    run: async () => {
      const parsed = await parseMime(LEGACY_CHARSETS);
      assert(parsed.subject === 'Café – møde', `windows-1252 subject decoded as ${JSON.stringify(parsed.subject)}`);
      assert(parsed.from.name === 'Søren', `iso-8859-1 name decoded as ${JSON.stringify(parsed.from.name)}`);
      assert(parsed.text.trim() === 'Zażółć gęślą jaźń', `iso-8859-2 body decoded as ${JSON.stringify(parsed.text)}`);
    },
  },
  {
    name: 'Attachments, sent and received',
    run: async () => {
      const mime = buildMime({
        from: addr('me@example.com'),
        to: [addr('you@example.com')],
        cc: [],
        subject: 'Plans',
        text: 'Attached.',
        attachments: [{ filename: 'Køkken.bin', mimeType: 'application/octet-stream', content: ALL_BYTES }],
      });
      const parsed = await parseMime(mime);
      assert(parsed.attachments[0]?.filename === 'Køkken.bin', 'attachment name was lost');
      assert(sameBytes((await extractAttachment(mime, 0)).content, ALL_BYTES), 'attachment bytes changed');
    },
  },
];

/** Runs every check; never throws. */
export async function checkRuntime(): Promise<RuntimeCheck[]> {
  const results: RuntimeCheck[] = [];
  for (const check of checks) {
    try {
      await check.run();
      results.push({ name: check.name, ok: true });
    } catch (e) {
      results.push({ name: check.name, ok: false, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return results;
}
