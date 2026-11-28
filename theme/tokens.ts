/**
 * CHALLEX design tokens.
 *
 * Source of truth: 02-DOCS/inbox/Challex_UX_UI_Spec.md, section 2.
 * React Native has no CSS, so gradients become color arrays and `box-shadow`
 * becomes the `boxShadow` style (RN >= 0.76, New Architecture).
 */

export type ThemeVariant = 'heat' | 'gold' | 'neon';
export type ThemeMode = 'dark' | 'light';
export type FontPreset = 'sport' | 'arcade' | 'classic';
export type Density = 'compact' | 'regular' | 'comfy';

export type Gradient = readonly [string, string] | readonly [string, string, string];

/** LinearGradient needs a concrete tuple, not the readonly union above. */
export type ColorStop = [string, string] | [string, string, string];

export function stops(gradient: Gradient): ColorStop {
  return [...gradient] as unknown as ColorStop;
}

export interface Theme {
  variant: ThemeVariant;
  mode: ThemeMode;
  /** spacing scale factor applied by sp() */
  scale: number;

  primary: string;
  primaryDeep: string;
  accent: string;
  accentDeep: string;
  pop: string;
  success: string;
  danger: string;
  gold: string;
  silver: string;
  bronze: string;

  bg: string;
  bgRaised: string;
  card: string;
  cardSoft: string;
  border: string;
  borderStrong: string;
  text: string;
  textMuted: string;
  textDim: string;

  heroGrad: Gradient;
  goldGrad: Gradient;
  glow: string;

  fonts: FontFonts;
}

export interface FontFonts {
  display: string;
  body: string;
  mono: string;
  displayWeight: '700' | '800';
  displayTracking: number;
}

/* ------------------------------------------------------------------ */
/* Brand tokens per variant (spec 2.1)                                  */
/* ------------------------------------------------------------------ */

interface Brand {
  primary: string;
  primaryDeep: string;
  accent: string;
  accentDeep: string;
  pop: string;
  success: string;
  danger: string;
  gold: string;
  silver: string;
  bronze: string;
  heroGrad: Gradient;
  goldGrad: Gradient;
  glowDark: string;
  glowLight: string;
}

export const BRANDS: Record<ThemeVariant, Brand> = {
  heat: {
    primary: '#FF5A1F',
    primaryDeep: '#E63C0A',
    accent: '#FFB400',
    accentDeep: '#F08A00',
    pop: '#FF2E66',
    success: '#22D07A',
    danger: '#FF3852',
    gold: '#FFC53D',
    silver: '#C9CFD6',
    bronze: '#E58A3C',
    heroGrad: ['#FF5A1F', '#FF2E66'],
    goldGrad: ['#FFD83D', '#FFA500', '#FF6B1F'],
    glowDark: '0px 12px 40px rgba(255, 90, 31, 0.35)',
    glowLight: '0px 12px 40px rgba(255, 90, 31, 0.25)',
  },
  gold: {
    primary: '#FFC93D',
    primaryDeep: '#E8A800',
    accent: '#FF7E29',
    accentDeep: '#E55E00',
    pop: '#FF4365',
    success: '#45E07A',
    danger: '#FF4365',
    gold: '#FFD43D',
    silver: '#D8DEE9',
    bronze: '#E58A3C',
    heroGrad: ['#FFC93D', '#FF7E29'],
    goldGrad: ['#FFE066', '#FFC93D', '#E89800'],
    glowDark: '0px 12px 40px rgba(255, 201, 61, 0.35)',
    glowLight: '0px 12px 40px rgba(255, 158, 40, 0.22)',
  },
  neon: {
    primary: '#8A4DFF',
    primaryDeep: '#6928E5',
    accent: '#00E5FF',
    accentDeep: '#00B8D0',
    pop: '#FF3D81',
    success: '#00FFA3',
    danger: '#FF3D81',
    gold: '#FFD43B',
    silver: '#C9CFD6',
    bronze: '#E58A3C',
    heroGrad: ['#8A4DFF', '#FF3D81'],
    goldGrad: ['#FFE066', '#FFD43B', '#FFA500'],
    glowDark: '0px 12px 40px rgba(138, 77, 255, 0.4)',
    glowLight: '0px 12px 40px rgba(138, 77, 255, 0.25)',
  },
};

