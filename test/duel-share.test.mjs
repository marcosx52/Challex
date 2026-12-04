import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canShareDuelResult, duelResultMessage } from '../lib/duelShare.ts';

const LINK = 'https://challex.app/';
const base = {
  title: '30 flexiones en 30 segundos',
  groupId: 'g1',
  groupName: 'Los del fulbo',
  creatorId: 'u1',
  creatorName: 'Marcos',
  acceptedBy: 'u2',
  opponentName: 'Lucía',
};

test('a won group duel shares the winner, the reto, the group and the link', () => {
  const duel = { ...base, status: 'settled', winnerUserId: 'u2' };
  assert.equal(canShareDuelResult(duel), true);
  assert.equal(
    duelResultMessage(duel, LINK),
    '🏆 Lucía ganó el duelo "30 flexiones en 30 segundos" en Los del fulbo.\n\n'
      + 'Armá tu grupo y retá a tus amigos en Challex: https://challex.app/',
  );
});

test('a tied group duel shares the shared trophy, never a draw by luck', () => {
  const duel = { ...base, status: 'refunded', tied: true, winnerUserId: null };
  assert.equal(canShareDuelResult(duel), true);
  const message = duelResultMessage(duel, LINK);
  assert.equal(
    message,
    '🤝 Empate en el duelo "30 flexiones en 30 segundos" en Los del fulbo: trofeo compartido entre Marcos y Lucía. Se viene la revancha.\n\n'
      + 'Armá tu grupo y retá a tus amigos en Challex: https://challex.app/',
  );
  assert.doesNotMatch(message, /sorteo|apuesta|pozo/i);
});

test('the jury, who is not told the winner, can still share a neutral line', () => {
  // The API sends winnerUserId only to the two players.
  const duel = { ...base, status: 'settled', winnerUserId: null };
  assert.equal(canShareDuelResult(duel), true);
  assert.match(duelResultMessage(duel, LINK), /^🏆 Terminó el duelo "30 flexiones en 30 segundos" en Los del fulbo y ya hay ganador\./);
});

test('nothing to share without a result or outside a group', () => {
  assert.equal(canShareDuelResult({ ...base, status: 'matched' }), false);
  assert.equal(canShareDuelResult({ ...base, status: 'refunded', tied: false }), false);
  assert.equal(canShareDuelResult({ ...base, status: 'settled', winnerUserId: 'u1', groupId: null }), false);
  assert.equal(canShareDuelResult({ ...base, status: 'cancelled' }), false);
  assert.equal(duelResultMessage({ ...base, status: 'refunded', tied: false }, LINK), null);
  assert.equal(duelResultMessage({ ...base, status: 'matched' }, LINK), null);
});

const STAKE = 'el que pierde paga los helados';

test('a won duel with a stake adds "Se jugaban" after the winner line', () => {
  const duel = { ...base, status: 'settled', winnerUserId: 'u2', stakeText: STAKE };
  assert.equal(
    duelResultMessage(duel, LINK),
    '🏆 Lucía ganó el duelo "30 flexiones en 30 segundos" en Los del fulbo.\n'
      + `Se jugaban: ${STAKE}.\n\n`
      + 'Armá tu grupo y retá a tus amigos en Challex: https://challex.app/',
  );
});

test('the stake line does not double the final punctuation', () => {
  for (const mark of ['.', '!', '?', '…']) {
    const message = duelResultMessage({ ...base, status: 'settled', winnerUserId: 'u2', stakeText: `paga los helados${mark}` }, LINK);
    assert.match(message, new RegExp(`Se jugaban: paga los helados\\${mark}\\n`));
    assert.doesNotMatch(message, /[.!?…]\./);
  }
});

test('the jury line (no known winner) also carries the stake', () => {
  const message = duelResultMessage({ ...base, status: 'settled', winnerUserId: null, stakeText: STAKE }, LINK);
  assert.match(message, /y ya hay ganador\.\nSe jugaban: el que pierde paga los helados\.\n\n/);
});

test('a tie with a stake keeps the shared trophy and settles the stake between them', () => {
  const message = duelResultMessage({ ...base, status: 'refunded', tied: true, stakeText: STAKE }, LINK);
  assert.equal(
    message,
    '🤝 Empate en el duelo "30 flexiones en 30 segundos" en Los del fulbo: trofeo compartido entre Marcos y Lucía. Se viene la revancha.\n'
      + 'Empate: el trofeo es de los dos. ¿Y lo que se jugaban? Arreglen entre ustedes.\n\n'
      + 'Armá tu grupo y retá a tus amigos en Challex: https://challex.app/',
  );
  assert.doesNotMatch(message, /apuesta|pozo/i);
});

test('empty or blank stakes change nothing', () => {
  const plain = duelResultMessage({ ...base, status: 'settled', winnerUserId: 'u2' }, LINK);
  for (const stakeText of [null, undefined, '', '   ']) {
    assert.equal(duelResultMessage({ ...base, status: 'settled', winnerUserId: 'u2', stakeText }, LINK), plain);
  }
  const tie = { ...base, status: 'refunded', tied: true };
  const plainTie = duelResultMessage(tie, LINK);
  for (const stakeText of [null, '', '   ']) {
    assert.equal(duelResultMessage({ ...tie, stakeText }, LINK), plainTie);
  }
});
