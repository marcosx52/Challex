import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import type { ProgressionBadge } from '@/auth/useProgression';
import { useAuth } from '@/auth/AuthContext';
import { useSp, useTheme } from '@/theme';
import {
  AvatarFrame,
  Badge,
  Button,
  Card,
  Icon,
  SectionHeader,
  Text,
  TopBar,
} from '@/components/ui';

export interface Friend {
  userId: string;
  displayName: string;
  invitedByMe: boolean;
  since: string;
}

export interface FriendRequest {
  id: string;
  direction: 'incoming' | 'outgoing';
  otherUserId: string;
  displayName: string;
  createdAt: string;
}

export interface FriendsPayload {
  friends: Friend[];
  incoming: FriendRequest[];
  outgoing: FriendRequest[];
  limits: { maxFriends: number; maxInvites: number; inviteBonusXp: number };
}

export interface FriendProfile {
  user: { id: string; displayName: string };
  invitedByMe: boolean;
  progression: { totalXp: number; level: number; currentStreak: number; longestStreak: number };
  badges: ProgressionBadge[];
  challenges: {
    id: string;
    title: string;
    category: string;
    status: string;
    endsAt: string;
    mine: boolean;
  }[];
}

/**
 * Friends (spec: Ranking → Amigos). The list, the requests and one friend's
 * detail. Everything here comes from the API; a friend with no data shows an
 * honest zero rather than a placeholder.
 */
