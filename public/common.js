export const byId = id => document.getElementById(id);

export async function api(path, data) {
  const options = data === undefined ? {} : {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  };
  const response = await fetch(`/api${path}`, options);
  if (response.status === 204) return null;
  const payload = await response.json();
  if (!response.ok) {
    const error = new Error(payload.message);
    error.status = response.status;
    throw error;
  }
  return payload;
}

export function status(id, message = '', tone = '') {
  const element = byId(id);
  element.classList.toggle('error', tone === 'error');
  element.classList.toggle('success', tone === 'success');
  if (element.textContent !== message) element.textContent = message;
}

const timestamp = new Intl.DateTimeFormat('en-NG', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Africa/Lagos',
});

export const localTime = time => timestamp.format(time);

export function withButton(button, task) {
  return async () => {
    if (button.disabled) return;
    button.disabled = true;
    try {
      await task();
    } finally {
      button.disabled = false;
    }
  };
}

export function bindAccount(role, render) {
  const form = byId('login-form');
  const login = withButton(form.querySelector('button'), async () => {
    status('login-status', 'Signing in…');
    const credentials = Object.fromEntries(new FormData(form));
    try {
      await api('/auth/login', credentials);
      form.reset();
      status('login-status');
      await refresh();
      if (byId('login-panel').hidden) {
        document.querySelector('h1').setAttribute('tabindex', '-1');
        document.querySelector('h1').focus();
      }
    } catch (error) {
      status('login-status', error.message, 'error');
    }
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    login();
  });

  byId('sign-out').addEventListener('click', withButton(byId('sign-out'), async () => {
    try {
      await api('/auth/logout', {});
      await refresh();
      byId('username').focus();
    } catch (error) {
      status('page-status', error.message, 'error');
    }
  }));

  async function refresh() {
    let user;
    try {
      user = await api('/auth/me');
    } catch (error) {
      if (error.status !== 401) {
        status('page-status', 'Could not load your session. Reload the page to retry.', 'error');
        return;
      }
    }
    const rightRole = user?.role === role;
    byId('account').hidden = !user;
    byId('account-name').textContent = user?.name ?? '';
    byId('login-panel').hidden = rightRole;
    status('page-status', user && !rightRole ? `Sign in with a ${role} account to use this page.` : '');
    await render(rightRole);
  }

  return refresh;
}
