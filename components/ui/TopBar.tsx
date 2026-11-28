import React from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useSp, useTheme, TYPE } from '@/theme';
import { IconButton } from './Button';
import { Text } from './Text';

export interface TopBarProps {
  title: string;
  onBack?: () => void;
  right?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}

/**
 * Fixed header. The spec's `paddingTop: 56` stands in for the status bar; on a
 * real device we use the actual safe-area inset instead (spec checklist, safe areas).
 */
export function TopBar({ title, onBack, right, style }: TopBarProps) {
  const theme = useTheme();
  const sp = useSp();
  const insets = useSafeAreaInsets();

  return (
    <View
      style={[
        {
          paddingTop: Math.max(insets.top, 12),
          paddingHorizontal: sp(16),
          paddingBottom: 12,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 10,
          backgroundColor: theme.bg,
        },
        style,
      ]}
    >
      {onBack ? <IconButton name="back" onPress={onBack} /> : null}
      <Text
        display
        uppercase
        weight="800"
        size={TYPE.topBar.fontSize}
        tracking={TYPE.topBar.letterSpacing}
        numberOfLines={1}
        style={{ flex: 1 }}
      >
        {title}
      </Text>
      {right}
    </View>
  );
}

/** Sticky bottom CTA with the fade-to-bg gradient (spec 5.14). */
export function BottomCta({ children }: { children: React.ReactNode }) {
  const theme = useTheme();
  const sp = useSp();
  const insets = useSafeAreaInsets();

  return (
    <View
      style={{
        position: 'absolute',
        left: 0,
        right: 0,
        bottom: 0,
        paddingHorizontal: sp(16),
        paddingTop: sp(12),
        paddingBottom: Math.max(insets.bottom, sp(36)),
        backgroundColor: 'transparent',
      }}
    >
      <View
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          top: 0,
          bottom: 0,
          backgroundColor: theme.bg,
          opacity: 0.97,
        }}
      />
      <View style={{ gap: sp(8) }}>{children}</View>
    </View>
  );
}
