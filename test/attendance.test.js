import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { after, before, test } from 'node:test';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/auth.js';
import { openDatabase, statement } from '../src/db.js';

const publicOrigin = 'https://attendance.example.org';
const password = randomBytes(15).toString('hex');
let database;
let server;
let baseUrl;
let courseId;

before(async () => {
  database = await openDatabase(':memory:');
  const hash = await hashPassword(password);
  const insert = statement(database, `
    INSERT INTO users (username, full_name, role, password_hash) VALUES (?, ?, ?, ?) RETURNING id
  `);
  const lecturer = await insert.get('lecturer', 'Test Lecturer', 'lecturer', hash);
  await insert.get('other-lecturer', 'Other Lecturer', 'lecturer', hash);
  const student = await insert.get('student', 'Test Student', 'student', hash);
  await insert.get('outsider', 'Unenrolled Student', 'student', hash);
  const course = await statement(database, `
    INSERT INTO courses (code, name, lecturer_id) VALUES ('CSC4306', 'Net Centric Computing', ?) RETURNING id
  `).get(lecturer.id);
  courseId = course.id;
  await database.execute({ sql: 'INSERT INTO enrollments VALUES (?, ?)', args: [courseId, student.id] });
  server = createApp({ database, origin: publicOrigin }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  database?.close();
});

function request(path, { body, cookie, origin } = {}) {
  const headers = {};
  if (cookie) headers.Cookie = cookie;
  if (origin) headers.Origin = origin;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  return fetch(`${baseUrl}/api${path}`, {
    headers,
    method: body === undefined ? 'GET' : 'POST',
    body: JSON.stringify(body),
  });
}

async function login(username) {
  const response = await request('/auth/login', { body: { username, password }, origin: publicOrigin });
  assert.equal(response.status, 200);
  const cookie = response.headers.get('set-cookie');
  assert.match(cookie, /HttpOnly/i);
  assert.match(cookie, /Secure/i);
  assert.match(cookie, /SameSite=Lax/i);
  return cookie.split(';')[0];
}

async function openSession(cookie, title = 'Lecture 1') {
  const create = await request(`/courses/${courseId}/sessions`, { cookie, body: { title, durationMinutes: 5 } });
  assert.equal(create.status, 201);
  return create.json();
}

test('login validates inputs, enforces roles and revokes the cookie on logout', async () => {
  const unauthenticated = await request('/courses');
  assert.equal(unauthenticated.status, 401);
  const badPassword = await request('/auth/login', { body: { username: 'lecturer', password: randomBytes(16).toString('hex') } });
  assert.equal(badPassword.status, 401);
  const spoofedOrigin = await request('/auth/login', {
    body: { username: 'lecturer', password },
    origin: 'https://different.example.org',
  });
  assert.equal(spoofedOrigin.status, 403);
  const student = await login('student');
  assert.equal((await request('/courses', { cookie: student })).status, 403);
  assert.equal((await request('/auth/logout', { cookie: student, body: {} })).status, 204);
  assert.equal((await request('/auth/me', { cookie: student })).status, 401);
});

test('lecturer opens a session and sees exactly one record after concurrent check-ins', async () => {
  const lecturer = await login('lecturer');
  const student = await login('student');
  const outsider = await login('outsider');
  const otherLecturer = await login('other-lecturer');
  const path = `/courses/${courseId}/sessions`;
  assert.equal((await request(path, { cookie: student, body: {} })).status, 403);
  assert.equal((await request(path, { cookie: otherLecturer })).status, 404);
  assert.equal((await request(path, { cookie: lecturer, body: { title: ' ', durationMinutes: 5 } })).status, 400);
  const session = await openSession(lecturer);
  const detailPath = `/sessions/${session.id}`;
  assert.equal((await request(detailPath, { cookie: otherLecturer })).status, 404);

  const initial = await (await request(detailPath, { cookie: lecturer })).json();
  assert.equal(initial.enrolledCount, 1);
  assert.equal(initial.records.length, 0);
  const link = new URL(initial.checkInUrl);
  assert.equal(link.origin, publicOrigin);
  const token = link.pathname.split('/').at(-1);
  assert.match(token, /^[a-f0-9]{48}$/);

  const qr = await request(`${detailPath}/qr`, { cookie: lecturer });
  assert.equal(qr.status, 200);
  assert.equal(qr.headers.get('content-type'), 'image/png');
  assert.equal(Buffer.from(await qr.arrayBuffer()).subarray(1, 4).toString(), 'PNG');

  const checkIn = `/check-ins/${token}`;
  assert.equal((await request(checkIn, { cookie: lecturer, body: {} })).status, 403);
  assert.equal((await request(checkIn, { cookie: outsider, body: {} })).status, 404);
  assert.equal((await request('/check-ins/invalid', { cookie: student, body: {} })).status, 404);
  const results = await Promise.all([1, 2].map(() => request(checkIn, { cookie: student, body: {} })));
  assert.deepEqual(results.map(result => result.status).sort(), [201, 409]);
  const recorded = await (await request(checkIn, { cookie: student })).json();
  const detail = await (await request(detailPath, { cookie: lecturer })).json();
  assert.equal(detail.records.length, 1);
  assert.equal(detail.records[0].studentName, 'Test Student');
  assert.equal(detail.records[0].checkedInAt, recorded.checkedInAt);
});

test('closed and expired sessions reject new attendance', async () => {
  const lecturer = await login('lecturer');
  const student = await login('student');
  for (const status of ['closed', 'expired']) {
    const session = await openSession(lecturer, `Test ${status}`);
    const detailPath = `/sessions/${session.id}`;
    const detail = await (await request(detailPath, { cookie: lecturer })).json();
    const token = new URL(detail.checkInUrl).pathname.split('/').at(-1);

    if (status === 'closed') {
      const closePath = `${detailPath}/close`;
      const first = await (await request(closePath, { cookie: lecturer, body: {} })).json();
      const second = await (await request(closePath, { cookie: lecturer, body: {} })).json();
      assert.equal(first.closedAt, second.closedAt);
    } else {
      const past = Date.now() - 60_000;
      await database.execute({
        sql: 'UPDATE attendance_sessions SET opened_at = ?, expires_at = ? WHERE id = ?',
        args: [past - 300_000, past, session.id],
      });
    }

    const result = await request(`/check-ins/${token}`, { cookie: student, body: {} });
    assert.equal(result.status, 409);
    const final = await (await request(detailPath, { cookie: lecturer })).json();
    assert.equal(final.status, status);
    assert.equal(final.checkInUrl, null);
    assert.equal(final.records.length, 0);
  }
});
