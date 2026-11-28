const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

export function getTestDatabaseUrl(env = process.env) {
  const value = env.TEST_DATABASE_URL;
  if (!value) {
    throw new Error('TEST_DATABASE_URL is required. Run npm run db:test:prepare first.');
  }

  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error('TEST_DATABASE_URL must be a valid PostgreSQL URL.');
  }

  if (!['postgres:', 'postgresql:'].includes(url.protocol)) {
    throw new Error('TEST_DATABASE_URL must use the PostgreSQL protocol.');
  }

  const database = decodeURIComponent(url.pathname.replace(/^\//, ''));
  if (database === 'challex_dev') {
    throw new Error('TEST_DATABASE_URL must not target challex_dev.');
  }
  if (!LOCAL_HOSTS.has(url.hostname)) {
    throw new Error('TEST_DATABASE_URL must use a local PostgreSQL host.');
  }
  if (database !== 'challex_test') {
    throw new Error('TEST_DATABASE_URL must target the isolated challex_test database.');
  }

  return value;
}
