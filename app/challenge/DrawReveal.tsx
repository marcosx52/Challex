import { useEffect, useMemo, useState } from 'react';
import { Animated, Easing, ScrollView, View } from 'react-native';

import { useSp, useTheme } from '@/theme';
import { Button, Card, Eyebrow, Icon, StarsValue, Text, TopBar } from '@/components/ui';

/**
 * The draw that decided a duel.
 *
 * A duel that ended level is won by a committed random draw, and this screen
 * exists to make that impossible to misread. Three things have to be true at
 * once, or the moment is a lie:
 *
 *   - it says plainly that the winner was NOT the better proof;
 *   - it is not dressed up like a victory the player earned;
 *   - it shows the seed, so anyone can check the result was not arranged.
 *
 * The dice roll is theatre. The outcome was already decided on the server when
 * the duel settled — this animation is a way of showing it, not a way of
 * producing it, and it always lands on the name the server sent.
 */

export type DrawReveal = {
  seed: string;
  commitment: string;
  /** Optional: the server names it, the client only has to show it. */
  basis?: string;
  label: string;
  explanation: string;
  disclaimer: string;
  verified: string;
  verifiedExplanation: string;
};

const FACES = ['⚀', '⚁', '⚂', '⚃', '⚄', '⚅'];

function Dice({ spinning, finalFace, size }: { spinning: boolean; finalFace: number; size: number }) {
  const theme = useTheme();
  const [spin] = useState(() => new Animated.Value(0));
  const [tumbling, setTumbling] = useState(0);

  useEffect(() => {
    if (!spinning) return undefined;
    // Roughly a second and a half, then the real result takes over. The face is
    // derived during render rather than set in the effect, so stopping the roll
    // cannot leave a stale number on screen.
    const animation = Animated.loop(
      Animated.sequence([
        Animated.timing(spin, { toValue: 1, duration: 110, easing: Easing.linear, useNativeDriver: true }),
        Animated.timing(spin, { toValue: 0, duration: 110, easing: Easing.linear, useNativeDriver: true }),
      ]),
      { iterations: 13 },
    );
    animation.start();
    const ticker = setInterval(() => setTumbling((current) => (current + 2) % FACES.length), 110);
    return () => {
      animation.stop();
      clearInterval(ticker);
    };
  }, [spinning, spin]);

  const face = spinning ? tumbling : finalFace;

  // Once the roll stops the die sits flat. Interpolating while idle would leave
  // it frozen wherever the animation happened to finish.
  const tumble = spinning
    ? [
      { rotate: spin.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '45deg'] }) },
      { scale: spin.interpolate({ inputRange: [0, 0.5, 1], outputRange: [1, 1.12, 1] }) },
    ]
    : [];

  return (
    <Animated.View style={{ transform: tumble }}>
      <View
        style={{
          width: size,
          height: size,
          borderRadius: size * 0.28,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: theme.card,
          borderWidth: 2,
          borderColor: theme.gold,
        }}
      >
        <Text style={{ fontSize: size * 0.62, lineHeight: size * 0.78 }}>{FACES[face]}</Text>
      </View>
    </Animated.View>
  );
}

/**
 * The route entry.
 *
 * Expo Router requires a default export from a route file, and without it the
 * whole path is missing rather than merely unstyled — so the draw screen could
 * never be opened at all.
 */
export default function DrawRevealRoute(props: Parameters<typeof DrawRevealScreen>[0]) {
  return <DrawRevealScreen {...props} />;
}

