import React, { createContext, useContext, useMemo } from 'react';
import {
  resolveTheme,
  DEFAULT_THEME_OPTIONS,
  type Density,
  type FontPreset,
  type Theme,
  type ThemeMode,
  type ThemeVariant,
} from './tokens';

const ThemeContext = createContext<Theme>(resolveTheme(DEFAULT_THEME_OPTIONS));

export interface ThemeProviderProps {
  children: React.ReactNode;
  variant?: ThemeVariant;
  mode?: ThemeMode;
  fontPreset?: FontPreset;
  density?: Density;
}

export function ThemeProvider({
  children,
  variant,
  mode,
  fontPreset,
  density,
}: ThemeProviderProps) {
  const value = useMemo(
    () =>
      resolveTheme({
        variant: variant ?? DEFAULT_THEME_OPTIONS.variant,
        mode: mode ?? DEFAULT_THEME_OPTIONS.mode,
        fontPreset: fontPreset ?? DEFAULT_THEME_OPTIONS.fontPreset,
        density: density ?? DEFAULT_THEME_OPTIONS.density,
      }),
    [variant, mode, fontPreset, density],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): Theme {
  return useContext(ThemeContext);
}

/** sp(n): every gap and margin in the spec passes through this. */
export function useSp(): (n: number) => number {
  const { scale } = useTheme();
  return useMemo(() => (n: number) => Math.round(n * scale), [scale]);
}

export type { Theme, ThemeVariant, ThemeMode, FontPreset, Density };
export * from './tokens';
