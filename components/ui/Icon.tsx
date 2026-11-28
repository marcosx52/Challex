import React from 'react';
import Svg, { Circle, G, Path, Rect } from 'react-native-svg';
import { useTheme } from '@/theme';

export type IconName =
  | 'home'
  | 'arena'
  | 'plus'
  | 'sword'
  | 'ranking'
  | 'profile'
  | 'wallet'
  | 'fire'
  | 'bolt'
  | 'star'
  | 'crown'
  | 'shield'
  | 'medal'
  | 'dice'
  | 'clock'
  | 'users'
  | 'chevron'
  | 'back'
  | 'close'
  | 'check'
  | 'camera'
  | 'video'
  | 'image'
  | 'pin'
  | 'search'
  | 'filter'
  | 'bell'
  | 'heart'
  | 'comment'
  | 'arrow-up'
  | 'arrow-down'
  | 'upload'
  | 'play'
  | 'lock'
  | 'gift'
  | 'flag'
  | 'gear'
  | 'globe'
  | 'eye'
  | 'send'
  | 'verified'
  | 'sparkles'
  | 'gamepad'
  | 'music'
  | 'palette'
  | 'flame'
  | 'book'
  | 'dumbbell'
  | 'run';

/** Outline icons: fill none, currentColor stroke, rounded caps (spec 3.1). */
const PATHS: Record<IconName, React.ReactNode> = {
  home: <Path d="M3 10.2 12 3l9 7.2V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" />,
  arena: (
    <>
      <Path d="M7 4h10v5a5 5 0 0 1-10 0z" />
      <Path d="M7 6H4.5a2.5 2.5 0 0 0 2.5 4M17 6h2.5a2.5 2.5 0 0 1-2.5 4" />
      <Path d="M10 13.5h4V17h-4zM7 20h10" />
    </>
  ),
  plus: <Path d="M12 5v14M5 12h14" />,
  sword: (
    <>
      <Path d="M14.5 3.5H20v5.5L10 19l-3.5 1.5L8 17z" />
      <Path d="M6.5 17.5 3 21M11 9.5 14.5 13" />
    </>
  ),
  ranking: (
    <>
      <Path d="M4 20V13M10 20V8M16 20V4" />
    </>
  ),
  profile: (
    <>
      <Circle cx="12" cy="8" r="3.5" />
      <Path d="M4.5 20a7.5 7.5 0 0 1 15 0" />
    </>
  ),
  wallet: (
    <>
      <Path d="M3 7a2 2 0 0 1 2-2h11v4" />
      <Rect x="3" y="7" width="18" height="12" rx="3" />
      <Path d="M16 13h3" />
    </>
  ),
  fire: (
    <Path
      d="M12 3c3 3.6 5 6 5 9a5 5 0 0 1-10 0c0-1.5.6-2.7 1.6-3.9.3 1.2.9 2 1.8 2.4C10 8 10.6 5.4 12 3z"
    />
  ),
  bolt: (
    <Path
      d="M13 2 4 14h6l-1 8 9-12h-6z"
    />
  ),
  star: (
    <Path
      d="m12 3 2.7 5.7 6.3.8-4.6 4.3 1.2 6.2L12 17l-5.6 3 1.2-6.2L3 9.5l6.3-.8z"
    />
  ),
  crown: (
    <Path d="M4 18h16M4 18 3 7l5.5 4L12 4l3.5 7L21 7l-1 11z" />
  ),
  shield: <Path d="M12 3 5 6v6c0 4.2 2.9 7.6 7 9 4.1-1.4 7-4.8 7-9V6z" />,
  medal: (
    <>
      <Circle cx="12" cy="15" r="5" />
      <Path d="M9 10 6 3M15 10l3-7" />
    </>
  ),
  // A die seen from a corner: the badge for a duel nobody could call.
  dice: (
    <>
      <Rect x="3.5" y="3.5" width="17" height="17" rx="4" />
      <Circle cx="8.5" cy="8.5" r="1.4" />
      <Circle cx="15.5" cy="15.5" r="1.4" />
      <Circle cx="12" cy="12" r="1.4" />
    </>
  ),
  clock: (
    <>
      <Circle cx="12" cy="12" r="8.5" />
      <Path d="M12 7v5.2l3.2 2" />
    </>
  ),
  users: (
    <>
      <Circle cx="9" cy="8" r="3.2" />
      <Path d="M3 19a6 6 0 0 1 12 0" />
      <Path d="M16 5.3a3.2 3.2 0 0 1 0 5.4M17 14.5A6 6 0 0 1 21 19" />
    </>
  ),
  chevron: <Path d="m9 5 7 7-7 7" />,
  back: (
    <>
      <Path d="M20 12H4" />
      <Path d="m10 6-6 6 6 6" />
    </>
  ),
  close: <Path d="M6 6l12 12M18 6 6 18" />,
  check: <Path d="m4 12.5 5 5L20 6.5" />,
  camera: (
    <>
      <Path d="M3 8.5A2.5 2.5 0 0 1 5.5 6h1.8l1.2-2h6.9l1.2 2h1.9A2.5 2.5 0 0 1 21 8.5V18a2 2 0 0 1-2.5 2h-13A2.5 2.5 0 0 1 3 18z" />
      <Circle cx="12" cy="13" r="3.6" />
    </>
  ),
  video: (
    <>
      <Rect x="3" y="6" width="12.5" height="12" rx="3" />
      <Path d="m15.5 11 5-3v8l-5-3z" />
    </>
  ),
  image: (
    <>
      <Rect x="3" y="4.5" width="18" height="15" rx="3" />
      <Circle cx="8.5" cy="10" r="1.5" />
      <Path d="m4 17 5-5 4.5 4.5L16 14l4 4" />
    </>
  ),
  pin: (
    <>
      <Path d="M12 21s7-5.6 7-11a7 7 0 1 0-14 0c0 5.4 7 11 7 11z" />
      <Circle cx="12" cy="10" r="2.6" />
    </>
  ),
  search: (
    <>
      <Circle cx="11" cy="11" r="6.5" />
      <Path d="m16 16 4.5 4.5" />
    </>
  ),
  filter: <Path d="M3 5h18M6.5 12h11M10 19h4" />,
  bell: (
    <>
      <Path d="M6 9a6 6 0 0 1 12 0c0 4 1.5 5.5 1.5 5.5h-15S6 13 6 9z" />
      <Path d="M10 18a2 2 0 0 0 4 0" />
    </>
  ),
  heart: <Path d="M12 20s-7.5-4.6-7.5-9.4A4.1 4.1 0 0 1 12 8a4.1 4.1 0 0 1 7.5 2.6C19.5 15.4 12 20 12 20z" />,
  comment: <Path d="M4 5.5h16v11H9l-5 4z" />,
  'arrow-up': <Path d="M12 20V5m-6 6 6-6 6 6" />,
  'arrow-down': <Path d="M12 4v15m6-6-6 6-6-6" />,
  upload: <Path d="M12 16V4m-5 5 5-5 5 5M4 17v2.5h16V17" />,
  play: <Path d="M7 4.5 19 12 7 19.5z" />,
  lock: (
    <>
      <Rect x="5" y="10" width="14" height="10.5" rx="3" />
      <Path d="M8 10V7.5a4 4 0 0 1 8 0V10" />
    </>
  ),
  gift: (
    <>
      <Rect x="3.5" y="8.5" width="17" height="4" rx="1.5" />
      <Path d="M5 12.5V20h14v-7.5M12 8.5V20" />
      <Path d="M12 8.5S10.5 4 8 4a2.2 2.2 0 0 0 0 4.5M12 8.5S13.5 4 16 4a2.2 2.2 0 0 1 0 4.5" />
    </>
  ),
  flag: <Path d="M6 21V4h12l-2.5 4L18 12H6" />,
  gear: (
    <>
      <Circle cx="12" cy="12" r="3.2" />
      <Path d="M12 3v2.5M12 18.5V21M21 12h-2.5M5.5 12H3m13.4-6.4-1.8 1.8M9.4 14.6l-1.8 1.8m0-8.8 1.8 1.8m5.2 5.2 1.8 1.8" />
    </>
  ),
  globe: (
    <>
      <Circle cx="12" cy="12" r="8.5" />
      <Path d="M3.5 12h17M12 3.5c4 5 4 12 0 17-4-5-4-12 0-17z" />
    </>
  ),
  eye: (
    <>
      <Path d="M2.5 12S6 6 12 6s9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6z" />
      <Circle cx="12" cy="12" r="2.8" />
    </>
  ),
  send: <Path d="M21 3 3 10.5l7 3 3 7zM10 13.5 21 3" />,
  verified: (
    <>
      <Path d="m12 3 2.2 1.6 2.7-.3.6 2.7 2.3 1.4-1.2 2.4 1.2 2.4-2.3 1.4-.6 2.7-2.7-.3L12 21l-2.2-1.6-2.7.3-.6-2.7-2.3-1.4 1.2-2.4-1.2-2.4 2.3-1.4.6-2.7 2.7.3z" />
      <Path d="m9 12 2 2 4-4" />
    </>
  ),
  sparkles: (
    <Path d="M12 3.5 13.6 8 18 9.6 13.6 11.2 12 15.7 10.4 11.2 6 9.6 10.4 8zM18.5 15l.8 2.1 2.2.9-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.9z" />
  ),
  gamepad: (
    <>
      <Path d="M7 8h10a4 4 0 0 1 3.9 5l-.8 3.4A2.4 2.4 0 0 1 16 17.4l-1.6-2.2H9.6L8 17.4A2.4 2.4 0 0 1 3.9 16.4L3 13a4 4 0 0 1 4-5z" />
      <Path d="M7 11v3M5.5 12.5h3M15.5 11.5h.01M18 13.5h.01" />
    </>
  ),
  music: (
    <>
      <Path d="M9 18V6l10-2v12" />
      <Circle cx="6.5" cy="18" r="2.5" />
      <Circle cx="16.5" cy="16" r="2.5" />
    </>
  ),
  palette: (
    <>
      <Path d="M12 3a9 9 0 1 0 0 18c1.4 0 2-1 2-2 0-1.5-1.5-1.5-1.5-3 0-1 .8-1.5 2-1.5h1.8A4.7 4.7 0 0 0 21 10c0-4-4-7-9-7z" />
      <Circle cx="8" cy="10" r="1.1" />
      <Circle cx="12" cy="7.5" r="1.1" />
      <Circle cx="16" cy="9.5" r="1.1" />
    </>
  ),
  flame: <Path d="M12 3c3 3.6 5 6 5 9a5 5 0 0 1-10 0c0-1.5.6-2.7 1.6-3.9.3 1.2.9 2 1.8 2.4C10 8 10.6 5.4 12 3z" />,
  book: (
    <>
      <Path d="M5 4h9a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z" />
      <Path d="M17 7h2v13H8" />
    </>
  ),
  dumbbell: (
    <>
      <Path d="M4 9v6M7 7v10M17 7v10M20 9v6M7 12h10" />
    </>
  ),
  run: (
    <>
      <Circle cx="14.5" cy="4.5" r="2" />
      <Path d="M13 8.5 9.5 11 8 16M13 8.5l3.5 2.5 2 4.5M9.5 11 13 13l1 4.5-3 4M9 16l-3 4" />
    </>
  ),
};

const FILLED: Partial<Record<IconName, true>> = {
  fire: true,
  bolt: true,
  star: true,
  play: true,
};

export interface IconProps {
  name: IconName;
  size?: number;
  color?: string;
  /** 2.5 when a tab is active, 3 on a plus/check CTA */
  strokeWidth?: number;
}

export function Icon({ name, size = 22, color, strokeWidth }: IconProps) {
  const theme = useTheme();
  const filled = FILLED[name];
  const width = strokeWidth ?? 2;
  const tint = color ?? theme.text;

  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <G
        fill={filled ? tint : 'none'}
        stroke={filled ? 'none' : tint}
        strokeWidth={width}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {PATHS[name]}
      </G>
    </Svg>
  );
}
