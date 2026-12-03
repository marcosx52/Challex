import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, View } from 'react-native';
import { Redirect, router, useFocusEffect } from 'expo-router';
import { MVP_SHOW } from '@/constants/mvpCuts';
import { LinearGradient } from 'expo-linear-gradient';
import { useProgression, useLeaderboard } from '@/auth/useProgression';
import { useAuth } from '@/auth/AuthContext';
import { useSp, useTheme } from '@/theme';
import {
  AvatarFrame,
  Badge,
  Button,
  Card,
  Eyebrow,
  Icon,
  IconButton,
  ProgressBar,
  SectionHeader,
  Text,
  TopBar,
} from '@/components/ui';

type Scope = 'global' | 'weekly' | 'amigos';

const SCOPES: { key: Scope; label: string }[] = [
  { key: 'global', label: 'Global' },
  { key: 'weekly', label: 'Semana' },
  { key: 'amigos', label: 'Amigos' },
];

/**
 * Pedestal per place, indexed by `position - 1`: first place is gold and the
 * tallest, second silver, third bronze. Spec 3.3.
 */
const PODIUM = [
  { height: 96, from: '#FFE066', to: '#E89800', label: 'gold' },
  { height: 70, from: '#E0E5EE', to: '#8A95A5', label: 'silver' },
  { height: 52, from: '#E8A86A', to: '#B26B2A', label: 'bronze' },
];

/** The podium reads second, first, third from left to right. */
const PODIUM_ORDER = [1, 0, 2];

/** MVP cut: hidden, not deleted. A direct link lands on Home instead (constants/mvpCuts.ts). */
export default function RankingScreenRoute() {
  if (!MVP_SHOW.globalRanking) return <Redirect href="/" />;
  return <RankingScreen />;
}