export default function FriendsScreen() {
  const theme = useTheme();
  const sp = useSp();
  const { user, apiFetch } = useAuth();

  const [data, setData] = useState<FriendsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [selected, setSelected] = useState<FriendProfile | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const response = await apiFetch('/api/friends');
      if (!response.ok) throw new Error('No pudimos cargar tus amigos.');
      setData((await response.json()) as FriendsPayload);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No pudimos cargar tus amigos.');
    } finally {
      setLoading(false);
    }
  }, [apiFetch]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  async function act(label: string, run: () => Promise<Response>) {
    setBusyId(label);
    setError(null);
    try {
      const response = await run();
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error ?? 'No pudimos completar eso.');
      }
      setSelected(null);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No pudimos completar eso.');
    } finally {
      setBusyId(null);
    }
  }

  async function openFriend(friendId: string) {
    setDetailLoading(true);
    setError(null);
    try {
      const response = await apiFetch(`/api/friends/${friendId}`);
      if (!response.ok) throw new Error('No pudimos abrir ese perfil.');
      setSelected((await response.json()) as FriendProfile);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No pudimos abrir ese perfil.');
    } finally {
      setDetailLoading(false);
    }
  }

  const friends = data?.friends ?? [];
  const incoming = data?.incoming ?? [];
  const outgoing = data?.outgoing ?? [];

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <TopBar title="Amigos" onBack={() => setSelected(null)} />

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
        {selected ? (
          <View style={{ gap: sp(16) }}>
            <Card variant="hot">
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: sp(14) }}>
                <AvatarFrame name={selected.user.displayName} size={64} frame="pro" level={selected.progression.level} />
                <View style={{ flex: 1, gap: 5 }}>
                  <Text display weight="800" size={22} numberOfLines={1}>
                    {selected.user.displayName}
                  </Text>
                  <Text size={12} color={theme.textMuted}>
                    Nivel {selected.progression.level} · {selected.progression.totalXp.toLocaleString('es-AR')} XP
                  </Text>
                  {selected.progression.currentStreak > 0 ? (
                    <Badge
                      label={`Racha de ${selected.progression.currentStreak}`}
                      size="sm"
                      color={theme.primary}
                      icon="fire"
                    />
                  ) : null}
                </View>
              </View>
            </Card>

            <SectionHeader title="Insignias" subtitle="Las que ya ganó" />
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: sp(8) }}>
              {selected.badges.filter((badge) => badge.earned).length === 0 ? (
                <Card style={{ width: '100%' }}>
                  <Text size={13} color={theme.textMuted}>
                    Todavía no ganó ninguna insignia.
                  </Text>
                </Card>
              ) : (
                selected.badges
                  .filter((badge) => badge.earned)
                  .map((badge) => (
                    <View
                      key={badge.id}
                      style={{
                        width: '47%',
                        flexGrow: 1,
                        padding: sp(12),
                        borderRadius: 14,
                        alignItems: 'center',
                        gap: 6,
                        backgroundColor: `${badge.rarity.color}15`,
                        borderWidth: 1,
                        borderColor: `${badge.rarity.color}44`,
                      }}
                    >
                      <View
                        style={{
                          width: 40,
                          height: 40,
                          borderRadius: 12,
                          backgroundColor: badge.rarity.color,
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        <Icon name={badge.icon as never} size={20} color="#0A0A0A" />
                      </View>
                      <Text display weight="800" size={10} numberOfLines={1} style={{ textAlign: 'center' }}>
                        {badge.name}
                      </Text>
                    </View>
                  ))
              )}
            </View>

            <SectionHeader title="Retos en curso" />
            {selected.challenges.length === 0 ? (
              <Card>
                <Text size={13} color={theme.textMuted}>
                  No tiene retos en curso ahora mismo.
                </Text>
              </Card>
            ) : (
              <View style={{ gap: sp(10) }}>
                {selected.challenges.map((challenge) => (
                  <Card key={challenge.id} style={{ paddingVertical: sp(12) }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: sp(12) }}>
                      <View style={{ flex: 1, gap: 4 }}>
                        <Text weight="700" size={13} numberOfLines={1}>
                          {challenge.title}
                        </Text>
                        <Text display uppercase weight="700" size={9} color={theme.textDim} tracking={0.04}>
                          {challenge.category} · {challenge.status}
                          {challenge.mine ? ' · tuyo' : ''}
                        </Text>
                      </View>
                    </View>
                  </Card>
                ))}
              </View>
            )}

            <Button
              label="Dejar de ser amigos"
              variant="ghost"
              full
              loading={busyId === 'remove'}
              onPress={() =>
                act('remove', () => apiFetch(`/api/friends/${selected.user.id}`, { method: 'DELETE' }))
              }
            />
            <Button
              label="Bloquear"
              variant="danger"
              full
              loading={busyId === 'block'}
              onPress={() =>
                act('block', () => apiFetch(`/api/friends/${selected.user.id}/block`, { method: 'POST' }))
              }
            />
            <Text size={11} color={theme.textDim} style={{ textAlign: 'center', lineHeight: 16 }}>
              Bloquear corta la amistad y no permite nuevas solicitudes. Podés desbloquearlo después.
            </Text>
          </View>
        ) : (
          <View>
            {!user ? (
              <Card>
                <View style={{ alignItems: 'center', gap: sp(10), paddingVertical: sp(20) }}>
                  <Icon name="users" size={32} color={theme.textDim} />
                  <Text display weight="800" size={15} style={{ textAlign: 'center' }}>
                    Entrá para ver tus amigos
                  </Text>
                  <Text size={13} color={theme.textMuted} style={{ textAlign: 'center' }}>
                    Las amistades necesitan una cuenta: nadie puede ser tu amigo sin que lo sepas.
                  </Text>
                </View>
              </Card>
            ) : loading ? (
              <Card>
                <View style={{ minHeight: 160, alignItems: 'center', justifyContent: 'center', gap: 10 }}>
                  <ActivityIndicator color={theme.primary} />
                  <Text size={13} color={theme.textMuted}>
                    Cargando tus amigos…
                  </Text>
                </View>
              </Card>
            ) : (
              <>
                {error ? (
                  <Card variant="soft" style={{ marginBottom: sp(16) }}>
                    <View style={{ gap: sp(8) }}>
                      <Text size={13} color={theme.danger}>
                        {error}
                      </Text>
                      <Button label="Reintentar" size="sm" variant="ghost" onPress={() => void load()} />
                    </View>
                  </Card>
                ) : null}

                {incoming.length > 0 ? (
                  <View style={{ marginBottom: sp(20) }}>
                    <SectionHeader title="Solicitudes" subtitle={`${incoming.length} sin responder`} />
                    <View style={{ gap: sp(10) }}>
                      {incoming.map((request) => (
                        <Card key={request.id} style={{ paddingVertical: sp(12) }}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: sp(12) }}>
                            <AvatarFrame name={request.displayName} size={44} />
                            <Text weight="700" size={13} style={{ flex: 1 }} numberOfLines={1}>
                              {request.displayName} quiere ser tu amigo
                            </Text>
                          </View>
                          <View style={{ flexDirection: 'row', gap: sp(8), marginTop: sp(12) }}>
                            <View style={{ flex: 1 }}>
                              <Button
                                label="Aceptar"
                                size="sm"
                                full
                                loading={busyId === request.id}
                                onPress={() =>
                                  act(request.id, () =>
                                    apiFetch(`/api/friends/requests/${request.id}/accept`, { method: 'POST' }),
                                  )
                                }
                              />
                            </View>
                            <View style={{ flex: 1 }}>
                              <Button
                                label="Rechazar"
                                size="sm"
                                variant="ghost"
                                full
                                loading={busyId === request.id}
                                onPress={() =>
                                  act(request.id, () =>
                                    apiFetch(`/api/friends/requests/${request.id}/decline`, { method: 'POST' }),
                                  )
                                }
                              />
                            </View>
                          </View>
                        </Card>
                      ))}
                    </View>
                  </View>
                ) : null}

                <SectionHeader
                  title="Tus amigos"
                  subtitle={
                    data ? `${friends.length} de ${data.limits.maxFriends}` : undefined
                  }
                />

                {friends.length === 0 ? (
                  <Card>
                    <View style={{ alignItems: 'center', gap: sp(10), paddingVertical: sp(20) }}>
                      <Icon name="users" size={32} color={theme.textDim} />
                      <Text display weight="800" size={15} style={{ textAlign: 'center' }}>
                        Todavía no tenés amigos
                      </Text>
                      <Text size={13} color={theme.textMuted} style={{ textAlign: 'center', lineHeight: 19 }}>
                        Una amistad necesita que los dos digan que sí. Cuando alguien te escriba, la solicitud
                        aparece acá.
                      </Text>
                    </View>
                  </Card>
                ) : (
                  <View style={{ gap: sp(10) }}>
                    {friends.map((friend) => (
                      <Pressable key={friend.userId} onPress={() => void openFriend(friend.userId)}>
                        <Card style={{ paddingVertical: sp(12) }}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: sp(12) }}>
                            <AvatarFrame name={friend.displayName} size={44} />
                            <View style={{ flex: 1, gap: 3 }}>
                              <Text weight="700" size={13} numberOfLines={1}>
                                {friend.displayName}
                              </Text>
                              <Text display uppercase weight="700" size={9} color={theme.textDim} tracking={0.04}>
                                {friend.invitedByMe ? 'Vos lo invitaste' : 'Te invitó'}
                              </Text>
                            </View>
                            {detailLoading ? (
                              <ActivityIndicator color={theme.primary} size="small" />
                            ) : (
                              <Icon name="chevron" size={18} color={theme.textDim} />
                            )}
                          </View>
                        </Card>
                      </Pressable>
                    ))}
                  </View>
                )}

                {outgoing.length > 0 ? (
                  <View style={{ marginTop: sp(20) }}>
                    <SectionHeader title="Esperando respuesta" />
                    <View style={{ gap: sp(10) }}>
                      {outgoing.map((request) => (
                        <Card key={request.id} style={{ paddingVertical: sp(12), opacity: 0.7 }}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: sp(12) }}>
                            <AvatarFrame name={request.displayName} size={36} />
                            <Text size={13} color={theme.textMuted} style={{ flex: 1 }} numberOfLines={1}>
                              Esperás la respuesta de {request.displayName}
                            </Text>
                          </View>
                        </Card>
                      ))}
                    </View>
                  </View>
                ) : null}

                {data ? (
                  <Card variant="soft" style={{ marginTop: sp(20), flexDirection: 'row', gap: sp(10) }}>
                    <Icon name="gift" size={18} color={theme.gold} />
                    <View style={{ flex: 1, gap: 3 }}>
                      <Text display weight="800" size={12} color={theme.gold}>
                        Bonus por invitar
                      </Text>
                      <Text size={11} color={theme.textDim} style={{ lineHeight: 16 }}>
                        +{data.limits.inviteBonusXp} XP cuando alguien que vos invitás completa su primer reto.
                        Hasta {data.limits.maxInvites} invitaciones que cuenten.
                      </Text>
                    </View>
                  </Card>
                ) : null}
              </>
            )}
          </View>
        )}
      </ScrollView>
    </View>
  );
}


