/**
 * Reporting content.
 *
 * Blocking already existed and is immediate. Reporting is the slower thing: it
 * puts a row in a queue for a person to read, with a copy of what was reported
 * attached, and it never tells the reported who did it. That last part is not
 * politeness, it is what makes reporting usable at all — a feature that punishes
 * the reporter gets used once and then never again.
 *
 * Every report carries a snapshot. A report whose subject has been deleted still
 * has to mean something to whoever reads the queue a month later, and a foreign
 * key alone cannot do that.
 */

export const REPORT_REASONS = Object.freeze([
  { key: 'spam', label: 'Spam o publicidad' },
  { key: 'harassment', label: 'Acoso o intimidación' },
  { key: 'scam', label: 'Estafa o trampa' },
  { key: 'nudity', label: 'Contenido sexual' },
  { key: 'violence', label: 'Violencia' },
  { key: 'hate', label: 'Odio o discriminación' },
  { key: 'self_harm', label: 'Autolesiones' },
  { key: 'other', label: 'Otra cosa' },
]);

const REASON_KEYS = new Set(REPORT_REASONS.map((reason) => reason.key));

/** `other` needs words; the rest can be filed with one tap. */
export function validateReportInput({ reason, details }) {
  if (!REASON_KEYS.has(reason)) return { error: 'Elegí un motivo.' };
  if (details !== undefined && details !== null && typeof details !== 'string') {
    return { error: 'La descripción no es válida.' };
  }
  const text = typeof details === 'string' ? details.trim() : '';
  if (text.length > 1000) return { error: 'La descripción es demasiado larga.' };
  if (reason === 'other' && text.length === 0) {
    return { error: 'Contanos un poco más qué pasó.' };
  }
  return { value: { reason, details: text.length > 0 ? text : null } };
}

/**
 * What gets copied into the report.
 *
 * Deliberately shallow and deliberately plain: enough for a human to judge the
 * report, and nothing that turns a report form into a way to exfiltrate somebody's
 * private data.
 */
async function snapshotFor(client, subject) {
  if (subject.kind === 'user') {
    const { rows } = await client.query(
      'SELECT id, display_name, created_at FROM users WHERE id = $1',
      [subject.id],
    );
    if (rows.length === 0) return { found: false };
    return {
      found: true,
      snapshot: {
        kind: 'user',
        displayName: rows[0].display_name,
        joinedAt: rows[0].created_at,
        // Facts an operator would otherwise have to go and look up.
        reportedBefore: await priorReportCount(client, 'reported_user_id', rows[0].id),
      },
    };
  }

  if (subject.kind === 'challenge') {
    const { rows } = await client.query(
      'SELECT id, title, description, category, status, created_by, created_at FROM challenges WHERE id = $1',
      [subject.id],
    );
    if (rows.length === 0) return { found: false };
    return {
      found: true,
      snapshot: {
        kind: 'challenge',
        title: rows[0].title,
        description: rows[0].description,
        category: rows[0].category,
        status: rows[0].status,
        hasEvidence: (await client.query(
          'SELECT count(*)::int AS n FROM challenge_evidence WHERE challenge_id = $1',
          [rows[0].id],
        )).rows[0].n > 0,
        reportedBefore: await priorReportCount(client, 'reported_challenge_id', rows[0].id),
      },
    };
  }

  const { rows } = await client.query(
    `SELECT evidence.id, evidence.media_type, evidence.byte_size, evidence.submitted_at,
            evidence.participant_user_id, challenge.title AS challenge_title
       FROM challenge_evidence evidence
       JOIN challenges challenge ON challenge.id = evidence.challenge_id
      WHERE evidence.id = $1`,
    [subject.id],
  );
  if (rows.length === 0) return { found: false };
  return {
    found: true,
    snapshot: {
      kind: 'evidence',
      challengeTitle: rows[0].challenge_title,
      mediaType: rows[0].media_type,
      byteSize: rows[0].byte_size,
      submittedAt: rows[0].submitted_at,
      reportedBefore: await priorReportCount(client, 'reported_evidence_id', rows[0].id),
    },
  };
}

async function priorReportCount(client, column, subjectId) {
  const { rows } = await client.query(
    `SELECT count(*)::int AS n FROM content_reports WHERE ${column} = $1 AND status <> 'dismissed'`,
    [subjectId],
  );
  return rows[0].n;
}

/**
 * Files a report. The caller owns the transaction.
 *
 * Reporting the same thing twice updates the original rather than adding a row,
 * so one person cannot make a subject look worse than it is by tapping harder.
 */
export async function reportSubject(client, { reporterId, subject, reason, details }) {
  const shot = await snapshotFor(client, subject);
  if (!shot.found) return { outcome: 'not_found' };

  // The subject lands in exactly one of the three columns. They are always named
  // in full, in the same order as the unique index, because Postgres has to match
  // the ON CONFLICT expressions to the index literally — a column name spliced in
  // here would change the order and fail to infer anything.
  const targets = {
    user: { reported_user_id: subject.id },
    challenge: { reported_challenge_id: subject.id },
    evidence: { reported_evidence_id: subject.id },
  }[subject.kind];

  const { rows } = await client.query(`
    INSERT INTO content_reports (
      reporter_id, reported_user_id, reported_challenge_id, reported_evidence_id,
      reason, details, snapshot
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
    ON CONFLICT (
      reporter_id,
      coalesce(reported_user_id, '00000000-0000-0000-0000-000000000000'::uuid),
      coalesce(reported_challenge_id, '00000000-0000-0000-0000-000000000000'::uuid),
      coalesce(reported_evidence_id, '00000000-0000-0000-0000-000000000000'::uuid)
    )
    DO UPDATE SET reason = EXCLUDED.reason, details = EXCLUDED.details
    RETURNING id, created_at, (xmax <> 0) AS updated
  `, [
    reporterId,
    targets.reported_user_id ?? null,
    targets.reported_challenge_id ?? null,
    targets.reported_evidence_id ?? null,
    reason,
    details,
    JSON.stringify(shot.snapshot),
  ]);

  return {
    outcome: rows.length > 0 ? 'reported' : 'not_found',
    id: rows[0]?.id ?? null,
    updated: Boolean(rows[0]?.updated),
  };
}

/**
 * The moderation queue, oldest first.
 *
 * Read-only on purpose: this endpoint is the operator's window onto what people
 * are actually reporting. What happens next is a decision a person makes, not
 * something an endpoint does by itself.
 */
export async function readReportQueue(database, { status = null, limit = 50 } = {}) {
  const allowed = ['open', 'reviewing', 'actioned', 'dismissed'];
  if (status !== null && !allowed.includes(status)) return { outcome: 'invalid_status' };
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200) return { outcome: 'invalid_limit' };

  const scope = status === null ? '' : 'AND report.status = $2';
  const parameters = status === null ? [limit] : [limit, status];

  const { rows } = await database.query(`
    SELECT report.id, report.reason, report.details, report.snapshot, report.status,
           report.created_at, report.reviewed_at, report.review_note,
           reporter.display_name AS reporter_name,
           reported.display_name AS reported_name,
           report.reported_user_id, report.reported_challenge_id, report.reported_evidence_id
    FROM content_reports report
    JOIN users reporter ON reporter.id = report.reporter_id
    LEFT JOIN users reported ON reported.id = report.reported_user_id
    ${scope}
    ORDER BY report.created_at
    LIMIT $1
  `, parameters);

  return { outcome: 'ok', reports: rows };
}