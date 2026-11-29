import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, TextInput, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { useAuth } from '@/auth/AuthContext';
import { useMyGroups } from '@/auth/useGroups';
import { useSp, useTheme, RADIUS } from '@/theme';
import { Button, Card, Eyebrow, Icon, Text, TopBar } from '@/components/ui';

/**
 * Grupos: the heart of the app.
 *
 * A group is 2 to 12 friends who already know each other. You make one and
 * share its link, or you open a link a friend sent you. There is no search on
 * purpose: nobody can find a group they were not invited to.
 */
export default function GroupsScreen() {
  const theme = useTheme();
  const sp = useSp();
  const { user, apiFetch } = useAuth();
  const { groups, loading, error, refresh } = useMyGroups();
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  useFocusEffect(useCallback(() => {
    void refresh();
  }, [refresh]));

  const inputStyle = {
    minHeight: 48,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: RADIUS.input,
    paddingHorizontal: 14,
    color: theme.text,
    backgroundColor: theme.bg,
    fontSize: 14,
  };

  async function create() {
    setBusy(true);
    setActionError(null);
    try {
      const response = await apiFetch('/api/groups', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
      });
      const body = await response.json() as { id?: string; error?: string };
      if (!response.ok || !body.id) throw new Error(body.error || 'No pudimos crear el grupo.');
      setName('');
      router.push(`/grupo/${body.id}`);
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : 'No pudimos crear el grupo.');
    } finally {
      setBusy(false);
    }
  }

  function join() {
    // A pasted link works as well as a bare code: take the last 8 valid characters.
    const match = code.toUpperCase().match(/[A-Z2-9]{8}(?=[^A-Z2-9]*$)/);
    if (!match) {
      setActionError('Pegá el link o el código de 8 letras que te pasaron.');
      return;
    }
    setActionError(null);
    setCode('');
    router.push(`/unirse/${match[0]}`);
  }

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <TopBar title="Grupos" />
      <ScrollView
        contentContainerStyle={{ paddingHorizontal: sp(16), paddingBottom: 140, gap: sp(16), width: '100%', maxWidth: 760, alignSelf: 'center' }}
        showsVerticalScrollIndicator={false}
      >
        {!user ? (
          <Card style={{ gap: sp(10) }}>
            <Text display weight="800" size={18}>Tu grupo te está esperando</Text>
            <Text size={13} color={theme.textMuted} style={{ lineHeight: 19 }}>
              Iniciá sesión para crear un grupo con tus amigos o entrar con el link que te pasaron.
            </Text>
            <Button label="Iniciar sesión" full onPress={() => router.push('/(tabs)/perfil')} />
          </Card>
        ) : (
          <>
            {loading && groups.length === 0 ? <ActivityIndicator color={theme.primary} /> : null}
            {error ? <Text size={12} color={theme.danger}>{error}</Text> : null}

            {groups.length > 0 && (
              <View style={{ gap: sp(10) }}>
                <Eyebrow>Tus grupos</Eyebrow>
                {groups.map((group) => (
                  <Pressable key={group.id} onPress={() => router.push(`/grupo/${group.id}`)} accessibilityRole="button">
                    <Card style={{ flexDirection: 'row', alignItems: 'center', gap: sp(12) }}>
                      <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: theme.cardSoft, alignItems: 'center', justifyContent: 'center' }}>
                        <Icon name="users" size={20} color={theme.primary} />
                      </View>
                      <View style={{ flex: 1, gap: 3 }}>
                        <Text display weight="800" size={16} numberOfLines={1}>{group.name}</Text>
                        <Text size={12} color={theme.textMuted}>
                          {group.memberCount} {group.memberCount === 1 ? 'persona' : 'personas'}
                          {group.activeChallenges > 0 ? ` · ${group.activeChallenges} ${group.activeChallenges === 1 ? 'reto activo' : 'retos activos'}` : ''}
                        </Text>
                      </View>
                      <Icon name="chevron" size={18} color={theme.textDim} />
                    </Card>
                  </Pressable>
                ))}
              </View>
            )}

            {!loading && groups.length === 0 && (
              <Card variant="hot" style={{ gap: sp(8) }}>
                <Text display weight="800" size={18}>Armá tu grupo</Text>
                <Text size={13} color={theme.textMuted} style={{ lineHeight: 19 }}>
                  Challex se juega con tus amigos: los de la facu, el fútbol del martes, el grupo del gym. Creá el grupo y pasales el link por WhatsApp.
                </Text>
              </Card>
            )}

            <Card style={{ gap: sp(10) }}>
              <Eyebrow>Crear un grupo</Eyebrow>
              <TextInput
                value={name}
                onChangeText={setName}
                placeholder="Ej: Fútbol del martes"
                placeholderTextColor={theme.textDim}
                maxLength={40}
                style={inputStyle}
              />
              <Button label="Crear grupo" icon="plus" full loading={busy} disabled={name.trim().length < 3} onPress={() => void create()} />
            </Card>

            <Card style={{ gap: sp(10) }}>
              <Eyebrow>Entrar con un link</Eyebrow>
              <TextInput
                value={code}
                onChangeText={setCode}
                placeholder="Pegá el link o el código"
                placeholderTextColor={theme.textDim}
                autoCapitalize="characters"
                autoCorrect={false}
                style={inputStyle}
              />
              <Button label="Entrar" variant="ghost" icon="send" full disabled={code.trim().length < 8} onPress={join} />
            </Card>

            {actionError ? <Text size={12} color={theme.danger}>{actionError}</Text> : null}
          </>
        )}
      </ScrollView>
    </View>
  );
}
