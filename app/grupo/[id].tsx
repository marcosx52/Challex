import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Share, View } from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useAuth } from '@/auth/AuthContext';
import { inviteLink, type GroupChallenge, type GroupDetail } from '@/auth/useGroups';
import { challengeTopics } from '@/constants/challengeTopics';
import { normalizeCategoryKey } from '@/constants/challengeCategories';
import { useSp, useTheme } from '@/theme';
import { AvatarFrame, Badge, Button, Card, CategoryTag, Eyebrow, Text, TopBar } from '@/components/ui';

const topicById = Object.fromEntries(challengeTopics.map((topic) => [topic.id, topic]));

function challengeLine(challenge: GroupChallenge, viewerId: string | undefined): string {
  switch (challenge.status) {
    case 'open':
      return `${challenge.creatorName ?? 'Alguien'} tiró el reto. ¿Quién lo acepta?`;
    case 'matched':
      return `${challenge.creatorName ?? '?'} contra ${challenge.opponentName ?? '?'} · en juego`;
    case 'settled':
      if (challenge.winnerUserId === viewerId) return 'Ganaste vos';
      return `Ganó ${challenge.winnerUserId === challenge.creatorId ? challenge.creatorName : challenge.opponentName}`;
    case 'refunded':
      return 'Terminó sin ganador';
    default:
      return 'Cerrado';
  }
}

/** One group: its people, its link and its challenges. Only members get here. */
export default function GroupScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const theme = useTheme();
  const sp = useSp();
  const { user, apiFetch } = useAuth();
  const [group, setGroup] = useState<GroupDetail | null>(null);
  const [challenges, setChallenges] = useState<GroupChallenge[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [groupResponse, challengeResponse] = await Promise.all([
        apiFetch(`/api/groups/${encodeURIComponent(id)}`),
        apiFetch(`/api/groups/${encodeURIComponent(id)}/challenges`),
      ]);
      const groupBody = await groupResponse.json() as GroupDetail & { error?: string };
      if (!groupResponse.ok) throw new Error(groupBody.error || 'No encontramos ese grupo.');
      const challengeBody = await challengeResponse.json() as { items?: GroupChallenge[] };
      setGroup(groupBody);
      setChallenges(challengeBody.items ?? []);
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No encontramos ese grupo.');
    } finally {
      setLoading(false);
    }
  }, [apiFetch, id]);

  useFocusEffect(useCallback(() => {
    void load();
  }, [load]));

  async function shareInvite() {
    if (!group) return;
    const link = inviteLink(group.inviteCode);
    await Share.share({
      message: `Sumate a "${group.name}" en Challex y retémonos: ${link}\n\nSi no abre, el código es ${group.inviteCode}`,
    });
  }

  async function rotate() {
    setBusy(true);
    try {
      const response = await apiFetch(`/api/groups/${encodeURIComponent(id)}/invite/rotate`, { method: 'POST' });
      const body = await response.json() as { inviteCode?: string; error?: string };
      if (!response.ok || !body.inviteCode) throw new Error(body.error || 'No pudimos cambiar el link.');
      setGroup((current) => current ? { ...current, inviteCode: body.inviteCode! } : current);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No pudimos cambiar el link.');
    } finally {
      setBusy(false);
    }
  }

  async function leave() {
    setBusy(true);
    try {
      const response = await apiFetch(`/api/groups/${encodeURIComponent(id)}/leave`, { method: 'POST' });
      if (!response.ok) throw new Error('No pudimos sacarte del grupo.');
      router.replace('/(tabs)/squads');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No pudimos sacarte del grupo.');
      setBusy(false);
    }
  }

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <TopBar title={group?.name ?? 'Grupo'} onBack={() => router.back()} />
      <ScrollView
        contentContainerStyle={{ paddingHorizontal: sp(16), paddingBottom: 120, gap: sp(16), width: '100%', maxWidth: 760, alignSelf: 'center' }}
        showsVerticalScrollIndicator={false}
      >
        {loading && !group ? <ActivityIndicator color={theme.primary} /> : null}
        {error ? <Text size={12} color={theme.danger}>{error}</Text> : null}

        {group && (
          <>
            <Button
              label="Retar al grupo"
              icon="sword"
              size="lg"
              full
              onPress={() => router.push({ pathname: '/(tabs)/crear', params: { groupId: group.id } })}
            />

            <View style={{ gap: sp(10) }}>
              <Eyebrow>Retos del grupo</Eyebrow>
              {challenges.length === 0 ? (
                <Card variant="soft">
                  <Text size={13} color={theme.textMuted} style={{ lineHeight: 19 }}>
                    Tu grupo está muy tranquilo. Tirá el primer reto.
                  </Text>
                </Card>
              ) : challenges.map((challenge) => {
                const topic = topicById[normalizeCategoryKey(challenge.category) ?? ''];
                return (
                  <Pressable key={challenge.id} onPress={() => router.push(`/challenge/${challenge.id}`)} accessibilityRole="button">
                    <Card style={{ gap: sp(6) }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: sp(8) }}>
                        {topic ? <CategoryTag label={topic.shortLabel} color={topic.color} icon={topic.icon} /> : <View />}
                        {challenge.status === 'open' ? <Badge label="Abierto" color={theme.primary} size="sm" /> : null}
                      </View>
                      <Text display weight="800" size={15} numberOfLines={2}>{challenge.title}</Text>
                      <Text size={12} color={theme.textMuted}>{challengeLine(challenge, user?.id)}</Text>
                    </Card>
                  </Pressable>
                );
              })}
            </View>

            <View style={{ gap: sp(10) }}>
              <Eyebrow>{`Personas · ${group.members.length} de ${group.maxMembers}`}</Eyebrow>
              <Card style={{ gap: sp(12) }}>
                {group.members.map((member) => (
                  <View key={member.userId} style={{ flexDirection: 'row', alignItems: 'center', gap: sp(10) }}>
                    <AvatarFrame name={member.displayName} size={36} />
                    <Text weight="700" size={14} style={{ flex: 1 }} numberOfLines={1}>
                      {member.userId === user?.id ? `${member.displayName} (vos)` : member.displayName}
                    </Text>
                    {member.role === 'owner' ? <Text size={11} color={theme.textMuted}>Creó el grupo</Text> : null}
                  </View>
                ))}
              </Card>
              {group.members.length < group.maxMembers && (
                <Button label="Invitar por WhatsApp" icon="send" variant="secondary" full onPress={() => void shareInvite()} />
              )}
              <Text size={11} color={theme.textDim} style={{ textAlign: 'center' }}>
                Código del grupo: {group.inviteCode}. Solo entra quien tenga el link.
              </Text>
            </View>

            <View style={{ gap: sp(8) }}>
              {group.viewerRole === 'owner' && (
                <Button label="Cambiar el link (el viejo deja de andar)" variant="ghost" full loading={busy} onPress={() => void rotate()} />
              )}
              <Button label="Salir del grupo" variant="ghost" full disabled={busy} onPress={() => void leave()} />
            </View>
          </>
        )}
      </ScrollView>
    </View>
  );
}
