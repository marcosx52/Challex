import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, Share, StatusBar, View } from 'react-native';
import { Link, router, useLocalSearchParams } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import * as Linking from 'expo-linking';
import { LinearGradient } from 'expo-linear-gradient';
import { useAuth } from '@/auth/AuthContext';
import { ReportButton } from '@/auth/ReportButton';
import { useWallet } from '@/auth/useWallet';
import { ChallengeEvidenceMedia } from '@/components/ChallengeEvidenceMedia';
import { challengeTopics } from '@/constants/challengeTopics';
import { useSp, useTheme, stops } from '@/theme';
import { apiBaseUrl } from '@/constants/apiBase';
import { canShareDuelResult, duelResultMessage } from '@/lib/duelShare';
import { endSentence } from '@/lib/sentence';
import {
  AvatarFrame,
  Badge,
  Button,
  Card,
  CategoryTag,
  Eyebrow,
  GradientCard,
  Icon,
  StarsValue,
  Text,
  TopBar,
} from '@/components/ui';


const categoryInfo: Record<string, { label: string; emoji: string; color: string }> = Object.fromEntries(
  challengeTopics.map(({ id, shortLabel, emoji, color }) => [id, { label: shortLabel.toUpperCase(), emoji, color }]),
);

type Challenge = {
  id: string;
  title: string;
  description: string;
  category: string;
  visibility: string;
  rewardStars: number;
  stakeStars: number;
  timingPreset: 'immediate' | 'next_hour' | 'daily' | 'weekly' | null;
  creatorTimezone: string | null;
  acceptanceExpiresAt: string | null;
  evidenceStartsAt: string | null;
  startsAt: string;
  endsAt: string;
  creatorName?: string | null;
  creatorId?: string | null;
  // Every status the database can actually hold, so the screen can say
  // what really happened instead of guessing.
  status: 'open' | 'matched' | 'settled' | 'refunded' | 'cancelled' | 'expired';
  // Both showed up and the votes did not separate them: a shared trophy.
  tied?: boolean;
  // Stars this duel granted the viewer. Earned, never staked.
  starsEarned?: number;
  acceptedBy?: string | null;
  opponentName?: string | null;
  winnerUserId?: string | null;
  settledAt?: string | null;
  participationMode?: 'duel' | 'weekly';
  groupId?: string | null;
  groupName?: string | null;
};

type Evidence = {
  id: string; participantUserId: string; participantName: string; mediaType: string;
  submittedAt: string; hasMedia: boolean; voteCount: number; validCount: number;
  myVote: boolean | null; canVote: boolean; mediaUrl: string | null;
  eligibleVoters?: number | null;
};

/**
 * What the badge says about the duel.
 *
 * The badge used to read `visibility`, which is whether other people can see the
 * challenge and never changes once the duel exists — so a duel that had already
 * been paid out still read "ABIERTO". What a player actually needs is whether
 * it is still in play and who took it, so that is what this reads instead.
 */
function duelStatusLabel(challenge: Challenge, viewerId: string | null | undefined): string {
  switch (challenge.status) {
    case 'settled':
      if (!challenge.winnerUserId) return 'SIN GANADOR';
      return challenge.winnerUserId === viewerId ? 'GANASTE' : 'GANÓ OTRO';
    case 'refunded':
      return challenge.tied ? 'EMPATE' : 'REEMBOLSADO';
    case 'matched':
      return 'EN CURSO';
    case 'cancelled':
      return 'CANCELADO';
    case 'expired':
      return 'VENCIDO';
    default:
      return 'ABIERTO';
  }
}

/**
 * What the Stars panel says. Stars are earned now, never staked: a duel shows
 * what playing earns, and once it is over, what the viewer actually got.
 * Duels published before that change still show their stake.
 */
function starsEyebrow(challenge: Challenge): string {
  const over = challenge.status === 'settled' || challenge.status === 'refunded';
  if (over) return 'STARS QUE SUMASTE';
  if (challenge.stakeStars > 0) return 'STARS RESERVADAS (RETO VIEJO)';
  if (challenge.timingPreset) return 'GANAR SUMA';
  if (challenge.rewardStars > 0) return 'RECOMPENSA AL COMPLETARLO';
  return 'STARS';
}

function starsAmount(challenge: Challenge): number {
  if (challenge.status === 'settled' || challenge.status === 'refunded') return challenge.starsEarned ?? 0;
  if (challenge.stakeStars > 0) return challenge.stakeStars;
  if (challenge.timingPreset) return 30;
  return challenge.rewardStars;
}

function duelStatusColor(
  challenge: Challenge,
  theme: ReturnType<typeof useTheme>,
  viewerId: string | null | undefined,
): string {
  if (challenge.status === 'settled' && challenge.winnerUserId === viewerId) return theme.gold;
  if (challenge.status === 'matched') return theme.primary;
  if (challenge.status === 'open') return theme.primary;
  return theme.textDim;
}

function formatDate(value: string, timeZone?: string | null) {
  return new Intl.DateTimeFormat('es-AR', {
    dateStyle: 'long', timeStyle: 'short', ...(timeZone ? { timeZone } : {}),
  }).format(new Date(value));
}

