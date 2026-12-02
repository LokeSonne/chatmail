import { describe, expect, it } from 'vitest';
import { cssVarName, kebab, toCss, v } from '../src/css.ts';
import { themes, type ColorRoles } from '../src/tokens.ts';

function luminance(hex: string): number {
  const channel = (i: number) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

describe('tokens → CSS', () => {
  it('names variables in kebab case', () => {
    expect(kebab('textMuted')).toBe('text-muted');
    expect(cssVarName('color', 'accentSoftBorder')).toBe('--cm-color-accent-soft-border');
    expect(cssVarName('space', 4)).toBe('--cm-space-4');
  });

  it('emits every light colour role on :root and every dark one for both dark selectors', () => {
    const css = toCss();
    for (const [k, value] of Object.entries(themes.light)) {
      expect(css).toContain(`${cssVarName('color', k)}: ${value};`);
    }
    expect(css).toContain(':root:not([data-theme="light"])');
    expect(css).toContain(':root[data-theme="dark"]');
    expect(css.split(`${cssVarName('color', 'bg')}: ${themes.dark.bg};`).length - 1).toBe(2);
  });

  it('gives light and dark the same colour roles', () => {
    expect(Object.keys(themes.dark).sort()).toEqual(Object.keys(themes.light).sort());
  });

  it('emits half-step spacing and border widths as valid custom properties', () => {
    const css = toCss();
    expect(css).toContain('--cm-space-1-5: 6px;');
    expect(css).toContain('--cm-border-width-hairline: 1px;');
    expect(css).toContain('--cm-border-width-focus: 2px;');
    expect(css).not.toMatch(/--cm-[\w-]*\./);
  });

  it('exposes typed var() references', () => {
    expect(v.color.accent).toBe('var(--cm-color-accent)');
    expect(v.space['4']).toBe('var(--cm-space-4)');
  });

  it('keeps text readable (WCAG AA, 4.5:1) in both themes', () => {
    const pairs: [keyof ColorRoles, keyof ColorRoles][] = [
      ['text', 'bg'],
      ['text', 'surface'],
      ['textSecondary', 'surface'],
      ['textMuted', 'bg'],
      ['textMuted', 'surface'],
      ['textMuted', 'surfaceSunken'],
      ['onAccent', 'accent'],
      ['accentSoftText', 'accentSoft'],
      ['onFeed', 'feed'],
      ['feedSoftText', 'feedSoft'],
      ['onBubbleMine', 'bubbleMine'],
      ['onBubbleTheirs', 'bubbleTheirs'],
      ['accent', 'surface'],
    ];
    for (const [name, roles] of Object.entries(themes)) {
      for (const [fg, bg] of pairs) {
        const ratio = contrast(roles[fg], roles[bg]);
        expect(ratio, `${name}: ${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});
