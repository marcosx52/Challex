const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

export function getDevelopmentDatabaseUrl(env = process.env) {
  const value = env.DATABASE_URL;
  if (!value) throw new Error('DATABASE_URL is required for development migrations.');

  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error('DATABASE_URL must be a valid local PostgreSQL URL.');
  }

  if (!['postgres:', 'postgresql:'].includes(url.protocol)
      || !LOCAL_HOSTS.has(url.hostname)
      || decodeURIComponent(url.pathname.replace(/^\//, '')) !== 'challex_dev') {
    throw new Error('Development migrations are restricted to the local challex_dev database.');
  }
  return value;
}
