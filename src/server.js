import { createApp } from './app.js';
import { openDatabase } from './db.js';

const port = Number(process.env.PORT ?? 3000);
const origin = new URL(process.env.PUBLIC_ORIGIN ?? `http://localhost:${port}`);
const trustProxy = Number(process.env.TRUST_PROXY_HOPS ?? 0);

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

const database = openDatabase();
const app = createApp({ database, origin, trustProxy });
const server = app.listen(port, '0.0.0.0', () => {
  console.log(`Attendance app listening on port ${port} at ${origin.origin}`);
});
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.once(signal, () => server.close(() => database.close()));
}
