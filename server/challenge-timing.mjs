export const CHALLENGE_STAKES = [50, 100, 250, 500];

/**
 * How long a duel stays open for evidence.
 *
 * The owner set 24 hours as the duel length (2026-10-12), so a challenge can be
 * accepted any time in its first day and everyone gets a real day to do the
 * thing and upload the proof.
 *
 * Worth keeping in view: the duel is only the first of three windows. Evidence
 * (here) plus voting (24h) plus the community tiebreak (24h) means money can sit
 * in escrow for up to three days. That is a consequence of the length, not a
 * bug, and it is the first thing to revisit if players complain about how long a
 * duel takes to resolve.
 */
export const CHALLENGE_TIMING_PRESETS = {
  immediate: { label: '24 horas', evidenceDurationMs: 24 * 60 * 60 * 1000 },
  daily: { label: 'Diario', evidenceDurationMs: 24 * 60 * 60 * 1000 },
  weekly: { label: 'Semanal', evidenceDurationMs: 7 * 24 * 60 * 60 * 1000 },
  next_hour: { label: 'Próxima hora', evidenceDurationMs: 60 * 60 * 1000 },
};

/** How long a challenge can sit open waiting for somebody to accept it. */
export const ACCEPTANCE_WINDOW_MS = 24 * 60 * 60 * 1000;

function localClockParts(date, timeZone) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  return Object.fromEntries(parts.map(({ type, value }) => [type, value]));
}

export function nextLocalFullHour(now, timeZone) {
  const currentMinute = Math.floor(now.getTime() / 60_000) * 60_000;
  // Looking at real instants handles non-hour offsets, daylight-saving gaps, and repeated hours.
  for (let minute = currentMinute + 60_000; minute <= currentMinute + 4 * 60 * 60_000; minute += 60_000) {
    const candidate = new Date(minute);
    const parts = localClockParts(candidate, timeZone);
    if (parts.minute === '00' && parts.second === '00') return candidate;
  }
  throw new RangeError(`No local clock hour found soon for ${timeZone}.`);
}

export function resolveChallengeTiming({ stakeStars, timingPreset, creatorTimezone }, now = new Date()) {
  if (!CHALLENGE_STAKES.includes(stakeStars)) {
    return { error: 'Elegí una apuesta de 50, 100, 250 o 500 Stars.' };
  }
  const preset = CHALLENGE_TIMING_PRESETS[timingPreset];
  if (!preset) return { error: 'Elegí una modalidad de tiempo disponible.' };
  if (typeof creatorTimezone !== 'string' || creatorTimezone.length > 100) {
    return { error: 'No pudimos identificar tu zona horaria.' };
  }
  try {
    new Intl.DateTimeFormat('en', { timeZone: creatorTimezone }).format(now);
  } catch {
    return { error: 'La zona horaria no es válida.' };
  }

  const evidenceStartsAt = timingPreset === 'next_hour' ? nextLocalFullHour(now, creatorTimezone) : null;
  const acceptanceExpiresAt = evidenceStartsAt ?? new Date(now.getTime() + 24 * 60 * 60 * 1000);
  return {
    value: {
      stakeStars,
      timingPreset,
      creatorTimezone,
      acceptanceExpiresAt,
      evidenceStartsAt,
      acceptanceExpiryPolicy: timingPreset === 'next_hour' ? 'evidence_start' : '24_hours_after_publication',
    },
  };
}
