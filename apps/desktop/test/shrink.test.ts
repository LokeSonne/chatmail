import { describe, expect, it } from 'vitest';
import { fitWithin, MAX_SIDE } from '../src/media/shrink.ts';

describe('photo sizing for sending', () => {
  it('scales the longest side down to 2560 px, keeping the shape', () => {
    expect(MAX_SIDE).toBe(2560);
    expect(fitWithin(4032, 3024)).toEqual({ width: 2560, height: 1920 });
    expect(fitWithin(3024, 4032)).toEqual({ width: 1920, height: 2560 });
    expect(fitWithin(8000, 1000)).toEqual({ width: 2560, height: 320 });
  });

  it('leaves images that already fit alone', () => {
    expect(fitWithin(1280, 854)).toEqual({ width: 1280, height: 854 });
    expect(fitWithin(2560, 2560)).toEqual({ width: 2560, height: 2560 });
  });
});
