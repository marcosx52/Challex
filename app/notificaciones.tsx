import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, View } from 'react-native';
import { Stack, router, useFocusEffect } from 'expo-router';
import { useAuth } from '@/auth/AuthContext';
import { useSp, useTheme, type Theme } from '@/theme';
import {
  AvatarFrame,
  Button,
  Card,
  Eyebrow,
  Icon,
  StarsValue,
  Text,
  TopBar,
  type IconName,
} from '@/components/ui';

/* Notificaciones — spec 7.14. Every row comes from GET /api/notifications,
   which only projects rows that already exist in the database. */

type NotificationType = 'challenge' | 'accepted' | 'proof' | 'win';

type AppNotification = {
  id: string;
  type: NotificationType;
  userName: string | null;
  text: string;
  createdAt: string;
  unread: boolean;
  starsDelta: number | null;
  challengeId: string | null;
};

type NotificationsResponse = {
  items: AppNotification[];
  unreadCount: number;
  totalCount: number;
  error?: string;
};

function typeStyle(theme: Theme, type: NotificationType): { icon: IconName; color: string } {
  switch (type) {
    case 'challenge':
      return { icon: 'sword', color: theme.primary };
    case 'accepted':
      return { icon: 'check', color: theme.success };
    case 'proof':
      return { icon: 'eye', color: theme.accent };
    case 'win':
      return { icon: 'medal', color: theme.gold };
  }
}

