import { useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { useAuth } from '@/auth/AuthContext';
import { useWallet } from '@/auth/useWallet';
import { useSp, useTheme, RADIUS } from '@/theme';
import {
  AvatarFrame,
  Button,
  Card,
  Eyebrow,
  Icon,
  IconButton,
  SectionHeader,
  StarCoin,

  Text,
  TopBar,
} from '@/components/ui';

const historyMeta: Record<string, { label: string; icon: 'medal' | 'sword' | 'star' | 'gift' | 'wallet' }> = {
  signup_grant: { label: 'Regalo de bienvenida', icon: 'gift' },
  legacy_opening_import: { label: 'Saldo inicial', icon: 'wallet' },
  stake_reservation: { label: 'Stars reservadas (reto viejo)', icon: 'sword' },
  stake_release: { label: 'Stars devueltas', icon: 'wallet' },
  duel_payout: { label: 'Duelo ganado (reto viejo)', icon: 'medal' },
  weekly_reward: { label: 'Stars del reto semanal', icon: 'medal' },
  duel_reward: { label: 'Stars por jugar un duelo', icon: 'sword' },
  shop_purchase: { label: 'Compra en la tienda', icon: 'star' },
};

function formatDelta(value: number) {
  if (value === 0) return '0';
  return `${value > 0 ? '+' : '−'}${Math.abs(value).toLocaleString('es-AR')}`;
}

export default function ProfileScreen() {
  const theme = useTheme();
  const sp = useSp();
  const { user, restoring, busy, sessionError, register, login, logout } = useAuth();
  const { wallet, loading: walletLoading, error: walletError, refresh: refreshWallet } = useWallet();

  const [isRegistering, setIsRegistering] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [adultConfirmed, setAdultConfirmed] = useState(false);
  const [adultError, setAdultError] = useState<string | null>(null);

  async function submit() {
    setFormError(null);
    setAdultError(null);
    if (isRegistering && !adultConfirmed) {
      setAdultError('Challex es solo para mayores de 18.');
      return;
    }
    if (isRegistering && password !== confirmPassword) {
      setFormError('Las contraseñas no coinciden.');
      return;
    }
    try {
      if (isRegistering) await register({ displayName, email, password, adultConfirmed });
      else await login({ email, password });
      setPassword('');
      setConfirmPassword('');
    } catch (error) {
      setFormError(error instanceof Error ? error.message : 'No se pudo completar el ingreso.');
    }
  }

  async function signOut() {
    setFormError(null);
    try {
      await logout();
    } catch {
      setFormError('Se cerró la sesión en este dispositivo, pero no pudimos avisarle al servidor.');
    }
  }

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

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <TopBar title="Mi perfil" right={<IconButton name="gear" onPress={() => undefined} />} />

      <ScrollView
        contentContainerStyle={{
          width: '100%',
          maxWidth: 760,
          alignSelf: 'center',
          flexGrow: 1,
          paddingBottom: 120,
        }}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {restoring ? (
          <View style={{ padding: sp(16) }}>
            <Card>
              <View style={{ minHeight: 160, alignItems: 'center', justifyContent: 'center', gap: 10 }}>
                <ActivityIndicator color={theme.primary} />
                <Text size={13} color={theme.textMuted}>
                  Cargando tu perfil…
                </Text>
              </View>
            </Card>
          </View>
        ) : user ? (
          <View>
            {/* Identity hero — spec 7.9 */}
            <View style={{ paddingHorizontal: sp(16) }}>
              <Card variant="hot">
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: sp(14) }}>
                  <AvatarFrame name={user.displayName} size={72} frame="pro" online />
                  <View style={{ flex: 1, gap: 5 }}>
                    <Text display weight="800" size={24} numberOfLines={1}>
                      {user.displayName}
                    </Text>
                    <Text size={13} color={theme.textMuted} numberOfLines={1}>
                      {user.email}
                    </Text>
                  </View>
                </View>
              </Card>
            </View>

            {/* Balance — spec 7.11 */}
            <View style={{ marginTop: sp(20) }}>
              <SectionHeader title="Tu balance" />
              <View style={{ paddingHorizontal: sp(16) }}>
                <Card variant="hot" style={{ overflow: 'hidden' }}>
                  <LinearGradient
                    colors={['rgba(255,212,61,0.18)', 'rgba(255,107,31,0.08)']}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 1 }}
                    style={{ position: 'absolute', inset: 0 }}
                  />
                  <Eyebrow color={theme.gold} size={11} tracking={0.1}>
                    Tu balance
                  </Eyebrow>
                  {walletLoading && !wallet ? (
                    <ActivityIndicator color={theme.gold} style={{ marginTop: 12 }} />
                  ) : wallet ? (
                    <>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: sp(12), marginTop: sp(12) }}>
                        <StarCoin size={36} glow />
                        <Text display weight="900" size={42} color={theme.gold} tracking={-0.03}>
                          {wallet.availableStars.toLocaleString('es-AR')}
                        </Text>
                      </View>
                      <Text size={13} color={theme.textMuted} style={{ marginTop: 4 }}>
                        Stars disponibles
                      </Text>

                      <View style={{ flexDirection: 'row', gap: sp(10), marginTop: sp(16) }}>
                        <View
                          style={{
                            flex: 1,
                            backgroundColor: 'rgba(0,0,0,0.25)',
                            borderRadius: 10,
                            padding: sp(12),
                            gap: 6,
                          }}
                        >
                          <Eyebrow>Bloqueadas</Eyebrow>
                          <Text display weight="800" size={18} color={theme.gold}>
                            {wallet.reservedStars.toLocaleString('es-AR')}
                          </Text>
                        </View>
                        <View
                          style={{
                            flex: 1,
                            backgroundColor: 'rgba(0,0,0,0.25)',
                            borderRadius: 10,
                            padding: sp(12),
                            gap: 6,
                          }}
                        >
                          <Eyebrow>Movimientos</Eyebrow>
                          <Text display weight="800" size={18}>
                            {wallet.history.length}
                          </Text>
                        </View>
                      </View>
                    </>
                  ) : (
                    <View style={{ marginTop: 12, gap: 10 }}>
                      <Text size={12} color={theme.danger}>
                        {walletError || 'No pudimos cargar tu wallet.'}
                      </Text>
                      <Button label="Reintentar" size="sm" variant="ghost" onPress={() => void refreshWallet()} />
                    </View>
                  )}
                </Card>
              </View>
            </View>

            {/* Movements — spec 5.22 */}
            <View style={{ marginTop: sp(20) }}>
              <SectionHeader title="Movimientos" subtitle="Cada movimiento sale del ledger" />
              <View style={{ paddingHorizontal: sp(16), gap: sp(10) }}>
                {wallet?.history.length ? (
                  wallet.history.map((movement) => {
                    const meta = historyMeta[movement.eventType] ?? { label: 'Movimiento de Stars', icon: 'star' as const };
                    return (
                      <Card key={movement.id} style={{ paddingVertical: sp(12) }}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: sp(12) }}>
                          <View
                            style={{
                              width: 36,
                              height: 36,
                              borderRadius: 10,
                              backgroundColor: `${theme.primary}22`,
                              borderWidth: 1,
                              borderColor: `${theme.primary}44`,
                              alignItems: 'center',
                              justifyContent: 'center',
                            }}
                          >
                            <Icon name={meta.icon} size={18} color={theme.primary} />
                          </View>
                          <View style={{ flex: 1, gap: 3 }}>
                            <Text weight="700" size={13} numberOfLines={1}>
                              {meta.label}
                            </Text>
                            <Text size={11} color={theme.textDim} numberOfLines={1}>
                              {movement.challengeTitle || new Date(movement.createdAt).toLocaleString('es-AR')}
                            </Text>
                            <Text mono size={10} color={theme.textMuted}>
                              Disp. {formatDelta(movement.availableDelta)} · Res. {formatDelta(movement.reservedDelta)}
                            </Text>
                          </View>
                        </View>
                      </Card>
                    );
                  })
                ) : wallet && !walletLoading ? (
                  <Card>
                    <Text size={13} color={theme.textMuted}>
                      Todavía no hay movimientos.
                    </Text>
                  </Card>
                ) : null}
                {walletError && wallet ? (
                  <Text size={11} color={theme.danger}>
                    {walletError}
                  </Text>
                ) : null}
              </View>
            </View>

            <View style={{ paddingHorizontal: sp(16), marginTop: sp(20), gap: sp(10) }}>
              <Button label="Encontrá tu próximo reto" icon="sword" full onPress={() => router.push('/(tabs)/retos')} />
              {/* Friends used to be reached only from the Ranking tab, which the MVP hides. */}
              <Button label="Ver mis amigos" icon="users" variant="secondary" full onPress={() => router.push('/amigos')} />
              {formError ? (
                <Text size={12} color={theme.danger}>
                  {formError}
                </Text>
              ) : null}
              <Button label="Cerrar sesión" variant="ghost" full loading={busy} onPress={() => void signOut()} />
            </View>
          </View>
        ) : (
          <View style={{ paddingHorizontal: sp(16), paddingTop: sp(10) }}>
            <Card>
              <View style={{ alignItems: 'center', gap: sp(8), marginBottom: sp(20) }}>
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
                  <Icon name={isRegistering ? 'sword' : 'home'} size={26} color={theme.primary} />
                </View>
                <Eyebrow color={theme.primary} size={11}>
                  {isRegistering ? 'Sumate a la comunidad' : 'Volvé a la cancha'}
                </Eyebrow>
                <Text display weight="800" size={26} style={{ textAlign: 'center' }}>
                  {isRegistering ? 'Creá tu cuenta.' : 'Iniciá sesión.'}
                </Text>
                <Text size={13} color={theme.textMuted} style={{ textAlign: 'center' }}>
                  {isRegistering ? 'Empezá con 500 Stars de regalo.' : 'Tus retos y Stars te están esperando.'}
                </Text>
              </View>

              {isRegistering ? (
                <View style={{ gap: sp(14), marginBottom: sp(16) }}>
                  <View style={{ gap: 7 }}>
                    <Eyebrow>Nombre</Eyebrow>
                    <TextInput
                      value={displayName}
                      onChangeText={setDisplayName}
                      placeholder="Cómo te llamamos"
                      placeholderTextColor={theme.textDim}
                      autoCapitalize="words"
                      maxLength={40}
                      style={inputStyle}
                      returnKeyType="next"
                    />
                  </View>
                  <View style={{ gap: 7 }}>
                    <Eyebrow>Email</Eyebrow>
                    <TextInput
                      value={email}
                      onChangeText={setEmail}
                      placeholder="vos@ejemplo.com"
                      placeholderTextColor={theme.textDim}
                      autoCapitalize="none"
                      autoCorrect={false}
                      keyboardType="email-address"
                      textContentType="emailAddress"
                      style={inputStyle}
                      returnKeyType="next"
                    />
                  </View>
                  <View style={{ gap: 7 }}>
                    <Eyebrow>Contraseña</Eyebrow>
                    <TextInput
                      value={password}
                      onChangeText={setPassword}
                      placeholder="Mínimo 8 caracteres"
                      placeholderTextColor={theme.textDim}
                      autoCapitalize="none"
                      secureTextEntry
                      textContentType={isRegistering ? 'newPassword' : 'password'}
                      style={inputStyle}
                      returnKeyType={isRegistering ? 'next' : 'go'}
                      onSubmitEditing={() => {
                        if (!isRegistering) void submit();
                      }}
                    />
                  </View>
                  {isRegistering ? (
                    <View style={{ gap: 7 }}>
                      <Eyebrow>Repetí la contraseña</Eyebrow>
                      <TextInput
                        value={confirmPassword}
                        onChangeText={setConfirmPassword}
                        placeholder="Escribila otra vez"
                        placeholderTextColor={theme.textDim}
                        autoCapitalize="none"
                        secureTextEntry
                        textContentType="newPassword"
                        style={inputStyle}
                        returnKeyType="go"
                        onSubmitEditing={() => void submit()}
                      />
                    </View>
                  ) : null}
                  {isRegistering ? (
                    <View style={{ gap: 6 }}>
                      <Pressable
                        accessibilityRole="checkbox"
                        accessibilityState={{ checked: adultConfirmed }}
                        accessibilityLabel="Tengo 18 años o más"
                        onPress={() => {
                          setAdultConfirmed(!adultConfirmed);
                          setAdultError(null);
                        }}
                        style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 }}
                      >
                        <View
                          style={{
                            width: 22,
                            height: 22,
                            borderRadius: 6,
                            borderWidth: 2,
                            borderColor: adultConfirmed ? theme.primary : theme.textDim,
                            backgroundColor: adultConfirmed ? theme.primary : 'transparent',
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}
                        >
                          {adultConfirmed ? <Text size={14} weight="800" color={theme.bg}>✓</Text> : null}
                        </View>
                        <Text size={14} color={theme.text}>Tengo 18 años o más</Text>
                      </Pressable>
                      {adultError ? (
                        <Text size={12} color={theme.danger}>{adultError}</Text>
                      ) : null}
                    </View>
                  ) : null}
                </View>
              ) : (
                <View style={{ gap: sp(14), marginBottom: sp(16) }}>
                  <View style={{ gap: 7 }}>
                    <Eyebrow>Email</Eyebrow>
                    <TextInput
                      value={email}
                      onChangeText={setEmail}
                      placeholder="vos@ejemplo.com"
                      placeholderTextColor={theme.textDim}
                      autoCapitalize="none"
                      autoCorrect={false}
                      keyboardType="email-address"
                      textContentType="emailAddress"
                      style={inputStyle}
                      returnKeyType="next"
                    />
                  </View>
                  <View style={{ gap: 7 }}>
                    <Eyebrow>Contraseña</Eyebrow>
                    <TextInput
                      value={password}
                      onChangeText={setPassword}
                      placeholder="Mínimo 8 caracteres"
                      placeholderTextColor={theme.textDim}
                      autoCapitalize="none"
                      secureTextEntry
                      textContentType="password"
                      style={inputStyle}
                      returnKeyType="go"
                      onSubmitEditing={() => void submit()}
                    />
                  </View>
                </View>
              )}

              {formError || sessionError ? (
                <Text size={12} color={theme.danger} style={{ marginBottom: sp(12) }}>
                  {formError || sessionError}
                </Text>
              ) : null}

              <Button
                label={isRegistering ? 'Crear cuenta' : 'Entrar'}
                loading={busy}
                full
                onPress={() => void submit()}
              />

              <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 5, marginTop: sp(16) }}>
                <Text size={12} color={theme.textMuted}>
                  {isRegistering ? '¿Ya tenés cuenta?' : '¿Sos nuevo por acá?'}
                </Text>
                <Pressable
                  onPress={() => {
                    setIsRegistering(!isRegistering);
                    setFormError(null);
                    setAdultConfirmed(false);
                    setAdultError(null);
                  }}
                >
                  <Text display weight="800" size={12} color={theme.primary}>
                    {isRegistering ? 'Iniciá sesión' : 'Crear cuenta'}
                  </Text>
                </Pressable>
              </View>
            </Card>
          </View>
        )}
      </ScrollView>
    </View>
  );
}

