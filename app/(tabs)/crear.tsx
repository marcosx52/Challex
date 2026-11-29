import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, TextInput, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useAuth } from '@/auth/AuthContext';
import { challengeTopics } from '@/constants/challengeTopics';
import { useSp, useTheme, RADIUS, TYPE } from '@/theme';
import {
  AvatarFrame,
  Button,
  Card,
  CategoryTag,
  Eyebrow,
  Icon,
  SectionHeader,
  StarsValue,
  Text,
  TopBar,
} from '@/components/ui';

const categories = challengeTopics;

type CreatedChallenge = { id: string };
type TimingPreset = 'immediate' | 'next_hour' | 'daily' | 'weekly';

const stakes = [50, 100, 250, 500];

const inspirations: {
  id: string;
  title: string;
  description: string;
  category: string;
  emoji: string;
  timing: TimingPreset;
}[] = [
  { id: 'focus', title: 'Entregable a tiempo', description: 'Terminá tu informe antes de las 17:00. Confirmen la entrega sin mostrar el contenido ni datos confidenciales.', category: 'study', emoji: '🗂️', timing: 'daily' },
  { id: 'scene', title: 'Escena de película', description: 'Recreá una escena conocida con tres objetos que tengas en casa. Puntúan creatividad y parecido.', category: 'video', emoji: '🎬', timing: 'daily' },
  { id: 'move', title: 'Sprint de 60 segundos', description: 'Elegí un movimiento seguro y hacé tantas repeticiones correctas como puedas en un minuto.', category: 'fitness', emoji: '💪', timing: 'immediate' },
  { id: 'route', title: 'Dos puntos, un reto', description: 'Elegí dos puntos cercanos y seguros. Filmá parado antes y al llegar; durante el trayecto guardá el teléfono y respetá el tránsito.', category: 'city', emoji: '📍', timing: 'daily' },
  { id: 'invite', title: '¿Te sumás al plan?', description: 'Invitá a alguien a un evento o feria esta semana y compartí su respuesta con su permiso.', category: 'social', emoji: '🎟️', timing: 'weekly' },
  { id: 'photo', title: 'Un color, cinco fotos', description: 'Encontrá cinco tonos del mismo color por tu barrio. Gana la serie más original.', category: 'photo', emoji: '📸', timing: 'daily' },
  { id: 'draw', title: 'Objeto de otro planeta', description: 'Dibujá un objeto de tu casa como si viniera de otro mundo. Cinco minutos; cualquier material vale.', category: 'art', emoji: '🎨', timing: 'daily' },
  { id: 'trivia', title: 'Dato relámpago', description: 'Hacé una pregunta de cultura general. Cada persona tiene 30 segundos para responder.', category: 'trivia', emoji: '⚡', timing: 'immediate' },
  { id: 'discover', title: 'Explorá tres cuadras', description: 'Encontrá tres detalles que nunca habías visto. Compartí el paseo sin mostrar direcciones ni personas.', category: 'city', emoji: '🧭', timing: 'daily' },
  { id: 'boss', title: 'Jefe final', description: 'Acuerden el mismo juego y nivel. Superalo sin perder vidas y compartí la pantalla final.', category: 'gaming', emoji: '🎮', timing: 'daily' },
  { id: 'poster', title: 'Afiche de una peli inventada', description: 'Inventá el título y dibujá un afiche en diez minutos con lo que tengas. Gana la idea más original.', category: 'art', emoji: '🎞️', timing: 'daily' },
  { id: 'focus25', title: 'Un bloque de foco', description: 'Elegí una tarea propia y trabajá 25 minutos sin interrupciones. Mostrá el resultado sin revelar datos privados.', category: 'study', emoji: '⏱️', timing: 'immediate' },
  { id: 'teach', title: 'Enseñalo en 30 segundos', description: 'Explicá un tema que conozcas en medio minuto. La otra persona resume la idea en una frase.', category: 'trivia', emoji: '🎙️', timing: 'immediate' },
  { id: 'still-life', title: 'Foto de bodegón casero', description: 'Componé una foto con tres objetos y una sola fuente de luz. No muestres documentos ni espacios privados.', category: 'photo', emoji: '💡', timing: 'daily' },
  { id: 'invite-two', title: 'Plan con invitación', description: 'Elegí un evento público y preguntale a alguien si quiere acompañarte. Sin compras ni presión; compartí la respuesta con permiso.', category: 'social', emoji: '🎫', timing: 'weekly' },
  { id: 'movement', title: 'Pausa activa a tu ritmo', description: 'En un lugar despejado, elegí tres movimientos cómodos y repetilos durante un minuto. Cada quien puede adaptar el reto.', category: 'habit', emoji: '🧘', timing: 'immediate' },
  { id: 'soundtrack', title: 'Adiviná la película', description: 'Describí una película con tres pistas sin decir nombres propios ni contar el final. La otra persona tiene 30 segundos.', category: 'music', emoji: '🍿', timing: 'immediate' },
];

