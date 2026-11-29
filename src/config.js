export function readConfig() {
  const port = Number(process.env.PORT ?? 3000);
  const domain = process.env.VERCEL_ENV === 'production'
    ? process.env.VERCEL_PROJECT_PRODUCTION_URL
    : process.env.VERCEL_URL;
  const defaultOrigin = domain ? `https://${domain}` : `http://localhost:${port}`;
  const origin = new URL(process.env.PUBLIC_ORIGIN ?? defaultOrigin);
  const trustProxy = Number(process.env.TRUST_PROXY_HOPS ?? (process.env.VERCEL ? 1 : 0));

  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be a valid TCP port.');
  if (!['http:', 'https:'].includes(origin.protocol) || origin.username || origin.password
      || origin.pathname !== '/' || origin.search || origin.hash) {
    throw new Error('PUBLIC_ORIGIN must be an HTTP or HTTPS origin with no path or credentials.');
  }
  if (process.env.NODE_ENV === 'production' && origin.protocol !== 'https:') {
    throw new Error('Set PUBLIC_ORIGIN to the public HTTPS URL in production.');
  }
  if (!Number.isInteger(trustProxy) || trustProxy < 0) {
    throw new Error('TRUST_PROXY_HOPS must be a non-negative integer.');
  }
  return { port, origin, trustProxy };
}
