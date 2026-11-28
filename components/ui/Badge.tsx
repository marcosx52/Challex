import React from 'react';
import { Pressable, StyleSheet, View, type DimensionValue, type StyleProp, type ViewStyle } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useTheme, useSp, stops, RADIUS, type ColorStop, type Gradient } from '@/theme';
import { Icon, type IconName } from './Icon';
import { Text } from './Text';

/* Badge — spec 5.3 */

export interface BadgeProps {
  label: string;
  color?: string;
  size?: 'md' | 'sm';
  icon?: IconName;
  style?: StyleProp<ViewStyle>;
}

export function Badge({ label, color, size = 'md', icon, style }: BadgeProps) {
  const theme = useTheme();
  const sm = size === 'sm';

  return (
    <View
      style={[
        styles.badge,
        {
          height: sm ? 20 : 26,
          paddingHorizontal: sm ? 7 : 10,
          borderRadius: sm ? RADIUS.badge.sm : RADIUS.badge.md,
          backgroundColor: color ?? theme.cardSoft,
          borderWidth: color ? 0 : 1,
          borderColor: theme.border,
        },
        style,
      ]}
    >
      {icon ? <Icon name={icon} size={sm ? 11 : 13} color={color ? '#fff' : theme.text} /> : null}
      <Text display uppercase weight="800" size={sm ? 10 : 11} tracking={0.04} color={color ? '#fff' : theme.text}>
        {label}
      </Text>
    </View>
  );
}

/* CategoryTag — spec 5.4. Background/border are the category colour at low alpha. */

export interface CategoryTagProps {
  label: string;
  color: string;
  icon?: IconName;
  size?: 'sm' | 'md';
  style?: StyleProp<ViewStyle>;
}

export function CategoryTag({ label, color, icon, size = 'sm', style }: CategoryTagProps) {
  const sm = size === 'sm';

  return (
    <View
      style={[
        styles.tag,
        {
          height: sm ? 22 : 28,
          paddingHorizontal: sm ? 7 : 9,
          borderRadius: RADIUS.categoryTag,
          backgroundColor: `${color}22`,
          borderColor: `${color}44`,
        },
        style,
      ]}
    >
      {icon ? <Icon name={icon} size={sm ? 11 : 13} color={color} strokeWidth={2.5} /> : null}
      <Text display uppercase weight="800" size={sm ? 10 : 11} color={color}>
        {label}
      </Text>
    </View>
  );
}

/* ProgressBar — spec 5.8 */

export interface ProgressBarProps {
  /** 0..1 */
  value: number;
  height?: number;
  color?: string | readonly string[];
  glow?: boolean;
  animated?: boolean;
  style?: StyleProp<ViewStyle>;
}

export function ProgressBar({
  value,
  height = 8,
  color,
  glow,
  animated,
  style,
}: ProgressBarProps) {
  const theme = useTheme();
  const pct = `${Math.max(0, Math.min(1, value)) * 100}%`;
  const colors = Array.isArray(color)
    ? ([...(color as unknown as Gradient)] as unknown as ColorStop)
    : stops(theme.heroGrad);
  const flat = !Array.isArray(color);
  const fill = flat ? (colors[0] as string) : undefined;

  return (
    <View
      style={[
        {
          height,
          borderRadius: height / 2,
          overflow: 'hidden',
          backgroundColor: theme.mode === 'dark' ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.08)',
        },
        style,
      ]}
    >
      <LinearGradient
        colors={colors}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={[
          {
            width: pct as DimensionValue,
            height,
            borderRadius: height / 2,
            backgroundColor: fill,
          },
          glow ? { boxShadow: `0px 0px 10px ${theme.primary}` } : null,
          // the travelling white band of `cxshine`
          animated
            ? {
                borderRightWidth: 2,
                borderRightColor: 'rgba(255,255,255,0.4)',
              }
            : null,
        ]}
      />
    </View>
  );
}

/* SectionHeader — spec 5.10 */

export interface SectionHeaderProps {
  title: string;
  subtitle?: string;
  right?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}

export function SectionHeader({ title, subtitle, right, style }: SectionHeaderProps) {
  const theme = useTheme();
  const sp = useSp();

  return (
    <View style={[styles.sectionRow, { paddingHorizontal: sp(16), marginBottom: sp(10) }, style]}>
      <View style={{ flex: 1 }}>
        <Text display uppercase weight="700" size={20}>
          {title}
        </Text>
        {subtitle ? (
          <Text size={12} color={theme.textMuted} style={{ marginTop: 2 }}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {right}
    </View>
  );
}

/** "Más →" / "Ver todos →" link used on the right of a SectionHeader. */
export function SectionLink({ label, onPress }: { label: string; onPress?: () => void }) {
  const theme = useTheme();
  return (
    <Pressable onPress={onPress} hitSlop={8}>
      <Text display uppercase weight="700" size={12} tracking={0.04} color={theme.primary}>
        {label} →
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    alignSelf: 'flex-start',
  },
  tag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    alignSelf: 'flex-start',
  },
  sectionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
});
