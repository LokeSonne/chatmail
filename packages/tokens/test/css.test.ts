import { describe, expect, it } from 'vitest';
import { cssVarName, kebab, toCss, v } from '../src/css.ts';
import { themes } from '../src/tokens.ts';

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
});
