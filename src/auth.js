import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { parseCookie } from 'cookie';

const deriveKey = promisify(scrypt);
const sessionCookie = 'attendance_session';
const sessionLifetime = 8 * 60 * 60 * 1000;
const dummyHash = `${randomBytes(16).toString('hex')}:${randomBytes(64).toString('hex')}`;

export async function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const key = await deriveKey(password, salt, 64);
  return `${salt}:${key.toString('hex')}`;
}

export async function verifyPassword(password, hash = dummyHash) {
  const [salt, stored] = hash.split(':');
  const expected = Buffer.from(stored, 'hex');
  const key = await deriveKey(password, salt, expected.length);
  return timingSafeEqual(key, expected);
}

export function publicUser({ id, username, full_name, role }) {
  return { id, username, name: full_name, role };
}

export function createAuth(database, secure) {
  const cookieOptions = { httpOnly: true, sameSite: 'lax', secure, path: '/' };

  const findUser = database.prepare(`
    SELECT u.id, u.username, u.full_name, u.role
    FROM login_sessions AS l JOIN users AS u ON u.id = l.user_id
    WHERE l.token_hash = ? AND l.expires_at > ?
  `);
  const addSession = database.prepare(`
    INSERT INTO login_sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)
  `);
  const deleteSession = database.prepare('DELETE FROM login_sessions WHERE token_hash = ?');
  const deleteExpired = database.prepare('DELETE FROM login_sessions WHERE expires_at <= ?');

  function digest(token) {
    return createHash('sha256').update(token).digest('hex');
  }

  function cookieDigest(req) {
    const token = parseCookie(req.headers.cookie || '')[sessionCookie];
    return /^[a-f0-9]{64}$/.test(token ?? '') ? digest(token) : null;
  }

  return {
    requireUser(role) {
      return (req, res, next) => {
        const user = findUser.get(cookieDigest(req), Date.now());
        if (!user) return res.status(401).json({ message: 'Sign in to continue.' });
        if (role && user.role !== role) {
          return res.status(403).json({ message: `This action requires a ${role} account.` });
        }
        req.user = user;
        return next();
      };
    },
    signIn(req, res, userId) {
      const now = Date.now();
      const token = randomBytes(32).toString('hex');
      deleteExpired.run(now);
      deleteSession.run(cookieDigest(req));
      addSession.run(digest(token), userId, now + sessionLifetime);
      res.cookie(sessionCookie, token, { ...cookieOptions, maxAge: sessionLifetime });
    },
    signOut(req, res) {
      deleteSession.run(cookieDigest(req));
      res.clearCookie(sessionCookie, cookieOptions);
    },
  };
}
