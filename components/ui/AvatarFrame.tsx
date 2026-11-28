import React from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { stops, type Gradient } from '@/theme';
import { Text } from './Text';

/* Rank avatar frames — spec 4.2 */

export type RankFrame = 'novice' | 'competitor' | 'pro' | 'elite' | 'legend' | 'champion';

interface FrameSpec {
  ring: string | Gradient;
  glow: string;
  label: string;
}

export const RANK_FRAMES: Record<RankFrame, FrameSpec> = {
  novice: { ring: '#7A8295', glow: 'rgba(122,130,149,0.3)', label: 'NOVATO' },
  competitor: { ring: '#3DCFFF', glow: 'rgba(61,207,255,0.4)', label: 'COMPETIDOR' },
  pro: { ring: '#8A4DFF', glow: 'rgba(138,77,255,0.45)', label: 'PRO' },
  elite: { ring: '#FF2E66', glow: 'rgba(255,46,102,0.5)', label: 'ELITE' },
  legend: { ring: '#FFC93D', glow: 'rgba(255,201,61,0.55)', label: 'LEYENDA' },
  champion: {
    ring: ['#FFD83D', '#FF6B1F', '#FF2E66'],
    glow: 'rgba(255,107,31,0.6)',
    label: 'CAMPEÓN',
  },
};

const AVATAR_BG = '#1A1411';

/**
 * The frame a player has actually earned.
 *
 * The six frames are a level ladder, not a subscription: "PRO" here is the
 * third rung, so showing it to someone who has just signed up claims a rank
 * they do not have. One helper, used everywhere, so a screen can never hardcode
 * a frame the player has not reached.
 *
 * The thresholds are deliberately coarse and are the first thing to revisit if
 * the level curve moves.
 */
export function rankFrameForLevel(level: number | null | undefined): RankFrame {
  if (!level || level < 1) return 'novice';
  if (level >= 15) return 'champion';
  if (level >= 10) return 'legend';
  if (level >= 7) return 'elite';
  if (level >= 4) return 'pro';
  if (level >= 2) return 'competitor';
  return 'novice';
}

/** Deterministic fallback gradient when there is no photo. */
function hashHue(name: string): number {
  let h = 0;
  for (let i = 0; i < name.length; i += 1) h = (h * 31 + name.charCodeAt(i)) % 360;
  return h;
}

export interface AvatarFrameProps {
  name: string;
  size?: number;
  frame?: RankFrame;
  level?: number;
  online?: boolean;
  uri?: string;
  style?: StyleProp<ViewStyle>;
}

export function AvatarFrame({ name, size = 48, frame = 'novice', level, online, uri, style }: AvatarFrameProps) {
  const spec = RANK_FRAMES[frame];
  const ringWidth = Math.max(2, Math.round(size * 0.055));
  const hue = hashHue(name);
  const initials = name
    .split(' ')
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');

  const ringLayer = (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        alignItems: 'center',
        justifyContent: 'center',
        boxShadow: `0px 0px ${Math.round(size * 0.3)}px ${spec.glow}, 0px 0px 0px 1px rgba(0,0,0,0.4)`,
      }}
    >
      <View
        style={{
          width: size,
          height: size,
          borderRadius: size / 2,
          overflow: 'hidden',
          borderWidth: ringWidth,
          borderColor: AVATAR_BG,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: AVATAR_BG,
        }}
      >
        {uri ? null : (
          <LinearGradient
            colors={[`hsl(${hue}, 70%, 30%)`, `hsl(${hue}, 70%, 60%)`]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={{ position: 'absolute', inset: 0 } as ViewStyle}
          />
        )}
        {!uri ? (
          <Text weight="800" size={Math.round(size * 0.36)} color="#fff">
            {initials}
          </Text>
        ) : null}
      </View>
    </View>
  );

  const ringIsGradient = Array.isArray(spec.ring);
  const ringColor = ringIsGradient ? '#FF6B1F' : (spec.ring as string);

  const ringView = ringIsGradient ? (
    <LinearGradient
      colors={stops(spec.ring as Gradient)}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={{ borderRadius: size / 2, padding: 1 }}
    >
      {ringLayer}
    </LinearGradient>
  ) : (
    <View style={{ borderRadius: size / 2, borderWidth: 2, borderColor: ringColor }}>{ringLayer}</View>
  );

  return (
    <View style={style}>
      {ringView}
      {level ? (
        <View
          style={{
            position: 'absolute',
            right: -2,
            bottom: -2,
            width: Math.max(18, Math.round(size * 0.36)),
            height: Math.max(18, Math.round(size * 0.36)),
            borderRadius: 999,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: ringColor,
            borderWidth: 2,
            borderColor: AVATAR_BG,
          }}
        >
          <Text weight="900" size={Math.round(size * 0.22)} color="#0A0A0A">
            {level}
          </Text>
        </View>
      ) : null}
      {online ? (
        <View
          style={{
            position: 'absolute',
            top: 2,
            right: 2,
            width: Math.max(8, Math.round(size * 0.18)),
            height: Math.max(8, Math.round(size * 0.18)),
            borderRadius: 999,
            backgroundColor: '#22D07A',
            borderWidth: 2,
            borderColor: AVATAR_BG,
          }}
        />
      ) : null}
    </View>
  );
}
