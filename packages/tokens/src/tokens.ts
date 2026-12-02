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
  gray50: '#FBFBF9',
  gray100: '#F6F6F3',
  gray150: '#EFEFEB',
  gray200: '#EDEDE8',
  gray250: '#E4E4DF',
  gray300: '#D5D6D0',
  gray500: '#5E636E',
  gray700: '#3E434D',
  gray900: '#15171C',
  gray950: '#0E0F12',
  dark100: '#1B1D23',
  dark150: '#22252C',
  dark200: '#2A2E36',
  dark300: '#363B45',
  dark500: '#9AA0AC',
  dark700: '#C4C8D0',
  dark900: '#ECEDF0',
  blue50: '#F4F6FE',
  blue100: '#EAEFFE',
  blue200: '#C9D4FA',
  blue400: '#7D97F2',
  blue500: '#2B55E6',
  blue700: '#1C3DB0',
  blue900: '#142A75',
  orange50: '#FDF1E6',
  orange200: '#F1D2B3',
  orange300: '#E3B88D',
  orange600: '#B4540A',
  orange700: '#8A4A08',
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
}

export const themes: { light: ColorRoles; dark: ColorRoles } = {
  light: {
    bg: palette.gray100,
    surface: palette.white,
    surfaceSunken: palette.gray50,
    surfaceMuted: palette.gray150,
    border: palette.gray250,
    borderStrong: palette.gray300,
    text: palette.gray900,
    textSecondary: palette.gray700,
    textMuted: palette.gray500,
    accent: palette.blue500,
    accentHover: palette.blue700,
    onAccent: palette.white,
    accentSoft: palette.blue50,
    accentSoftBorder: palette.blue200,
    accentSoftText: palette.blue700,
    accentSelected: palette.blue100,
    feed: palette.orange600,
    onFeed: palette.white,
    feedSoft: palette.orange50,
    feedSoftText: palette.orange700,
    warningSoft: palette.orange50,
    warningBorder: palette.orange200,
    warningButtonBorder: palette.orange300,
    warningText: palette.orange900,
    successSoft: palette.green100,
    successText: palette.green700,
    bubbleMine: palette.blue500,
    onBubbleMine: palette.white,
    bubbleTheirs: palette.white,
    onBubbleTheirs: palette.gray900,
    overlay: 'rgba(21, 23, 28, 0.32)',
    scrim: 'rgba(0, 0, 0, 0.86)',
    onScrim: palette.white,
    imageBackdrop: palette.white,
  },
  dark: {
    bg: palette.gray950,
    surface: palette.dark100,
    surfaceSunken: palette.dark150,
    surfaceMuted: palette.dark200,
    border: palette.dark200,
    borderStrong: palette.dark300,
    text: palette.dark900,
    textSecondary: palette.dark700,
    textMuted: palette.dark500,
    accent: palette.blue400,
    accentHover: palette.blue200,
    onAccent: palette.gray950,
    accentSoft: palette.blue900,
    accentSoftBorder: palette.blue700,
    accentSoftText: palette.blue100,
    accentSelected: palette.blue900,
    feed: palette.orange300,
    onFeed: palette.gray950,
    feedSoft: '#3A2410',
    feedSoftText: palette.orange200,
    warningSoft: '#3A2410',
    warningBorder: '#6B4219',
    warningButtonBorder: '#8A5A2A',
    warningText: palette.orange200,
    successSoft: '#16301F',
    successText: '#9BD3AE',
    bubbleMine: palette.blue500,
    onBubbleMine: palette.white,
    bubbleTheirs: palette.dark150,
    onBubbleTheirs: palette.dark900,
    overlay: 'rgba(0, 0, 0, 0.55)',
    scrim: 'rgba(0, 0, 0, 0.86)',
    onScrim: palette.white,
    imageBackdrop: palette.white,
  },
};

/** Avatar background colours, assigned to people by a stable hash. */
export const avatarColors = {
  light: ['#F2D7C4', '#CFE3D6', '#D7DDF5', '#F5E3B8', '#E6D7F0', '#E1E8D0', '#D9DCE3'],
  dark: ['#5A4030', '#2F4A3A', '#36405F', '#5A4A22', '#4A3A57', '#414A30', '#3A3E48'],
} as const;

export const font = {
  body: "Inter, system-ui, -apple-system, 'Segoe UI', sans-serif",
  display: "'Space Grotesk', Inter, system-ui, sans-serif",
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
  sm: '0 1px 2px rgba(21, 23, 28, 0.06)',
  md: '0 12px 32px rgba(21, 23, 28, 0.14)',
  lg: '0 24px 64px rgba(21, 23, 28, 0.24)',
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
