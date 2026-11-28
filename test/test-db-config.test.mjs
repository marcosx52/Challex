import assert from 'node:assert/strict';
import test from 'node:test';
import { getDevelopmentDatabaseUrl } from '../scripts/development-db-config.mjs';
import { getTestDatabaseUrl } from '../scripts/test-db-config.mjs';

test('requires TEST_DATABASE_URL', () => {
  assert.throws(() => getTestDatabaseUrl({}), /TEST_DATABASE_URL is required/);
});

test('refuses the development database', () => {
  assert.throws(
    () => getTestDatabaseUrl({ TEST_DATABASE_URL: 'postgresql://localhost/challex_dev' }),
    /must not target challex_dev/,
  );
});

test('refuses non-local database hosts', () => {
  assert.throws(
    () => getTestDatabaseUrl({ TEST_DATABASE_URL: 'postgresql://db.example.com/challex_test' }),
    /local PostgreSQL host/,
  );
});

test('refuses databases other than challex_test', () => {
  assert.throws(
    () => getTestDatabaseUrl({ TEST_DATABASE_URL: 'postgresql://localhost/postgres' }),
    /must target the isolated challex_test database/,
  );
});

test('accepts the isolated local test database', () => {
  assert.equal(
    getTestDatabaseUrl({ TEST_DATABASE_URL: 'postgresql://localhost/challex_test' }),
    'postgresql://localhost/challex_test',
  );
});

test('development migrations require the local challex_dev database', () => {
  assert.equal(
    getDevelopmentDatabaseUrl({ DATABASE_URL: 'postgresql://localhost/challex_dev' }),
    'postgresql://localhost/challex_dev',
  );
  assert.throws(
    () => getDevelopmentDatabaseUrl({ DATABASE_URL: 'postgresql://db.example.com/challex_dev' }),
    /restricted to the local challex_dev database/,
  );
});