/**
 * When the result can land, in words.
 *
 * The duel is one of three windows — the duel itself, then the voting window,
 * then the community tiebreak — so the earliest a result can arrive is a day
 * after it closes and the latest is two. Saying that plainly is the difference
 * between "my Stars are coming back" and "this app is stuck".
 */
function resultWindowLabel(challenge: Challenge): string {
  if (challenge.status === 'settled' || challenge.status === 'refunded') {
    return challenge.settledAt ? formatDate(challenge.settledAt, challenge.creatorTimezone) : 'ya salió';
  }
  if (challenge.status === 'matched') {
    const closes = new Date(challenge.endsAt).getTime();
    const earliest = new Date(closes + 24 * 60 * 60 * 1000);
    // A group duel has no community round: the group votes for 24 hours and that is it.
    if (challenge.groupId) return formatDate(earliest.toISOString(), challenge.creatorTimezone);
    const latest = new Date(closes + 48 * 60 * 60 * 1000);
    const day = (value: Date) => new Intl.DateTimeFormat('es-AR', {
      day: 'numeric', month: 'short', ...(challenge.creatorTimezone ? { timeZone: challenge.creatorTimezone } : {}),
    }).format(value);
    return `${day(earliest)} – ${day(latest)}`;
  }
  return 'cuando se acepte';
}

async function blobToDataUri(blob: Blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `data:${blob.type};base64,${btoa(binary)}`;
}

const timingLabels = {
  immediate: '24 horas · un día desde la aceptación',
  next_hour: 'Próxima hora · 1 hora desde el inicio programado',
  daily: 'Diario · 24 horas desde la aceptación',
  weekly: 'Semanal · 7 días desde la aceptación',
};

