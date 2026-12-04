import React from 'react';
import { View } from 'react-native';
import Svg, { Circle, Defs, Polygon, RadialGradient, Stop } from 'react-native-svg';
import { useTheme } from '@/theme';
import { Text } from './Text';

const STAR_POINTS = '16 9.6,18.05 14.4,23.2 14.9,19.35 18.2,20.55 23.3,16 20.6,11.45 23.3,12.65 18.2,8.8 14.9,13.95 14.4';

/** StarCoin — the app's visual signature (spec 3.2). */
export function StarCoin({ size = 32, glow }: { size?: number; glow?: boolean }) {
  const id = React.useId();
  const ring = Math.max(4, Math.round(size * 0.42));

  return (
    <View
      style={[
        // Round, so the glow follows the coin: on a square box it drew a dark
        // square behind it.
        { width: size, height: size, borderRadius: size / 2 },
        glow ? { boxShadow: '0px 0px 8px rgba(255, 212, 61, 0.7)' } : null,
      ]}
    >
      <Svg width={size} height={size} viewBox="0 0 32 32">
        <Defs>
          <RadialGradient id={id} cx="35%" cy="32%" r="70%">
            <Stop offset="0%" stopColor="#FFF2A8" />
            <Stop offset="40%" stopColor="#FFD43D" />
            <Stop offset="100%" stopColor="#C77E00" />
          </RadialGradient>
        </Defs>
        <Circle cx="16" cy="16" r="15.2" fill={`url(#${id})`} stroke="#8C5500" strokeWidth={0.8} />
        <Circle cx="16" cy="16" r={ring} stroke="rgba(255,255,255,0.4)" strokeWidth={0.6} fill="none" />
        <Polygon points={STAR_POINTS} fill="#FFFBE0" stroke="#8C5500" strokeWidth={0.5} />
      </Svg>
    </View>
  );
}

/** Coin + formatted amount, es-AR thousands separator (spec 3.2, checklist 12.4). */
export function StarsValue({
  value,
  size = 16,
  color,
  glow,
}: {
  value: number;
  size?: number;
  color?: string;
  glow?: boolean;
}) {
  const theme = useTheme();
  const coin = Math.round(size * 1.15);

  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
      <StarCoin size={coin} glow={glow} />
      <Text display weight="800" size={size} color={color ?? theme.gold}>
        {value.toLocaleString('es-AR')}
      </Text>
    </View>
  );
}
