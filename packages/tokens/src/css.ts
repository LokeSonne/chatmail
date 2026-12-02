import { avatarColors, borderWidth, font, fontSize, fontWeight, lineHeight, radius, shadow, size, space, themes, type ColorRoles } from './tokens.ts';

/** Converts camelCase or numeric keys to kebab-case CSS variable segments. */
export function kebab(key: string): string {
  return key.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
}

/** Name of the CSS custom property for a token path, e.g. `cssVarName('color', 'textMuted')` → `--cm-color-text-muted`. */
export function cssVarName(group: string, key: string | number): string {
  return `--cm-${kebab(group)}-${kebab(String(key))}`;
}

function px(value: number): string {
  return value === 0 ? '0' : `${value}px`;
}

function colorDeclarations(roles: ColorRoles, avatars: readonly string[]): string[] {
  const lines = Object.entries(roles).map(([k, v]) => `${cssVarName('color', k)}: ${v};`);
  avatars.forEach((c, i) => lines.push(`${cssVarName('avatar', i)}: ${c};`));
  return lines;
}

function staticDeclarations(): string[] {
  const lines: string[] = [];
  for (const [k, v] of Object.entries(font)) lines.push(`${cssVarName('font', k)}: ${v};`);
  for (const [k, v] of Object.entries(fontSize)) lines.push(`${cssVarName('font-size', k)}: ${px(v)};`);
  for (const [k, v] of Object.entries(fontWeight)) lines.push(`${cssVarName('font-weight', k)}: ${v};`);
  for (const [k, v] of Object.entries(lineHeight)) lines.push(`${cssVarName('line-height', k)}: ${v};`);
  for (const [k, v] of Object.entries(space)) lines.push(`${cssVarName('space', k)}: ${px(v)};`);
  for (const [k, v] of Object.entries(radius)) lines.push(`${cssVarName('radius', k)}: ${px(v)};`);
  for (const [k, v] of Object.entries(borderWidth)) lines.push(`${cssVarName('border-width', k)}: ${px(v)};`);
  for (const [k, v] of Object.entries(shadow)) lines.push(`${cssVarName('shadow', k)}: ${v};`);
  for (const [k, v] of Object.entries(size)) lines.push(`${cssVarName('size', k)}: ${px(v)};`);
  return lines;
}

function block(selector: string, lines: string[], indent = ''): string {
  return `${indent}${selector} {\n${lines.map((l) => `${indent}  ${l}`).join('\n')}\n${indent}}`;
}

/**
 * Renders every token as CSS custom properties.
 *
 * Light is the default. Dark applies when the OS prefers dark (unless the page
 * forces `data-theme="light"`) or when the page sets `data-theme="dark"`.
 */
export function toCss(): string {
  const light = [...staticDeclarations(), ...colorDeclarations(themes.light, avatarColors.light)];
  const dark = colorDeclarations(themes.dark, avatarColors.dark);
  return [
    '/* Generated from @chatmail/tokens — edit packages/tokens/src/tokens.ts, not this file. */',
    block(':root', light),
    '@media (prefers-color-scheme: dark) {',
    block(':root:not([data-theme="light"])', dark, '  '),
    '}',
    block(':root[data-theme="dark"]', dark),
    '',
  ].join('\n');
}

/** Typed `var(--cm-…)` references for use in style objects. */
export const v = {
  color: Object.fromEntries(Object.keys(themes.light).map((k) => [k, `var(${cssVarName('color', k)})`])) as Record<keyof ColorRoles, string>,
  avatar: avatarColors.light.map((_, i) => `var(${cssVarName('avatar', i)})`),
  font: Object.fromEntries(Object.keys(font).map((k) => [k, `var(${cssVarName('font', k)})`])) as Record<keyof typeof font, string>,
  fontSize: Object.fromEntries(Object.keys(fontSize).map((k) => [k, `var(${cssVarName('font-size', k)})`])) as Record<keyof typeof fontSize, string>,
  space: Object.fromEntries(Object.keys(space).map((k) => [k, `var(${cssVarName('space', k)})`])) as Record<`${keyof typeof space}`, string>,
  radius: Object.fromEntries(Object.keys(radius).map((k) => [k, `var(${cssVarName('radius', k)})`])) as Record<keyof typeof radius, string>,
} as const;