/* ------------------------------------------------------------------ */
/* Surface tokens per variant + mode (spec 2.1)                         */
/* ------------------------------------------------------------------ */

type Surfaces = Record<ThemeMode, Omit<Theme, keyof Brand | 'variant' | 'mode' | 'scale' | 'fonts' | 'glow'>>;

const SURFACES: Record<ThemeVariant, Surfaces> = {
  heat: {
    dark: {
      bg: '#100806',
      bgRaised: '#1A100C',
      card: '#1F1411',
      cardSoft: '#2A1A14',
      border: 'rgba(255, 138, 80, 0.16)',
      borderStrong: 'rgba(255, 138, 80, 0.32)',
      text: '#FFF4ED',
      textMuted: 'rgba(255, 233, 215, 0.65)',
      textDim: 'rgba(255, 233, 215, 0.40)',
    },
    light: {
      bg: '#FFF7F0',
      bgRaised: '#FFEEDD',
      card: '#FFFFFF',
      cardSoft: '#FFF1E6',
      border: 'rgba(58, 28, 12, 0.08)',
      borderStrong: 'rgba(58, 28, 12, 0.16)',
      text: '#1A0F08',
      textMuted: 'rgba(26, 15, 8, 0.65)',
      textDim: 'rgba(26, 15, 8, 0.40)',
    },
  },
  gold: {
    dark: {
      bg: '#08080C',
      bgRaised: '#101018',
      card: '#15151F',
      cardSoft: '#1D1D2A',
      border: 'rgba(255, 201, 61, 0.16)',
      borderStrong: 'rgba(255, 201, 61, 0.36)',
      text: '#FFF8E5',
      textMuted: 'rgba(255, 243, 210, 0.65)',
      textDim: 'rgba(255, 243, 210, 0.38)',
    },
    light: {
      bg: '#F7F4EC',
      bgRaised: '#EDE8D8',
      card: '#FFFFFF',
      cardSoft: '#F9F2DE',
      border: 'rgba(40, 30, 8, 0.08)',
      borderStrong: 'rgba(40, 30, 8, 0.16)',
      text: '#1A1408',
      textMuted: 'rgba(26, 20, 8, 0.65)',
      textDim: 'rgba(26, 20, 8, 0.40)',
    },
  },
  neon: {
    dark: {
      bg: '#070514',
      bgRaised: '#0F0A23',
      card: '#160F30',
      cardSoft: '#1F163F',
      border: 'rgba(138, 77, 255, 0.22)',
      borderStrong: 'rgba(138, 77, 255, 0.45)',
      text: '#F2EBFF',
      textMuted: 'rgba(220, 210, 255, 0.65)',
      textDim: 'rgba(220, 210, 255, 0.40)',
    },
    light: {
      bg: '#F5F1FF',
      bgRaised: '#EBE2FF',
      card: '#FFFFFF',
      cardSoft: '#F2EBFF',
      border: 'rgba(30, 10, 80, 0.08)',
      borderStrong: 'rgba(30, 10, 80, 0.16)',
      text: '#160830',
      textMuted: 'rgba(22, 8, 48, 0.65)',
      textDim: 'rgba(22, 8, 48, 0.40)',
    },
  },
};

/* ------------------------------------------------------------------ */
/* Typography presets (spec 2.2)                                        */
/* ------------------------------------------------------------------ */

export const FONT_FAMILIES = {
  spaceGrotesk: 'SpaceGrotesk_700Bold',
  bricolage: 'BricolageGrotesque_800SemiBold',
  plusJakarta: 'PlusJakartaSans_400Regular',
  manrope: 'Manrope_800ExtraBold',
  mono: 'JetBrainsMono_700Bold',
  monoRegular: 'JetBrainsMono_400Regular',
} as const;

