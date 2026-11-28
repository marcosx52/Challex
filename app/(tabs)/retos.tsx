import { useCallback, useEffect, useRef, useState } from 'react';
import { router, useLocalSearchParams } from 'expo-router';
import { ActivityIndicator, Pressable, ScrollView, View } from 'react-native';
import { challengeTopics } from '@/constants/challengeTopics';
import { useSp, useTheme } from '@/theme';
import {
  Button,
  Card,
  CategoryTag,
  Icon,
  IconButton,
  StarsValue,
  Text,
  TopBar,
} from '@/components/ui';
import { apiBaseUrl } from '@/constants/apiBase';


type ArenaCategory = { id: string; shortLabel: string; emoji: string; color: string };

const categories: ArenaCategory[] = [
  { id: 'all', shortLabel: 'Todos', emoji: '🔥', color: '#FF5A1F' },
  ...challengeTopics.map((topic) => ({
    id: topic.id,
    shortLabel: topic.shortLabel,
    emoji: topic.emoji,
    color: topic.color,
  })),
];

type Challenge = {
  id: string;
  title: string;
  description: string;
  category: string;
  rewardStars: number;
  /** What each side has in escrow. This is the number a challenger is picking on. */
  stakeStars: number;
  endsAt: string;
  creatorName: string | null;
};

type ChallengeResponse = { items: Challenge[]; count: number };

function formatEndDate(value: string) {
  return new Intl.DateTimeFormat('es-AR', { day: 'numeric', month: 'short' }).format(new Date(value));
}

