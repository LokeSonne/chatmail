import { checkRuntime } from '@chatmail/core';
import { afterEach, expect, it, vi } from 'vitest';

// The native module can't load in Node; stand in for its install(), which sets a full WebCrypto.
const install = vi.hoisted(() => vi.fn());
vi.mock('react-native-quick-crypto', () => ({ install }));

afterEach(() => vi.unstubAllGlobals());

it('gives the core a TextDecoder for legacy charsets, which Hermes lacks', async () => {
  const NodeTextDecoder = globalThis.TextDecoder;
  vi.stubGlobal(
    'TextDecoder',
    class extends NodeTextDecoder {
      constructor(label = 'utf-8') {
        if (!['utf-8', 'utf8', 'utf-16le', 'utf-16be'].includes(label.toLowerCase())) throw new RangeError(`Unknown encoding: ${label}`);
        super(label);
      }
    },
  );
  await import('../src/polyfills.ts');
  expect(install).toHaveBeenCalledOnce();
  expect((await checkRuntime()).filter((c) => !c.ok)).toEqual([]);
});