function RankingScreen() {
  const theme = useTheme();
  const sp = useSp();
  const { user } = useAuth();
  const [scope, setScope] = useState<Scope>('global');

  const { progression, loading: loadingMe, error: meError, refresh: refreshMe } = useProgression();
  const { board, loading: loadingBoard, error: boardError, refresh: refreshBoard } = useLeaderboard(scope);

  useFocusEffect(
    useCallback(() => {
      void refreshMe();
      void refreshBoard();
    }, [refreshBoard, refreshMe]),
  );

  const myLevel = progression?.level ?? 1;
  const entries = board?.entries ?? [];
  const podium = entries.slice(0, 3);
  // The podium only exists once there are three players to stand on it. With one
  // or two the list has to carry them instead, otherwise the board renders
  // nothing at all — which is exactly the state a brand new ranking is in.
  const rest = podium.length === 3 ? entries.slice(3) : entries;

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <TopBar
        title="Ranking"
        right={
          <IconButton
            name="filter"
            onPress={() => {
              void refreshMe();
              void refreshBoard();
            }}
          />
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
        {/* Scope selector — spec 7.10. Only scopes the server offers are shown. */}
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
          {SCOPES.filter((option) => (board?.availableScopes ?? SCOPES.map((s) => s.key)).includes(option.key)).map(
            (option) => {
              const active = scope === option.key;
              return (
                <Pressable
                  key={option.key}
                  onPress={() => setScope(option.key)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  style={{
                    flex: 1,
                    height: 36,
                    borderRadius: 9,
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: active ? theme.card : 'transparent',
                  }}
                >
                  <Text display uppercase weight="800" size={12} color={active ? theme.text : theme.textMuted}>
                    {option.label}
                  </Text>
                </Pressable>
              );
            },
          )}
        </View>

        {loadingBoard || loadingMe ? (
          <Card style={{ marginTop: sp(20) }}>
            <View style={{ minHeight: 140, alignItems: 'center', justifyContent: 'center', gap: 10 }}>
              <ActivityIndicator color={theme.primary} />
              <Text size={13} color={theme.textMuted}>
                Cargando ranking…
              </Text>
            </View>
          </Card>
        ) : boardError || meError ? (
          <Card style={{ marginTop: sp(20) }}>
            <View style={{ alignItems: 'center', gap: sp(10), paddingVertical: sp(16) }}>
              <Icon name="ranking" size={32} color={theme.textDim} />
              <Text display weight="800" size={15} style={{ textAlign: 'center' }}>
                {boardError ?? meError}
              </Text>
              <View
                style={{
                  flexDirection: 'row',
                  gap: sp(10),
                }}
              >
                <Pressable
                  onPress={() => {
                    void refreshMe();
                    void refreshBoard();
                  }}
                >
                  <Text display uppercase weight="800" size={12} color={theme.primary}>
                    Reintentar →
                  </Text>
                </Pressable>
              </View>
            </View>
          </Card>
        ) : entries.length === 0 ? (
          <Card style={{ marginTop: sp(20) }}>
            <View style={{ alignItems: 'center', gap: sp(10), paddingVertical: sp(20) }}>
              <Icon name="ranking" size={32} color={theme.textDim} />
              <Text display weight="800" size={15} style={{ textAlign: 'center' }}>
                Todavía no hay nadie en el ranking
              </Text>
              <Text size={13} color={theme.textMuted} style={{ textAlign: 'center', lineHeight: 19 }}>
                {user
                  ? 'Publicá un reto, aceptá un duelo o votá una prueba: el XP aparece en cuanto sumás.'
                  : 'Entrá para empezar a sumar XP y aparecer en el ranking.'}
              </Text>
            </View>
          </Card>
        ) : (
          <>
            {/* Podium — spec 7.10 */}
            {podium.length === 3 ? (
              <View
                style={{
                  marginTop: sp(20),
                  padding: sp(20),
                  borderRadius: 20,
                  backgroundColor: 'transparent',
                  borderWidth: 1,
                  borderColor: 'rgba(255,201,61,0.2)',
                }}
              >
                <View style={{ alignItems: 'center', marginBottom: sp(16) }}>
                  <Badge label="Top 3" color={theme.gold} icon="crown" />
                </View>

                {/* Every column is the same height and the pedestal is pinned to
                    the bottom, so the three stands really share a baseline. */}
                <View style={{ flexDirection: 'row', alignItems: 'stretch', gap: sp(8) }}>
                  {PODIUM_ORDER.map((entryIndex) => {
                    const entry = podium[entryIndex];
                    if (!entry) return null;
                    const place = PODIUM[entryIndex];
                    const isFirst = entryIndex === 0;
                    return (
                      <View
                        key={entry.userId}
                        style={{ flex: 1, alignItems: 'center', justifyContent: 'flex-end' }}
                      >
                        <AvatarFrame
                          name={entry.displayName}
                          size={isFirst ? 60 : 48}
                          frame="legend"
                          level={entry.level}
                        />
                        <Text
                          display
                          weight="800"
                          size={12}
                          numberOfLines={1}
                          style={{ marginTop: sp(8), textAlign: 'center' }}
                        >
                          {entry.displayName}
                        </Text>
                        <Text display weight="800" size={11} color={theme.gold} style={{ marginTop: 2 }}>
                          {entry.totalXp.toLocaleString('es-AR')} XP
                        </Text>
                        <Text
                          display
                          uppercase
                          weight="700"
                          size={9}
                          color={theme.textDim}
                          tracking={0.04}
                          style={{ marginTop: 2, marginBottom: sp(6) }}
                        >
                          Nivel {entry.level}
                        </Text>

                        <LinearGradient
                          colors={[place.from, place.to]}
                          start={{ x: 0, y: 0 }}
                          end={{ x: 0, y: 1 }}
                          style={{
                            width: '100%',
                            height: place.height,
                            borderTopLeftRadius: 12,
                            borderTopRightRadius: 12,
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}
                        >
                          <Text display weight="900" size={28} color="rgba(0,0,0,0.7)">
                            {entry.position}
                          </Text>
                        </LinearGradient>
                      </View>
                    );
                  })}
                </View>
              </View>
            ) : null}

            {/* The rest of the board, or the whole board when there is no podium */}
            {rest.length > 0 ? (
              <View style={{ marginTop: sp(20) }}>
                <SectionHeader title="Clasificación" />
                <View style={{ gap: sp(10) }}>
                  {rest.map((entry) => (
                    <Card key={entry.userId} style={{ paddingVertical: sp(12) }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: sp(12) }}>
                        <Text display weight="800" size={15} color={theme.textMuted} style={{ width: 28 }}>
                          {entry.position}
                        </Text>
                        <AvatarFrame name={entry.displayName} size={36} frame="competitor" />
                        <View style={{ flex: 1, gap: 2 }}>
                          <Text weight="700" size={13} numberOfLines={1}>
                            {entry.displayName}
                          </Text>
                          <Text display uppercase weight="700" size={10} color={theme.textDim} tracking={0.04}>
                            Nivel {entry.level}
                          </Text>
                        </View>
                        <Text display weight="800" size={12} color={theme.gold}>
                          {entry.totalXp.toLocaleString('es-AR')} XP
                        </Text>
                      </View>
                    </Card>
                  ))}
                </View>
              </View>
            ) : null}
          </>
        )}

        {/* My own block — the podium from the user's side */}
        <View style={{ marginTop: sp(20) }}>
          <SectionHeader title="Tu progreso" subtitle="El XP no se gasta: sólo cuenta" />
          <Card variant="hot">
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: sp(14) }}>
              <AvatarFrame
                name={user?.displayName ?? 'Vos'}
                size={56}
                frame="pro"
                level={myLevel}
                online={Boolean(user)}
              />
              <View style={{ flex: 1, gap: 6 }}>
                <Text display weight="900" size={24} color={theme.primary}>
                  {progression ? `${progression.totalXp.toLocaleString('es-AR')} XP` : '—'}
                </Text>
                <Text size={12} color={theme.textMuted}>
                  Nivel {myLevel}
                  {progression?.rank ? ` · ${progression.rank.label}` : ''}
                  {progression?.currentStreak ? ` · racha de ${progression.currentStreak}` : ''}
                </Text>
              </View>
            </View>

            {progression ? (
              <View style={{ marginTop: sp(16), gap: sp(8) }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                  <Eyebrow size={10}>Nivel {progression.level}</Eyebrow>
                  <Text mono size={11} color={theme.textMuted}>
                    {progression.xpIntoLevel} / {progression.xpForNextLevel} XP
                  </Text>
                </View>
                <ProgressBar
                  value={progression.xpForNextLevel > 0 ? progression.xpIntoLevel / progression.xpForNextLevel : 0}
                  glow
                  animated
                />
                <Text size={11} color={theme.textDim}>
                  Te faltan {(progression.xpForNextLevel - progression.xpIntoLevel).toLocaleString('es-AR')} XP para
                  el nivel {progression.level + 1}.
                </Text>
              </View>
            ) : null}

            {board?.me.position ? (
              <View style={{ marginTop: sp(14) }}>
                <Badge
                  label={`Posición ${board.me.position}`}
                  color={theme.primary}
                  size="sm"
                  icon="ranking"
                />
              </View>
            ) : null}
          </Card>
        </View>

        {/* Badges — spec 4.3 / 7.9 */}
        {progression ? (
          <View style={{ marginTop: sp(20) }}>
            <SectionHeader
              title="Insignias"
              subtitle="Se ganan con lo que ya hiciste"
            />
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: sp(10) }}>
              {progression.badges.map((badge) => (
                <View
                  key={badge.id}
                  style={{
                    width: '47%',
                    flexGrow: 1,
                    padding: sp(12),
                    borderRadius: 14,
                    alignItems: 'center',
                    gap: sp(8),
                    backgroundColor: badge.earned ? `${badge.rarity.color}15` : theme.cardSoft,
                    borderWidth: 1,
                    borderColor: badge.earned ? `${badge.rarity.color}44` : theme.border,
                    opacity: badge.earned ? 1 : 0.65,
                  }}
                >
                  <View
                    style={{
                      width: 48,
                      height: 48,
                      borderRadius: 14,
                      alignItems: 'center',
                      justifyContent: 'center',
                      backgroundColor: badge.earned ? badge.rarity.color : theme.card,
                      ...(badge.earned ? { boxShadow: `0px 6px 18px ${badge.rarity.glow}` } : {}),
                    }}
                  >
                    <Icon
                      name={badge.icon as never}
                      size={24}
                      color={badge.earned ? '#0A0A0A' : theme.textDim}
                    />
                  </View>
                  <Text
                    display
                    weight="800"
                    size={10}
                    numberOfLines={1}
                    color={badge.earned ? theme.text : theme.textMuted}
                    style={{ textAlign: 'center' }}
                  >
                    {badge.name}
                  </Text>
                  <Text display uppercase weight="700" size={9} color={badge.rarity.color} tracking={0.04}>
                    {badge.rarity.label}
                  </Text>
                  {badge.earned ? (
                    <Badge label="Ganada" color={badge.rarity.color} size="sm" />
                  ) : (
                    <Text mono size={10} color={theme.textDim}>
                      {badge.current} / {badge.required}
                    </Text>
                  )}
                </View>
              ))}
            </View>
          </View>
        ) : null}

        <View style={{ marginTop: sp(20) }}>
          <Button
            label="Ver mis amigos"
            icon="users"
            variant="secondary"
            full
            onPress={() => router.push('/amigos')}
          />
        </View>
      </ScrollView>
    </View>
  );
}
