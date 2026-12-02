/**
 * Design tokens: the single source of truth for the look of every app.
 *
 * Change a value here and it flows to CSS custom properties (`--cm-*`) used by
 * the desktop/web UI, and to the typed `tokens` object for React Native.
 *
 * Structure:
 * - `palette`: raw colours. Never used directly by components.
 * - `themes.light` / `themes.dark`: semantic colour roles mapped to the palette.
 * - Everything else (type, space, radius, …) is theme-independent.
 */

export const palette = {
  white: '#FFFFFF',
  black: '#000000',
  // Coast: cool neutrals for surfaces and borders.
  coast50: '#F7FCFD',
  coast100: '#EEF7FA',
  coast150: '#E3F0F4',
  coast250: '#D3E5EC',
  coast300: '#B9D3DD',
  // Coast: the brand colours (see docs/brand.md).
  foam50: '#EAF8FC',
  foam: '#D4F3FA',
  lagoon300: '#B5E2EE',
  lagoon: '#8DCDE0',
  deep: '#0B7FA3',
  deep700: '#095A74',
  deep900: '#0D3A4A',
  dusk100: '#DDEBEE',
  dusk300: '#9CC3CE',
  dusk: '#2F7182',
  dusk800: '#245A68',
  sun: '#EBC06A',
  ink500: '#4F6B7A',
  ink700: '#2D4A5C',
  ink: '#133447',
  // Dark theme neutrals: deep water at night.
  night100: '#0F202B',
  night150: '#132834',
  night200: '#1A3340',
  night300: '#26475A',
  night500: '#8AA7B4',
  night700: '#BCD3DC',
  night900: '#E6F3F7',
  night950: '#08141C',
  orange50: '#FDF1E6',
  orange200: '#F1D2B3',
  orange300: '#E3B88D',
  orange900: '#5C3205',
  green100: '#E7F1EA',
  green700: '#2D6A45',
} as const;

export interface ColorRoles {
  /** App background behind panels. */
  bg: string;
  /** Cards, panels, composer. */
  surface: string;
  /** Slightly recessed areas: conversation list, sidebars. */
  surfaceSunken: string;
  /** Chips, search field, neutral pills. */
  surfaceMuted: string;
  border: string;
  borderStrong: string;
  text: string;
  textSecondary: string;
  textMuted: string;
  accent: string;
  accentHover: string;
  onAccent: string;
  accentSoft: string;
  accentSoftBorder: string;
  accentSoftText: string;
  accentSelected: string;
  feed: string;
  onFeed: string;
  feedSoft: string;
  feedSoftText: string;
  warningSoft: string;
  warningBorder: string;
  warningButtonBorder: string;
  warningText: string;
  successSoft: string;
  successText: string;
  bubbleMine: string;
  onBubbleMine: string;
  bubbleTheirs: string;
  onBubbleTheirs: string;
  overlay: string;
  /** Full-screen backdrop behind the image viewer. */
  scrim: string;
  onScrim: string;
  /** Shown behind transparent images in the image viewer. */
  imageBackdrop: string;
  /** The Coast mark (sky, sun and three wave layers). The same in both themes. */
  logoSky: string;
  logoSun: string;
  logoLagoon: string;
  logoSurf: string;
  logoDeep: string;
}

export const themes: { light: ColorRoles; dark: ColorRoles } = {
  light: {
    bg: palette.coast100,
    surface: palette.white,
    surfaceSunken: palette.coast50,
    surfaceMuted: palette.coast150,
    border: palette.coast250,
    borderStrong: palette.coast300,
    text: palette.ink,
    textSecondary: palette.ink700,
    textMuted: palette.ink500,
    accent: palette.deep,
    accentHover: palette.deep700,
    onAccent: palette.white,
    accentSoft: palette.foam50,
    accentSoftBorder: palette.lagoon300,
    accentSoftText: palette.deep700,
    accentSelected: palette.foam,
    feed: palette.dusk,
    onFeed: palette.white,
    feedSoft: palette.dusk100,
    feedSoftText: palette.dusk800,
    warningSoft: palette.orange50,
    warningBorder: palette.orange200,
    warningButtonBorder: palette.orange300,
    warningText: palette.orange900,
    successSoft: palette.green100,
    successText: palette.green700,
    bubbleMine: palette.deep,
    onBubbleMine: palette.white,
    bubbleTheirs: palette.white,
    onBubbleTheirs: palette.ink,
    overlay: 'rgba(19, 52, 71, 0.32)',
    scrim: 'rgba(0, 0, 0, 0.86)',
    onScrim: palette.white,
    imageBackdrop: palette.white,
    logoSky: palette.foam,
    logoSun: palette.sun,
    logoLagoon: palette.lagoon,
    logoSurf: palette.lagoon300,
    logoDeep: palette.deep,
  },
  dark: {
    bg: palette.night950,
    surface: palette.night100,
    surfaceSunken: palette.night150,
    surfaceMuted: palette.night200,
    border: palette.night200,
    borderStrong: palette.night300,
    text: palette.night900,
    textSecondary: palette.night700,
    textMuted: palette.night500,
    accent: palette.lagoon,
    accentHover: palette.lagoon300,
    onAccent: palette.night950,
    accentSoft: palette.deep900,
    accentSoftBorder: palette.deep700,
    accentSoftText: palette.foam,
    accentSelected: palette.deep900,
    feed: palette.dusk300,
    onFeed: palette.night950,
    feedSoft: '#16323B',
    feedSoftText: '#C3DDE4',
    warningSoft: '#3A2410',
    warningBorder: '#6B4219',
    warningButtonBorder: '#8A5A2A',
    warningText: palette.orange200,
    successSoft: '#16301F',
    successText: '#9BD3AE',
    bubbleMine: palette.deep,
    onBubbleMine: palette.white,
    bubbleTheirs: palette.night150,
    onBubbleTheirs: palette.night900,
    overlay: 'rgba(0, 0, 0, 0.55)',
    scrim: 'rgba(0, 0, 0, 0.86)',
    onScrim: palette.white,
    imageBackdrop: palette.white,
    logoSky: palette.foam,
    logoSun: palette.sun,
    logoLagoon: palette.lagoon,
    logoSurf: palette.lagoon300,
    logoDeep: palette.deep,
  },
};

