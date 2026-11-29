import { challengeVisibleTo } from './groups.mjs';
import { deletePrivateEvidence } from './evidence-media.mjs';

import { DUEL_PHASE, duelPhase, duelWindows } from './duel-phases.mjs';

export async function recordChallengeEvidence(client, {
  challengeId, participantUserId, storageKey, mediaType, byteSize, durationMs,
}) {
  const { rows } = await client.query(`
    SELECT id, created_by, accepted_by, status, participation_mode, starts_at, ends_at,
           clock_timestamp() AS current_time
    FROM challenges WHERE id = $1 FOR UPDATE
  `, [challengeId]);
  const challenge = rows[0];
  if (!challenge) return { outcome: 'not_found' };
  if (challenge.participation_mode === 'weekly') {
    if (challenge.status !== 'open') return { outcome: 'ineligible' };
  } else if (challenge.status !== 'matched'
      || ![challenge.created_by, challenge.accepted_by].includes(participantUserId)) {
    return { outcome: 'ineligible' };
  }
  const now = new Date(challenge.current_time).getTime();
  if (now < new Date(challenge.starts_at).getTime() || now > new Date(challenge.ends_at).getTime()) {
    return { outcome: 'deadline_passed' };
  }
  const inserted = await client.query(`
    INSERT INTO challenge_evidence (
      challenge_id, participant_user_id, storage_key, media_type, byte_size,
      duration_ms, media_delete_after
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7::timestamptz + interval '31 days')
    ON CONFLICT (challenge_id, participant_user_id) DO NOTHING
    RETURNING id, submitted_at, media_delete_after
  `, [challengeId, participantUserId, storageKey, mediaType, byteSize, durationMs, challenge.ends_at]);
  if (inserted.rowCount !== 1) return { outcome: 'already_submitted' };
  return {
    outcome: 'submitted',
    ...inserted.rows[0],
    votingClosesAt: new Date(duelWindows(challenge.ends_at).votingClosesAt),
  };
}

export async function recordChallengeEvidenceVote(client, { challengeId, evidenceId, voterUserId, isValid }) {
  const { rows } = await client.query(`
    SELECT challenge.id, challenge.created_by, challenge.accepted_by, challenge.status,
           challenge.participation_mode, challenge.group_id,
           challenge.ends_at, evidence.id AS evidence_id,
           evidence.participant_user_id AS evidence_owner_user_id,
           clock_timestamp() AS current_time
    FROM challenges challenge
    JOIN challenge_evidence evidence ON evidence.challenge_id = challenge.id
    WHERE challenge.id = $1 AND evidence.id = $2
      -- A group challenge is judged only by its group.
      AND ${challengeVisibleTo('$3', 'challenge')}
    FOR UPDATE OF challenge
  `, [challengeId, evidenceId, voterUserId]);
  const record = rows[0];
  if (!record || (record.participation_mode === 'duel' && record.status !== 'matched')
      || (record.participation_mode === 'weekly' && record.status !== 'open')) return { outcome: 'not_found' };
  if (record.participation_mode === 'weekly'
    ? voterUserId === record.evidence_owner_user_id
    // In a duel both players may judge each other — the challenger has the most
    // to lose by faking it and the opponent is the one who did the work. Only
    // voting on your own proof stays off the table, because that is judging
    // yourself.
    : voterUserId === record.evidence_owner_user_id) return { outcome: 'ineligible' };
  const now = new Date(record.current_time).getTime();
  const phase = duelPhase(record.ends_at, now, { group: record.group_id !== null });

  // The tiebreak window is a second, public round. It is open to the community
  // but not to the two players: they already had their own window, and letting
  // them vote again would mean the "community" tiebreak is really just another
  // round between the same two people.
  if (phase === DUEL_PHASE.tiebreak
    && record.participation_mode === 'duel'
    && [record.created_by, record.accepted_by].includes(voterUserId)) {
    return { outcome: 'participants_done' };
  }
  if (phase === DUEL_PHASE.running || phase === DUEL_PHASE.final) return { outcome: 'voting_closed' };

  const inserted = await client.query(`
    INSERT INTO challenge_evidence_votes (evidence_id, voter_user_id, is_valid)
    VALUES ($1, $2, $3)
    ON CONFLICT (evidence_id, voter_user_id) DO NOTHING
    RETURNING id
  `, [evidenceId, voterUserId, isValid]);
  if (inserted.rowCount !== 1) return { outcome: 'duplicate_vote' };

  const tally = await client.query(`
    SELECT count(*)::int AS vote_count,
           count(*) FILTER (WHERE is_valid)::int AS valid_count
    FROM challenge_evidence_votes WHERE evidence_id = $1
  `, [evidenceId]);
  const voteCount = tally.rows[0].vote_count;
  const validCount = tally.rows[0].valid_count;
  return {
    outcome: 'recorded',
    voteCount,
    validCount,
    quorumReached: voteCount >= 3,
    validated: voteCount >= 3 && validCount > voteCount / 2,
    evidenceId,
    evidenceOwnerUserId: record.evidence_owner_user_id,
    challengeId,
  };
}

export async function findReadableChallengeEvidence(database, { challengeId, evidenceId, viewerUserId }) {
  const { rows } = await database.query(`
    SELECT evidence.storage_key, evidence.media_type, evidence.byte_size,
           challenge.created_by, challenge.accepted_by
    FROM challenges challenge
    JOIN challenge_evidence evidence ON evidence.challenge_id = challenge.id
    WHERE challenge.id = $1 AND evidence.id = $2
      AND ((challenge.participation_mode = 'duel' AND challenge.status = 'matched')
        OR (challenge.participation_mode = 'weekly' AND challenge.status = 'open'))
      AND evidence.storage_key IS NOT NULL
      AND challenge.ends_at <= clock_timestamp()
      AND challenge.ends_at + interval '24 hours' > clock_timestamp()
      AND ${challengeVisibleTo('$3', 'challenge')}
  `, [challengeId, evidenceId, viewerUserId]);
  const record = rows[0];
  if (!record) return null;
  // Any signed-in nonparticipant may vote; matched participants can inspect both proofs.
  if ([record.created_by, record.accepted_by].includes(viewerUserId)) return record;
  return record;
}

export async function purgeExpiredChallengeEvidence(database, {
  now = new Date(), limit = 50,
} = {}) {
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) throw new TypeError('A valid purge time is required.');
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500) throw new RangeError('Purge limit must be between 1 and 500.');
  const client = await database.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(`
      SELECT id, storage_key FROM challenge_evidence
      WHERE storage_key IS NOT NULL AND media_delete_after <= $1
      ORDER BY media_delete_after, id
      LIMIT $2 FOR UPDATE SKIP LOCKED
    `, [now, limit]);
    for (const evidence of rows) {
      await deletePrivateEvidence(evidence.storage_key);
      await client.query(`
        UPDATE challenge_evidence SET storage_key = NULL, purged_at = clock_timestamp()
        WHERE id = $1
      `, [evidence.id]);
    }
    await client.query('COMMIT');
    return rows.length;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export function startChallengeEvidenceRetentionWorker(database, {
  intervalMs = 60 * 60 * 1000, batchSize = 50, logger = console,
} = {}) {
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      const purged = await purgeExpiredChallengeEvidence(database, { limit: batchSize });
      if (purged) logger.info(`Purged ${purged} expired challenge evidence file(s).`);
    } catch (error) {
      logger.error('Challenge evidence retention sweep failed:', error);
    } finally {
      running = false;
    }
  }, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
