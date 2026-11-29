import { useCallback, useEffect, useRef, useState } from 'react';
import { Image, Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { useSp, useTheme, stops, RADIUS } from '@/theme';
import { Icon, type IconName } from '@/components/ui/Icon';
import { Text } from '@/components/ui/Text';

type Slide = {
  title: string;
  subtitle: string;
  icon: IconName;
  gradient: readonly [string, string];
};

/**
 * What the first person to open this app is told.
 *
 * These five slides used to say "Retá. Ganá. Subí de nivel." and promise "recompensas
 * reales". Neither survived contact with the product. The subtitle never explained
 * what a duel is, and no screen anywhere said the one thing that matters most to
 * somebody in a duel: **if you do not upload a proof and your rival does, you lose.**
 *
 * Stars are never staked any more (they are earned by playing), so slide one says
 * there is nothing to bet and slide four says losing costs nothing.
 *
 * Slide two says each player judges the other's proof, because in a duel that is
 * literally true — only a community tiebreak involves anybody else — and the old
 * copy implied a crowd that does not exist at two people.
 *
 * Slide four is worded to be true on purpose: the Stars have no money behind them
 * and cannot be sold or refunded, so "recompensas reales" was a promise the shop
 * could not keep. Saying so plainly costs nothing and is the difference between a
 * player who feels cheated at month two and one who never expected it.
 *
 * Each line below is checked against the code. The refund, the absence rule and the
 * 500 Stars are all in `challenge-settlement.mjs` and the signup grant respectively.
 */
export const ONBOARDING_SLIDES: Slide[] = [
  {
    title: 'Retá a alguien.\nJueguen por la gloria.',
    subtitle: 'Un duelo son dos personas haciendo el mismo reto, y tu grupo hace de jurado.',
    icon: 'sword',
    gradient: ['#FF5A1F', '#FF2E66'],
  },
  {
    title: 'Subí tu prueba.\nGaná la mejor.',
    subtitle: 'Tenés 24 horas. Los dos suben evidencia y cada uno juzga la del otro.',
    icon: 'camera',
    gradient: ['#8A4DFF', '#FF3D81'],
  },
  {
    title: 'Si no subís nada,\nel duelo es del otro.',
    subtitle: 'Si subís vos y el otro no, ganás. Si nadie sube, no hay resultado.',
    icon: 'shield',
    gradient: ['#00C2A8', '#1E7BE8'],
  },
  {
    title: 'Jugá y sumá Stars.\nSubí de nivel.',
    subtitle: 'Jugar suma, ganar suma más y perder no te saca nada. No tienen plata atrás.',
    icon: 'star',
    gradient: ['#FFD83D', '#FF6B1F'],
  },
  {
    title: '¿Listo para\narmar tu grupo?',
    subtitle: 'Empezás con 500 Stars de regalo y un primer reto te espera.',
    icon: 'flame',
    gradient: ['#FF5A1F', '#FF2E66'],
  },
];

/** One full-bleed slide, spec 7.15. Photos come from the spec's Unsplash set. */
const SLIDE_IMAGES = [
  'https://images.unsplash.com/photo-1517649763962-0c623066013b?w=800&h=1000&fit=crop&q=80',
  'https://images.unsplash.com/photo-1579952363873-27f3bade9f55?w=800&h=1000&fit=crop&q=80',
  'https://images.unsplash.com/photo-1523240795612-9a054b0db644?w=800&h=1000&fit=crop&q=80',
  'https://images.unsplash.com/photo-1461896836934-ffe607ba8211?w=800&h=1000&fit=crop&q=80',
  'https://images.unsplash.com/photo-1546519638-68e109498ffc?w=800&h=1000&fit=crop&q=80',
];

export interface OnboardingProps {
  onFinish: () => void;
}

export default function OnboardingScreen({ onFinish }: OnboardingProps) {
  const theme = useTheme();
  const sp = useSp();
  const insets = useSafeAreaInsets();
  const [index, setIndex] = useState(0);
  const isLast = index === ONBOARDING_SLIDES.length - 1;
  const slide = ONBOARDING_SLIDES[index];

  const goNext = useCallback(() => {
    if (isLast) onFinish();
    else setIndex((current) => current + 1);
  }, [isLast, onFinish]);

  // Crossfade the outgoing image without a second animation library.
  const [fading, setFading] = useState(false);
  const previousIndex = useRef(index);
  useEffect(() => {
    if (previousIndex.current === index) return;
    previousIndex.current = index;
    setFading(true);
    const timer = setTimeout(() => setFading(false), 500);
    return () => clearTimeout(timer);
  }, [index]);

  return (
    <View style={{ flex: 1, backgroundColor: '#000' }}>
      <Image
        source={{ uri: SLIDE_IMAGES[index] }}
        style={[StyleSheetAbsolute.image, { opacity: fading ? 0 : 1 }]}
        resizeMode="cover"
      />
      <LinearGradient
        colors={['rgba(0,0,0,0.3)', 'rgba(0,0,0,0.4)', 'rgba(0,0,0,0.95)']}
        locations={[0, 0.4, 1]}
        style={StyleSheetAbsolute.overlay}
      />
      <LinearGradient
        colors={[...slide.gradient]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={[StyleSheetAbsolute.tint, { opacity: 0.18 }]}
      />

      <View style={{ flex: 1, paddingTop: insets.top + 12, paddingHorizontal: sp(20) }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9 }}>
            <LinearGradient
              colors={stops(theme.heroGrad)}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={{ width: 32, height: 32, borderRadius: 8, alignItems: 'center', justifyContent: 'center' }}
            >
              <Icon name="bolt" size={20} color="#fff" />
            </LinearGradient>
            <Text display weight="900" size={18} tracking={0.04} color="#fff">
              CHALLEX
            </Text>
          </View>
          {!isLast ? (
            <Pressable onPress={onFinish} hitSlop={10}>
              <Text display uppercase weight="700" size={13} color="rgba(255,255,255,0.7)">
                Saltar
              </Text>
            </Pressable>
          ) : null}
        </View>
      </View>

      <View style={{ flex: 1, justifyContent: 'flex-end', paddingHorizontal: sp(20), paddingBottom: sp(28) }}>
        <View
          style={{
            width: 64,
            height: 64,
            borderRadius: 18,
            backgroundColor: slide.gradient[0],
            alignItems: 'center',
            justifyContent: 'center',
            marginBottom: sp(20),
            boxShadow: '0px 16px 40px rgba(255,90,31,0.5)',
          }}
        >
          <Icon name={slide.icon} size={30} color="#fff" strokeWidth={2.5} />
        </View>

        <Text display weight="900" size={38} color="#fff" style={{ lineHeight: 38, letterSpacing: -0.03 }}>
          {slide.title}
        </Text>
        <Text size={15} color="rgba(255,255,255,0.85)" style={{ marginTop: sp(12), maxWidth: 320, lineHeight: 22 }}>
          {slide.subtitle}
        </Text>

        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginTop: sp(28),
          }}
        >
          <View style={{ flexDirection: 'row', gap: 6 }}>
            {ONBOARDING_SLIDES.map((item, dotIndex) => (
              <View
                key={item.title}
                style={{
                  width: dotIndex === index ? 24 : 8,
                  height: 8,
                  borderRadius: 4,
                  backgroundColor: dotIndex === index ? '#fff' : 'rgba(255,255,255,0.35)',
                }}
              />
            ))}
          </View>

          <Pressable onPress={goNext} accessibilityRole="button" accessibilityLabel={isLast ? 'Empezar' : 'Siguiente'}>
            <LinearGradient
              colors={stops(slide.gradient)}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={{
                height: 56,
                paddingHorizontal: 28,
                borderRadius: RADIUS.button.lg,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 10,
                boxShadow: '0px 12px 30px rgba(255,90,31,0.5)',
              }}
            >
              <Text display uppercase weight="900" size={15} color="#fff">
                {isLast ? 'Empezar' : 'Siguiente'}
              </Text>
              <Icon name="chevron" size={18} color="#fff" strokeWidth={3} />
            </LinearGradient>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const StyleSheetAbsolute = {
  image: { position: 'absolute' as const, top: 0, left: 0, right: 0, bottom: 0 },
  overlay: { position: 'absolute' as const, top: 0, left: 0, right: 0, bottom: 0 },
  tint: { position: 'absolute' as const, top: 0, left: 0, right: 0, bottom: 0 },
};
