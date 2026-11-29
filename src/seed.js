import { hashPassword } from './auth.js';
import { openDatabase } from './db.js';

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
const database = openDatabase();
const upsertUser = database.prepare(`
  INSERT INTO users (username, full_name, role, password_hash) VALUES (?, ?, ?, ?)
  ON CONFLICT (username) DO UPDATE SET password_hash = excluded.password_hash
  RETURNING id
`);
const upsertCourse = database.prepare(`
  INSERT INTO courses (code, name, lecturer_id) VALUES ('CSC4306', 'Net Centric Computing', ?)
  ON CONFLICT (code) DO UPDATE SET lecturer_id = excluded.lecturer_id
  RETURNING id
`);
const enroll = database.prepare(`
  INSERT INTO enrollments (course_id, student_id) VALUES (?, ?)
  ON CONFLICT (course_id, student_id) DO NOTHING
`);

database.exec('BEGIN IMMEDIATE');
try {
  const [lecturer, ...students] = demoUsers.map(({ username, name, role }, index) =>
    upsertUser.get(username, name, role, hashes[index]));
  const course = upsertCourse.get(lecturer.id);
  for (const student of students) enroll.run(course.id, student.id);
  database.exec('COMMIT');
  console.log('Seeded CSC4306 and the lecturer, student, and student2 demo accounts.');
} catch (error) {
  database.exec('ROLLBACK');
  throw error;
} finally {
  database.close();
}
