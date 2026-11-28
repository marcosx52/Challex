import React from 'react';
import { StyleSheet, Text as RNText, type StyleProp, type TextProps, type TextStyle } from 'react-native';
import { useTheme } from '@/theme';

/**
 * Every number in the product (Stars, XP, ranking, timers) uses tabular figures
 * so digits do not jitter while they animate — spec 2.2.
 */
export const TABULAR = { fontVariant: ['tabular-nums' as const] };

export interface DisplayTextProps extends TextProps {
  /** 800/700 uppercase display face */
  display?: boolean;
  /** mono face, for timers and counters */
  mono?: boolean;
  uppercase?: boolean;
  weight?: TextStyle['fontWeight'];
  size?: number;
  color?: string;
  tracking?: number;
  style?: StyleProp<TextStyle>;
}

export function Text({
  display,
  mono,
  uppercase,
  weight,
  size,
  color,
  tracking,
  style,
  ...rest
}: DisplayTextProps) {
  const theme = useTheme();

  const base: TextStyle = {
    fontFamily: mono ? theme.fonts.mono : display ? theme.fonts.display : theme.fonts.body,
    fontWeight: weight ?? (display ? theme.fonts.displayWeight : mono ? '700' : '400'),
    letterSpacing: display ? (tracking ?? theme.fonts.displayTracking) : tracking,
    color: color ?? theme.text,
    ...(mono ? TABULAR : null),
    ...(size ? { fontSize: size } : null),
    ...(uppercase ? { textTransform: 'uppercase' } as TextStyle : null),
  };

  return <RNText {...rest} style={[base, style]} />;
}

/** Small uppercase label — the spec's "eyebrow" pattern. */
export function Eyebrow({
  children,
  color,
  size = 10,
  tracking = 0.06,
  style,
  ...rest
}: DisplayTextProps) {
  const theme = useTheme();
  return (
    <Text
      display
      uppercase
      weight="800"
      size={size}
      tracking={tracking}
      color={color ?? theme.textMuted}
      style={style}
      {...rest}
    >
      {children}
    </Text>
  );
}

export const textStyles = StyleSheet.create({
  section: { fontSize: 20 },
});
