import assert from 'node:assert/strict';
import test from 'node:test';
import { MVP_SHOW as appCuts } from '../constants/mvpCuts.ts';
import { MVP_SHOW as serverCuts } from '../server/mvp-cuts.mjs';

test('the server hides exactly what the app hides', () => {
  for (const [flag, shown] of Object.entries(serverCuts)) {
    assert.equal(shown, appCuts[flag], `MVP_SHOW.${flag} differs between server/mvp-cuts.mjs and constants/mvpCuts.ts`);
  }
});
