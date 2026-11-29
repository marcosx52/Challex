import { useEffect, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useAuth } from '@/auth/AuthContext';
import { useSp, useTheme } from '@/theme';
import { Button, Card, Eyebrow, Text, TopBar } from '@/components/ui';

interface InvitePreview {
  groupId: string;
  name: string;
  ownerName: string | null;
  memberCount: number;
  full: boolean;
  alreadyMember: boolean;
}

/** Where an invite link lands: see the group, then join it in one tap. */
export default function JoinGroupScreen() {
  const { code } = useLocalSearchParams<{ code: string }>();
  const theme = useTheme();
  const sp = useSp();
  const { user, restoring, apiFetch } = useAuth();
  const [preview, setPreview] = useState<InvitePreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (restoring || !user) return;
    let alive = true;
    (async () => {
      try {
        const response = await apiFetch(`/api/invites/${encodeURIComponent(code)}`);
        const body = await response.json() as InvitePreview & { error?: string };
        if (!response.ok) throw new Error(body.error || 'Ese link no anda. Pedile uno nuevo a quien te invitó.');
        if (alive) setPreview(body);
      } catch (cause) {
        if (alive) setError(cause instanceof Error ? cause.message : 'Ese link no anda.');
      }
    })();
    return () => { alive = false; };
  }, [apiFetch, code, restoring, user]);

  async function join() {
    setBusy(true);
    setError(null);
    try {
      const response = await apiFetch(`/api/invites/${encodeURIComponent(code)}/join`, { method: 'POST' });
      const body = await response.json() as { groupId?: string; error?: string };
      if (!response.ok || !body.groupId) throw new Error(body.error || 'No pudimos sumarte al grupo.');
      router.replace(`/grupo/${body.groupId}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No pudimos sumarte al grupo.');
      setBusy(false);
    }
  }

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <TopBar title="Invitación" onBack={() => router.replace('/(tabs)/squads')} />
      <View style={{ padding: sp(16), gap: sp(16), width: '100%', maxWidth: 520, alignSelf: 'center' }}>
        {restoring ? <ActivityIndicator color={theme.primary} /> : null}

        {!restoring && !user && (
          <Card style={{ gap: sp(10) }}>
            <Text display weight="800" size={18}>Te invitaron a un grupo</Text>
            <Text size={13} color={theme.textMuted} style={{ lineHeight: 19 }}>
              Iniciá sesión o creá tu cuenta y volvé a abrir el link para entrar.
            </Text>
            <Button label="Iniciar sesión" full onPress={() => router.push('/(tabs)/perfil')} />
          </Card>
        )}

        {user && !preview && !error ? <ActivityIndicator color={theme.primary} /> : null}

        {preview && (
          <Card variant="hot" style={{ gap: sp(10) }}>
            <Eyebrow>Te invitaron a</Eyebrow>
            <Text display weight="800" size={22}>{preview.name}</Text>
            <Text size={13} color={theme.textMuted}>
              {preview.ownerName ? `Lo armó ${preview.ownerName} · ` : ''}
              {preview.memberCount} {preview.memberCount === 1 ? 'persona' : 'personas'}
            </Text>
            {preview.alreadyMember ? (
              <Button label="Ya estás adentro. Ir al grupo" full onPress={() => router.replace(`/grupo/${preview.groupId}`)} />
            ) : preview.full ? (
              <Text size={13} color={theme.danger}>El grupo está lleno. Pedile a alguien que haga lugar.</Text>
            ) : (
              <Button label="Entrar al grupo" size="lg" full loading={busy} onPress={() => void join()} />
            )}
          </Card>
        )}

        {error ? <Text size={13} color={theme.danger}>{error}</Text> : null}
      </View>
    </View>
  );
}
