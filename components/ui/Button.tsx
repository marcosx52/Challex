import React from 'react';
import {
  ActivityIndicator,
  Pressable,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useSp, useTheme, stops, RADIUS, TYPE } from '@/theme';
import { Icon, type IconName } from './Icon';
import { Text } from './Text';

export type ButtonVariant = 'primary' | 'gold' | 'secondary' | 'ghost' | 'danger' | 'success';
export type ButtonSize = 'sm' | 'md' | 'lg';

const HEIGHTS: Record<ButtonSize, number> = { sm: 36, md: 48, lg: 56 };
const PADDING: Record<ButtonSize, number> = { sm: 14, md: 18, lg: 24 };
const GAP: Record<ButtonSize, number> = { sm: 6, md: 8, lg: 10 };
const ICON: Record<ButtonSize, number> = { sm: 16, md: 18, lg: 20 };

export interface ButtonProps {
  label: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: IconName;
  iconRight?: IconName;
  full?: boolean;
  disabled?: boolean;
  loading?: boolean;
  onPress?: () => void;
  style?: StyleProp<ViewStyle>;
}

export function Button({
  label,
  variant = 'primary',
  size = 'md',
  icon,
  iconRight,
  full,
  disabled,
  loading,
  onPress,
  style,
}: ButtonProps) {
  const theme = useTheme();
  const sp = useSp();
  const isDisabled = disabled || loading;

  const body: ViewStyle = {
    height: HEIGHTS[size],
    paddingHorizontal: sp(PADDING[size]),
    borderRadius: RADIUS.button[size],
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: GAP[size],
    borderWidth: 1,
    borderColor: 'transparent',
  };

  const labelColor =
    variant === 'primary' || variant === 'danger'
      ? '#fff'
      : variant === 'gold'
        ? '#1A0F08'
        : variant === 'success'
          ? '#0A0A0A'
          : theme.text;

  const iconColor = icon ? labelColor : undefined;

  const content = (
    <>
      {loading ? (
        <ActivityIndicator color={labelColor} size="small" />
      ) : (
        <>
          {icon ? <Icon name={icon} size={ICON[size]} color={iconColor} strokeWidth={3} /> : null}
          <Text display uppercase weight="800" size={TYPE.button[size]} color={labelColor}>
            {label}
          </Text>
          {iconRight ? (
            <Icon name={iconRight} size={ICON[size]} color={iconColor} strokeWidth={3} />
          ) : null}
        </>
      )}
    </>
  );

  const shell = (children: React.ReactNode) =>
    isDisabled ? (
      // Same single wrapper as the enabled path. This used to repeat `body` (a
      // row with its own padding and fill) around children that already carry
      // it, so a disabled full-width button drew as a short pill on a wide slab.
      <View
        accessible
        accessibilityRole="button"
        accessibilityState={{ disabled: true, busy: Boolean(loading) }}
        style={[{ opacity: 0.45 }, style]}
      >
        {children}
      </View>
    ) : (
      <Pressable onPress={onPress} style={({ pressed }) => [pressed && { opacity: 0.85 }, style]}>
        {children}
      </Pressable>
    );

  if (variant === 'primary' || variant === 'gold') {
    const gradient = variant === 'gold' ? theme.goldGrad : theme.heroGrad;
    return shell(
      <LinearGradient
        colors={stops(gradient)}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={[
          body,
          variant === 'primary'
            ? { boxShadow: theme.glow }
            : { boxShadow: '0px 8px 24px rgba(255, 180, 0, 0.4)' },
          full ? { alignSelf: 'stretch' } : null,
        ]}
      >
        {content}
      </LinearGradient>,
    );
  }

  return shell(
    <View
      style={[
        body,
        solidStyle(variant, theme),
        full ? { alignSelf: 'stretch' } : null,
      ]}
    >
      {content}
    </View>,
  );
}

/** Squared-rounded icon button; never a circle (spec 5.2). */
export interface IconButtonProps {
  name: IconName;
  onPress?: () => void;
  variant?: 'soft' | 'solid' | 'primary';
  size?: number;
  color?: string;
  notification?: boolean;
  style?: StyleProp<ViewStyle>;
}

export function IconButton({
  name,
  onPress,
  variant = 'soft',
  size = 40,
  color,
  notification,
  style,
}: IconButtonProps) {
  const theme = useTheme();
  const primary = variant === 'primary';

  const shell: ViewStyle = {
    width: size,
    height: size,
    borderRadius: RADIUS.iconButton,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: primary ? 'transparent' : theme.border,
    backgroundColor: primary
      ? theme.primary
      : variant === 'solid'
        ? theme.card
        : theme.cardSoft,
  };

  const body = (
    <Icon name={name} size={Math.round(size * 0.45)} color={color ?? (primary ? '#fff' : theme.text)} />
  );

  return (
    <View>
      {onPress ? (
        <Pressable onPress={onPress} style={({ pressed }) => [shell, pressed && { opacity: 0.8 }, style]}>
          {body}
        </Pressable>
      ) : (
        <View style={[shell, style]}>{body}</View>
      )}
      {notification ? (
        <View
          style={{
            position: 'absolute',
            top: 6,
            right: 6,
            width: 9,
            height: 9,
            borderRadius: 5,
            backgroundColor: theme.pop,
            borderWidth: 2,
            borderColor: theme.bg,
          }}
        />
      ) : null}
    </View>
  );
}

function solidStyle(variant: ButtonVariant, theme: ReturnType<typeof useTheme>): ViewStyle {
  switch (variant) {
    case 'danger':
      return { backgroundColor: theme.danger };
    case 'success':
      return { backgroundColor: theme.success };
    case 'secondary':
      return { backgroundColor: theme.cardSoft, borderColor: theme.border };
    case 'ghost':
      return { backgroundColor: 'transparent', borderColor: theme.border };
    default:
      return { backgroundColor: theme.primary };
  }
}
