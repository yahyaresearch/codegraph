// Shared animated purple/lavender graph illustration + 3-step first-run setup wizard.
import { api } from '../core/api.js';
import { applyDensity, applyTheme } from '../core/store.js';
import { computePasswordStrength, escapeHtml, iconSvg } from '../core/utils.js';

export function renderAuthHero(workspaceName = 'CodeGraph') {
  return `
    <div class="auth-hero">
      <div class="auth-brand">
        <span class="auth-brand-icon">${iconSvg('logo', 'icon icon-lg')}</span>
        <span>${escapeHtml(workspaceName)}</span>
      </div>

      <div class="auth-copy">
        <h1>Local-first code intelligence for engineering teams</h1>
        <p>Map dependencies, catch architectural drift, and audit quality completely offline with zero external tokens or cloud lock-in.</p>
        <div class="auth-features">
          <div class="auth-feature-item"><span class="auth-feature-dot">${iconSvg('lock', 'icon icon-sm')}</span><span>100% local SQLite storage with encrypted backups</span></div>
          <div class="auth-feature-item"><span class="auth-feature-dot">${iconSvg('graph', 'icon icon-sm')}</span><span>Live dependency graph &amp; Tarjan cycle detection</span></div>
          <div class="auth-feature-item"><span class="auth-feature-dot">${iconSvg('shield', 'icon icon-sm')}</span><span>Role-based team access with full audit log</span></div>
        </div>
      </div>

      <svg class="auth-illustration" viewBox="0 0 420 200" fill="none" aria-hidden="true">
        <line x1="70" y1="60" x2="170" y2="42" stroke="#c4b5fd" stroke-width="2" stroke-opacity="0.55"/>
        <line x1="70" y1="60" x2="145" y2="142" stroke="#a78bfa" stroke-width="2" stroke-opacity="0.55"/>
        <line x1="170" y1="42" x2="265" y2="92" stroke="#ddd6fe" stroke-width="2" stroke-opacity="0.6"/>
        <line x1="145" y1="142" x2="265" y2="92" stroke="#c4b5fd" stroke-width="2" stroke-opacity="0.5"/>
        <line x1="265" y1="92" x2="352" y2="54" stroke="#a78bfa" stroke-width="2" stroke-opacity="0.6"/>
        <line x1="265" y1="92" x2="346" y2="152" stroke="#ddd6fe" stroke-width="2" stroke-opacity="0.55"/>
        <g class="graph-node-drift">
          <circle cx="70" cy="60" r="14" fill="#8b5cf6" fill-opacity="0.35" stroke="#ddd6fe" stroke-width="2"/>
          <circle cx="70" cy="60" r="6" fill="#ffffff"/>
        </g>
        <g class="graph-node-drift-alt">
          <circle cx="170" cy="42" r="12" fill="#a78bfa" fill-opacity="0.35" stroke="#ede9fe" stroke-width="2"/>
          <circle cx="170" cy="42" r="5" fill="#ffffff"/>
        </g>
        <g class="graph-node-drift">
          <circle cx="145" cy="142" r="13" fill="#7c3aed" fill-opacity="0.4" stroke="#c4b5fd" stroke-width="2"/>
          <circle cx="145" cy="142" r="5" fill="#f5f3ff"/>
        </g>
        <g class="graph-node-pulse">
          <circle cx="265" cy="92" r="20" fill="#a78bfa" fill-opacity="0.28" stroke="#ffffff" stroke-width="2"/>
          <circle cx="265" cy="92" r="8" fill="#ffffff"/>
        </g>
        <g class="graph-node-drift-alt">
          <circle cx="352" cy="54" r="12" fill="#c4b5fd" fill-opacity="0.35" stroke="#ffffff" stroke-width="1.8"/>
          <circle cx="352" cy="54" r="5" fill="#f5f3ff"/>
        </g>
        <g class="graph-node-drift">
          <circle cx="346" cy="152" r="11" fill="#8b5cf6" fill-opacity="0.4" stroke="#ddd6fe" stroke-width="1.8"/>
          <circle cx="346" cy="152" r="4.5" fill="#ffffff"/>
        </g>
      </svg>
    </div>
  `;
}

