import { useCallback, useEffect, useState } from 'react';
import { router } from 'expo-router';
import { ActivityIndicator, Pressable, ScrollView, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useSp, useTheme, stops, RADIUS } from '@/theme';
import {
  Badge,
  Button,
  Card,
  CategoryTag,
  Icon,
  IconButton,
  StarsValue,
  Text,
  TopBar,
} from '@/components/ui';
import { challengeTopics } from '@/constants/challengeTopics';
import { apiBaseUrl } from '@/constants/apiBase';

/* ------------------------------------------------------------------ */
/* Data layer — the only real endpoint this screen may use.            */
/* ------------------------------------------------------------------ */


type Challenge = {
  id: string;
  title: string;
  description: string;
  category: string;
  rewardStars: number;
  endsAt: string;
  creatorName: string | null;
};

type ChallengeResponse = { items: Challenge[]; count: number };

const topics = challengeTopics.map((topic) => ({
  id: topic.id,
  shortLabel: topic.shortLabel,
  color: topic.color,
}));

function formatEndDate(value: string) {
  return new Intl.DateTimeFormat('es-AR', { day: 'numeric', month: 'short' }).format(new Date(value));
}

/* ------------------------------------------------------------------ */
/* Scope map — kept from the previous version of this screen.          */
/* Which scopes are real today, and which are only concepts.           */
/* ------------------------------------------------------------------ */

type Scope = {
  id: string;
  label: string;
  emoji: string;
  eyebrow: string;
  description: string;
  state: string;
  available: boolean;
};

const scopes: Scope[] = [
  {
    id: 'world',
    label: 'Global',
    emoji: '🌍',
    eyebrow: 'Cancha abierta',
    description: 'Retos para cualquiera. Descubrí desafíos públicos y jugalos con gente de cualquier lugar.',
    state: 'El catálogo de retos abiertos ya funciona.',
    available: true,
  },
  {
    id: 'open',
    label: 'Comunidades abiertas',
    emoji: '✨',
    eyebrow: 'Clubes y eventos',
    description: 'Clubes, fandoms, deportes y eventos locales pueden abrir una cancha para que cualquiera se sume.',
    state: 'La membresía de comunidades abiertas todavía no está activa.',
    available: false,
  },
  {
    id: 'closed',
    label: 'Grupos cerrados',
    emoji: '🔐',
    eyebrow: 'Solo con invitación',
    description: 'Amigos, familia o equipos de trabajo podrían jugar en una cancha visible solo para sus miembros.',
    state: 'Crear grupos, invitar y controlar el acceso sigue en diseño.',
    available: false,
  },
  {
    id: 'personal',
    label: 'Misiones personales',
    emoji: '🎯',
    eyebrow: 'Tu misión',
    description: 'Objetivos privados para vos: practicar algo, cumplir un hábito o una fecha, sin ranking público.',
    state: 'Las misiones privadas aún no se pueden crear.',
    available: false,
  },
];

/* ------------------------------------------------------------------ */
/* Tabs                                                                */
/* ------------------------------------------------------------------ */

type TabId = 'miembros' | 'retos' | 'temporada';

const TABS: { id: TabId; label: string }[] = [
  { id: 'miembros', label: 'Miembros' },
  { id: 'retos', label: 'Retos' },
  { id: 'temporada', label: 'Temporada' },
];

/* ------------------------------------------------------------------ */
/* Screen                                                              */
/* ------------------------------------------------------------------ */

