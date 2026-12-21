// Local login screen with split purple/lavender illustration, password toggle, lockout message, and reset flow.
import { api } from '../core/api.js';
import { escapeHtml, iconSvg } from '../core/utils.js';
import { renderAuthHero } from './setup.js';

export function mountLoginView(rootEl, { workspaceName = 'CodeGraph', onSuccess } = {}) {
  let showPw = false;
  let mode = 'login'; // 'login' | 'reset'
  let errorMsg = '';
  let infoMsg = '';
  let busy = false;
  let email = '';

  const render = () => {
    const formHtml =
      mode === 'login'
        ? `
        <h2>Sign in</h2>
        <p class="auth-card-sub">Welcome back to ${escapeHtml(workspaceName)}.</p>
        ${errorMsg ? `<div class="alert alert-danger mb-4">${escapeHtml(errorMsg)}</div>` : ''}
        ${infoMsg ? `<div class="alert alert-success mb-4">${escapeHtml(infoMsg)}</div>` : ''}
        <form class="auth-form" id="lg-form" novalidate>
          <div class="field">
            <label class="field-label" for="lg-email">Email</label>
            <input class="input" id="lg-email" type="email" autocomplete="username" value="${escapeHtml(email)}" placeholder="you@company.com" required />
          </div>
          <div class="field">
            <label class="field-label" for="lg-password">Password</label>
            <div class="input-group">
              <input class="input" id="lg-password" type="${showPw ? 'text' : 'password'}" autocomplete="current-password" required />
              <button type="button" class="input-group-btn" id="lg-toggle-pw" aria-label="Show password">${iconSvg(showPw ? 'eye-off' : 'eye', 'icon icon-sm')}</button>
            </div>
          </div>
          <button type="submit" class="btn btn-primary w-full" ${busy ? 'disabled' : ''}>
            ${busy ? '<span class="btn-spinner"></span>' : ''}
            <span>Sign In</span>
          </button>
        </form>
        <div class="auth-footer-note">
          <button type="button" class="btn btn-ghost btn-sm" id="lg-to-reset">Have an admin reset code?</button>
        </div>
      `
        : `
        <h2>Use reset code</h2>
        <p class="auth-card-sub">Enter the one-time code issued by your workspace owner or admin.</p>
        ${errorMsg ? `<div class="alert alert-danger mb-4">${escapeHtml(errorMsg)}</div>` : ''}
        <form class="auth-form" id="lg-reset-form" novalidate>
          <div class="field">
            <label class="field-label" for="rs-email">Email</label>
            <input class="input" id="rs-email" type="email" value="${escapeHtml(email)}" required />
          </div>
          <div class="field">
            <label class="field-label" for="rs-code">One-Time Code</label>
            <input class="input" id="rs-code" type="text" placeholder="ABCD1234EF56" required />
          </div>
          <div class="field">
            <label class="field-label" for="rs-pw">New Password (min 10 chars)</label>
            <input class="input" id="rs-pw" type="password" required />
          </div>
          <button type="submit" class="btn btn-primary w-full" ${busy ? 'disabled' : ''}>
            ${busy ? '<span class="btn-spinner"></span>' : ''}
            <span>Reset Password</span>
          </button>
        </form>
        <div class="auth-footer-note">
          <button type="button" class="btn btn-ghost btn-sm" id="lg-to-login">Back to sign in</button>
        </div>
      `;

    rootEl.innerHTML = `
      <div class="auth-shell">
        ${renderAuthHero(workspaceName)}
        <div class="auth-form-pane">
          <div class="auth-card">${formHtml}</div>
        </div>
      </div>
    `;

    rootEl.querySelector('#lg-toggle-pw')?.addEventListener('click', () => {
      email = rootEl.querySelector('#lg-email')?.value.trim() || email;
      showPw = !showPw;
      render();
    });

    rootEl.querySelector('#lg-to-reset')?.addEventListener('click', () => {
      email = rootEl.querySelector('#lg-email')?.value.trim() || email;
      errorMsg = '';
      infoMsg = '';
      mode = 'reset';
      render();
    });

    rootEl.querySelector('#lg-to-login')?.addEventListener('click', () => {
      errorMsg = '';
      mode = 'login';
      render();
    });

    rootEl.querySelector('#lg-form')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      email = rootEl.querySelector('#lg-email')?.value.trim() || '';
      const password = rootEl.querySelector('#lg-password')?.value || '';
      if (!email || !password) {
        errorMsg = 'Please enter your email and password.';
        render();
        return;
      }
      busy = true;
      errorMsg = '';
      render();
      try {
        const res = await api.post('/api/auth/login', { email, password }, { skipAuthRedirect: true });
        onSuccess?.(res);
      } catch (err) {
        busy = false;
        errorMsg = err?.message || 'Sign in failed.';
        render();
      }
    });

    rootEl.querySelector('#lg-reset-form')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      email = rootEl.querySelector('#rs-email')?.value.trim() || '';
      const code = rootEl.querySelector('#rs-code')?.value.trim() || '';
      const newPassword = rootEl.querySelector('#rs-pw')?.value || '';
      busy = true;
      errorMsg = '';
      render();
      try {
        await api.post('/api/auth/reset-password', { email, code, newPassword }, { skipAuthRedirect: true });
        busy = false;
        mode = 'login';
        infoMsg = 'Password updated. Sign in with your new password.';
        render();
      } catch (err) {
        busy = false;
        errorMsg = err?.message || 'Could not reset password.';
        render();
      }
    });

    rootEl.querySelector('#lg-email, #rs-email')?.focus();
  };

  render();
}

