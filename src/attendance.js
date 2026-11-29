import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import QRCode from 'qrcode';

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

  const courses = database.prepare('SELECT id, code, name FROM courses WHERE lecturer_id = ? ORDER BY code');
  const ownedCourse = database.prepare('SELECT id FROM courses WHERE id = ? AND lecturer_id = ?');
  const courseSessions = database.prepare(`
    SELECT * FROM attendance_sessions WHERE course_id = ? ORDER BY opened_at DESC, id DESC
  `);
  const ownedSession = database.prepare(`
    SELECT s.* FROM attendance_sessions AS s JOIN courses AS c ON c.id = s.course_id
    WHERE s.id = ? AND c.lecturer_id = ?
  `);
  const addSession = database.prepare(`
    INSERT INTO attendance_sessions (course_id, title, token, opened_at, expires_at)
    VALUES (?, ?, ?, ?, ?) RETURNING *
  `);
  const closeSession = database.prepare(`
    UPDATE attendance_sessions SET closed_at = ? WHERE id = ? AND closed_at IS NULL AND expires_at > ?
  `);
  const courseSize = database.prepare('SELECT COUNT(*) AS count FROM enrollments WHERE course_id = ?');
  const records = database.prepare(`
    SELECT u.id AS studentId, u.full_name AS studentName, u.username, a.checked_in_at AS checkedInAt
    FROM attendance_records AS a JOIN users AS u ON u.id = a.student_id
    WHERE a.session_id = ? ORDER BY a.checked_in_at, a.student_id
  `);
  const enrolledSession = database.prepare(`
    SELECT s.*, c.code AS course_code, c.name AS course_name, a.checked_in_at
    FROM attendance_sessions AS s
    JOIN courses AS c ON c.id = s.course_id
    JOIN enrollments AS e ON e.course_id = c.id AND e.student_id = ?
    LEFT JOIN attendance_records AS a ON a.session_id = s.id AND a.student_id = e.student_id
    WHERE s.token = ?
  `);
  const addRecord = database.prepare(`
    INSERT INTO attendance_records (session_id, student_id, checked_in_at)
    SELECT s.id, e.student_id, ?
    FROM attendance_sessions AS s
    JOIN enrollments AS e ON e.course_id = s.course_id AND e.student_id = ?
    WHERE s.token = ? AND s.closed_at IS NULL AND s.expires_at > ?
    ON CONFLICT (session_id, student_id) DO NOTHING
    RETURNING checked_in_at
  `);

  function findCourse(req, res, next) {
    const course = ownedCourse.get(readId(req.params.courseId), req.user.id);
    if (!course) return res.status(404).json({ message: 'Course not found.' });
    req.course = course;
    return next();
  }

  function findSession(req, res, next) {
    const session = ownedSession.get(readId(req.params.sessionId), req.user.id);
    if (!session) return res.status(404).json({ message: 'Attendance session not found.' });
    req.attendanceSession = session;
    return next();
  }

  function sendUnavailable(res) {
    return res.status(404).json({ message: 'This attendance link is unavailable for your account.' });
  }

  router.get('/courses', lecturer, (req, res) => {
    res.json(courses.all(req.user.id));
  });

  router.get('/courses/:courseId/sessions', lecturer, findCourse, (req, res) => {
    res.json(courseSessions.all(req.course.id).map(session => sessionView(session)));
  });

  router.post('/courses/:courseId/sessions', lecturer, findCourse, (req, res) => {
    const { title, durationMinutes } = req.body;
    const name = typeof title === 'string' ? title.trim() : '';
    if (!name || name.length > 80 || !allowedDurations.includes(durationMinutes)) {
      return res.status(400).json({ message: 'Enter a session title (1–80 characters) and select a listed duration.' });
    }
    const now = Date.now();
    const session = addSession.get(
      req.course.id, name, randomBytes(24).toString('hex'), now, now + durationMinutes * 60_000,
    );
    return res.status(201).json(sessionView(session, now));
  });

  router.get('/sessions/:sessionId', lecturer, findSession, (req, res) => {
    const session = req.attendanceSession;
    const status = sessionView(session);
    res.json({
      ...status,
      enrolledCount: courseSize.get(session.course_id).count,
      records: records.all(session.id),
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

  router.post('/sessions/:sessionId/close', lecturer, findSession, (req, res) => {
    const now = Date.now();
    closeSession.run(now, req.attendanceSession.id, now);
    res.json(sessionView(ownedSession.get(req.attendanceSession.id, req.user.id), now));
  });

  router.get('/check-ins/:token', student, (req, res) => {
    const { token } = req.params;
    const session = qrTokenFormat.test(token) && enrolledSession.get(req.user.id, token);
    if (!session) return sendUnavailable(res);
    return res.json({
      ...sessionView(session),
      courseCode: session.course_code,
      courseName: session.course_name,
      checkedInAt: session.checked_in_at,
    });
  });

  router.post('/check-ins/:token', student, (req, res) => {
    const { token } = req.params;
    if (!qrTokenFormat.test(token)) return sendUnavailable(res);
    const now = Date.now();
    const record = addRecord.get(now, req.user.id, token, now);
    if (record) return res.status(201).json({ checkedInAt: record.checked_in_at });

    const session = enrolledSession.get(req.user.id, token);
    if (!session) return sendUnavailable(res);
    if (session.checked_in_at !== null) {
      return res.status(409).json({ message: 'Your attendance has already been recorded.' });
    }
    return res.status(409).json({ message: 'The attendance window has ended.' });
  });

  return router;
}
