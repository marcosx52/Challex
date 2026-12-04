import assert from 'node:assert/strict';
import { test } from 'node:test';
import { endSentence } from '../lib/sentence.ts';

test('a date that already ends in "a. m." or "p. m." gets no second period', () => {
  assert.equal(endSentence('El duelo empieza 4 de diciembre de 2026 a las 12:33 a. m.'), 'El duelo empieza 4 de diciembre de 2026 a las 12:33 a. m.');
  assert.equal(endSentence('el reto cierra 4 de diciembre de 2026 a las 11:50 p. m.'), 'el reto cierra 4 de diciembre de 2026 a las 11:50 p. m.');
});

test('a sentence without final punctuation gets its period', () => {
  assert.equal(endSentence('El reto cierra 5 de diciembre de 2026, 23:50'), 'El reto cierra 5 de diciembre de 2026, 23:50.');
});

test('a sentence ending in other final punctuation is left alone', () => {
  assert.equal(endSentence('¿Listo?'), '¿Listo?');
  assert.equal(endSentence('¡Dale!'), '¡Dale!');
  assert.equal(endSentence('Seguimos…'), 'Seguimos…');
});

test('trailing spaces do not hide the final period', () => {
  assert.equal(endSentence('a las 12:33 a. m.  '), 'a las 12:33 a. m.');
});
