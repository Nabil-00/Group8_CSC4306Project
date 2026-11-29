import { api, bindAccount, byId, localTime, status, withButton } from './common.js';

const course = byId('course');
const history = byId('session-list');
const form = byId('session-form');
const submit = form.querySelector('button');
const close = byId('close-session');
const qrContainer = byId('qr-image');
let selectedSession = '';
let loadSequence = 0;

function showDetail(visible) {
  byId('session-detail').hidden = !visible;
  byId('attendance-panel').hidden = !visible;
}

function updateAttendance(session) {
  const { enrolledCount, records } = session;
  byId('attendance-count').textContent = `${records.length} of ${enrolledCount} checked in`;
  byId('empty-attendance').hidden = records.length > 0;
  byId('attendance-table').hidden = !records.length;
  byId('attendance-rows').replaceChildren(...records.map(record => {
    const row = document.createElement('tr');
    const student = row.insertCell();
    student.textContent = record.studentName;
    const username = document.createElement('small');
    username.textContent = record.username;
    student.append(username);
    row.insertCell().textContent = localTime(record.checkedInAt);
    return row;
  }));
}

async function loadDetails() {
  const id = selectedSession;
  const request = ++loadSequence;
  if (!id) {
    showDetail(false);
    return;
  }
  try {
    const session = await api(`/sessions/${id}`);
    if (request !== loadSequence) return;
    status('session-status');
    showDetail(true);
    const isOpen = session.status === 'open';
    byId('qr-box').hidden = !isOpen;
    const imageUrl = `/api/sessions/${id}/qr`;
    if (isOpen) {
      byId('qr-link').href = session.checkInUrl;
      if (qrContainer.firstElementChild?.getAttribute('src') !== imageUrl) {
        const image = new Image(420, 420);
        image.alt = 'QR code for student attendance check-in';
        image.src = imageUrl;
        qrContainer.replaceChildren(image);
      }
    }
    const state = {
      open: `Open until ${localTime(session.expiresAt)}`,
      closed: `Closed at ${localTime(session.closedAt)}`,
      expired: `Expired at ${localTime(session.expiresAt)}`,
    }[session.status];
    byId('session-state').textContent = state;
    const option = history.selectedOptions[0];
    const optionLabel = `${session.title} · ${session.status}`;
    if (option && option.text !== optionLabel) option.text = optionLabel;
    updateAttendance(session);
  } catch (error) {
    if (request !== loadSequence) return;
    showDetail(false);
    status('session-status', error.message, 'error');
  }
}

async function loadHistory(preferredId) {
  const courseId = course.value;
  selectedSession = '';
  ++loadSequence;
  showDetail(false);
  status('session-status');
  history.replaceChildren(new Option('No sessions yet', ''));
  history.disabled = true;
  if (!courseId) return;

  try {
    const sessions = await api(`/courses/${courseId}/sessions`);
    if (course.value !== courseId || byId('dashboard').hidden) return;
    if (!sessions.length) return;
    history.replaceChildren(...sessions.map(session =>
      new Option(`${session.title} · ${session.status}`, session.id)));
    history.disabled = false;
    if (preferredId) history.value = preferredId;
    selectedSession = history.value;
    await loadDetails();
  } catch (error) {
    status('session-status', error.message, 'error');
  }
}

const refreshAccount = bindAccount('lecturer', async isLecturer => {
  status('form-status');
  byId('dashboard').hidden = !isLecturer;
  if (!isLecturer) {
    selectedSession = '';
    ++loadSequence;
    return;
  }
  try {
    const courses = await api('/courses');
    course.replaceChildren(...courses.map(({ code, name, id }) => new Option(`${code} · ${name}`, id)));
    course.disabled = !courses.length;
    submit.disabled = !courses.length;
    if (!courses.length) status('form-status', 'No courses are assigned to this account.');
    await loadHistory();
  } catch (error) {
    status('page-status', error.message, 'error');
  }
});

course.addEventListener('change', () => {
  status('form-status');
  loadHistory();
});
history.addEventListener('change', () => {
  selectedSession = history.value;
  showDetail(false);
  loadDetails();
});

const openSession = withButton(submit, async () => {
  status('form-status', 'Opening session…');
  const courseId = course.value;
  const title = byId('session-title');
  try {
    const { id } = await api(`/courses/${courseId}/sessions`, {
      title: title.value,
      durationMinutes: Number(byId('duration').value),
    });
    title.value = '';
    status('form-status', 'Session opened.', 'success');
    if (course.value === courseId) await loadHistory(String(id));
  } catch (error) {
    status('form-status', error.message, 'error');
  }
});
form.addEventListener('submit', event => {
  event.preventDefault();
  openSession();
});

close.addEventListener('click', withButton(close, async () => {
  const id = selectedSession;
  try {
    await api(`/sessions/${id}/close`, {});
    if (id === selectedSession) await loadDetails();
  } catch (error) {
    status('session-status', error.message, 'error');
  }
}));

setInterval(() => {
  if (selectedSession && !document.hidden) loadDetails();
}, 4000);

refreshAccount();
