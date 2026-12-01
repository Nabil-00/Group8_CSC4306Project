import { api, bindAccount, byId, localTime, status, withButton } from './common.js';

const token = location.pathname.match(/^\/check-in\/([a-f0-9]{48})\/?$/)?.[1];
const panel = byId('check-in-panel');
const button = byId('check-in');
let expiryTimer;
let loadSequence = 0;

async function loadCheckIn() {
  const request = ++loadSequence;
  clearTimeout(expiryTimer);
  try {
    const session = await api(`/check-ins/${token}`);
    if (request !== loadSequence) return;
    panel.hidden = false;
    byId('lecture-title').textContent = session.title;
    byId('lecture-course').textContent = `${session.courseCode} · ${session.courseName}`;
    button.hidden = session.checkedInAt !== null || session.status !== 'open';
    if (session.checkedInAt !== null) {
      status('check-in-status', `Attendance recorded at ${localTime(session.checkedInAt)}.`, 'success');
    } else if (session.status !== 'open') {
      status('check-in-status', 'The attendance window has ended.Ask your lecturer what to do next ', 'error');
    } else {
      status('check-in-status', `Check in by ${localTime(session.expiresAt)}.`);
      expiryTimer = setTimeout(loadCheckIn, Math.max(1000, session.expiresAt - Date.now() + 250));
    }
  } catch (error) {
    if (request !== loadSequence) return;
    panel.hidden = true;
    status('page-status', error.message, 'error');
  }
}

const refreshAccount = bindAccount('student', async isStudent => {
  ++loadSequence;
  panel.hidden = true;
  clearTimeout(expiryTimer);
  if (!token) {
    if (location.pathname.startsWith('/check-in/')) {
      status('page-status', 'This QR link is invalid. Scan the code displayed by your lecturer.', 'error');
    } else {
      status('page-status', 'Scan your lecturer’s QR code with your phone camera to open a check-in.');
    }
    return;
  }
  if (isStudent) await loadCheckIn();
});

button.addEventListener('click', withButton(button, async () => {
  try {
    await api(`/check-ins/${token}`, {});
    await loadCheckIn();
  } catch (error) {
    if (error.status === 409) {
      await loadCheckIn();
    } else {
      status('check-in-status', error.message, 'error');
    }
  }
}));

refreshAccount();