export function DrawRevealScreen({
  winnerName,
  isViewerWinner,
  pot,
  draw,
  onBack,
  onOpenWallet,
}: {
  winnerName: string;
  isViewerWinner: boolean;
  pot: number;
  draw: DrawReveal;
  onBack: () => void;
  onOpenWallet: () => void;
}) {
  const theme = useTheme();
  const sp = useSp();
  const [rolling, setRolling] = useState(true);
  const [shown, setShown] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setRolling(false), 1750);
    const reveal = setTimeout(() => setShown(true), 1900);
    return () => {
      clearTimeout(timer);
      clearTimeout(reveal);
    };
  }, []);

  // The face the dice stop on is derived from the seed, so the animation and the
  // announced result are the same fact rather than two unrelated numbers.
  const finalFace = useMemo(() => {
    let sum = 0;
    for (const character of draw.seed) sum = (sum + character.charCodeAt(0)) % FACES.length;
    return sum;
  }, [draw.seed]);

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <TopBar title="Sorteo" onBack={onBack} />
      <ScrollView
        contentContainerStyle={{
          paddingHorizontal: sp(16),
          paddingBottom: 120,
          width: '100%',
          maxWidth: 760,
          alignSelf: 'center',
          gap: sp(16),
        }}
        showsVerticalScrollIndicator={false}
      >
        <Card variant="hot" style={{ gap: sp(16), alignItems: 'center' }}>
          <Eyebrow color={theme.gold}>El duelo quedó empatado</Eyebrow>

          <View style={{ flexDirection: 'row', gap: sp(12), alignItems: 'center' }}>
            <Dice spinning={rolling} finalFace={finalFace} size={72} />
            <Dice spinning={rolling} finalFace={(finalFace + 3) % FACES.length} size={72} />
          </View>

          {shown ? (
            <View style={{ alignItems: 'center', gap: sp(8) }}>
              <Text display uppercase weight="800" size={12} color={theme.gold}>
                Ganó el sorteo
              </Text>
              <Text display weight="900" size={26} numberOfLines={2} style={{ textAlign: 'center' }}>
                {winnerName}
              </Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <StarsValue value={pot} size={18} color={theme.gold} />
                <Text size={13} color={theme.textMuted}>
                  para {isViewerWinner ? 'vos' : winnerName}
                </Text>
              </View>
            </View>
          ) : (
            <Text size={13} color={theme.textMuted}>
              Girando…
            </Text>
          )}
        </Card>

        {/* The whole point of this screen: do not let a lucky win read as a
            deserved one. */}
        <Card style={{ gap: sp(10), borderColor: theme.gold }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Icon name="dice" size={18} color={theme.gold} />
            <Text display uppercase weight="800" size={12} color={theme.gold}>
              {draw.label}
            </Text>
          </View>
          <Text size={14} style={{ lineHeight: 21 }}>
            {draw.explanation}
          </Text>
          <Text size={13} color={theme.textMuted} style={{ lineHeight: 20 }}>
            {draw.disclaimer}
          </Text>
        </Card>

        {/* Anyone has to be able to check that "random" means random. */}
        <Card style={{ gap: sp(10) }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Icon name="verified" size={16} color={theme.primary} />
            <Eyebrow color={theme.primary}>{draw.verified}</Eyebrow>
          </View>
          <Text size={13} color={theme.textMuted} style={{ lineHeight: 20 }}>
            {draw.verifiedExplanation}
          </Text>
          <View style={{ gap: 4 }}>
            <Text display uppercase weight="700" size={10} color={theme.textDim}>
              SEMILLA
            </Text>
            <Text mono size={11} color={theme.textMuted} numberOfLines={1}>
              {draw.seed.slice(0, 32)}…
            </Text>
            <Text display uppercase weight="700" size={10} color={theme.textDim}>
              COMPROMISO
            </Text>
            <Text mono size={11} color={theme.textMuted} numberOfLines={1}>
              {draw.commitment.slice(0, 32)}…
            </Text>
          </View>
        </Card>

        <Button
          label={isViewerWinner ? 'Ver mi wallet' : 'Entendido'}
          variant={isViewerWinner ? 'gold' : 'primary'}
          full
          onPress={isViewerWinner ? onOpenWallet : onBack}
        />
      </ScrollView>
    </View>
  );
}