export default function ChallengeDetailScreen() {
  const theme = useTheme();
  const sp = useSp();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { user, apiFetch } = useAuth();
  const { refresh: refreshWallet } = useWallet();
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [terminalStatus, setTerminalStatus] = useState<'cancelled' | 'expired' | null>(null);
  const [refundedStars, setRefundedStars] = useState(0);
  const [actionError, setActionError] = useState<string | null>(null);
  const [accepting, setAccepting] = useState(false);
  const [acceptedByMe, setAcceptedByMe] = useState(false);
  const [settling, setSettling] = useState(false);
  const [evidence, setEvidence] = useState<Evidence[]>([]);
  const [evidenceBusy, setEvidenceBusy] = useState(false);
  const [evidenceError, setEvidenceError] = useState<string | null>(null);
  const [mediaUris, setMediaUris] = useState<Record<string, string>>({});
  const objectUrls = useRef<string[]>([]);
  const [uploading, setUploading] = useState(false);
  // Proofs stay hidden until the duel closes, so a successful upload changed
  // nothing on screen: no "sent", same button. People only found out on the
  // second try, from the "Ya enviaste una prueba" error.
  const [evidenceSent, setEvidenceSent] = useState(false);
  const [votingId, setVotingId] = useState<string | null>(null);
  const [currentTime, setCurrentTime] = useState(() => new Date().getTime());

  useEffect(() => {
    const timer = setInterval(() => setCurrentTime(new Date().getTime()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const loadEvidence = useCallback(async () => {
    if (!user || !challenge) return;
    setEvidenceBusy(true);
    setEvidenceError(null);
    try {
      const response = await apiFetch(`/api/challenges/${encodeURIComponent(id)}/evidence`);
      const result = await response.json() as { error?: string; evidence?: Evidence[] };
      if (!response.ok) throw new Error(result.error || 'No se pudieron cargar las pruebas.');
      setEvidence(result.evidence || []);
    } catch (cause) {
      setEvidenceError(cause instanceof Error ? cause.message : 'No se pudieron cargar las pruebas.');
    } finally {
      setEvidenceBusy(false);
    }
  }, [apiFetch, challenge, id, user]);

  useEffect(() => {
    if (!challenge || !user) return;
    const inWindow = Date.now() >= new Date(challenge.startsAt).getTime()
      && Date.now() <= new Date(challenge.endsAt).getTime() + 24 * 60 * 60 * 1000;
    if (inWindow) {
      // This effect synchronizes the screen with the authorized evidence API.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      void loadEvidence();
    }
  }, [challenge, loadEvidence, user]);

  useEffect(() => () => objectUrls.current.forEach((uri) => URL.revokeObjectURL(uri)), []);

  const uploadEvidence = useCallback(async () => {
    setEvidenceError(null);
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images', 'videos'], allowsEditing: false, quality: 1, videoMaxDuration: 30,
    });
    if (result.canceled || !result.assets[0]) return;
    const asset = result.assets[0];
    if (asset.fileSize && asset.fileSize > 100_000_000) { setEvidenceError('El archivo supera el límite de 100 MB.'); return; }
    const ext = asset.fileName?.split('.').pop()?.toLowerCase();
    const mediaType = asset.mimeType || (ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : ['mp4', 'm4v'].includes(ext || '') ? 'video/mp4' : 'image/jpeg');
    if (!['image/jpeg', 'image/png', 'image/webp', 'video/mp4'].includes(mediaType)) {
      setEvidenceError('Elegí una foto JPG, PNG o WebP, o un video MP4.'); return;
    }
    setUploading(true);
    try {
      const file = await fetch(asset.uri).then((response) => response.blob());
      if (file.size > 100_000_000) throw new Error('El archivo supera el límite de 100 MB.');
      const response = await apiFetch(`/api/challenges/${encodeURIComponent(id)}/evidence`, {
        method: 'POST', headers: { 'Content-Type': mediaType }, body: file,
      });
      const body = await response.json() as { error?: string };
      if (!response.ok) throw new Error(body.error || 'No se pudo enviar la prueba.');
      setEvidenceSent(true);
      await loadEvidence();
    } catch (cause) {
      setEvidenceError(cause instanceof Error ? cause.message : 'No se pudo enviar la prueba.');
    } finally {
      setUploading(false);
    }
  }, [apiFetch, id, loadEvidence]);

  const voteOnEvidence = useCallback(async (item: Evidence, isValid: boolean) => {
    setVotingId(item.id);
    setEvidenceError(null);
    try {
      const response = await apiFetch(`/api/challenges/${encodeURIComponent(id)}/evidence/${encodeURIComponent(item.id)}/votes`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ isValid }),
      });
      const body = await response.json() as { error?: string };
      if (!response.ok) throw new Error(body.error || 'No se pudo guardar tu voto.');
      await loadEvidence();
    } catch (cause) {
      setEvidenceError(cause instanceof Error ? cause.message : 'No se pudo guardar tu voto.');
    } finally {
      setVotingId(null);
    }
  }, [apiFetch, id, loadEvidence]);

  const loadEvidenceMedia = useCallback(async (item: Evidence) => {
    if (!item.mediaUrl || mediaUris[item.id]) return;
    try {
      const response = await apiFetch(item.mediaUrl);
      if (!response.ok) throw new Error('La prueba ya no está disponible.');
      const blob = await response.blob();
      const uri = Platform.OS === 'web' ? URL.createObjectURL(blob) : await blobToDataUri(blob);
      if (uri.startsWith('blob:')) objectUrls.current.push(uri);
      setMediaUris((current) => ({ ...current, [item.id]: uri }));
    } catch (cause) {
      setEvidenceError(cause instanceof Error ? cause.message : 'No se pudo abrir la prueba.');
    }
  }, [apiFetch, mediaUris]);

  useEffect(() => {
    evidence.forEach((item) => { if (item.mediaUrl) void loadEvidenceMedia(item); });
  }, [evidence, loadEvidenceMedia]);

  const loadChallenge = useCallback(async (signal?: AbortSignal) => {
    try {
      const path = `/api/challenges/${encodeURIComponent(id)}`;
      const response = user ? await apiFetch(path, { signal }) : await fetch(`${apiBaseUrl}${path}`, { signal });
      if (!response.ok) throw new Error('Challenge unavailable');
      setChallenge(await response.json() as Challenge);
      setError(false);
    } catch {
      if (!signal?.aborted) {
        setChallenge(null);
        setError(true);
      }
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [apiFetch, id, user]);

  const retryChallenge = useCallback(() => {
    setLoading(true);
    setError(false);
    void loadChallenge();
  }, [loadChallenge]);

  async function cancelChallenge() {
    setCancelling(true);
    setActionError(null);
    try {
      const response = await apiFetch(`/api/challenges/${encodeURIComponent(id)}/cancel`, { method: 'POST' });
      const result = await response.json() as { error?: string; status?: 'cancelled' | 'expired'; refundedStars?: number };
      if (!response.ok) throw new Error(result.error || 'No se pudo cancelar el reto.');
      setTerminalStatus(result.status ?? 'cancelled');
      setRefundedStars(result.refundedStars ?? 0);
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : 'No se pudo cancelar el reto.');
    } finally {
      setCancelling(false);
    }
  }

  async function acceptChallenge() {
    setAccepting(true);
    setActionError(null);
    try {
      const response = await apiFetch(`/api/challenges/${encodeURIComponent(id)}/accept`, { method: 'POST' });
      const result = await response.json() as { error?: string; startsAt?: string; endsAt?: string };
      if (!response.ok) throw new Error(result.error || 'No se pudo aceptar el reto.');
      setAcceptedByMe(true);
      setChallenge((current) => current ? {
        ...current, status: 'matched', acceptedBy: user?.id,
        startsAt: result.startsAt || current.startsAt, endsAt: result.endsAt || current.endsAt,
      } : current);
      // The patch above is only what /accept returns. The rival's name and the
      // clock that opens the upload button were stale until a reload: the screen
      // said "Rival" and hid "Enviar prueba" right after accepting.
      // A failed refetch keeps the patched challenge: the accept already happened.
      setCurrentTime(new Date().getTime());
      const [fresh] = await Promise.all([
        apiFetch(`/api/challenges/${encodeURIComponent(id)}`)
          .then((reply) => (reply.ok ? reply.json() as Promise<Challenge> : null))
          .catch(() => null),
        refreshWallet(),
      ]);
      if (fresh) setChallenge(fresh);
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : 'No se pudo aceptar el reto.');
    } finally {
      setAccepting(false);
    }
  }

  async function settleChallenge() {
    setSettling(true);
    setActionError(null);
    try {
      const response = await apiFetch(`/api/challenges/${encodeURIComponent(id)}/settle`, { method: 'POST' });
      const result = await response.json() as {
        error?: string;
        status?: 'settled' | 'refunded';
        winnerUserId?: string | null;
        settledAt?: string;
        tied?: boolean;
        rewards?: { userId: string; stars: number }[];
      };
      if (!response.ok) throw new Error(result.error || 'El resultado todavía no está listo.');
      setChallenge((current) => current ? {
        ...current,
        status: result.status || 'refunded',
        winnerUserId: result.winnerUserId || null,
        settledAt: result.settledAt || null,
        tied: Boolean(result.tied),
        starsEarned: result.rewards?.find((reward) => reward.userId === user?.id)?.stars ?? 0,
      } : current);
      await refreshWallet();
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : 'El resultado todavía no está listo.');
    } finally {
      setSettling(false);
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    // State changes happen only after the request settles; this rule cannot see through the async loader.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadChallenge(controller.signal);
    return () => controller.abort();
  }, [loadChallenge]);

  const category = challenge ? categoryInfo[challenge.category] ?? { label: 'RETO', emoji: '🔥', color: theme.primary } : null;
  const inSubmissionWindow = challenge && currentTime >= new Date(challenge.startsAt).getTime()
    && currentTime <= new Date(challenge.endsAt).getTime();
  const canUploadEvidence = Boolean(user && challenge && inSubmissionWindow && (
    challenge.participationMode === 'weekly' && challenge.status === 'open'
    || challenge.status === 'matched' && [challenge.creatorId, challenge.acceptedBy].includes(user.id)
  ) && !evidenceSent && !evidence.some((item) => item.participantUserId === user?.id));

  const gap = sp(12);

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <StatusBar barStyle="light-content" backgroundColor={theme.bg} />
      {/* Reporting is reachable from the thing itself. A moderation mechanism
          that only exists on a moderation page has not really been built. */}
      <TopBar
        title="Duelo"
        onBack={() => router.push('/(tabs)/retos')}
        right={challenge ? (
          <ReportButton target={{ kind: 'challenge', id: challenge.id, label: challenge.title }} />
        ) : null}
      />

      <ScrollView
        contentContainerStyle={{
          width: '100%',
          maxWidth: 760,
          alignSelf: 'center',
          paddingHorizontal: sp(16),
          paddingBottom: 120,
          gap,
        }}
        showsVerticalScrollIndicator={false}
      >
        {loading ? (
          <Card>
            <View style={{ minHeight: 180, alignItems: 'center', justifyContent: 'center', gap: sp(10) }}>
              <ActivityIndicator color={theme.primary} />
              <Text size={13} color={theme.textMuted}>Cargando el reto…</Text>
            </View>
          </Card>
        ) : terminalStatus ? (
          <Card>
            <View style={{ alignItems: 'center', gap: sp(10), paddingVertical: sp(16) }}>
              <Text size={30}>✅</Text>
              <Text display weight="800" size={17} style={{ textAlign: 'center' }}>
                {terminalStatus === 'expired' ? 'Reto vencido' : 'Reto cancelado'}
              </Text>
              <Text size={13} color={theme.textMuted} style={{ textAlign: 'center', lineHeight: 19 }}>
                {refundedStars > 0 ? `Se devolvieron ⭐ ${refundedStars} a tu saldo disponible.` : 'Ya no aparece en los retos abiertos.'}
              </Text>
              <Link href="/(tabs)/retos" asChild>
                <Button label="Volver a Retos" variant="ghost" />
              </Link>
            </View>
          </Card>
        ) : error || !challenge || !category ? (
          <Card>
            <View style={{ alignItems: 'center', gap: sp(10), paddingVertical: sp(16) }}>
              <Icon name="search" size={30} color={theme.textDim} />
              <Text display weight="800" size={17} style={{ textAlign: 'center' }}>
                Este reto no está disponible
              </Text>
              <Text size={13} color={theme.textMuted} style={{ textAlign: 'center', lineHeight: 19 }}>
                Puede haber terminado o ya no estar abierto.
              </Text>
              <Button label="Volver a intentar" onPress={retryChallenge} />
            </View>
          </Card>
        ) : (
          <View style={{ gap }}>
            {/* Hero — spec 7.4 */}
            <GradientCard>
              <View style={{ gap: sp(14) }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                  <Text size={13} color={theme.textMuted}>
                    Creado por {challenge.creatorName || 'CHALLEX'}
                  </Text>
                  <Badge
                    label={duelStatusLabel(challenge, user?.id)}
                    color={duelStatusColor(challenge, theme, user?.id)}
                    size="sm"
                  />
                </View>

                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: sp(14) }}>
                  <AvatarFrame name={challenge.creatorName || 'CHALLEX'} size={64} frame="competitor" />

                  <View
                    style={{
                      width: 56,
                      height: 56,
                      borderRadius: 28,
                      overflow: 'hidden',
                      borderWidth: 3,
                      borderColor: theme.card,
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <LinearGradient
                      colors={stops(theme.heroGrad)}
                      start={{ x: 0, y: 0 }}
                      end={{ x: 1, y: 1 }}
                      style={{ position: 'absolute', inset: 0 }}
                    />
                    <Text display weight="900" size={20} color="#fff">VS</Text>
                  </View>

                  {challenge.status === 'open' ? (
                    <View
                      style={{
                        width: 64,
                        height: 64,
                        borderRadius: 32,
                        borderWidth: 2,
                        borderStyle: 'dashed',
                        borderColor: theme.borderStrong,
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 2,
                      }}
                    >
                      <Icon name="users" size={18} color={theme.textDim} />
                      <Text mono weight="700" size={11} color={theme.textDim}>
                        {challenge.acceptedBy ? '2' : '1'}
                      </Text>
                    </View>
                  ) : (
                    <AvatarFrame name={challenge.opponentName || 'Rival'} size={64} frame="elite" />
                  )}
                </View>
              </View>
            </GradientCard>

            {/* Stars panel: what playing earns, or what the viewer earned */}
            <View
              style={{
                alignItems: 'center',
                backgroundColor: 'rgba(0,0,0,0.5)',
                borderWidth: 1,
                borderColor: 'rgba(255,201,61,0.4)',
                borderRadius: 14,
                paddingVertical: sp(16),
                paddingHorizontal: sp(12),
                gap: sp(6),
              }}
            >
              <Eyebrow color={theme.gold}>{starsEyebrow(challenge)}</Eyebrow>
              {starsAmount(challenge) > 0
                // StarsValue already draws its own coin; a second one sat beside it.
                ? <StarsValue value={starsAmount(challenge)} size={32} color={theme.gold} glow />
                : <Text display uppercase weight="700" size={14} color={theme.textMuted}>
                  {challenge.status === 'settled' || challenge.status === 'refunded' ? 'Esta vez no sumaste' : 'Se juega por la gloria'}
                </Text>}
              {challenge.timingPreset && challenge.status !== 'settled' && challenge.status !== 'refunded' && challenge.stakeStars === 0 && (
                <Text size={11} color={theme.textMuted}>Jugar suma ⭐ 10 · Empatar ⭐ 20 · No se pierde nada</Text>
              )}
            </View>

            {/* Categoría + cuenta regresiva */}
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: sp(10) }}>
              <CategoryTag label={category.label} color={category.color} size="md" />
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 5,
                  // A long es-AR date ran past the right edge at a fixed height:
                  // let the chip shrink and the date wrap instead.
                  flexShrink: 1,
                  minHeight: 26,
                  paddingVertical: 4,
                  paddingHorizontal: 10,
                  borderRadius: 10,
                  backgroundColor: theme.cardSoft,
                }}
              >
                <Icon name="clock" size={12} color={theme.textMuted} />
                <Text mono weight="700" size={11} color={theme.textMuted} style={{ flexShrink: 1 }}>
                  {formatDate(challenge.endsAt, challenge.creatorTimezone)}
                </Text>
              </View>
            </View>

            <View>
              <Eyebrow color={theme.primary}>El desafío</Eyebrow>
              <Text display weight="800" size={26} style={{ marginTop: sp(6), lineHeight: 31, letterSpacing: -0.4 }}>
                {challenge.title}
              </Text>
              <Text size={14} color={theme.textMuted} style={{ marginTop: sp(8), lineHeight: 21 }}>
                {challenge.description}
              </Text>
            </View>

            {/* Reglas — spec 7.4 */}
            <Card style={{ gap: sp(10) }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Icon name="shield" size={16} color={theme.gold} />
                <Eyebrow color={theme.gold}>Reglas</Eyebrow>
              </View>
              {challenge.timingPreset && challenge.acceptanceExpiresAt && (
                <>
                  <Text size={13} weight="700" style={{ lineHeight: 19 }}>
                    {timingLabels[challenge.timingPreset]}
                  </Text>
                  {challenge.timingPreset === 'next_hour' && challenge.evidenceStartsAt ? (
                    <View style={{ gap: 2 }}>
                      <Eyebrow>Empieza · {challenge.creatorTimezone}</Eyebrow>
                      <Text mono weight="700" size={12} color={theme.text}>
                        {formatDate(challenge.evidenceStartsAt, challenge.creatorTimezone)}
                      </Text>
                    </View>
                  ) : (
                    <Text size={12} color={theme.textMuted} style={{ lineHeight: 18 }}>
                      Empieza cuando se acepta el reto.
                    </Text>
                  )}
                  <View style={{ gap: 2 }}>
                    <Eyebrow>Aceptar hasta</Eyebrow>
                    <Text mono weight="700" size={12} color={theme.text}>
                      {formatDate(challenge.acceptanceExpiresAt, challenge.creatorTimezone)}
                    </Text>
                  </View>
                </>
              )}
              {!challenge.timingPreset || !challenge.acceptanceExpiresAt ? (
                <Text size={13} color={theme.textMuted} style={{ lineHeight: 19 }}>
                  El duelazo se juega desde que se acepta el reto hasta la fecha de cierre.
                </Text>
              ) : null}
            </Card>

            {/* Prueba requerida — spec 7.4. Once the duel is decided there is nothing
                left to upload, and telling the winner to send a proof they
                already sent is a dead end at the exact moment they care. */}
            <Card style={{ gap: sp(10) }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Icon name="upload" size={16} color={theme.primary} />
                <Eyebrow color={theme.primary}>
                  {challenge.status === 'settled' || challenge.status === 'refunded'
                    ? 'Prueba de este duelo'
                    : 'Prueba requerida'}
                </Eyebrow>
              </View>
              <Text size={13} color={theme.textMuted} style={{ lineHeight: 19 }}>
                {challenge.status === 'settled' || challenge.status === 'refunded'
                  ? 'Este duelo ya se resolvió, así que ya no se aceptan pruebas. Lo que se subió queda en el historial y es lo que decidieron los votos.'
                  : challenge.participationMode === 'weekly'
                    // A weekly challenge is open to everybody, so the community really
                    // is who judges it. A duel is two people, and only the other one
                    // votes — saying "los demás" there describes a crowd that does not
                    // exist and made the duel feel less serious than it is.
                    ? 'Para sumar tu intento necesitás enviar una foto o un video antes del cierre. Después lo vota la comunidad.'
                    : 'Para validar el duelo necesitás enviar una foto o un video antes del cierre. Lo que decide el resultado es lo que vote tu rival.'}
              </Text>
              {/* The consequence of not sending one, on the card that stays up for the
                  whole window. Absence settles the duel on its own: one side stays
                  silent and the duel goes to the side that turned up. */}
              {challenge.status !== 'settled' && challenge.status !== 'refunded' && Boolean(challenge.timingPreset) && (
                <Text size={13} color={theme.danger} style={{ lineHeight: 19 }}>
                  {challenge.participationMode === 'weekly'
                    ? 'Si no llegás a subir nada, no sumás al resultado del reto.'
                    : 'Si no llegás a subirla y tu rival sí, el duelo es de él.'}
                </Text>
              )}
            </Card>

            {/* Timeline / fechas — spec 7.4 */}
            <Card style={{ gap: sp(10) }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Icon name="clock" size={16} color={theme.textMuted} />
                <Eyebrow>Timeline</Eyebrow>
              </View>
              <View style={{ gap: sp(10) }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: sp(12) }}>
                  <Eyebrow>Comenzó</Eyebrow>
                  <Text mono weight="700" size={12} color={theme.text} style={{ textAlign: 'right', flexShrink: 1 }}>
                    {formatDate(challenge.startsAt)}
                  </Text>
                </View>
                <View style={{ height: 1, backgroundColor: theme.border }} />
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: sp(12) }}>
                  <Eyebrow>Cierra</Eyebrow>
                  <Text mono weight="700" size={12} color={theme.text} style={{ textAlign: 'right', flexShrink: 1 }}>
                    {formatDate(challenge.endsAt)}
                  </Text>
                </View>
                {/* When the result lands. A player needs a date, not a feeling. */}
                <View style={{ height: 1, backgroundColor: theme.border }} />
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: sp(12) }}>
                  <Eyebrow>Resultado</Eyebrow>
                  <Text mono weight="700" size={12} color={theme.gold} style={{ textAlign: 'right', flexShrink: 1 }}>
                    {resultWindowLabel(challenge)}
                  </Text>
                </View>
              </View>
            </Card>

            {challenge.status === 'open' && Boolean(challenge.timingPreset) && user?.id !== challenge.creatorId && (
              <View style={{ gap: sp(10) }}>
                <Card variant="soft">
                  {challenge.stakeStars > 0 ? (
                    <Text size={13} color={theme.textMuted} style={{ lineHeight: 19 }}>
                      Este reto es de antes del cambio: al aceptar se reservan ⭐ {challenge.stakeStars} y se te devuelven al terminar, ganes o pierdas.
                    </Text>
                  ) : (
                    <Text size={13} color={theme.textMuted} style={{ lineHeight: 19 }}>
                      Se juega por la gloria. Jugar suma Stars y ganar suma más.
                    </Text>
                  )}
                  {/* What happens if you never upload, said before accepting rather
                      than after. This is `proofOutcome` in
                      server/challenge-settlement.mjs: one side staying silent hands
                      the duel to the side that showed up. */}
                  <Text size={13} color={theme.danger} style={{ lineHeight: 19, marginTop: sp(8) }}>
                    Si no subís una prueba antes de que termine y tu rival sí, el duelo es de él.
                  </Text>
                </Card>
                {actionError && <Text size={12} color={theme.danger}>{actionError}</Text>}
                {user ? (
                  <Button
                    label="Aceptar el reto"
                    icon="sword"
                    full
                    onPress={() => void acceptChallenge()}
                    disabled={accepting}
                    loading={accepting}
                  />
                ) : (
                  <Link href="/(tabs)/perfil" asChild>
                    <Button label="Iniciar sesión para aceptar" full />
                  </Link>
                )}
              </View>
            )}
            {challenge.status === 'open' && user?.id === challenge.creatorId && (
              <Card variant="soft">
                <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: sp(10) }}>
                  <Icon name="clock" size={16} color={theme.textMuted} />
                  <Text size={13} color={theme.textMuted} style={{ flex: 1, lineHeight: 19 }}>
                    Tu reto está abierto. Esperá a que otro jugador lo acepte.
                  </Text>
                </View>
              </Card>
            )}
            {acceptedByMe && (
              <Card variant="soft" style={{ gap: sp(6) }}>
                <Text display uppercase weight="800" size={12} color={theme.success}>Reto aceptado</Text>
                <Text size={13} color={theme.textMuted} style={{ lineHeight: 19 }}>
                  {endSentence(`El duelo empieza ${formatDate(challenge.startsAt, challenge.creatorTimezone)}`)}
                </Text>
              </Card>
            )}
            {challenge.status === 'matched' && (
              <Card style={{ gap: sp(10) }}>
                <Text display uppercase weight="800" size={12} color={theme.primary}>Duelo en curso</Text>
                <Text size={13} color={theme.textMuted} style={{ lineHeight: 19 }}>
                  {endSentence(`El reto cierra ${formatDate(challenge.endsAt, challenge.creatorTimezone)}`)} La prueba y votación se completan desde sus acciones autorizadas.
                </Text>
                {user && (user.id === challenge.creatorId || user.id === challenge.acceptedBy)
                  && currentTime >= new Date(challenge.endsAt).getTime() + 24 * 60 * 60 * 1000 && (
                    <Button
                      label="Finalizar y ver resultado"
                      icon="medal"
                      full
                      onPress={() => void settleChallenge()}
                      disabled={settling}
                      loading={settling}
                    />
                  )}
                {actionError && <Text size={12} color={theme.danger}>{actionError}</Text>}
              </Card>
            )}
            {user && (challenge.status === 'matched' || challenge.participationMode === 'weekly') && (
              <View style={{ gap: sp(10) }}>
                <Card style={{ gap: sp(10) }}>
                  <Text display uppercase weight="800" size={12} color={theme.primary}>Pruebas y votación</Text>
                  <Text size={13} color={theme.textMuted} style={{ lineHeight: 19 }}>
                    {currentTime < new Date(challenge.endsAt).getTime()
                      ? endSentence(`Podés enviar una prueba hasta ${formatDate(challenge.endsAt, challenge.creatorTimezone)}`)
                      : challenge.groupId
                        ? `Vota todo ${challenge.groupName ?? 'el grupo'}, cada uno las pruebas que no son suyas. La votación cierra 24 horas después del reto.`
                        : 'Las pruebas se pueden consultar y votar durante 24 horas después del cierre.'}
                  </Text>
                  {evidenceError && <Text size={12} color={theme.danger}>{evidenceError}</Text>}
                  {evidenceBusy && <ActivityIndicator color={theme.primary} />}

                  {evidence.map((item) => (
                    <Card key={item.id} variant="soft" style={{ gap: sp(8) }}>
                      <View style={{ gap: 2 }}>
                        <Text display uppercase weight="800" size={12}>Prueba de {item.participantName}</Text>
                        <Text size={12} color={theme.textMuted} style={{ lineHeight: 18 }}>
                          Enviada {formatDate(item.submittedAt)} · {item.validCount}/{item.voteCount} votos válidos
                          {typeof item.eligibleVoters === 'number' ? ` · votó ${item.voteCount} de ${item.eligibleVoters}` : ''}
                        </Text>
                      </View>
                      {item.mediaUrl && mediaUris[item.id] && <ChallengeEvidenceMedia uri={mediaUris[item.id]} mediaType={item.mediaType} />}
                      {item.mediaUrl && !mediaUris[item.id] && <ActivityIndicator color={theme.primary} />}
                      {item.canVote && (
                        <View style={{ flexDirection: 'row', gap: sp(8) }}>
                          <Pressable
                            onPress={() => void voteOnEvidence(item, true)}
                            disabled={votingId === item.id}
                            accessibilityRole="button"
                            style={{
                              flex: 1,
                              minHeight: 40,
                              alignItems: 'center',
                              justifyContent: 'center',
                              borderRadius: 12,
                              backgroundColor: theme.success,
                              opacity: votingId === item.id ? 0.6 : 1,
                            }}
                          >
                            <Text display uppercase weight="800" size={12} color="#0A0A0A">
                              {votingId === item.id ? 'Guardando…' : 'Válida'}
                            </Text>
                          </Pressable>
                          <Pressable
                            onPress={() => void voteOnEvidence(item, false)}
                            disabled={votingId === item.id}
                            accessibilityRole="button"
                            style={{
                              flex: 1,
                              minHeight: 40,
                              alignItems: 'center',
                              justifyContent: 'center',
                              borderRadius: 12,
                              backgroundColor: theme.danger,
                              opacity: votingId === item.id ? 0.6 : 1,
                            }}
                          >
                            <Text display uppercase weight="800" size={12} color="#fff">No válida</Text>
                          </Pressable>
                        </View>
                      )}
                      {item.myVote !== null && (
                        <Text size={12} color={theme.textMuted}>
                          Tu voto: {item.myVote ? 'válida' : 'no válida'}
                        </Text>
                      )}
                    </Card>
                  ))}

                  {canUploadEvidence && (
                    <View style={{ gap: sp(8) }}>
                      {/* The limits before the button, not after the rejection.
                          `videoMaxDuration` only caps recording; picking a video
                          that already exists in the library skips it, and the
                          server is what actually measures the duration by parsing
                          the file. So without this, somebody picks a clip from
                          their camera roll, waits for the upload, and only then
                          finds out it was two minutes long. */}
                      <Text size={12} color={theme.textDim} style={{ textAlign: 'center', lineHeight: 17 }}>
                        Foto JPG, PNG o WebP hasta 15 MB. Video MP4 de hasta 30 segundos y 100 MB.
                      </Text>
                      <Button
                        label="Enviar foto o video como prueba"
                        icon="camera"
                        full
                        onPress={() => void uploadEvidence()}
                        disabled={uploading}
                        loading={uploading}
                      />
                    </View>
                  )}

                  {evidenceSent && evidence.length === 0 && (
                    <Text size={13} color={theme.success} style={{ lineHeight: 19 }}>
                      ✓ Tu prueba quedó enviada. Las pruebas se ven cuando cierra el duelo y empieza la votación.
                    </Text>
                  )}

                  {evidence.length === 0 && !evidenceSent && !evidenceBusy && !evidenceError && (
                    <Text size={12} color={theme.textMuted} style={{ lineHeight: 18 }}>
                      Todavía no hay pruebas disponibles para tu sesión.
                    </Text>
                  )}
                </Card>
              </View>
            )}
            {(challenge.status === 'settled' || challenge.status === 'refunded') && (
              <Card style={{ gap: sp(10) }}>
                <Text display uppercase weight="800" size={12} color={theme.gold}>
                  {challenge.status === 'settled'
                    ? challenge.winnerUserId === user?.id ? '¡Ganaste el duelo!' : 'Duelo finalizado'
                    : challenge.tied ? 'Empate · Trofeo compartido' : 'Nadie jugó'}
                </Text>
                <Text size={13} color={theme.textMuted} style={{ lineHeight: 19 }}>
                  {challenge.status === 'refunded'
                    ? challenge.tied
                      ? 'Los dos subieron su prueba y los votos no los separaron. El trofeo es de los dos. ¿Revancha?'
                      : 'Nadie subió una prueba, así que no hay resultado.'
                    : `Resultado guardado ${challenge.settledAt ? formatDate(challenge.settledAt, challenge.creatorTimezone) : ''}`}
                </Text>
                {challenge.tied && user && [challenge.creatorId, challenge.acceptedBy].includes(user.id) && (
                  <Button
                    label="Revancha"
                    icon="sword"
                    full
                    onPress={() => router.push({
                      pathname: '/(tabs)/crear',
                      params: {
                        rematchTitle: challenge.title,
                        rematchDescription: challenge.description,
                        rematchCategory: challenge.category,
                      },
                    })}
                  />
                )}
                {canShareDuelResult(challenge) && (
                  <Button
                    label="Compartir"
                    icon="send"
                    variant="secondary"
                    full
                    onPress={() => {
                      const message = duelResultMessage(challenge, Linking.createURL('/'));
                      if (!message) return;
                      // Desktop browsers have no share sheet: open WhatsApp Web with the text instead.
                      void Share.share({ message }).catch((error: unknown) => {
                        // Closing the share sheet rejects with AbortError: that is a choice, not a missing sheet.
                        if (error instanceof Error && error.name === 'AbortError') return;
                        if (Platform.OS === 'web') void Linking.openURL(`https://wa.me/?text=${encodeURIComponent(message)}`);
                      });
                    }}
                  />
                )}
                <Button
                  label="Ver mis Stars"
                  variant="gold"
                  icon="wallet"
                  full
                  onPress={() => router.push('/(tabs)/perfil')}
                />
              </Card>
            )}

            {/* Only while the duel can still be called off. A settled or expired duel is
                already finished, and offering "Cancelar mi reto" on it is a
                button that can only fail. */}
            {user?.id === challenge.creatorId && challenge.status === 'open' && (
              <View style={{ gap: sp(10) }}>
                {confirmCancel ? (
                  <>
                    <Text size={13} style={{ lineHeight: 19, textAlign: 'center' }}>
                      {challenge.stakeStars > 0
                        ? `¿Cancelar este reto? Se devolverán ⭐ ${challenge.stakeStars} a tu saldo disponible.`
                        : '¿Cancelar este reto? Dejará de aparecer en la comunidad.'}
                    </Text>
                    {actionError && <Text size={12} color={theme.danger} style={{ textAlign: 'center' }}>{actionError}</Text>}
                    <View style={{ flexDirection: 'row', gap: sp(9), alignItems: 'stretch' }}>
                      <Button
                        label={challenge.stakeStars > 0 ? 'Cancelar y recuperar Stars' : 'Sí, cancelar'}
                        variant="danger"
                        style={{ flex: 1 }}
                        onPress={() => void cancelChallenge()}
                        disabled={cancelling}
                        loading={cancelling}
                      />
                      <Button
                        label="Mantener"
                        variant="ghost"
                        onPress={() => { setConfirmCancel(false); setActionError(null); }}
                      />
                    </View>
                  </>
                ) : (
                  <Button
                    label="Cancelar mi reto"
                    variant="ghost"
                    full
                    onPress={() => setConfirmCancel(true)}
                  />
                )}
              </View>
            )}
          </View>
        )}
      </ScrollView>
    </View>
  );
}