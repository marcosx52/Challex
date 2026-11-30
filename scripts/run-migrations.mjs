import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Client } from 'pg';
import { getDevelopmentDatabaseUrl } from './development-db-config.mjs';
import { getTestDatabaseUrl } from './test-db-config.mjs';

const target = process.env.CHALLEX_MIGRATION_TARGET;
const isTestDatabase = target === 'test';
// A hosted database (Railway) has to be asked for by name: the default stays
// locked to the local challex_dev so a stray DATABASE_URL never migrates the
// wrong place by accident.
const connectionString = isTestDatabase
  ? getTestDatabaseUrl()
  : target === 'hosted'
    ? process.env.DATABASE_URL
    : getDevelopmentDatabaseUrl();
if (!connectionString) {
  throw new Error('DATABASE_URL is required to run local database migrations.');
}

const migrationsDirectory = join(import.meta.dirname, '..', 'db', 'migrations');
const migrationFiles = (await readdir(migrationsDirectory))
  .filter((file) => /^\d{4}_[a-z0-9_]+\.sql$/.test(file))
  .sort();
const client = new Client({ connectionString });

await client.connect();
try {
  await client.query('SELECT pg_advisory_lock(hashtext($1))', ['challex:schema:migrations']);
  await client.query(`
    CREATE TABLE IF NOT EXISTS challex_schema_migrations (
      version text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `);

  for (const file of migrationFiles) {
    const applied = await client.query(
      'SELECT 1 FROM challex_schema_migrations WHERE version = $1',
      [file],
    );
    if (applied.rowCount > 0) continue;

    const sql = await readFile(join(migrationsDirectory, file), 'utf8');
    console.log(`Applying ${file}${isTestDatabase ? ' to challex_test' : ''}`);
    await client.query('BEGIN');
    try {
      await client.query(sql);
      await client.query('INSERT INTO challex_schema_migrations (version) VALUES ($1)', [file]);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }
  }
} finally {
  await client.query('SELECT pg_advisory_unlock(hashtext($1))', ['challex:schema:migrations']);
  await client.end();
}
