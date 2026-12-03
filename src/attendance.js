import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import QRCode from 'qrcode';
import { statement } from './db.js';

const qrTokenFormat = /^[a-f0-9]{48}$/;
const allowedDurations = [5, 10, 15, 30];

function sessionView(session, now = Date.now()) {
  const { id, title, opened_at, expires_at, closed_at } = session;
  return {
    id,
    title,
    openedAt: opened_at,
    expiresAt: expires_at,
    closedAt: closed_at,
    status: closed_at !== null ? 'closed' : expires_at <= now ? 'expired' : 'open',
  };
}

function readId(text) {
  const id = /^[1-9]\d*$/.test(text) ? Number(text) : 0;
  return Number.isSafeInteger(id) ? id : 0;
}

export function attendanceRoutes(database, auth, origin) {
  const router = Router();
  const lecturer = auth.requireUser('lecturer');
  const student = auth.requireUser('student');

  const courses = statement(database, 'SELECT id, code, name FROM courses WHERE lecturer_id = ? ORDER BY code');
  const ownedCourse = statement(database, 'SELECT id FROM courses WHERE id = ? AND lecturer_id = ?');
  const courseSessions = statement(database, `
    SELECT * FROM attendance_sessions WHERE course_id = ? ORDER BY opened_at DESC, id DESC
  `);
  const ownedSession = statement(database, `
    SELECT s.* FROM attendance_sessions AS s JOIN courses AS c ON c.id = s.course_id
    WHERE s.id = ? AND c.lecturer_id = ?
  `);
  const addSession = statement(database, `
    INSERT INTO attendance_sessions (course_id, title, token, opened_at, expires_at)
    VALUES (?, ?, ?, ?, ?) RETURNING *
  `);
  const closeSession = statement(database, `
    UPDATE attendance_sessions SET closed_at = ? WHERE id = ? AND closed_at IS NULL AND expires_at > ?
  `);
  const courseSize = statement(database, 'SELECT COUNT(*) AS count FROM enrollments WHERE course_id = ?');
  const records = statement(database, `
    SELECT u.id AS studentId, u.full_name AS studentName, u.username, a.checked_in_at AS checkedInAt
    FROM attendance_records AS a JOIN users AS u ON u.id = a.student_id
    WHERE a.session_id = ? ORDER BY a.checked_in_at, a.student_id
  `);
  const enrolledSession = statement(database, `
    SELECT s.*, c.code AS course_code, c.name AS course_name, a.checked_in_at
    FROM attendance_sessions AS s
    JOIN courses AS c ON c.id = s.course_id
    JOIN enrollments AS e ON e.course_id = c.id AND e.student_id = ?
    LEFT JOIN attendance_records AS a ON a.session_id = s.id AND a.student_id = e.student_id
    WHERE s.token = ?
  `);
  const addRecord = statement(database, `
    INSERT INTO attendance_records (session_id, student_id, checked_in_at)
    SELECT s.id, e.student_id, ?
    FROM attendance_sessions AS s
    JOIN enrollments AS e ON e.course_id = s.course_id AND e.student_id = ?
    WHERE s.token = ? AND s.closed_at IS NULL AND s.expires_at > ?
    ON CONFLICT (session_id, student_id) DO NOTHING
    RETURNING checked_in_at
  `);

  async function findCourse(req, res, next) {
    const course = await ownedCourse.get(readId(req.params.courseId), req.user.id);
    if (!course) return res.status(404).json({ message: 'Course not found.' });
    req.course = course;
    return next();
  }

  async function findSession(req, res, next) {
    const session = await ownedSession.get(readId(req.params.sessionId), req.user.id);
    if (!session) return res.status(404).json({ message: 'Attendance session not found.' });
    req.attendanceSession = session;
    return next();
  }

  function sendUnavailable(res) {
    return res.status(404).json({ message: 'This attendance link is unavailable for your account.' });
  }

  router.get('/courses', lecturer, async (req, res) => {
    res.json(await courses.all(req.user.id));
  });

  router.get('/courses/:courseId/sessions', lecturer, findCourse, async (req, res) => {
    const sessions = await courseSessions.all(req.course.id);
    res.json(sessions.map(session => sessionView(session)));
  });

  router.post('/courses/:courseId/sessions', lecturer, findCourse, async (req, res) => {
    const { title, durationMinutes } = req.body;
    const name = typeof title === 'string' ? title.trim() : '';
    if (!name || name.length > 80) {
      return res.status(400).json({ message: 'Enter a session title with 1 to 80 characters.' });
    }
    if (!allowedDurations.includes(durationMinutes)) {
      return res.status(400).json({ message: 'Choose one of the listed attendance durations.' });
    }
    const now = Date.now();
    const session = await addSession.get(
      req.course.id, name, randomBytes(24).toString('hex'), now, now + durationMinutes * 60_000,
    );
    return res.status(201).json(sessionView(session, now));
  });

  router.get('/sessions/:sessionId', lecturer, findSession, async (req, res) => {
    const session = req.attendanceSession;
    const status = sessionView(session);
    const [size, attendance] = await Promise.all([courseSize.get(session.course_id), records.all(session.id)]);
    res.json({
      ...status,
      enrolledCount: size.count,
      records: attendance,
      checkInUrl: status.status === 'open' ? new URL(`/check-in/${session.token}`, origin).href : null,
    });
  });

  router.get('/sessions/:sessionId/qr', lecturer, findSession, async (req, res) => {
    const session = req.attendanceSession;
    if (sessionView(session).status !== 'open') {
      return res.status(409).json({ message: 'The attendance window has ended.' });
    }
    const url = new URL(`/check-in/${session.token}`, origin).href;
    const image = await QRCode.toBuffer(url, { width: 420, margin: 4, errorCorrectionLevel: 'M' });
    return res.type('png').send(image);
  });

  router.post('/sessions/:sessionId/close', lecturer, findSession, async (req, res) => {
    const now = Date.now();
    await closeSession.run(now, req.attendanceSession.id, now);
    const session = await ownedSession.get(req.attendanceSession.id, req.user.id);
    res.json(sessionView(session));
  });

  router.get('/check-ins/:token', student, async (req, res) => {
    const { token } = req.params;
    const session = qrTokenFormat.test(token) && await enrolledSession.get(req.user.id, token);
    if (!session) return sendUnavailable(res);
    return res.json({
      ...sessionView(session),
      courseCode: session.course_code,
      courseName: session.course_name,
      checkedInAt: session.checked_in_at,
    });
  });

  router.post('/check-ins/:token', student, async (req, res) => {
    const { token } = req.params;
    if (!qrTokenFormat.test(token)) return sendUnavailable(res);
    const now = Date.now();
    const record = await addRecord.get(now, req.user.id, token, now);
    if (record) return res.status(201).json({ checkedInAt: record.checked_in_at });

    const session = await enrolledSession.get(req.user.id, token);
    if (!session) return sendUnavailable(res);
    if (session.checked_in_at !== null) {
      return res.status(409).json({ message: 'Your attendance has already been recorded.' });
    }
    return res.status(409).json({ message: 'The attendance window has ended.' });
  });

  return router;
}