/** Hand-rolled so it renders the same on Hermes and on web. */
function relativeTime(value: string): string {
  const timestamp = new Date(value).getTime();
  if (Number.isNaN(timestamp)) return '';
  const minutes = Math.round((Date.now() - timestamp) / 60_000);
  if (minutes < 1) return 'recién';
  if (minutes < 60) return `hace ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `hace ${hours} h`;
  const days = Math.round(hours / 24);
  if (days < 30) return `hace ${days} d`;
  return new Date(timestamp).toLocaleDateString('es-AR', { day: 'numeric', month: 'short', year: 'numeric' });
}

export default function NotificationsScreen() {
  const theme = useTheme();
  const sp = useSp();
  const { user, restoring, apiFetch } = useAuth();

  const [data, setData] = useState<NotificationsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!user) {
      setData(null);
      setError(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const response = await apiFetch('/api/notifications');
      const result = await response.json() as NotificationsResponse;
      if (!response.ok) throw new Error(result.error || 'No pudimos cargar tus notificaciones.');
      setData(result);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No pudimos cargar tus notificaciones.');
    } finally {
      setLoading(false);
    }
  }, [apiFetch, user]);

  useFocusEffect(useCallback(() => {
    void refresh();
  }, [refresh]));

  const items = data?.items ?? [];
  const unreadCount = data?.unreadCount ?? 0;
  const totalCount = data?.totalCount ?? 0;
  const signedIn = Boolean(user) && !restoring;

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <Stack.Screen options={{ headerShown: false }} />
      {/* No "Leer todo": the endpoint is read-only and stores no read state, so
          a link here could only pretend. */}
      <TopBar title="Notificaciones" onBack={() => router.back()} />

      <ScrollView
        contentContainerStyle={{
          width: '100%',
          maxWidth: 760,
          alignSelf: 'center',
          flexGrow: 1,
          paddingBottom: 60,
        }}
        showsVerticalScrollIndicator={false}
      >
        <View style={{ paddingHorizontal: sp(16), paddingTop: sp(4) }}>
          {signedIn && !loading && !error ? (
            <Text size={12} weight="700" color={theme.textMuted}>
              {unreadCount} <Text size={12} weight="700" color={theme.primary}>sin leer</Text>
              {` · ${totalCount} total`}
            </Text>
          ) : null}
        </View>

        <View style={{ paddingHorizontal: sp(16), paddingTop: sp(12), gap: sp(8) }}>
          {!signedIn && !restoring ? (
            <Card>
              <View style={{ alignItems: 'center', gap: sp(10), paddingVertical: sp(12) }}>
                <View
                  style={{
                    width: 56,
                    height: 56,
                    borderRadius: 18,
                    backgroundColor: theme.cardSoft,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Icon name="bell" size={26} color={theme.primary} />
                </View>
                <Eyebrow color={theme.primary} size={11}>
                    Zona privada
                  </Eyebrow>
                <Text display weight="800" size={20} style={{ textAlign: 'center' }}>
                  Iniciá sesión para ver tus notificaciones.
                </Text>
                <Button
                  label="Ir a mi perfil"
                  icon="profile"
                  full
                  onPress={() => router.push('/(tabs)/perfil')}
                />
              </View>
            </Card>
          ) : loading && !data ? (
            <Card>
              <View style={{ minHeight: 160, alignItems: 'center', justifyContent: 'center', gap: 10 }}>
                <ActivityIndicator color={theme.primary} />
                <Text size={13} color={theme.textMuted}>
                  Cargando tus notificaciones…
                </Text>
              </View>
            </Card>
          ) : error ? (
            <Card>
              <View style={{ alignItems: 'center', gap: sp(10), paddingVertical: sp(12) }}>
                <Icon name="bell" size={26} color={theme.danger} />
                <Text size={13} color={theme.textMuted} style={{ textAlign: 'center' }}>
                  {error}
                </Text>
                <Button label="Reintentar" size="sm" variant="ghost" onPress={() => void refresh()} />
              </View>
            </Card>
          ) : items.length === 0 ? (
            <Card>
              <View style={{ alignItems: 'center', gap: sp(10), paddingVertical: sp(16) }}>
                <View
                  style={{
                    width: 56,
                    height: 56,
                    borderRadius: 18,
                    backgroundColor: theme.cardSoft,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Icon name="bell" size={26} color={theme.textDim} />
                </View>
                <Text display weight="800" size={20} style={{ textAlign: 'center' }}>
                  Todavía no tenés notificaciones
                </Text>
                <Text size={13} color={theme.textMuted} style={{ textAlign: 'center' }}>
                  Cuando alguien publique un reto o acepte el tuyo, lo vas a ver acá.
                </Text>
                <Button
                  label="Ir a mis grupos"
                  icon="users"
                  full
                  onPress={() => router.push('/(tabs)/squads')}
                />
              </View>
            </Card>
          ) : (
            items.map((item) => {
              const { icon, color } = typeStyle(theme, item.type);
              const openChallenge =
                item.type === 'challenge' && item.challengeId ? item.challengeId : null;

              return (
                <Card
                  key={item.id}
                  onPress={openChallenge ? () => router.push(`/challenge/${openChallenge}`) : undefined}
                  style={[
                    { padding: sp(12), borderRadius: 14 },
                    item.unread
                      ? { backgroundColor: `${theme.primary}0d`, borderColor: `${theme.primary}33` }
                      : null,
                  ]}
                >
                  {item.unread ? (
                    <View
                      style={{
                        position: 'absolute',
                        top: 10,
                        right: 10,
                        width: 8,
                        height: 8,
                        borderRadius: 4,
                        backgroundColor: theme.primary,
                      }}
                    />
                  ) : null}

                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: sp(12) }}>
                    {item.userName ? (
                      <AvatarFrame name={item.userName} size={44} />
                    ) : (
                      <View
                        style={{
                          width: 44,
                          height: 44,
                          borderRadius: 12,
                          backgroundColor: `${color}22`,
                          borderWidth: 1,
                          borderColor: `${color}55`,
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        <Icon name={icon} size={20} color={color} />
                      </View>
                    )}

                    <View style={{ flex: 1, gap: 3 }}>
                      <Text size={13} style={{ lineHeight: 19 }}>
                        {item.userName ? (
                          <Text weight="700" size={13}>
                            {`${item.userName} `}
                          </Text>
                        ) : null}
                        {item.text}
                      </Text>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                        <Text size={11} color={theme.textDim}>
                          {relativeTime(item.createdAt)}
                        </Text>
                        {item.starsDelta !== null ? (
                          <>
                            <Text size={11} color={theme.textDim}>
                              ·
                            </Text>
                            <StarsValue value={item.starsDelta} size={11} />
                          </>
                        ) : null}
                      </View>
                    </View>

                    {openChallenge ? (
                      <Button
                        label="Ver"
                        size="sm"
                        variant="secondary"
                        onPress={() => router.push(`/challenge/${openChallenge}`)}
                      />
                    ) : null}
                  </View>
                </Card>
              );
            })
          )}

          {error && data ? (
            <View style={{ alignItems: 'center', paddingTop: sp(8) }}>
              <Text size={11} color={theme.danger}>
                {error}
              </Text>
              <Pressable onPress={() => void refresh()} hitSlop={8} style={{ paddingTop: sp(6) }}>
                <Text display weight="800" size={12} color={theme.primary}>
                  Reintentar →
                </Text>
              </Pressable>
            </View>
          ) : null}
        </View>
      </ScrollView>
    </View>
  );
}