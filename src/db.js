import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createClient as createRemoteClient } from '@libsql/client/web';

export function initializeDatabase(database) {
  const schema = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');
  return database.executeMultiple(schema);
}

export async function openDatabase(path) {
  const { TURSO_DATABASE_URL, TURSO_AUTH_TOKEN, VERCEL, VERCEL_ENV } = process.env;
  if (path === undefined && TURSO_DATABASE_URL) {
    if (!TURSO_AUTH_TOKEN) throw new Error('Set TURSO_AUTH_TOKEN for the hosted database.');
    return createRemoteClient({ url: TURSO_DATABASE_URL, authToken: TURSO_AUTH_TOKEN });
  }
  if (path === undefined && VERCEL && VERCEL_ENV !== 'development') {
    throw new Error('Set TURSO_DATABASE_URL before deploying.');
  }

  const file = path ?? (process.env.DB_PATH || './data/attendance.sqlite');
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const url = file === ':memory:' ? 'file::memory:' : pathToFileURL(resolve(file)).href;
  const { createClient } = await import('@libsql/client');
  const database = createClient({ url });
  try {
    await database.executeMultiple('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;');
    await initializeDatabase(database);
    return database;
  } catch (error) {
    database.close();
    throw error;
  }
}

export function statement(database, sql) {
  const execute = (...args) => database.execute({ sql, args });
  return {
    async get(...args) {
      const { rows } = await execute(...args);
      return rows[0];
    },
    async all(...args) {
      const { rows } = await execute(...args);
      return rows;
    },
    run: execute,
  };
}
