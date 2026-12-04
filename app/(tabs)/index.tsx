import { ActivityIndicator, Pressable, ScrollView, View } from 'react-native';
import { router } from 'expo-router';
import { MVP_SHOW } from '@/constants/mvpCuts';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from '@/auth/AuthContext';
import { useWallet } from '@/auth/useWallet';
import { useMyGroups } from '@/auth/useGroups';
import { useProgression } from '@/auth/useProgression';
import { useTiebreaks } from '@/auth/useTiebreaks';
import { challengeTopics } from '@/constants/challengeTopics';
import { CATEGORY_BY_KEY } from '@/constants/challengeCategories';
import { useSp, useTheme, stops, TYPE } from '@/theme';
import { LinearGradient } from 'expo-linear-gradient';
import {
  AvatarFrame,
  Badge,
  Button,
  Card,
  CategoryTag,
  Icon,
  IconButton,
  SectionHeader,
  StarsValue,
  Text,
  TopBar,
} from '@/components/ui';
import { rankFrameForLevel } from '@/components/ui/AvatarFrame';
import { apiBaseUrl } from '@/constants/apiBase';

type WeeklyChallenge = {
  id: string;
  title: string;
  description: string;
  category: string;
  visibility: string;
  rewardStars: number;
  stakeStars: number;
  endsAt: string;
};

type OpenChallenge = {
  id: string;
  title: string;
  category: string;
  stakeStars: number;
  creatorName?: string | null;
};


/** Old topic ids still live in the database; the new catalog is not applied yet. */
const topicById = Object.fromEntries(challengeTopics.map((topic) => [topic.id, topic]));

function categoryOf(key: string) {
  const fresh = CATEGORY_BY_KEY[key];
  if (fresh) return { label: fresh.name.toUpperCase(), color: fresh.color };
  const legacy = topicById[key];
  return { label: (legacy?.shortLabel ?? 'Reto').toUpperCase(), color: legacy?.color ?? '#FF5A1F' };
}

function formatTimeLeft(endsAt: string, now: number) {
  const ms = new Date(endsAt).getTime() - now;
  if (!Number.isFinite(ms) || ms <= 0) return 'Finalizado';
  const totalMinutes = Math.ceil(ms / 60_000);
  const days = Math.floor(totalMinutes / 1_440);
  if (days >= 1) return `${days}d`;
  const hours = Math.floor(totalMinutes / 60);
  if (hours >= 1) return `${hours}h`;
  return `${totalMinutes}m`;
}