export const FONT_PRESETS: Record<FontPreset, FontFonts> = {
  sport: {
    display: FONT_FAMILIES.bricolage,
    body: FONT_FAMILIES.plusJakarta,
    mono: FONT_FAMILIES.mono,
    displayWeight: '800',
    displayTracking: -0.02,
  },
  arcade: {
    display: FONT_FAMILIES.spaceGrotesk,
    body: FONT_FAMILIES.spaceGrotesk,
    mono: FONT_FAMILIES.mono,
    displayWeight: '700',
    displayTracking: -0.03,
  },
  classic: {
    display: FONT_FAMILIES.manrope,
    body: FONT_FAMILIES.manrope,
    mono: FONT_FAMILIES.mono,
    displayWeight: '800',
    displayTracking: -0.02,
  },
};

export const DENSITY_SCALE: Record<Density, number> = {
  compact: 0.86,
  regular: 1,
  comfy: 1.14,
};

export interface ThemeOptions {
  variant: ThemeVariant;
  mode: ThemeMode;
  fontPreset: FontPreset;
  density: Density;
}

export const DEFAULT_THEME_OPTIONS: ThemeOptions = {
  variant: 'heat',
  mode: 'dark',
  fontPreset: 'arcade',
  density: 'compact',
};

/* ------------------------------------------------------------------ */
/* Radii (spec 2.5)                                                     */
/* ------------------------------------------------------------------ */

export const RADIUS = {
  card: 18,
  cardGradient: 20,
  cardGradientInner: 18.5,
  button: { sm: 12, md: 14, lg: 16 },
  iconButton: 12,
  badge: { md: 8, sm: 6 },
  categoryTag: 6,
  countdown: 8,
  chip: 10,
  input: 12,
  tab: 20,
  overlay: 24,
  pill: 99,
} as const;

/* ------------------------------------------------------------------ */
/* Type scale actually used (spec 2.3)                                   */
/* ------------------------------------------------------------------ */

export const TYPE = {
  balanceHero: { fontSize: 42, fontWeight: '900' as const, letterSpacing: -0.03 },
  sponsorTitle: { fontSize: 36, fontWeight: '900' as const, lineHeight: 34 },
  onboardingTitle: { fontSize: 38, fontWeight: '900' as const, lineHeight: 38 },
  prizeTotal: { fontSize: 40, fontWeight: '900' as const },
  pot: { fontSize: 32, fontWeight: '900' as const },
  stepTitle: { fontSize: 26, fontWeight: '800' as const, letterSpacing: -0.02, lineHeight: 29 },
  duelTitle: { fontSize: 26, fontWeight: '800' as const, letterSpacing: -0.02, lineHeight: 29 },
  homeName: { fontSize: 22, fontWeight: '800' as const },
  section: { fontSize: 20 },
  topBar: { fontSize: 18, fontWeight: '800' as const, letterSpacing: -0.01 },
  button: { sm: 13, md: 15, lg: 17 },
  body: { fontSize: 14, lineHeight: 21 },
  bodySm: { fontSize: 13, lineHeight: 19 },
  meta: { fontSize: 12 },
  eyebrow: { fontSize: 10, fontWeight: '800' as const, letterSpacing: 0.06 },
} as const;

/* ------------------------------------------------------------------ */

export function resolveTheme(options: Partial<ThemeOptions> = {}): Theme {
  const opts = { ...DEFAULT_THEME_OPTIONS, ...options };
  const brand = BRANDS[opts.variant];
  const surface = SURFACES[opts.variant][opts.mode];

  return {
    variant: opts.variant,
    mode: opts.mode,
    scale: DENSITY_SCALE[opts.density],
    ...brand,
    ...surface,
    glow: opts.mode === 'dark' ? brand.glowDark : brand.glowLight,
    fonts: FONT_PRESETS[opts.fontPreset],
  };
}