export default function ArenaScreen() {
  const theme = useTheme();
  const sp = useSp();
  const routeParams = useLocalSearchParams<{ category?: string | string[] }>();
  const requestedCategory = Array.isArray(routeParams.category) ? routeParams.category[0] : routeParams.category;
  const selectedCategory = categories.find((item) => item.id === requestedCategory)?.id ?? 'all';
  const filterScrollRef = useRef<ScrollView>(null);

  const [challenges, setChallenges] = useState<Challenge[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const loadChallenges = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const query = selectedCategory === 'all' ? '' : `?category=${selectedCategory}`;
        const response = await fetch(`${apiBaseUrl}/api/challenges${query}`, { signal });
        if (!response.ok) throw new Error('Challenges unavailable');
        setChallenges((await response.json() as ChallengeResponse).items);
        setError(false);
      } catch {
        if (!signal?.aborted) {
          setChallenges([]);
          setError(true);
        }
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [selectedCategory],
  );

  const retryChallenges = useCallback(() => {
    setLoading(true);
    setError(false);
    void loadChallenges();
  }, [loadChallenges]);

  useEffect(() => {
    const controller = new AbortController();
    // State changes happen only after the request settles; this rule cannot see through the async loader.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadChallenges(controller.signal);
    return () => controller.abort();
  }, [loadChallenges]);

  const selectedMeta = categories.find((item) => item.id === selectedCategory);

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <TopBar
        title="Arena"
        right={
          <>
            <IconButton name="search" onPress={() => undefined} />
            <IconButton name="filter" onPress={() => undefined} />
          </>
        }
      />

      <ScrollView
        contentContainerStyle={{
          paddingBottom: 120,
          width: '100%',
          maxWidth: 760,
          alignSelf: 'center',
        }}
        showsVerticalScrollIndicator={false}
      >
        {/* Category rail — spec 7.2.2 */}
        <ScrollView
          ref={filterScrollRef}
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: sp(10), paddingHorizontal: sp(16), paddingBottom: sp(16) }}
        >
          {categories.map((category) => {
            const selected = selectedCategory === category.id;
            return (
              <Pressable
                key={category.id}
                onPress={() => {
                  setLoading(true);
                  router.setParams({ category: category.id === 'all' ? '' : category.id });
                }}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                onLayout={(event) => {
                  if (selected) {
                    filterScrollRef.current?.scrollTo({
                      x: Math.max(0, event.nativeEvent.layout.x - 110),
                      animated: false,
                    });
                  }
                }}
                style={{
                  minWidth: 72,
                  paddingVertical: 10,
                  paddingHorizontal: 14,
                  borderRadius: 14,
                  borderWidth: 1,
                  alignItems: 'center',
                  gap: 8,
                  borderColor: selected ? category.color : theme.border,
                  backgroundColor: selected ? `${category.color}22` : theme.card,
                }}
              >
                <View
                  style={{
                    width: 36,
                    height: 36,
                    borderRadius: 10,
                    backgroundColor: category.color,
                    alignItems: 'center',
                    justifyContent: 'center',
                    boxShadow: `0px 4px 12px ${category.color}55`,
                  }}
                >
                  <Text size={18}>{category.emoji}</Text>
                </View>
                <Text display uppercase weight="800" size={10} color={selected ? category.color : theme.textMuted}>
                  {category.shortLabel}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>

        {!loading && !error ? (
          <View style={{ paddingHorizontal: sp(16), marginBottom: sp(12) }}>
            <Text display uppercase weight="700" size={12} color={theme.textMuted} tracking={0.04}>
              {challenges.length} {challenges.length === 1 ? 'reto' : 'retos'} · {selectedMeta?.shortLabel ?? 'Todos'}
            </Text>
          </View>
        ) : null}

        {loading ? (
          <View style={{ paddingHorizontal: sp(16) }}>
            <Card>
              <View style={{ minHeight: 160, alignItems: 'center', justifyContent: 'center', gap: 10 }}>
                <ActivityIndicator color={theme.primary} />
                <Text size={13} color={theme.textMuted}>
                  Buscando retos abiertos…
                </Text>
              </View>
            </Card>
          </View>
        ) : error ? (
          <View style={{ paddingHorizontal: sp(16) }}>
            <Card>
              <View style={{ alignItems: 'center', gap: sp(10), paddingVertical: sp(16) }}>
                <Icon name="search" size={32} color={theme.textDim} />
                <Text display weight="800" size={15}>
                  No pudimos cargar los retos
                </Text>
                <Text size={13} color={theme.textMuted} style={{ textAlign: 'center' }}>
                  Revisá tu conexión e intentá de nuevo.
                </Text>
                <Button label="Reintentar" onPress={retryChallenges} />
              </View>
            </Card>
          </View>
        ) : challenges.length === 0 ? (
          <View style={{ paddingHorizontal: sp(16) }}>
            <Card>
              <View style={{ alignItems: 'center', gap: sp(10), paddingVertical: sp(20) }}>
                <Text size={30}>{selectedMeta?.emoji ?? '🫡'}</Text>
                <Text display weight="800" size={15} style={{ textAlign: 'center' }}>
                  {selectedCategory === 'all'
                    ? 'Todavía no hay retos abiertos'
                    : `Estrená ${selectedMeta?.shortLabel}`}
                </Text>
                <Text size={13} color={theme.textMuted} style={{ textAlign: 'center', lineHeight: 19 }}>
                  {selectedCategory === 'all'
                    ? 'Proponé un desafío y retá a alguien para poner en marcha la cancha.'
                    : 'Esta cancha todavía no tiene un reto abierto. Proponé el primero.'}
                </Text>
                <View style={{ marginTop: sp(4) }}>
                  <Button label="Crear reto" icon="sword" onPress={() => router.push('/(tabs)/crear')} />
                </View>
              </View>
            </Card>
          </View>
        ) : (
          <View style={{ paddingHorizontal: sp(16), gap: sp(12) }}>
            {challenges.map((challenge) => {
              const category = categories.find((item) => item.id === challenge.category) ?? categories[0];
              return (
                <Pressable
                  key={challenge.id}
                  onPress={() => router.push({ pathname: '/challenge/[id]', params: { id: challenge.id } })}
                  accessibilityRole="button"
                  accessibilityLabel={`Ver reto ${challenge.title}, ${challenge.stakeStars > 0 ? `apuesta ${challenge.stakeStars} Stars` : 'sin apuesta'}`}
                  style={({ pressed }) => [pressed && { opacity: 0.85 }]}
                >
                  <Card>
                    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                      <CategoryTag label={category.shortLabel} color={category.color} />
                      <View
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 5,
                          height: 24,
                          paddingHorizontal: 9,
                          borderRadius: 8,
                          backgroundColor: theme.mode === 'dark' ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)',
                        }}
                      >
                        <Icon name="clock" size={11} color={theme.textMuted} />
                        <Text mono weight="700" size={11} color={theme.textMuted}>
                          {formatEndDate(challenge.endsAt)}
                        </Text>
                      </View>
                    </View>

                    <Text display weight="800" size={16} style={{ marginTop: sp(14), lineHeight: 19 }}>
                      {challenge.title}
                    </Text>
                    <Text size={13} color={theme.textMuted} style={{ marginTop: 6, lineHeight: 19 }}>
                      {challenge.description}
                    </Text>

                    <View
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        marginTop: sp(16),
                        paddingTop: sp(12),
                        borderTopWidth: 1,
                        borderTopColor: theme.border,
                      }}
                    >
                      {/* The stake, not the reward: this is the number somebody is
                          deciding whether to risk. Reading `rewardStars` here
                          showed "Sin apuesta" on every duel that had one. */}
                      {challenge.stakeStars > 0 ? (
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                          <StarsValue value={challenge.stakeStars} size={16} />
                          <Text size={11} color={theme.textDim}>por lado</Text>
                        </View>
                      ) : challenge.rewardStars > 0 ? (
                        <StarsValue value={challenge.rewardStars} size={16} />
                      ) : (
                        <Text display uppercase weight="800" size={12} color={theme.textMuted}>
                          Sin apuesta
                        </Text>
                      )}
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                        <Text size={11} color={theme.textDim}>
                          {challenge.creatorName || 'Challex'}
                        </Text>
                        <Icon name="chevron" size={16} color={theme.textDim} />
                      </View>
                    </View>
                  </Card>
                </Pressable>
              );
            })}
          </View>
        )}
      </ScrollView>
    </View>
  );
}