/** Avatar background colours, assigned to people by a stable hash. */
export const avatarColors = {
  light: ['#D4F3FA', '#F6E3B8', '#CFE7DE', '#DCE3F5', '#F3D9CC', '#E3EDD2', '#DCE6EB'],
  dark: ['#1F4A57', '#5A4A22', '#2F4A3A', '#36405F', '#5A4030', '#414A30', '#33434C'],
} as const;

export const font = {
  body: "'Inter Variable', Inter, system-ui, -apple-system, 'Segoe UI', sans-serif",
  display: "'Bricolage Grotesque Variable', 'Bricolage Grotesque', 'Inter Variable', Inter, system-ui, sans-serif",
  mono: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
} as const;

/** Font sizes in px. */
export const fontSize = {
  '2xs': 10,
  xs: 11,
  sm: 12,
  md: 13,
  base: 14,
  lg: 15,
  xl: 16,
  '2xl': 24,
  '3xl': 30,
} as const;

export const fontWeight = { regular: 400, medium: 500, semibold: 600, bold: 700 } as const;

export const lineHeight = { tight: 1.25, normal: 1.5, relaxed: 1.6 } as const;

/**
 * Spacing scale in px (4 px base). Keys are steps of 4 px; the `-5` keys are
 * half steps (`1-5` = 1.5 steps = 6 px) for tight gaps and padding.
 */
export const space = {
  0: 0,
  '0-5': 2,
  1: 4,
  '1-5': 6,
  2: 8,
  '2-5': 10,
  3: 12,
  '3-5': 14,
  4: 16,
  5: 20,
  6: 24,
  8: 32,
  10: 40,
  12: 48,
  16: 64,
} as const;

/** Corner radii in px. */
export const radius = {
  sm: 6,
  md: 10,
  lg: 12,
  /** Rail items, attachment cards, person chips. */
  tile: 14,
  xl: 16,
  bubble: 18,
  bubbleTail: 6,
  pill: 999,
} as const;

export const shadow = {
  sm: '0 1px 2px rgba(19, 52, 71, 0.06)',
  md: '0 12px 32px rgba(19, 52, 71, 0.14)',
  lg: '0 24px 64px rgba(19, 52, 71, 0.24)',
} as const;

/** Border and outline widths in px. */
export const borderWidth = {
  /** Dividers, card and input borders. */
  hairline: 1,
  /** Focus rings and the drop-target outline. */
  focus: 2,
} as const;

/** Fixed sizes used by layout and touch targets, in px. */
export const size = {
  touch: 44,
  /** Heights of buttons, inputs and menu rows, largest to smallest. */
  controlLg: 40,
  controlMd: 36,
  controlSm: 26,
  controlXs: 24,
  badge: 20,
  badgeSm: 18,
  railItem: 52,
  avatarSm: 28,
  avatarMd: 40,
  avatarLg: 44,
  rail: 76,
  listWidth: 340,
  detailsWidth: 280,
  bubbleMaxWidth: 620,
} as const;

export const tokens = {
  palette,
  themes,
  avatarColors,
  font,
  fontSize,
  fontWeight,
  lineHeight,
  space,
  radius,
  borderWidth,
  shadow,
  size,
} as const;

export type Tokens = typeof tokens;
export type ThemeName = keyof typeof themes;
