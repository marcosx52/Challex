import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nextLocalFullHour, resolveChallengeTiming } from '../server/challenge-timing.mjs';

test('next-hour preset finds the next full clock hour in the selected timezone', () => {
  const now = new Date('2026-09-27T12:17:42.000Z');
  const argentina = nextLocalFullHour(now, 'America/Argentina/Buenos_Aires');
  assert.equal(argentina.toISOString(), '2026-09-27T13:00:00.000Z');

  const india = nextLocalFullHour(now, 'Asia/Kolkata');
  assert.equal(india.toISOString(), '2026-09-27T12:30:00.000Z');
});

test('timing resolver enforces presets and IANA timezones, and never takes a stake', () => {
  const input = {
    timingPreset: 'daily',
    creatorTimezone: 'America/Argentina/Buenos_Aires',
  };
  const now = new Date('2026-09-27T12:00:00.000Z');
  const result = resolveChallengeTiming(input, now);
  assert.equal(result.value.acceptanceExpiresAt.toISOString(), '2026-09-28T12:00:00.000Z');
  assert.equal(result.value.evidenceStartsAt, null);
  assert.equal(result.value.acceptanceExpiryPolicy, '24_hours_after_publication');
  assert.equal(result.value.stakeStars, 0, 'Stars are earned, never staked');
  // A stake sent by an old client is ignored rather than honoured.
  assert.equal(resolveChallengeTiming({ ...input, stakeStars: 250 }, now).value.stakeStars, 0);
  assert.ok(resolveChallengeTiming({ ...input, timingPreset: 'monthly' }, now).error);
  assert.ok(resolveChallengeTiming({ ...input, creatorTimezone: 'Mars/Olympus' }, now).error);
});
