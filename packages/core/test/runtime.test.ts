import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkRuntime } from '../src/runtime.ts';

const NativeBlob = globalThis.Blob;
const NativeTextDecoder = globalThis.TextDecoder;

/** React Native's Blob: holds strings and other blobs, but throws on bytes. */
class ReactNativeBlob extends NativeBlob {
  constructor(parts: BlobPart[] = [], options?: BlobPropertyBag) {
    if (parts.some((p) => p instanceof ArrayBuffer || ArrayBuffer.isView(p))) {
      throw new Error("Creating blobs from 'ArrayBuffer' and 'ArrayBufferView' are not supported");
    }
    super(parts, options);
  }
}

/** Hermes' TextDecoder: UTF-8 only. */
class HermesTextDecoder extends NativeTextDecoder {
  constructor(label = 'utf-8', options?: TextDecoderOptions) {
    if (!['utf-8', 'utf8', 'unicode-1-1-utf-8'].includes(label.trim().toLowerCase())) throw new RangeError(`Unknown encoding: ${label}`);
    super(label, options);
  }
}

const failures = async () => (await checkRuntime()).filter((c) => !c.ok);

describe('checkRuntime', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('passes every check on Node', async () => {
    expect(await failures()).toEqual([]);
  });

  it("parses attachments with React Native's Blob, which cannot hold bytes", async () => {
    vi.stubGlobal('Blob', ReactNativeBlob);
    expect(await failures()).toEqual([]);
  });

  it('reports mail in legacy charsets when TextDecoder only knows UTF-8, as on Hermes', async () => {
    vi.stubGlobal('TextDecoder', HermesTextDecoder);
    expect((await failures()).map((c) => c.name)).toEqual(['Mail in legacy charsets']);
  });

  it('reports a missing WebCrypto instead of throwing', async () => {
    const { crypto } = globalThis;
    vi.stubGlobal('crypto', { getRandomValues: crypto.getRandomValues.bind(crypto), randomUUID: crypto.randomUUID.bind(crypto) });
    expect((await failures()).map((c) => c.name)).toEqual(['Sign-in URL and PKCE (SHA-256)', 'Event log encryption (PBKDF2, AES-GCM)']);
  });
});
