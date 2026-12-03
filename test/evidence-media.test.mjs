import assert from 'node:assert/strict';
import { test } from 'node:test';
import { VIDEO_MAX_DURATION_MS, inspectEvidenceMedia, parseMp4DurationMs } from '../server/evidence-media.mjs';

function box(type, payload) {
  const result = Buffer.alloc(8 + payload.length);
  result.writeUInt32BE(result.length, 0);
  result.write(type, 4, 4, 'ascii');
  payload.copy(result, 8);
  return result;
}

function mp4WithDuration(milliseconds) {
  const movieHeader = Buffer.alloc(20);
  movieHeader.writeUInt32BE(1000, 12);
  movieHeader.writeUInt32BE(milliseconds, 16);
  return Buffer.concat([
    box('ftyp', Buffer.from('isom\0\0\0\0isom', 'ascii')),
    box('moov', box('mvhd', movieHeader)),
  ]);
}

test('evidence media validation checks file signatures', () => {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0x00]);
  assert.equal(inspectEvidenceMedia(jpeg, 'image/jpeg').mediaType, 'image/jpeg');
  assert.ok(inspectEvidenceMedia(jpeg, 'image/png').error);
  assert.equal(parseMp4DurationMs(mp4WithDuration(60_000)), 60_000);
  assert.ok(inspectEvidenceMedia(Buffer.from('bad'), 'video/mp4').error);
});

test('evidence videos can last up to 30 seconds', () => {
  assert.equal(VIDEO_MAX_DURATION_MS, 30_000);
  assert.equal(inspectEvidenceMedia(mp4WithDuration(30_000), 'video/mp4').durationMs, 30_000);
  assert.equal(inspectEvidenceMedia(mp4WithDuration(30_000), 'video/mp4').error, undefined);
});

test('evidence videos longer than 30 seconds are rejected with a Spanish message', () => {
  for (const milliseconds of [30_001, 31_000, 60_000]) {
    const result = inspectEvidenceMedia(mp4WithDuration(milliseconds), 'video/mp4');
    assert.equal(result.mediaType, undefined);
    assert.match(result.error, /no puede durar más de 30 segundos/);
  }
});
