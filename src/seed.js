import { hashPassword } from './auth.js';
import { initializeDatabase, openDatabase } from './db.js';

const demoUsers = [
  { username: 'lecturer', name: 'Demo Lecturer', role: 'lecturer', env: 'DEMO_LECTURER_PASSWORD' },
  { username: 'student', name: 'Demo Student One', role: 'student', env: 'DEMO_STUDENT_PASSWORD' },
  { username: 'student2', name: 'Demo Student Two', role: 'student', env: 'DEMO_SECOND_STUDENT_PASSWORD' },
];

const passwords = demoUsers.map(({ env }) => {
  const password = process.env[env] ?? '';
  if (password.length < 12 || password.length > 128) {
    throw new Error(`Set ${env} to a demo password between 12 and 128 characters.`);
  }
  return password;
});
if (new Set(passwords).size !== passwords.length) throw new Error('Use a different password for each demo account.');

const hashes = await Promise.all(passwords.map(hashPassword));
const database = await openDatabase();
const upsertUser = `
  INSERT INTO users (username, full_name, role, password_hash) VALUES (?, ?, ?, ?)
  ON CONFLICT (username) DO UPDATE SET password_hash = excluded.password_hash
`;
const upsertCourse = `
  INSERT INTO courses (code, name, lecturer_id)
  SELECT ?, ?, id FROM users WHERE username = 'lecturer'
  ON CONFLICT (code) DO UPDATE SET lecturer_id = excluded.lecturer_id
`;
const enroll = `
  INSERT INTO enrollments (course_id, student_id)
  SELECT c.id, u.id FROM courses AS c CROSS JOIN users AS u
  WHERE c.code = ? AND u.username = ?
  ON CONFLICT (course_id, student_id) DO NOTHING
`;

try {
  if (process.env.TURSO_DATABASE_URL) await initializeDatabase(database);
  await database.batch([
    ...demoUsers.map(({ username, name, role }, index) => ({
      sql: upsertUser, args: [username, name, role, hashes[index]],
    })),
    { sql: upsertCourse, args: ['CSC4306', 'Net Centric Computing'] },
    { sql: upsertCourse, args: ['DEMO101', 'QR Practice'] },
    { sql: enroll, args: ['CSC4306', 'student'] },
    { sql: enroll, args: ['CSC4306', 'student2'] },
    { sql: enroll, args: ['DEMO101', 'student2'] },
  ], 'write');
  console.log('Seeded CSC4306, DEMO101, and the lecturer, student, and student2 demo accounts.');
} finally {
  database.close();
}