export function mountSetupView(rootEl, { onComplete } = {}) {
  let step = 1;
  const draft = {
    workspaceName: '',
    ownerName: '',
    email: '',
    password: '',
    confirmPassword: '',
    largeFileLines: 500,
    complexityLimit: 15,
    duplicateBlockSize: 6,
    defaultTheme: 'light',
    defaultDensity: 'comfortable',
  };
  let errorMsg = '';
  let busy = false;
  let showPw = false;

  const render = () => {
    const pwStrength = computePasswordStrength(draft.password);

    const stepHtml =
      step === 1
        ? `
        <div class="field">
          <label class="field-label" for="su-workspace">Workspace Name</label>
          <input class="input" id="su-workspace" type="text" placeholder="Acme Engineering" value="${escapeHtml(draft.workspaceName)}" required />
          <span class="field-hint">Shown in the sidebar, reports, and audit exports.</span>
        </div>
        <div class="grid-2">
          <div class="field">
            <label class="field-label" for="su-lines">Large file threshold (lines)</label>
            <input class="input" id="su-lines" type="number" min="100" max="5000" value="${escapeHtml(String(draft.largeFileLines))}" />
          </div>
          <div class="field">
            <label class="field-label" for="su-cc">Complexity limit</label>
            <input class="input" id="su-cc" type="number" min="5" max="100" value="${escapeHtml(String(draft.complexityLimit))}" />
          </div>
        </div>
      `
        : step === 2
          ? `
        <div class="field">
          <label class="field-label" for="su-owner">Owner Full Name</label>
          <input class="input" id="su-owner" type="text" placeholder="Your name" value="${escapeHtml(draft.ownerName)}" required />
        </div>
        <div class="field">
          <label class="field-label" for="su-email">Admin Email</label>
          <input class="input" id="su-email" type="email" autocomplete="username" placeholder="you@company.com" value="${escapeHtml(draft.email)}" required />
        </div>
        <div class="field">
          <label class="field-label" for="su-password">Password (minimum 10 characters)</label>
          <div class="input-group">
            <input class="input" id="su-password" type="${showPw ? 'text' : 'password'}" autocomplete="new-password" value="${escapeHtml(draft.password)}" required />
            <button type="button" class="input-group-btn" id="su-toggle-pw" aria-label="Toggle password visibility">${iconSvg(showPw ? 'eye-off' : 'eye', 'icon icon-sm')}</button>
          </div>
          <div class="pw-strength"><div class="pw-strength-fill" style="width:${pwStrength.score}%;background:${pwStrength.color};"></div></div>
          <span class="field-hint">Strength: <strong>${escapeHtml(pwStrength.label)}</strong></span>
        </div>
        <div class="field">
          <label class="field-label" for="su-confirm">Confirm Password</label>
          <input class="input" id="su-confirm" type="${showPw ? 'text' : 'password'}" autocomplete="new-password" value="${escapeHtml(draft.confirmPassword)}" required />
        </div>
      `
          : `
        <div class="field">
          <label class="field-label" for="su-theme">Default Theme</label>
          <select class="select" id="su-theme">
            <option value="light" ${draft.defaultTheme === 'light' ? 'selected' : ''}>Light (Clean White + Purple Accents)</option>
            <option value="dark" ${draft.defaultTheme === 'dark' ? 'selected' : ''}>Dark (Deep Purple Surfaces)</option>
          </select>
        </div>
        <div class="field">
          <label class="field-label" for="su-density">Table Density</label>
          <select class="select" id="su-density">
            <option value="comfortable" ${draft.defaultDensity === 'comfortable' ? 'selected' : ''}>Comfortable</option>
            <option value="compact" ${draft.defaultDensity === 'compact' ? 'selected' : ''}>Compact</option>
          </select>
        </div>
        <div class="alert alert-info">
          <div><strong>No default credentials exist.</strong> Once setup finishes, this wizard permanently locks itself (HTTP 403).</div>
        </div>
      `;

    rootEl.innerHTML = `
      <div class="auth-shell">
        ${renderAuthHero(draft.workspaceName || 'CodeGraph')}
        <div class="auth-form-pane">
          <div class="auth-card">
            <h2>Initial Setup</h2>
            <p class="auth-card-sub">Create your local workspace and OWNER account.</p>

            <div class="wizard-steps">
              <div class="wizard-step ${step === 1 ? 'is-active' : step > 1 ? 'is-done' : ''}">1. Workspace</div>
              <div class="wizard-step ${step === 2 ? 'is-active' : step > 2 ? 'is-done' : ''}">2. Owner</div>
              <div class="wizard-step ${step === 3 ? 'is-active' : ''}">3. Preferences</div>
            </div>

            ${errorMsg ? `<div class="alert alert-danger mb-4">${escapeHtml(errorMsg)}</div>` : ''}

            <form class="auth-form" id="su-form" novalidate>
              ${stepHtml}
              <div class="flex justify-between gap-2 mt-2">
                ${step > 1 ? `<button type="button" class="btn" id="su-back">Back</button>` : '<span></span>'}
                <button type="submit" class="btn btn-primary" id="su-next" ${busy ? 'disabled' : ''}>
                  ${busy ? '<span class="btn-spinner"></span>' : ''}
                  <span>${step === 3 ? 'Finish &amp; Sign In' : 'Continue'}</span>
                </button>
              </div>
            </form>
            <div class="auth-footer-note">Runs 100% locally. No cloud account or API token required.</div>
          </div>
        </div>
      </div>
    `;

    bindEvents();
  };

  const captureInputs = () => {
    const ws = rootEl.querySelector('#su-workspace');
    if (ws) draft.workspaceName = ws.value.trim();
    const lines = rootEl.querySelector('#su-lines');
    if (lines) draft.largeFileLines = Number(lines.value) || 500;
    const cc = rootEl.querySelector('#su-cc');
    if (cc) draft.complexityLimit = Number(cc.value) || 15;
    const owner = rootEl.querySelector('#su-owner');
    if (owner) draft.ownerName = owner.value.trim();
    const email = rootEl.querySelector('#su-email');
    if (email) draft.email = email.value.trim();
    const pw = rootEl.querySelector('#su-password');
    if (pw) draft.password = pw.value;
    const cf = rootEl.querySelector('#su-confirm');
    if (cf) draft.confirmPassword = cf.value;
    const th = rootEl.querySelector('#su-theme');
    if (th) draft.defaultTheme = th.value;
    const den = rootEl.querySelector('#su-density');
    if (den) draft.defaultDensity = den.value;
  };

  const bindEvents = () => {
    rootEl.querySelector('#su-back')?.addEventListener('click', () => {
      captureInputs();
      errorMsg = '';
      step = Math.max(1, step - 1);
      render();
    });

    rootEl.querySelector('#su-toggle-pw')?.addEventListener('click', () => {
      captureInputs();
      showPw = !showPw;
      render();
    });

    rootEl.querySelector('#su-password')?.addEventListener('input', (ev) => {
      const s = computePasswordStrength(ev.target.value);
      const bar = rootEl.querySelector('.pw-strength-fill');
      if (bar) {
        bar.style.width = `${s.score}%`;
        bar.style.background = s.color;
      }
      const hint = rootEl.querySelector('.field-hint strong');
      if (hint) hint.textContent = s.label;
    });

    rootEl.querySelector('#su-form')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      captureInputs();
      errorMsg = '';

      if (step === 1) {
        if (draft.workspaceName.length < 2) {
          errorMsg = 'Workspace name must be at least 2 characters.';
          render();
          return;
        }
        step = 2;
        render();
        return;
      }

      if (step === 2) {
        if (draft.ownerName.length < 2) {
          errorMsg = 'Owner full name is required.';
          render();
          return;
        }
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(draft.email)) {
          errorMsg = 'Enter a valid email address.';
          render();
          return;
        }
        if (draft.password.length < 10) {
          errorMsg = 'Password must be at least 10 characters.';
          render();
          return;
        }
        if (draft.password.toLowerCase() === draft.email.toLowerCase()) {
          errorMsg = 'Password cannot match your email address.';
          render();
          return;
        }
        if (draft.password !== draft.confirmPassword) {
          errorMsg = 'Passwords do not match.';
          render();
          return;
        }
        step = 3;
        render();
        return;
      }

      busy = true;
      render();
      try {
        const res = await api.post('/api/setup', draft, { skipAuthRedirect: true });
        applyTheme(draft.defaultTheme);
        applyDensity(draft.defaultDensity);
        onComplete?.(res);
      } catch (err) {
        busy = false;
        errorMsg = err?.message || 'Setup failed.';
        render();
      }
    });

    const first = rootEl.querySelector('#su-workspace, #su-owner, #su-theme');
    first?.focus();
  };

  render();
}

