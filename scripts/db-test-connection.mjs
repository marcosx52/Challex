import { Client } from 'pg';
import { getTestDatabaseUrl } from './test-db-config.mjs';

const client = new Client({ connectionString: getTestDatabaseUrl() });
try {
  await client.connect();
  const { rows } = await client.query('SELECT current_database() AS database');
  if (rows[0]?.database !== 'challex_test') {
    throw new Error('Connected database did not match challex_test.');
  }
  console.log('Test database connection OK: challex_test');
} finally {
  await client.end();
}
