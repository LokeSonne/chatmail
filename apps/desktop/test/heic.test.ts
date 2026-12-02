import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { decodeHeic, isHeic } from '../src/heic/decode.ts';

/** Point HEIC_SAMPLE at a real .heic photo (e.g. libheif's examples/example.heic) to run the decoding test. */
const sample = process.env['HEIC_SAMPLE'];

describe('HEIC', () => {
  it('recognises HEIC by type or file name', () => {
    expect(isHeic('image/heic')).toBe(true);
    expect(isHeic('image/heif')).toBe(true);
    expect(isHeic('', 'IMG_0001.HEIC')).toBe(true);
    expect(isHeic('image/jpeg', 'photo.jpg')).toBe(false);
  });

  it.skipIf(!sample || !existsSync(sample))(
    'decodes a real photo to RGBA, and rejects non-images',
    async () => {
      const img = await decodeHeic(new Uint8Array(readFileSync(sample!)));
      expect(img.width).toBeGreaterThan(0);
      expect(img.rgba.length).toBe(img.width * img.height * 4);
      // Not all transparent black: real pixels came out.
      expect(img.rgba.some((v, i) => i % 4 !== 3 && v > 0)).toBe(true);
      await expect(decodeHeic(new TextEncoder().encode('not an image'))).rejects.toThrow();
    },
    60_000,
  );
});