const timings: { id: TimingPreset; label: string; description: string }[] = [
  { id: 'immediate', label: '24 horas', description: 'Empieza al aceptar · dura un día' },
  { id: 'next_hour', label: 'Próxima hora', description: 'Empieza en la próxima hora en punto · dura 1 hora' },
  { id: 'daily', label: 'Diario', description: 'Dura 24 horas desde la aceptación' },
  { id: 'weekly', label: 'Semanal', description: 'Dura 7 días desde la aceptación' },
];

function nextLocalFullHour(now: Date, timeZone: string) {
  const currentMinute = Math.floor(now.getTime() / 60_000) * 60_000;
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  });
  for (let minute = currentMinute + 60_000; minute <= currentMinute + 4 * 60 * 60_000; minute += 60_000) {
    const parts = Object.fromEntries(
      formatter.formatToParts(new Date(minute)).map(({ type, value }) => [type, value]),
    );
    if (parts.minute === '00' && parts.second === '00') return new Date(minute);
  }
  return new Date(currentMinute + 60 * 60_000);
}

function formatLocalDate(date: Date, timeZone: string) {
  return new Intl.DateTimeFormat('es-AR', {
    year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone,
  }).format(date);
}

export default function CreateChallengeScreen() {
  const theme = useTheme();
  const sp = useSp();
  const { user, restoring, apiFetch } = useAuth();
  // A rematch arrives with the tied duel's reto, so it can be thrown again in one tap.
  const rematch = useLocalSearchParams<{ rematchTitle?: string; rematchDescription?: string; rematchCategory?: string }>();

  const [title, setTitle] = useState(() => rematch.rematchTitle ?? '');
  const [description, setDescription] = useState(() => rematch.rematchDescription ?? '');
  const [category, setCategory] = useState(() => (
    challengeTopics.some((topic) => topic.id === rematch.rematchCategory) ? rematch.rematchCategory! : 'fitness'
  ));
  const [selectedInspiration, setSelectedInspiration] = useState<string | null>(null);
  const [stakeStars, setStakeStars] = useState(50);
  const [timingPreset, setTimingPreset] = useState<TimingPreset>('immediate');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inspirationRailRef = useRef<ScrollView>(null);
  const [previewNow, setPreviewNow] = useState(() => new Date());
  const creatorTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Argentina/Buenos_Aires';

  // The tab stays mounted, so a second rematch has to overwrite the form too.
  useEffect(() => {
    if (!rematch.rematchTitle) return;
    // Syncing from the route params is the external update this effect exists for.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setTitle(rematch.rematchTitle);
    setDescription(rematch.rematchDescription ?? '');
    if (challengeTopics.some((topic) => topic.id === rematch.rematchCategory)) setCategory(rematch.rematchCategory!);
    setSelectedInspiration(null);
  }, [rematch.rematchTitle, rematch.rematchDescription, rematch.rematchCategory]);

  useEffect(() => {
    const timer = setInterval(() => setPreviewNow(new Date()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const timingPreview = useMemo(() => {
    const now = previewNow;
    const evidenceStartsAt = timingPreset === 'next_hour' ? nextLocalFullHour(now, creatorTimezone) : null;
    const acceptanceExpiresAt = evidenceStartsAt ?? new Date(now.getTime() + 24 * 60 * 60 * 1000);
    const duration = timings.find((item) => item.id === timingPreset)?.description ?? '';
    return { evidenceStartsAt, acceptanceExpiresAt, duration };
  }, [timingPreset, creatorTimezone, previewNow]);

  const selectedCategory = categories.find((item) => item.id === category) ?? categories[0];

  function applyInspiration(idea: (typeof inspirations)[number]) {
    setTitle(idea.title);
    setDescription(idea.description);
    setCategory(idea.category);
    setTimingPreset(idea.timing);
    setSelectedInspiration(idea.id);
    inspirationRailRef.current?.scrollTo({ x: Math.max(0, inspirations.indexOf(idea) * 185 - 66), animated: true });
    setError(null);
  }

  function drawInspiration() {
    const choices = inspirations.filter((idea) => idea.id !== selectedInspiration);
    applyInspiration(choices[Math.floor(Math.random() * choices.length)] ?? inspirations[0]);
  }

  async function publish() {
    setError(null);
    if (title.trim().length < 5 || description.trim().length < 10) {
      setError('Sumá un título de al menos 5 caracteres y una descripción de al menos 10.');
      return;
    }
    setBusy(true);
    try {
      const response = await apiFetch('/api/challenges', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, description, category, stakeStars, timingPreset, creatorTimezone }),
      });
      const result = (await response.json()) as CreatedChallenge & { error?: string };
      if (!response.ok) throw new Error(result.error || 'No se pudo publicar el reto.');
      router.push({ pathname: '/challenge/[id]', params: { id: result.id } });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo publicar el reto.');
    } finally {
      setBusy(false);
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
      <TopBar title="Nuevo reto" onBack={() => router.back()} />

      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView
          contentContainerStyle={{
            width: '100%',
            maxWidth: 760,
            alignSelf: 'center',
            paddingHorizontal: sp(16),
            paddingBottom: 120,
          }}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={{ marginBottom: sp(20) }}>
            <Text display weight="800" size={TYPE.stepTitle.fontSize} tracking={-0.02}>
              ¿Qué tipo de reto?
            </Text>
            <Text size={13} color={theme.textMuted} style={{ marginTop: 4 }}>
              Elegí una categoría para empezar.
            </Text>
          </View>

          {restoring ? (
            <Card>
              <View style={{ minHeight: 160, alignItems: 'center', justifyContent: 'center', gap: 10 }}>
                <ActivityIndicator color={theme.primary} />
                <Text size={13} color={theme.textMuted}>
                  Revisando tu cuenta…
                </Text>
              </View>
            </Card>
          ) : !user ? (
            <Card>
              <View style={{ alignItems: 'center', gap: sp(10), paddingVertical: sp(20) }}>
                <Icon name="lock" size={32} color={theme.primary} />
                <Text display weight="800" size={16} style={{ textAlign: 'center' }}>
                  Entrá para publicar
                </Text>
                <Text size={13} color={theme.textMuted} style={{ textAlign: 'center', lineHeight: 19 }}>
                  Necesitás una cuenta para que el reto quede asociado a tu perfil.
                </Text>
                <Button label="Iniciar sesión" onPress={() => router.push('/(tabs)/perfil')} />
              </View>
            </Card>
          ) : (
            <View>
              <Card>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: sp(12) }}>
                  <AvatarFrame name={user.displayName} size={44} frame="pro" />
                  <View style={{ flex: 1, gap: 3 }}>
                    <Eyebrow size={10}>Publicando como</Eyebrow>
                    <Text weight="700" size={14} numberOfLines={1}>
                      {user.displayName}
                    </Text>
                  </View>
                </View>
              </Card>

              {/* Idea starters — editable, they only fill the form */}
              <View style={{ marginTop: sp(20) }}>
                <SectionHeader
                  title="Dale una chispa"
                  subtitle="Ideas editables para retar cualquier día"
                  right={<Button label="Al azar" size="sm" variant="ghost" icon="sparkles" onPress={drawInspiration} />}
                />
                <ScrollView
                  ref={inspirationRailRef}
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={{ gap: sp(10), paddingRight: sp(16) }}
                >
                  {inspirations.map((idea) => {
                    const selected = selectedInspiration === idea.id;
                    const tone = categories.find((item) => item.id === idea.category)?.color ?? theme.primary;
                    return (
                      <Pressable
                        key={idea.id}
                        onPress={() => applyInspiration(idea)}
                        accessibilityRole="button"
                        accessibilityState={{ selected }}
                        accessibilityLabel={`Cargar idea: ${idea.title}`}
                        style={{
                          width: 177,
                          padding: sp(12),
                          borderRadius: RADIUS.button.sm,
                          borderWidth: selected ? 1.5 : 1,
                          borderColor: selected ? tone : theme.border,
                          backgroundColor: selected ? `${tone}22` : theme.card,
                          gap: 8,
                        }}
                      >
                        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                          <Text size={16}>{idea.emoji}</Text>
                          <Text display uppercase weight="800" size={9} tracking={0.04} color={tone}>
                            {selected ? 'En edición' : 'Usar idea ↗'}
                          </Text>
                        </View>
                        <Text display weight="800" size={12}>
                          {idea.title}
                        </Text>
                        <Text size={11} color={theme.textMuted} numberOfLines={2} style={{ lineHeight: 15 }}>
                          {idea.description}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              </View>

              {/* Form */}
              <View style={{ marginTop: sp(20), gap: sp(16) }}>
                <View style={{ gap: 7 }}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                    <Eyebrow>Título</Eyebrow>
                    <Text mono size={10} color={theme.textDim}>
                      {title.length}/100
                    </Text>
                  </View>
                  <TextInput
                    value={title}
                    onChangeText={setTitle}
                    placeholder="Ej: 30 flexiones en un minuto"
                    placeholderTextColor={theme.textDim}
                    maxLength={100}
                    style={inputStyle}
                    returnKeyType="next"
                  />
                </View>

                <View style={{ gap: 7 }}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                    <Eyebrow>Descripción</Eyebrow>
                    <Text mono size={10} color={theme.textDim}>
                      {description.length}/500
                    </Text>
                  </View>
                  <TextInput
                    value={description}
                    onChangeText={setDescription}
                    placeholder="Contá qué hay que hacer y cómo se completa el reto."
                    placeholderTextColor={theme.textDim}
                    maxLength={500}
                    multiline
                    textAlignVertical="top"
                    style={[inputStyle, { minHeight: 100, paddingTop: 14, lineHeight: 20 }]}
                  />
                </View>

                <View style={{ gap: sp(10) }}>
                  <Eyebrow>Categoría</Eyebrow>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: sp(8) }}>
                    {categories.map((item) => {
                      const selected = item.id === category;
                      return (
                        <Pressable
                          key={item.id}
                          onPress={() => setCategory(item.id)}
                          accessibilityRole="button"
                          accessibilityState={{ selected }}
                          style={{
                            minWidth: '47%',
                            flexGrow: 1,
                            padding: sp(12),
                            borderRadius: 16,
                            borderWidth: selected ? 1.5 : 1,
                            borderColor: selected ? item.color : theme.border,
                            backgroundColor: selected ? `${item.color}22` : theme.card,
                            gap: 8,
                          }}
                        >
                          <View
                            style={{
                              width: 44,
                              height: 44,
                              borderRadius: 12,
                              backgroundColor: item.color,
                              alignItems: 'center',
                              justifyContent: 'center',
                              boxShadow: `0px 4px 12px ${item.color}55`,
                            }}
                          >
                            <Text size={20}>{item.emoji}</Text>
                          </View>
                          <Text display weight="800" size={13} color={selected ? item.color : theme.text}>
                            {item.shortLabel}
                          </Text>
                          <Text size={10} color={theme.textMuted} numberOfLines={1}>
                            {item.subtitle}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>

                {/* Stake — spec 7.3, gold panel with total pot */}
                <View
                  style={{
                    borderRadius: 16,
                    borderWidth: 1.5,
                    borderColor: 'rgba(255,201,61,0.35)',
                    padding: sp(16),
                    gap: sp(14),
                  }}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                    <View style={{ gap: 6 }}>
                      <Eyebrow color={theme.gold} size={10}>
                        Tu apuesta
                      </Eyebrow>
                      <StarsValue value={stakeStars} size={24} glow />
                    </View>
                    <View style={{ alignItems: 'flex-end', gap: 6 }}>
                      <Eyebrow color={theme.gold} size={10}>
                        Pozo total
                      </Eyebrow>
                      <StarsValue value={stakeStars * 2} size={18} />
                    </View>
                  </View>
                  <View style={{ flexDirection: 'row', gap: sp(8) }}>
                    {stakes.map((amount) => {
                      const selected = amount === stakeStars;
                      return (
                        <Pressable
                          key={amount}
                          onPress={() => setStakeStars(amount)}
                          accessibilityRole="button"
                          accessibilityState={{ selected }}
                          style={{
                            flex: 1,
                            height: 30,
                            borderRadius: 8,
                            alignItems: 'center',
                            justifyContent: 'center',
                            backgroundColor: selected ? theme.gold : theme.cardSoft,
                          }}
                        >
                          <Text display weight="800" size={12} color={selected ? '#1A0F08' : theme.textMuted}>
                            {amount}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>

                <View style={{ gap: sp(10) }}>
                  <Eyebrow>Cuándo se juega</Eyebrow>
                  <View style={{ gap: sp(8) }}>
                    {timings.map((item) => {
                      const selected = item.id === timingPreset;
                      return (
                        <Pressable
                          key={item.id}
                          onPress={() => setTimingPreset(item.id)}
                          accessibilityRole="button"
                          accessibilityState={{ selected }}
                          style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: sp(12),
                            minHeight: 54,
                            paddingHorizontal: sp(14),
                            borderRadius: 14,
                            borderWidth: selected ? 1.5 : 1,
                            borderColor: selected ? theme.primary : theme.border,
                            backgroundColor: selected ? `${theme.primary}18` : theme.card,
                          }}
                        >
                          <View
                            style={{
                              width: 20,
                              height: 20,
                              borderRadius: 10,
                              borderWidth: 2,
                              borderColor: selected ? theme.primary : theme.border,
                              alignItems: 'center',
                              justifyContent: 'center',
                            }}
                          >
                            {selected ? (
                              <View
                                style={{
                                  width: 8,
                                  height: 8,
                                  borderRadius: 4,
                                  backgroundColor: theme.primary,
                                }}
                              />
                            ) : null}
                          </View>
                          <View style={{ flex: 1, gap: 3 }}>
                            <Text display weight="800" size={13} color={selected ? theme.primary : theme.text}>
                              {item.label}
                            </Text>
                            <Text size={11} color={theme.textMuted}>
                              {item.description}
                            </Text>
                          </View>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>

                <Card variant="soft" style={{ flexDirection: 'row', gap: sp(10) }}>
                  <Icon name="clock" size={18} color={theme.primary} />
                  <View style={{ flex: 1, gap: 4 }}>
                    <Text size={11} color={theme.textMuted} style={{ lineHeight: 16 }}>
                      {timingPreview.evidenceStartsAt
                        ? `Empieza ${formatLocalDate(timingPreview.evidenceStartsAt, creatorTimezone)} y se aceptan participantes hasta ese momento.`
                        : `${timingPreview.duration}. Si nadie acepta, el reto cierra ${formatLocalDate(timingPreview.acceptanceExpiresAt, creatorTimezone)}.`}
                    </Text>
                    <Text size={11} color={theme.textDim}>
                      Zona horaria: {creatorTimezone}. La apuesta queda reservada al publicar.
                    </Text>
                  </View>
                </Card>

                {/* Review — spec 7.3 step 4 */}
                <Card variant="hot">
                  <View style={{ gap: sp(10) }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                      <CategoryTag label={selectedCategory.shortLabel} color={selectedCategory.color} icon={selectedCategory.icon} />
                      <Text display uppercase weight="700" size={10} color={theme.textMuted} tracking={0.04}>
                        {timings.find((item) => item.id === timingPreset)?.label}
                      </Text>
                    </View>
                    <Text display weight="800" size={18} numberOfLines={2}>
                      {title || 'Tu reto aparecerá acá'}
                    </Text>
                    <View style={{ height: 1, backgroundColor: theme.border }} />
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                      <Text display uppercase weight="800" size={11} color={theme.textMuted} tracking={0.04}>
                        Tu apuesta
                      </Text>
                      <StarsValue value={stakeStars} size={15} />
                    </View>
                    <View
                      style={{
                        flexDirection: 'row',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        borderTopWidth: 1,
                        borderTopColor: theme.border,
                        paddingTop: sp(12),
                      }}
                    >
                      <Text display uppercase weight="800" size={13} tracking={0.04}>
                        Pozo total
                      </Text>
                      <StarsValue value={stakeStars * 2} size={18} glow />
                    </View>
                  </View>
                </Card>

                {error ? (
                  <Text size={12} color={theme.danger}>
                    {error}
                  </Text>
                ) : null}

                <Button label="Lanzar reto" icon="sword" size="lg" variant="gold" full loading={busy} onPress={() => void publish()} />
                <Text size={11} color={theme.textDim} style={{ textAlign: 'center' }}>
                  Las Stars se bloquean hasta que termine el reto.
                </Text>
              </View>
            </View>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}
