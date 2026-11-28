import { useCallback, useState } from 'react';
import { Modal, Pressable, ScrollView, TextInput, View } from 'react-native';

import { useAuth } from './AuthContext';
import { useSp, useTheme } from '@/theme';
import { Button, Card, Eyebrow, Icon, IconButton, Text } from '@/components/ui';

/**
 * Reporting something.
 *
 * Three things this screen is careful about, because getting them wrong is how a
 * reporting feature becomes one nobody uses:
 *
 *   - It never promises a timeline. "We look at it by hand" is true; "we will
 *     respond in 24 hours" would be a promise the app cannot keep.
 *   - It says what happens next in plain words, not a legal paragraph.
 *   - It asks for a reason before it asks for words. Most people pick a reason
 *     and stop, and that is a complete report.
 */

type Reason = { key: string; label: string };

export type ReportTarget = { kind: 'challenge' | 'evidence' | 'user'; id: string; label: string };

export function ReportButton({ target }: { target: ReportTarget }) {
  const theme = useTheme();
  const { apiFetch } = useAuth();
  const [open, setOpen] = useState(false);
  const [reasons, setReasons] = useState<Reason[]>([]);
  const [reason, setReason] = useState<string | null>(null);
  const [details, setDetails] = useState('');
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const needsDetails = reason === 'other';

  const close = useCallback(() => {
    setOpen(false);
    setReason(null);
    setDetails('');
    setError(null);
    setDone(null);
  }, []);

  const submit = useCallback(async () => {
    if (!reason) return;
    setSending(true);
    setError(null);
    try {
      const response = await apiFetch('/api/reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          [target.kind === 'challenge' ? 'challengeId'
            : target.kind === 'evidence' ? 'evidenceId'
              : 'userId']: target.id,
          reason,
          details: details.trim() || undefined,
        }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error ?? 'No pudimos registrar el reporte.');
      }
      const body = (await response.json()) as { message?: string };
      setDone(body.message ?? 'Gracias. Lo revisamos a mano.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No pudimos registrar el reporte.');
    } finally {
      setSending(false);
    }
  }, [apiFetch, details, reason, target.id, target.kind]);

  return (
    <>
      <IconButton
        name="flag"
        onPress={() => {
          setOpen(true);
          // The reasons come from the server: the client must not be able to
          // offer a reason the backend would refuse.
          if (reasons.length === 0) {
            void apiFetch('/api/reports/reasons')
              .then((response) => (response.ok ? response.json() : null))
              .then((body: { reasons?: Reason[] } | null) => {
                if (body?.reasons) setReasons(body.reasons);
              })
              .catch(() => setError('No pudimos cargar los motivos.'));
          }
        }}
      />

      <Modal visible={open} transparent animationType="slide" onRequestClose={close}>
        <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.7)', justifyContent: 'flex-end' }}>
          <View
            style={{
              backgroundColor: theme.bg,
              borderTopLeftRadius: 24,
              borderTopRightRadius: 24,
              paddingTop: 20,
              paddingBottom: 34,
              paddingHorizontal: 18,
              gap: 14,
              maxHeight: '86%',
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <View style={{ flex: 1 }}>
                <Eyebrow color={theme.primary}>Reportar</Eyebrow>
                <Text display weight="800" size={17} numberOfLines={1}>
                  {target.label}
                </Text>
              </View>
              <IconButton name="close" onPress={close} />
            </View>

            {done ? (
              <Card style={{ gap: 12 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <Icon name="check" size={20} color={theme.gold} />
                  <Text display weight="800" size={15}>{done}</Text>
                </View>
                <Text size={13} color={theme.textMuted} style={{ lineHeight: 20 }}>
                  Una persona del equipo lo va a mirar. La persona que reportaste no se entera de que
                  fuiste vos, y vos no vas a ver más avisos sobre esto.
                </Text>
                <Button label="Cerrar" onPress={close} full />
              </Card>
            ) : (
              <ScrollView contentContainerStyle={{ gap: 10 }} showsVerticalScrollIndicator={false}>
                <Text size={13} color={theme.textMuted} style={{ lineHeight: 20 }}>
                  Contanos qué está mal. No hace falta que sea una explicación larga.
                </Text>

                {reasons.map((option: Reason) => {
                  const selected = reason === option.key;
                  return (
                    <Pressable
                      key={option.key}
                      onPress={() => setReason(option.key)}
                      accessibilityRole="radio"
                      accessibilityState={{ selected }}
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 12,
                        paddingVertical: 13,
                        paddingHorizontal: 14,
                        borderRadius: 14,
                        backgroundColor: selected ? theme.cardSoft : 'transparent',
                        borderWidth: 1,
                        borderColor: selected ? theme.primary : theme.border,
                      }}
                    >
                      <Icon
                        name={selected ? 'check' : 'flag'}
                        size={16}
                        color={selected ? theme.primary : theme.textDim}
                      />
                      <Text size={14} weight={selected ? '700' : '500'} style={{ flex: 1 }}>
                        {option.label}
                      </Text>
                    </Pressable>
                  );
                })}

                {needsDetails ? (
                  <Card style={{ gap: 10 }}>
                    <Text size={13} color={theme.textMuted} style={{ lineHeight: 19 }}>
                      Contanos un poco más qué pasó, con tus palabras.
                    </Text>
                    <TextInput
                      value={details}
                      onChangeText={setDetails}
                      multiline
                      maxLength={1000}
                      placeholder="Escribí acá…"
                      placeholderTextColor={theme.textDim}
                      accessibilityLabel="Contanos qué pasó"
                      style={{
                        minHeight: 88,
                        borderRadius: 12,
                        borderWidth: 1,
                        borderColor: theme.border,
                        backgroundColor: theme.cardSoft,
                        padding: 12,
                        color: theme.text,
                        fontSize: 13,
                        lineHeight: 19,
                        textAlignVertical: 'top',
                      }}
                    />
                  </Card>
                ) : null}

                {error ? <Text size={12} color={theme.danger}>{error}</Text> : null}

                <Button
                  label="Enviar el reporte"
                  onPress={() => void submit()}
                  loading={sending}
                  disabled={!reason || (needsDetails && details.trim().length === 0)}
                  full
                />
                <Button label="Cancelar" variant="ghost" onPress={close} full />
              </ScrollView>
            )}
          </View>
        </View>
      </Modal>
    </>
  );
}