export default function HomeScreen() {
  const theme = useTheme();
  const sp = useSp();
  const { user } = useAuth();
  const { progression } = useProgression();
  // Only the count, so Home can offer the screen without paying for the list.
  const { data: tiebreaks } = useTiebreaks();
  const { wallet, loading: walletLoading } = useWallet();
  const { groups } = useMyGroups();

  const [challenge, setChallenge] = useState<WeeklyChallenge | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  // The challenges that can actually be picked up right now.
  //
  // Home used to show only the weekly challenge and nothing else, which meant
  // the first screen of the app looked empty while the Arena was full — a real
  // person read "no hay retos" and was right, from where they were standing.
  const [openChallenges, setOpenChallenges] = useState<OpenChallenge[]>([]);
  const [openLoading, setOpenLoading] = useState(true);

  const loadOpenChallenges = useCallback(async () => {
    try {
      const response = await fetch(`${apiBaseUrl}/api/challenges?status=open`);
      if (!response.ok) throw new Error('unavailable');
      const body = (await response.json()) as { items?: OpenChallenge[] };
      setOpenChallenges(body.items ?? []);
    } catch {
      // A failed list must not take the screen down; it just shows nothing.
      setOpenChallenges([]);
    } finally {
      setOpenLoading(false);
    }
  }, []);

  useEffect(() => {
    // Same as the weekly challenge loader below: the state changes only after the
    // fetch promise settles, and this rule cannot see through that.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadOpenChallenges();
  }, [loadOpenChallenges]);

  const loadChallenge = useCallback(async () => {
    try {
      const response = await fetch(`${apiBaseUrl}/api/challenges/weekly`);
      // 404 is an honest answer, not a failure: no weekly challenge is seeded.
      if (response.status === 404) {
        setChallenge(null);
        setFailed(false);
        return;
      }
      if (!response.ok) throw new Error('unavailable');
      setChallenge((await response.json()) as WeeklyChallenge);
      setFailed(false);
    } catch {
      setChallenge(null);
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // The weekly global challenge is an MVP cut: no request while it is hidden.
    if (!MVP_SHOW.weeklyChallenge) return;
    // The loader updates state only after the fetch promise settles; this rule cannot see through it.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadChallenge();
  }, [loadChallenge]);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);

  const featured = useMemo(
    () => (challenge ? categoryOf(challenge.category) : null),
    [challenge],
  );

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <TopBar
        title=""
        right={
          <>
            <IconButton name="search" onPress={() => router.push('/(tabs)/retos')} />
            <IconButton name="bell" onPress={() => router.push('/(tabs)/perfil')} notification />
          </>
        }
      />

      <ScrollView
        contentContainerStyle={{
          paddingHorizontal: sp(16),
          paddingBottom: 120,
          width: '100%',
          maxWidth: 760,
          alignSelf: 'center',
        }}
        showsVerticalScrollIndicator={false}
      >
        {/* Brand — spec 3.4 */}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9, marginBottom: sp(20) }}>
          <LinearGradient
            colors={stops(theme.heroGrad)}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={{ width: 32, height: 32, borderRadius: 8, alignItems: 'center', justifyContent: 'center' }}
          >
            <Icon name="bolt" size={20} color="#fff" />
          </LinearGradient>
          <Text display weight="900" size={18} tracking={0.04}>
            CHALLEX
          </Text>
        </View>

        {/* Identity hero — stars come from the ledger, never from a mock */}
        <Card variant="hot" padded={false} style={{ overflow: 'hidden' }}>
          <View
            style={{
              position: 'absolute',
              width: 220,
              height: 220,
              borderRadius: 110,
              top: -40,
              right: -40,
              opacity: 0.25,
            }}
          >
            <LinearGradient
              colors={stops(theme.heroGrad)}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={{ flex: 1, borderRadius: 110 }}
            />
          </View>

          {/* Signed out, this row says "Entrá a retar · Creá tu cuenta y arrancá", so it
              has to take you there: it read as a button and did nothing. */}
          <Pressable
            disabled={Boolean(user)}
            onPress={() => router.push('/(tabs)/perfil')}
            accessibilityRole={user ? undefined : 'button'}
            accessibilityLabel={user ? undefined : 'Entrá a retar: creá tu cuenta'}
            style={{ padding: sp(18), flexDirection: 'row', alignItems: 'center', gap: sp(12) }}
          >
            <AvatarFrame
              name={user?.displayName ?? 'Invitado'}
              size={72}
              frame={rankFrameForLevel(progression?.level)}
              level={progression?.level}
              online={Boolean(user)}
            />
            <View style={{ flex: 1, gap: 6 }}>
              <Text display weight="800" size={TYPE.homeName.fontSize} numberOfLines={1}>
                {user?.displayName ?? 'Entrá a retar'}
              </Text>
              <Text size={12} color={theme.textMuted}>
                {user ? 'Listo para el próximo duelo' : 'Creá tu cuenta y arrancá'}
              </Text>
            </View>
          </Pressable>

          <View style={{ paddingHorizontal: sp(18), paddingBottom: sp(18), marginTop: sp(16) }}>
            <View style={{ flexDirection: 'row', gap: sp(10) }}>
              <Pressable
                onPress={() => router.push('/(tabs)/perfil')}
                style={{
                  flex: 1,
                  borderRadius: 14,
                  backgroundColor: 'rgba(255, 201, 61, 0.1)',
                  borderWidth: 1,
                  borderColor: 'rgba(255, 201, 61, 0.3)',
                  padding: sp(12),
                  gap: 8,
                }}
              >
                <Text display uppercase weight="700" size={10} color={theme.gold} tracking={0.06}>
                  Tus Stars
                </Text>
                {wallet ? (
                  <StarsValue value={wallet.availableStars} size={20} glow />
                ) : (
                  <Text display weight="800" size={20} color={theme.textDim}>
                    {walletLoading ? '…' : '—'}
                  </Text>
                )}
              </Pressable>

              <Pressable
                onPress={() => router.push('/(tabs)/squads')}
                style={{
                  flex: 1,
                  borderRadius: 14,
                  backgroundColor: theme.cardSoft,
                  borderWidth: 1,
                  borderColor: theme.border,
                  padding: sp(12),
                  gap: 8,
                }}
              >
                <Text display uppercase weight="700" size={10} color={theme.textMuted} tracking={0.06}>
                  Grupos
                </Text>
                {/* Public spaces are an MVP cut: this tile speaks of the private groups now. */}
                <Text display weight="800" size={20} color={theme.text}>
                  {groups.length > 0 ? groups.length : 'Armá uno'}
                </Text>
              </Pressable>
            </View>
          </View>
        </Card>

        {/* Quick actions — one dominant action per screen (spec 10.1) */}
        <View style={{ flexDirection: 'row', gap: sp(10), marginTop: sp(20) }}>
          <View style={{ flex: 1 }}>
            <Button label="Retar" icon="sword" full onPress={() => router.push('/(tabs)/crear')} />
          </View>
          <View style={{ flex: 1 }}>
            <Button label="Retos abiertos" variant="secondary" icon="bolt" full onPress={() => router.push('/(tabs)/retos')} />
          </View>
        </View>

        {/* Desempates — only when there is something to settle. A community
            vote can decide real Stars, so this never shows an empty state or a
            made-up count: it appears because the server says a duel is open. */}
        {tiebreaks && tiebreaks.items.length > 0 ? (
          <Pressable
            onPress={() => router.push('/desempates')}
            accessibilityRole="button"
            accessibilityLabel={`Desempates: ${tiebreaks.items.length} duelo${tiebreaks.items.length === 1 ? '' : 's'} esperando a la comunidad`}
          >
            <Card variant="hot" style={{ marginTop: sp(20), gap: sp(10) }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Icon name="users" size={16} color={theme.gold} />
                <Text display uppercase weight="800" size={12} color={theme.gold}>
                  Desempates
                </Text>
              </View>
              <Text size={14} style={{ lineHeight: 21 }}>
                {tiebreaks.items.length === 1
                  ? 'Un duelo quedó empatado y la comunidad puede destrabarlo.'
                  : `${tiebreaks.items.length} duelos quedaron empatados y la comunidad puede destrabarlos.`}
              </Text>
              <Text size={12} color={theme.textMuted} style={{ lineHeight: 18 }}>
                Tu voto cuenta: hace falta que un lado tenga el 60 % de los votos de la comunidad.
              </Text>
              <Button label="Ver desempates" variant="gold" size="sm" icon="chevron" onPress={() => router.push('/desempates')} />
            </Card>
          </Pressable>
        ) : null}

        {/* Your groups come first: Challex is played with people you know. */}
        {user ? (
          <View style={{ marginTop: sp(20) }}>
            <SectionHeader
              title="Tus grupos"
              subtitle={groups.length > 0 ? 'Donde se juegan tus retos' : 'Armá uno y pasá el link'}
              right={<Text size={12} color={theme.primary} weight="700" onPress={() => router.push('/(tabs)/squads')}>Ver →</Text>}
            />
            {groups.length === 0 ? (
              <Card variant="hot" style={{ gap: sp(8) }}>
                <Text size={13} color={theme.textMuted} style={{ lineHeight: 19 }}>
                  Los retos rinden con amigos. Creá tu grupo y mandá el link por WhatsApp.
                </Text>
                <Button label="Armar mi grupo" size="sm" icon="users" onPress={() => router.push('/(tabs)/squads')} />
              </Card>
            ) : (
              <View style={{ gap: sp(8) }}>
                {groups.slice(0, 3).map((group) => (
                  <Pressable key={group.id} onPress={() => router.push(`/grupo/${group.id}`)} accessibilityRole="button">
                    <Card style={{ flexDirection: 'row', alignItems: 'center', gap: sp(10) }}>
                      <Icon name="users" size={18} color={theme.primary} />
                      <Text weight="800" size={14} style={{ flex: 1 }} numberOfLines={1}>{group.name}</Text>
                      <Text size={12} color={theme.textMuted}>
                        {group.activeChallenges > 0 ? `${group.activeChallenges} en juego` : `${group.memberCount} personas`}
                      </Text>
                    </Card>
                  </Pressable>
                ))}
              </View>
            )}
          </View>
        ) : null}

        {/* What there is to play right now. This sits high on purpose: it is the
            content of the product, and it used to be one tab away. */}
        <View style={{ marginTop: sp(20) }}>
          <SectionHeader
            title="Retos abiertos"
            subtitle={openChallenges.length > 0
              ? `${openChallenges.length} para agarrar ahora`
              : 'Nada abierto ahora mismo'}
            right={openChallenges.length > 0 ? (
              <Text size={12} color={theme.primary} weight="700"
                onPress={() => router.push('/(tabs)/retos')}>
                Ver todos →
              </Text>
            ) : undefined}
          />

          {openLoading ? (
            <Card>
              <View style={{ minHeight: 90, alignItems: 'center', justifyContent: 'center', gap: 10 }}>
                <ActivityIndicator color={theme.primary} />
                <Text size={13} color={theme.textMuted}>Buscando retos...</Text>
              </View>
            </Card>
          ) : openChallenges.length === 0 ? (
            <Card>
              <View style={{ gap: 8 }}>
                <Text display weight="800" size={14}>No hay retos abiertos</Text>
                <Text size={13} color={theme.textMuted} style={{ lineHeight: 19 }}>
                  Cuando alguien publique un reto aparece acá. También podés ser vos: creá el primero.
                </Text>
                <Button label="Crear un reto" variant="primary" size="sm" onPress={() => router.push('/crear')} />
              </View>
            </Card>
          ) : (
            <View style={{ gap: sp(10) }}>
              {openChallenges.slice(0, 3).map((open) => (
                <Pressable
                  key={open.id}
                  onPress={() => router.push(`/challenge/${open.id}`)}
                  accessibilityRole="button"
                  accessibilityLabel={`Ver reto ${open.title}`}
                >
                  <Card style={{ gap: sp(10) }}>
                    <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: sp(10) }}>
                      <CategoryTag label={categoryOf(open.category).label} color={categoryOf(open.category).color} />
                      <Text display weight="800" size={15} numberOfLines={2} style={{ flex: 1 }}>
                        {open.title}
                      </Text>
                    </View>
                    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                      <Text display uppercase weight="700" size={11} color={theme.textDim}>
                        Por la gloria
                      </Text>
                      <Text size={11} color={theme.textDim} numberOfLines={1}>
                        {open.creatorName || 'CHALLEX'}
                      </Text>
                    </View>
                  </Card>
                </Pressable>
              ))}
            </View>
          )}
        </View>

        {/* Featured challenge: the weekly global reto, hidden in the MVP (constants/mvpCuts.ts). */}
        {MVP_SHOW.weeklyChallenge && (
          <View style={{ marginTop: sp(20) }}>
            <SectionHeader title="Reto del día" subtitle="Recomendación de Challex" />
            {loading ? (
              <Card>
                <View style={{ minHeight: 120, alignItems: 'center', justifyContent: 'center', gap: 10 }}>
                  <ActivityIndicator color={theme.primary} />
                  <Text size={13} color={theme.textMuted}>
                    Cargando reto…
                  </Text>
                </View>
              </Card>
            ) : failed ? (
              <Card>
                <Text size={13} color={theme.textMuted}>
                  No pudimos cargar el reto semanal.
                </Text>
                <Button label="Reintentar" size="sm" variant="ghost" onPress={loadChallenge} style={{ marginTop: 12, alignSelf: 'flex-start' }} />
              </Card>
            ) : challenge && featured ? (
              <Pressable onPress={() => router.push({ pathname: '/challenge/[id]', params: { id: challenge.id } })}>
                <Card variant="hot" padded={false} style={{ overflow: 'hidden' }}>
                  <LinearGradient
                    colors={[featured.color + '44', 'transparent']}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 0 }}
                    style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 }}
                  />
                  <View style={{ padding: sp(18), minHeight: 220, justifyContent: 'flex-end' }}>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: sp(12) }}>
                      <CategoryTag label={featured.label} color={featured.color} />
                      <Badge label={`${formatTimeLeft(challenge.endsAt, now)}`} icon="clock" />
                    </View>
                    <Text display weight="900" size={22} style={{ lineHeight: 23 }}>
                      {challenge.title}
                    </Text>
                    <Text size={13} color={theme.textMuted} style={{ marginTop: 8, lineHeight: 19 }}>
                      {challenge.description}
                    </Text>
                    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: sp(16) }}>
                      <Text display uppercase weight="700" size={10} color={theme.textMuted} tracking={0.06}>
                        Completarlo suma
                      </Text>
                      <StarsValue value={challenge.rewardStars} size={16} />
                    </View>
                  </View>
                </Card>
              </Pressable>
            ) : (
              <Card>
                <Text size={13} color={theme.textMuted}>
                  Todavía no hay un reto semanal activo.
                </Text>
              </Card>
            )}
          </View>
        )}

        {/* Categories — the shipped catalog is still the 8 topics in the database */}
        <View style={{ marginTop: sp(20) }}>
          <SectionHeader
            title="Elegí tu cancha"
            right={
              <Pressable onPress={() => router.push('/(tabs)/retos')} hitSlop={8}>
                <Text display uppercase weight="700" size={12} tracking={0.04} color={theme.primary}>
                  Ver todos →
                </Text>
              </Pressable>
            }
          />
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: sp(10), paddingRight: sp(16) }}
          >
            {challengeTopics.map((topic) => {
              const info = categoryOf(topic.id);
              return (
                <Pressable
                  key={topic.id}
                  onPress={() => router.push({ pathname: '/(tabs)/retos', params: { category: topic.id } })}
                  style={{
                    minWidth: 72,
                    paddingVertical: 10,
                    paddingHorizontal: 14,
                    borderRadius: 14,
                    borderWidth: 1,
                    borderColor: theme.border,
                    backgroundColor: theme.card,
                    alignItems: 'center',
                    gap: 8,
                  }}
                >
                  <View
                    style={{
                      width: 36,
                      height: 36,
                      borderRadius: 10,
                      backgroundColor: topic.color,
                      alignItems: 'center',
                      justifyContent: 'center',
                      boxShadow: `0px 4px 12px ${topic.color}55`,
                    }}
                  >
                    <Text size={18}>{topic.emoji}</Text>
                  </View>
                  <Text display uppercase weight="800" size={10} color={info.color}>
                    {topic.shortLabel}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>

        <View style={{ marginTop: sp(24) }}>
          <Card>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: sp(12) }}>
              <View
                style={{
                  width: 44,
                  height: 44,
                  borderRadius: 14,
                  backgroundColor: theme.cardSoft,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Icon name="users" size={22} color={theme.primary} />
              </View>
              <View style={{ flex: 1 }}>
                <Text display weight="800" size={13}>
                  Tus grupos son privados
                </Text>
                <Text size={12} color={theme.textMuted} style={{ marginTop: 3 }}>
                  De 4 a 12 amigos. Entran solo con tu link.
                </Text>
              </View>
              <Pressable onPress={() => router.push('/(tabs)/squads')} hitSlop={10}>
                <Icon name="chevron" size={20} color={theme.textDim} />
              </Pressable>
            </View>
          </Card>
        </View>

      </ScrollView>
    </View>
  );
}
