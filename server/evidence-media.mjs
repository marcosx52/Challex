import { randomUUID } from 'node:crypto';
import { chmod, mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

const IMAGE_LIMIT = 15 * 1024 * 1024;
const VIDEO_LIMIT = 100 * 1024 * 1024;
/** MVP: la prueba en video dura hasta 30 segundos. */
export const VIDEO_MAX_DURATION_MS = 30_000;
/**
 * Un video grabado con tope de 30 s suele salir de 30,02 a 30,1 s por cómo
 * cierra el contenedor MP4. Medio segundo de margen evita rechazar esos.
 */
const VIDEO_DURATION_GRACE_MS = 500;

export function parseMp4DurationMs(buffer) {
  function boxAt(offset, limit) {
    if (offset + 8 > limit) return null;
    let size = buffer.readUInt32BE(offset);
    const type = buffer.toString('ascii', offset + 4, offset + 8);
    let headerSize = 8;
    if (size === 1) {
      if (offset + 16 > limit) return null;
      const largeSize = buffer.readBigUInt64BE(offset + 8);
      if (largeSize > BigInt(Number.MAX_SAFE_INTEGER)) return null;
      size = Number(largeSize);
      headerSize = 16;
    } else if (size === 0) {
      size = limit - offset;
    }
    if (size < headerSize || offset + size > limit) return null;
    return { type, start: offset + headerSize, end: offset + size, size };
  }

  function find(parent, wanted) {
    for (let cursor = parent.start; cursor < parent.end;) {
      const box = boxAt(cursor, parent.end);
      if (!box) return null;
      if (box.type === wanted) return box;
      if (box.type === 'moov') {
        const nested = find(box, wanted);
        if (nested) return nested;
      }
      cursor += box.size;
    }
    return null;
  }

  const root = { start: 0, end: buffer.length };
  const ftyp = find(root, 'ftyp');
  const movieHeader = find(root, 'mvhd');
  if (!ftyp || !movieHeader || movieHeader.start + 20 > movieHeader.end) return null;

  const version = buffer[movieHeader.start];
  let timescale;
  let duration;
  if (version === 0) {
    timescale = buffer.readUInt32BE(movieHeader.start + 12);
    duration = buffer.readUInt32BE(movieHeader.start + 16);
  } else if (version === 1) {
    if (movieHeader.start + 32 > movieHeader.end) return null;
    timescale = buffer.readUInt32BE(movieHeader.start + 20);
    duration = buffer.readBigUInt64BE(movieHeader.start + 24);
  } else {
    return null;
  }
  if (timescale === 0 || duration === 0) return null;
  const milliseconds = Number(duration) * 1000 / timescale;
  return Number.isFinite(milliseconds) ? milliseconds : null;
}

export function inspectEvidenceMedia(buffer, requestedType) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) return { error: 'El archivo está vacío.' };
  if (requestedType === 'image/jpeg' && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return buffer.length <= IMAGE_LIMIT ? { mediaType: requestedType, extension: '.jpg', durationMs: null } : { error: 'La foto supera el límite de 15 MB.' };
  }
  if (requestedType === 'image/png' && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
    return buffer.length <= IMAGE_LIMIT ? { mediaType: requestedType, extension: '.png', durationMs: null } : { error: 'La foto supera el límite de 15 MB.' };
  }
  if (requestedType === 'image/webp' && buffer.toString('ascii', 0, 4) === 'RIFF'
      && buffer.toString('ascii', 8, 12) === 'WEBP') {
    return buffer.length <= IMAGE_LIMIT ? { mediaType: requestedType, extension: '.webp', durationMs: null } : { error: 'La foto supera el límite de 15 MB.' };
  }
  if (requestedType === 'video/mp4') {
    if (buffer.length > VIDEO_LIMIT) return { error: 'El video supera el límite de 100 MB.' };
    const durationMs = parseMp4DurationMs(buffer);
    if (durationMs === null) return { error: 'No pudimos verificar la duración del video MP4.' };
    if (durationMs > VIDEO_MAX_DURATION_MS + VIDEO_DURATION_GRACE_MS) return { error: 'El video no puede durar más de 30 segundos. Recortalo y volvé a subirlo.' };
    return { mediaType: requestedType, extension: '.mp4', durationMs: Math.max(1, Math.ceil(durationMs)) };
  }
  return { error: 'Usá una imagen JPEG, PNG, WebP o un video MP4.' };
}

export function getEvidenceMediaDirectory(env = process.env) {
  const dataHome = env.XDG_DATA_HOME || join(homedir(), '.local', 'share');
  return resolve(env.CHALLEX_MEDIA_DIR || join(dataHome, 'challex', 'private-media'));
}

export async function storePrivateEvidence(buffer, extension, directory = getEvidenceMediaDirectory()) {
  if (!['.jpg', '.png', '.webp', '.mp4'].includes(extension)) throw new TypeError('Invalid private evidence extension.');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await chmod(directory, 0o700);
  const storageKey = `${randomUUID()}${extension}`;
  const filepath = join(directory, storageKey);
  await writeFile(filepath, buffer, { flag: 'wx', mode: 0o600 });
  return storageKey;
}

function resolveStoragePath(storageKey, directory = getEvidenceMediaDirectory()) {
  // A no-extension UUID can exist from interrupted development runs before extension validation.
  if (typeof storageKey !== 'string' || !/^[0-9a-f-]{36}(\.(jpg|png|webp|mp4))?$/.test(storageKey)) {
    throw new TypeError('Invalid private evidence key.');
  }
  return join(directory, storageKey);
}

export async function readPrivateEvidence(storageKey, directory = getEvidenceMediaDirectory()) {
  return readFile(resolveStoragePath(storageKey, directory));
}

export async function deletePrivateEvidence(storageKey, directory = getEvidenceMediaDirectory()) {
  try {
    await unlink(resolveStoragePath(storageKey, directory));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}
