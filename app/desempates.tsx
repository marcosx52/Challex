import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';

import { useTiebreaks, type Tiebreak } from '@/auth/useTiebreaks';
import { useSp, useTheme } from '@/theme';
import { Button, Card, Eyebrow, Icon, IconButton, StarsValue, Text, TopBar } from '@/components/ui';

/**
 * The community round, made visible.
 *
 * A duel lands here when its own votes failed to separate the two proofs. The
 * screen has to be honest about three things at once: that this is public now,
 * that a vote here can decide real Stars, and that nobody can tell who was
 * right — the whole point is that they could not.
 */

function SideRow({
  side,
  duel,
  canVote,
  busy,
  onVote,
}: {
  side: Tiebreak['sides'][number];
  duel: Tiebreak;
  canVote: boolean;
  busy: boolean;
  onVote: (isValid: boolean) => void;
}) {
  const theme = useTheme();
  const sp = useSp();
  // A duel nobody has voted on stays anonymous: publishing two friends with a
  // 500-Star pot before they had a say is not a small thing.
  const label = side.displayName ?? (side.role === 'challenger' ? 'Desafío' : 'Reto');

  return (
    <View style={{ gap: sp(8) }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: sp(8) }}>
        {side.displayName ? (
          <Icon name="users" size={15} color={theme.textMuted} />
        ) : (
          <Icon name="lock" size={15} color={theme.textDim} />
        )}
        <Text weight="700" size={13} numberOfLines={1} style={{ flex: 1 }}>
          {label}
        </Text>
        <Text mono size={12} color={side.validVotes > 0 ? theme.gold : theme.textDim}>
          {side.validVotes}/{side.votes}
        </Text>
      </View>

      {canVote ? (
        <View style={{ flexDirection: 'row', gap: sp(8) }}>
          <Button
            label="Prueba válida"
            icon="check"
            size="sm"
            variant="gold"
            loading={busy}
            style={{ flex: 1 }}
            onPress={() => onVote(true)}
          />
          <Button
            label="Inválida"
            icon="close"
            size="sm"
            variant="ghost"
            disabled={busy}
            style={{ flex: 1 }}
            onPress={() => onVote(false)}
          />
        </View>
      ) : null}
    </View>
  );
}

export default function TiebreaksScreen() {
  const theme = useTheme();
  const sp = useSp();
  const { data, loading, error, votingOn, vote, refresh } = useTiebreaks();
  // Lazy initialiser: reading the clock during render is an impure call.
  const [now, setNow] = useState(() => Date.now());

  // The countdown has to move on its own: a duel can close while the screen is
  // open, and a stale timer would invite a vote that the server will refuse.
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  useFocusEffect(
    useCallback(() => {
      void refresh();
    }, [refresh]),
  );

  const duels = data?.items ?? [];

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <TopBar
        title="Desempates"
        onBack={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)'))}
        right={<IconButton name="bell" onPress={() => router.push('/notificaciones')} />}
      />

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
        <Card variant="hot" style={{ gap: sp(8) }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Icon name="users" size={16} color={theme.gold} />
            <Eyebrow color={theme.gold}>Decide la comunidad</Eyebrow>
          </View>
          <Text size={13} style={{ lineHeight: 20 }}>
            Son duelos en los que los votos de los propios participantes no separaron las dos pruebas.
            Acá puede destrabarlo la comunidad.
          </Text>
          {data ? (
            <Text size={12} color={theme.textMuted} style={{ lineHeight: 18 }}>
              Necesita {data.policy.minVotes} votos y que un lado tenga el {data.policy.majorityPercent} %
              de todos. {data.policy.note}
            </Text>
          ) : null}
        </Card>

        {error ? (
          <Card style={{ gap: sp(8) }}>
            <Text size={13} color={theme.danger}>{error}</Text>
            <Text size={12} color={theme.textMuted} onPress={() => void refresh()}>Reintentar</Text>
          </Card>
        ) : null}

        {loading && duels.length === 0 ? (
          <Card style={{ alignItems: 'center', gap: sp(10), paddingVertical: sp(24) }}>
            <ActivityIndicator color={theme.primary} />
            <Text size={13} color={theme.textMuted}>Buscando duelos...</Text>
          </Card>
        ) : null}

        {!loading && duels.length === 0 ? (
          <Card style={{ alignItems: 'center', gap: sp(10), paddingVertical: sp(24) }}>
            <Icon name="check" size={30} color={theme.textDim} />
            <Text display weight="800" size={15} style={{ textAlign: 'center' }}>
              No hay desempates abiertos
            </Text>
            <Text size={13} color={theme.textMuted} style={{ textAlign: 'center', lineHeight: 19 }}>
              Acá aparecen los duelos que la comunidad puede destrabar. Cuando haya alguno, lo vas a ver
              en este lugar.
            </Text>
          </Card>
        ) : null}

        {duels.map((duel) => {
          const remaining = Math.max(0, new Date(duel.closesAt).getTime() - now);
          const hours = Math.floor(remaining / 3_600_000);
          const minutes = Math.floor((remaining % 3_600_000) / 60_000);
          return (
            <Card key={duel.id} style={{ gap: sp(14) }}>
              <View style={{ gap: sp(6) }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: sp(8) }}>
                  <Text display weight="800" size={15} numberOfLines={2} style={{ flex: 1 }}>
                    {duel.title}
                  </Text>
                  <StarsValue value={duel.pot} size={16} color={theme.gold} />
                </View>
                <Text size={12} color={theme.textMuted} style={{ lineHeight: 18 }}>
                  {duel.reason}
                </Text>
                <Text mono size={11} color={theme.textDim}>
                  Cierra en {hours}h {minutes}m · {duel.totalVotes} votos de la comunidad
                </Text>
              </View>

              {duel.sides.map((side) => (
                <SideRow
                  key={side.evidenceId}
                  side={side}
                  duel={duel}
                  canVote={remaining > 0}
                  busy={votingOn === side.evidenceId}
                  onVote={(isValid) => void vote(duel.id, side.evidenceId, isValid)}
                />
              ))}

              {!duel.namesRevealed ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Icon name="lock" size={13} color={theme.textDim} />
                  <Text size={11} color={theme.textDim} style={{ flex: 1 }}>
                    Los nombres se muestran cuando alguien vote: hasta entonces el duelo no es público.
                  </Text>
                </View>
              ) : null}
            </Card>
          );
        })}
      </ScrollView>
    </View>
  );
}