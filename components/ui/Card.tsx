import React from 'react';
import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useTheme, useSp, stops, RADIUS, type Gradient } from '@/theme';

/* Card — spec 2.5 / 5.9 */

export interface CardProps {
  children: React.ReactNode;
  /** `soft` uses cardSoft, `hot` adds borderStrong + glow */
  variant?: 'default' | 'soft' | 'hot';
  padded?: boolean;
  onPress?: () => void;
  style?: StyleProp<ViewStyle>;
}

export function Card({ children, variant = 'default', padded = true, onPress, style }: CardProps) {
  const theme = useTheme();
  const sp = useSp();

  const base: ViewStyle = {
    backgroundColor: variant === 'soft' ? theme.cardSoft : theme.card,
    borderWidth: 1,
    borderColor: variant === 'hot' ? theme.borderStrong : theme.border,
    borderRadius: RADIUS.card,
    boxShadow: variant === 'hot' ? theme.glow : undefined,
    padding: padded ? sp(16) : 0,
  };

  if (!onPress) return <View style={[base, style]}>{children}</View>;

  return (
    <Pressable onPress={onPress} style={({ pressed }) => [base, pressed && { opacity: 0.85 }, style]}>
      {children}
    </Pressable>
  );
}

/* GradientCard — gradient shell 1.5px thick, card interior inset (spec 5.9) */

export interface GradientCardProps {
  children: React.ReactNode;
  gradient?: Gradient;
  padded?: boolean;
  /** gradient direction in degrees, matching CSS `linear-gradient` */
  angle?: number;
  style?: StyleProp<ViewStyle>;
}

export function GradientCard({
  children,
  gradient,
  padded = true,
  angle = 135,
  style,
}: GradientCardProps) {
  const theme = useTheme();
  const sp = useSp();

  return (
    <LinearGradient
      colors={stops(gradient ?? theme.heroGrad)}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={[styles.shell, { boxShadow: theme.glow }, style]}
    >
      <View
        style={[
          styles.inner,
          { backgroundColor: theme.card, padding: padded ? sp(16) : 0 },
        ]}
      >
        {children}
      </View>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  shell: {
    padding: 1.5,
    borderRadius: RADIUS.cardGradient,
  },
  inner: {
    flex: 1,
    backgroundColor: 'transparent',
    borderRadius: RADIUS.cardGradientInner,
    overflow: 'hidden',
  },
});
