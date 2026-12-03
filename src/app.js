import { fileURLToPath } from 'node:url';
import express from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import swaggerAssets from 'swagger-ui-dist';
import { attendanceRoutes } from './attendance.js';
import { createAuth, publicUser, verifyPassword } from './auth.js';
import { statement } from './db.js';

const publicDir = fileURLToPath(new URL('../public/', import.meta.url));

export function createApp({ database, origin, trustProxy = 0 }) {
  const publicOrigin = new URL(origin).origin;
  const secure = publicOrigin.startsWith('https:');
  const app = express();
  app.disable('x-powered-by');
  if (trustProxy) app.set('trust proxy', trustProxy);
  app.use(helmet({
    contentSecurityPolicy: {
      directives: { 'upgrade-insecure-requests': secure ? [] : null },
    },
    strictTransportSecurity: secure,
    referrerPolicy: { policy: 'no-referrer' },
  }));

  const auth = createAuth(database, secure);
  const userByUsername = statement(database, 'SELECT * FROM users WHERE username = ?');
  const limitLogin = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 30,
    skipSuccessfulRequests: true,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { message: 'Too many sign-in attempts. Please wait 15 minutes and try again.' },
  });

  const api = express.Router();
  api.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (req.method === 'POST') {
      const requestOrigin = req.get('Origin');
      if (requestOrigin && requestOrigin !== publicOrigin) {
        return res.status(403).json({ message: 'Open the official attendance URL before trying again.' });
      }
      if (!req.is('application/json')) {
        return res.status(415).json({ message: 'Send a JSON request.' });
      }
    }
    return next();
  });
  api.use(express.json({ limit: '8kb' }));
  api.use((req, res, next) => {
    if (req.method === 'POST' && (!req.body || Array.isArray(req.body))) {
      return res.status(400).json({ message: 'Send a JSON object.' });
    }
    return next();
  });

  api.post('/auth/login', limitLogin, async (req, res) => {
    const { username, password } = req.body;
    const login = typeof username === 'string' ? username.trim().toLowerCase() : '';
    if (!/^[a-z0-9._-]{1,48}$/.test(login) || typeof password !== 'string'
        || password.length < 1 || password.length > 128) {
      return res.status(400).json({ message: 'Enter a valid username and password.' });
    }
    const user = await userByUsername.get(login);
    const valid = await verifyPassword(password, user?.password_hash);
    if (!user || !valid) return res.status(401).json({ message: 'Username or password is incorrect.' });
    await auth.signIn(req, res, user.id);
    return res.json(publicUser(user));
  });

  api.post('/auth/logout', async (req, res) => {
    await auth.signOut(req, res);
    res.status(204).end();
  });

  api.get('/auth/me', auth.requireUser(), (req, res) => {
    res.json(publicUser(req.user));
  });

  api.use(attendanceRoutes(database, auth, publicOrigin));
  api.use((req, res) => res.status(404).json({ message: 'API endpoint not found.' }));
  app.use('/api', api);

  const checkDatabase = statement(database, 'SELECT 1');
  app.get('/health', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      await checkDatabase.get();
      return res.json({ status: 'ok' });
    } catch {
      return res.status(503).json({ status: 'unavailable' });
    }
  });
  app.get('/', (req, res) => res.sendFile('index.html', { root: publicDir }));
  app.get('/lecturer', (req, res) => res.sendFile('lecturer.html', { root: publicDir }));
  app.get(['/student', '/check-in/:token'], (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.sendFile('student.html', { root: publicDir });
  });
  app.get('/docs', (req, res) => res.sendFile('docs.html', { root: publicDir }));
  app.use('/swagger', express.static(swaggerAssets.getAbsoluteFSPath(), { index: false }));
  app.use(express.static(publicDir, { index: false }));

  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error.status >= 400 && error.status < 500) {
      return res.status(error.status).json({ message: 'Request could not be read. Check the URL and input.' });
    }
    console.error(error);
    return res.status(500).json({ message: 'Something went wrong. Please try again.' });
  });

  return app;
}