export default function SquadScreen() {
  const theme = useTheme();
  const sp = useSp();

  const [tab, setTab] = useState<TabId>('miembros');
  const [challenges, setChallenges] = useState<Challenge[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);

  // Retos come from the same public endpoint the Arena uses — they are real
  // challenges, not squad challenges. The tab says so in its own header.
  const loadChallenges = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await fetch(`${apiBaseUrl}/api/challenges`, { signal });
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
  }, []);

  // Only the tab that shows challenges needs the request.
  useEffect(() => {
    if (tab !== 'retos' || challenges.length > 0 || error) return;
    const controller = new AbortController();
    // State changes happen only after the request settles; this rule cannot see through the async loader.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadChallenges(controller.signal);
    return () => controller.abort();
  }, [tab, challenges.length, error, loadChallenges]);

  const retryChallenges = useCallback(() => {
    setLoading(true);
    setError(false);
    void loadChallenges();
  }, [loadChallenges]);

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <TopBar title="Squad" onBack={() => router.back()} right={<Badge label="En diseño" color={theme.primary} />} />

      <ScrollView
        contentContainerStyle={{
          paddingBottom: 120,
          width: '100%',
          maxWidth: 760,
          alignSelf: 'center',
        }}
        showsVerticalScrollIndicator={false}
      >
        {/* Portada — spec 7.13. No banner image exists yet, so the cover is a
            themed gradient block and the card says it is a placeholder. */}
        <View style={{ paddingHorizontal: sp(16) }}>
          <Card padded={false} style={{ overflow: 'hidden' }}>
            <LinearGradient
              colors={stops(theme.heroGrad)}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={{ height: 160, alignItems: 'center', justifyContent: 'center', gap: sp(10) }}
            >
              <Icon name="users" size={38} color="rgba(255,255,255,0.85)" strokeWidth={2} />
              <Text display uppercase weight="800" size={11} tracking={0.06} color="rgba(255,255,255,0.9)">
                Portada de squad
              </Text>
              <Text size={12} color="rgba(255,255,255,0.75)" style={{ textAlign: 'center', paddingHorizontal: sp(24) }}>
                Cuando crees tu squad, acá va la imagen que elijan.
              </Text>
            </LinearGradient>

            <View style={{ padding: sp(16), gap: sp(14) }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: sp(8) }}>
                <Badge label="Squad" color={theme.pop} />
                <Text display weight="800" size={26} style={{ flex: 1 }}>
                  Todavía no tenés squad
                </Text>
              </View>

              <Text size={13} color={theme.textMuted} style={{ lineHeight: 19 }}>
                Un squad es el equipo con el que jugás en dupla o en grupo: miembros, retos
                compartidos y una temporada. Todavía no se pueden crear, así que no te
                mostramos un equipo inventado.
              </Text>

              {/* Stats row (spec 5.15) — dashes instead of invented numbers. */}
              <View
                style={{
                  flexDirection: 'row',
                  borderTopWidth: 1,
                  borderTopColor: theme.border,
                  paddingTop: sp(14),
                }}
              >
                {[
                  { label: 'Miembros', value: '—' },
                  { label: 'Ranking', value: '—' },
                  { label: 'Victorias', value: '—' },
                ].map((stat, index) => (
                  <View
                    key={stat.label}
                    style={{
                      flex: 1,
                      alignItems: 'center',
                      borderLeftWidth: index === 0 ? 0 : 1,
                      borderLeftColor: theme.border,
                    }}
                  >
                    <Text display weight="800" size={22}>
                      {stat.value}
                    </Text>
                    <Text display uppercase weight="700" size={10} tracking={0.06} color={theme.textMuted}>
                      {stat.label}
                    </Text>
                  </View>
                ))}
              </View>
            </View>
          </Card>
        </View>

        {/* Pestañas segmentadas — spec 5.16 */}
        <View style={{ paddingHorizontal: sp(16), marginTop: sp(16) }}>
          <View
            style={{
              flexDirection: 'row',
              padding: 3,
              borderRadius: 12,
              backgroundColor: theme.cardSoft,
              borderWidth: 1,
              borderColor: theme.border,
            }}
          >
            {TABS.map((item) => {
              const active = tab === item.id;
              return (
                <Pressable
                  key={item.id}
                  onPress={() => {
                    if (item.id === 'retos' && challenges.length === 0 && !error) setLoading(true);
                    setTab(item.id);
                  }}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: active }}
                  style={{
                    flex: 1,
                    height: 36,
                    borderRadius: 9,
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: active ? theme.card : 'transparent',
                    boxShadow: active ? '0px 2px 6px rgba(0,0,0,0.15)' : undefined,
                  }}
                >
                  <Text display uppercase weight="800" size={12} color={active ? theme.text : theme.textMuted}>
                    {item.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        <View style={{ paddingHorizontal: sp(16), marginTop: sp(16) }}>
          {tab === 'miembros' ? (
            <Card>
              <View style={{ alignItems: 'center', gap: sp(10), paddingVertical: sp(20) }}>
                <Text size={30}>👥</Text>
                <Text display weight="800" size={15} style={{ textAlign: 'center' }}>
                  Sin miembros todavía
                </Text>
                <Text size={13} color={theme.textMuted} style={{ textAlign: 'center', lineHeight: 19 }}>
                  Nadie puede unirse a un squad hasta que exista la lista de miembros.
                  Mientras tanto, jugá los retos abiertos de la Arena.
                </Text>
                <View style={{ marginTop: sp(4) }}>
                  <Button label="Ir a la Arena" icon="arena" onPress={() => router.push('/(tabs)/retos')} />
                </View>
              </View>
            </Card>
          ) : null}

          {tab === 'retos' ? (
            <View style={{ gap: sp(12) }}>
              <Text size={12} color={theme.textMuted}>
                Retos abiertos de la comunidad. Cuando tengas squad, estos retos serán los
                compartidos con tu equipo.
              </Text>

              {loading ? (
                <Card>
                  <View style={{ minHeight: 160, alignItems: 'center', justifyContent: 'center', gap: sp(10) }}>
                    <ActivityIndicator color={theme.primary} />
                    <Text size={13} color={theme.textMuted}>
                      Buscando retos abiertos…
                    </Text>
                  </View>
                </Card>
              ) : error ? (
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
              ) : challenges.length === 0 ? (
                <Card>
                  <View style={{ alignItems: 'center', gap: sp(10), paddingVertical: sp(20) }}>
                    <Text size={30}>🫡</Text>
                    <Text display weight="800" size={15} style={{ textAlign: 'center' }}>
                      Todavía no hay retos abiertos
                    </Text>
                    <Text size={13} color={theme.textMuted} style={{ textAlign: 'center', lineHeight: 19 }}>
                      Proponé un desafío y retá a alguien para poner en marcha la cancha.
                    </Text>
                    <View style={{ marginTop: sp(4) }}>
                      <Button label="Crear reto" icon="sword" onPress={() => router.push('/(tabs)/crear')} />
                    </View>
                  </View>
                </Card>
              ) : (
                challenges.map((challenge) => {
                  const category = topics.find((item) => item.id === challenge.category);
                  return (
                    <Pressable
                      key={challenge.id}
                      onPress={() => router.push({ pathname: '/challenge/[id]', params: { id: challenge.id } })}
                      accessibilityRole="button"
                      accessibilityLabel={`Ver reto ${challenge.title}, recompensa ${challenge.rewardStars} Stars`}
                      style={({ pressed }) => [pressed && { opacity: 0.85 }]}
                    >
                      <Card>
                        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                          <CategoryTag
                            label={category?.shortLabel ?? 'Reto'}
                            color={category?.color ?? theme.primary}
                          />
                          <View
                            style={{
                              flexDirection: 'row',
                              alignItems: 'center',
                              gap: 5,
                              height: 24,
                              paddingHorizontal: 9,
                              borderRadius: RADIUS.countdown,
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
                          {challenge.rewardStars > 0 ? (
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
                })
              )}
            </View>
          ) : null}

          {tab === 'temporada' ? (
            <Card>
              <View style={{ alignItems: 'center', gap: sp(10), paddingVertical: sp(20) }}>
                <View
                  style={{
                    width: 40,
                    height: 40,
                    borderRadius: 12,
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: theme.cardSoft,
                    borderWidth: 1,
                    borderColor: theme.border,
                  }}
                >
                  <Icon name="crown" size={20} color={theme.gold} />
                </View>
                <Text display weight="800" size={15} style={{ textAlign: 'center' }}>
                  Las temporadas no están definidas
                </Text>
                <Text size={13} color={theme.textMuted} style={{ textAlign: 'center', lineHeight: 19 }}>
                  No sabemos todavía cuánto dura una temporada, cómo se corta el ranking ni qué
                  premio hay. Cuando se defina, acá va el camino hasta la final.
                </Text>
                <Badge label="Sin definir" size="sm" />
              </View>
            </Card>
          ) : null}
        </View>

        {/* Mapa de alcances — el contenido honesto que ya vivía en esta pantalla. */}
        <View style={{ paddingHorizontal: sp(16), marginTop: sp(24) }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: sp(8), marginBottom: sp(10) }}>
            <Text display uppercase weight="700" size={20} style={{ flex: 1 }}>
              ¿Con quién querés jugar?
            </Text>
          </View>
          <Text size={13} color={theme.textMuted} style={{ lineHeight: 19, marginBottom: sp(12) }}>
            Los retos pueden vivir a escala global, en grupo o solo para vos. Esto es lo que
            existe hoy y lo que todavía es un concepto.
          </Text>

          <View style={{ gap: sp(10) }}>
            {scopes.map((scope) => {
              const tint = scope.available ? theme.success : theme.textDim;
              return (
                <Card key={scope.id}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: sp(10) }}>
                    <View
                      style={{
                        width: 42,
                        height: 42,
                        borderRadius: 14,
                        alignItems: 'center',
                        justifyContent: 'center',
                        backgroundColor: scope.available ? `${theme.success}18` : theme.cardSoft,
                        borderWidth: 1,
                        borderColor: scope.available ? `${theme.success}44` : theme.border,
                      }}
                    >
                      <Text size={21}>{scope.emoji}</Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text display uppercase weight="800" size={10} tracking={0.06} color={tint}>
                        {scope.eyebrow}
                      </Text>
                      <Text display weight="800" size={17} style={{ marginTop: 2 }}>
                        {scope.label}
                      </Text>
                    </View>
                    <Badge
                      label={scope.available ? 'Disponible' : 'Concepto'}
                      size="sm"
                      color={scope.available ? theme.success : undefined}
                    />
                  </View>

                  <Text size={13} color={theme.textMuted} style={{ marginTop: sp(12), lineHeight: 19 }}>
                    {scope.description}
                  </Text>

                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: sp(8),
                      marginTop: sp(12),
                      paddingTop: sp(12),
                      borderTopWidth: 1,
                      borderTopColor: theme.border,
                    }}
                  >
                    <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: tint }} />
                    <Text size={12} color={theme.textMuted} style={{ flex: 1, lineHeight: 17 }}>
                      {scope.state}
                    </Text>
                    {scope.available ? (
                      <IconButton name="chevron" onPress={() => router.push('/(tabs)/retos')} size={34} />
                    ) : null}
                  </View>
                </Card>
              );
            })}
          </View>

          <View
            style={{
              flexDirection: 'row',
              alignItems: 'flex-start',
              gap: sp(10),
              marginTop: sp(12),
              padding: sp(13),
              borderRadius: 14,
              borderWidth: 1,
              borderColor: theme.border,
              backgroundColor: theme.cardSoft,
            }}
          >
            <Icon name="shield" size={16} color={theme.success} />
            <View style={{ flex: 1 }}>
              <Text display weight="800" size={11}>
                Cada cancha, sus reglas
              </Text>
              <Text size={11} color={theme.textMuted} style={{ marginTop: 4, lineHeight: 16 }}>
                Abierta: cualquiera puede descubrirla. Cerrada: hace falta invitación. Personal:
                solo vos. Hoy, solo los retos abiertos están conectados.
              </Text>
            </View>
          </View>
        </View>
      </ScrollView>
    </View>
  );
}
