/**
 * Easy Home View: "Connect GitHub Repo / Scan Local Folder / Paste Code"
 * Renders the guided home screen and A–F Health Grade card.
 */
(function initEasyHome(global) {
  function gradeColorClass(grade) {
    switch (grade) {
      case 'A':
        return 'grade-a';
      case 'B':
        return 'grade-b';
      case 'C':
        return 'grade-c';
      case 'D':
        return 'grade-d';
      default:
        return 'grade-f';
    }
  }

  function escapeHtml(text) {
    return String(text ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function renderEasyHome(container, state, callbacks) {
    if (!container) return;
    const activeTab = state.easySourceTab || 'paste';
    const repos = state.connectedRepos || [];
    const report = state.easyReport || null;

    container.innerHTML = `
      <section class="easy-hero card">
        <div class="easy-hero-header">
          <div>
            <h2>Check Your Code Health in Seconds</h2>
            <p class="muted">Pick how you want to scan — no configuration or terminal commands required.</p>
          </div>
          <div class="easy-source-tabs" role="tablist">
            <button type="button" class="easy-tab-btn ${activeTab === 'paste' ? 'active' : ''}" data-source-tab="paste">Paste Code</button>
            <button type="button" class="easy-tab-btn ${activeTab === 'local' ? 'active' : ''}" data-source-tab="local">Local Folder</button>
            <button type="button" class="easy-tab-btn ${activeTab === 'github' ? 'active' : ''}" data-source-tab="github">GitHub URL</button>
          </div>
        </div>

        <div class="easy-input-panel">
          ${
            activeTab === 'paste'
              ? `
            <div class="easy-form-group">
              <label for="easy-paste-filename">File name (optional)</label>
              <input id="easy-paste-filename" type="text" value="${escapeHtml(state.pasteFilename || 'snippet.ts')}" placeholder="e.g. app.ts or utils.js" />
              <label for="easy-paste-code">Paste your TypeScript or JavaScript code</label>
              <textarea id="easy-paste-code" rows="8" placeholder="import { helper } from './helper.ts';\n\nexport function run() {\n  return helper();\n}">${escapeHtml(state.pasteCode || '')}</textarea>
              <div class="easy-actions-row">
                <button type="button" id="easy-run-paste" class="btn-primary">Check My Code</button>
              </div>
            </div>
          `
              : activeTab === 'local'
                ? `
            <div class="easy-form-group">
              <label for="easy-local-path">Local folder path</label>
              <input id="easy-local-path" type="text" value="${escapeHtml(state.localPath || '')}" placeholder="e.g. D:\\Projects\\my-app" />
              <div class="easy-actions-row">
                <button type="button" id="easy-run-local" class="btn-primary">Scan Local Folder</button>
              </div>
            </div>
          `
                : `
            <div class="easy-form-group">
              <label for="easy-github-url">Public GitHub repository URL</label>
              <input id="easy-github-url" type="url" value="${escapeHtml(state.githubUrl || '')}" placeholder="https://github.com/owner/repo" />
              <label for="easy-github-branch">Branch (optional)</label>
              <input id="easy-github-branch" type="text" value="${escapeHtml(state.githubBranch || 'main')}" placeholder="main" />
              <div class="easy-actions-row">
                <button type="button" id="easy-run-github" class="btn-primary">Connect &amp; Scan GitHub Repo</button>
              </div>
            </div>
          `
          }
          ${state.easyError ? `<p class="easy-error-banner">${escapeHtml(state.easyError)}</p>` : ''}
          ${state.easyLoading ? `<p class="easy-loading-banner">Scanning your code and computing health grade...</p>` : ''}
        </div>
      </section>

      ${report ? renderHealthGradeCard(report) : ''}

      <section class="easy-recent-repos card">
        <h3>Connected Repositories &amp; Recent Scans</h3>
        ${
          repos.length === 0
            ? '<p class="muted">No repositories connected yet. Scan a local folder or GitHub URL above.</p>'
            : `<div class="easy-repo-list">
                ${repos
                  .map(
                    (r) => `
                  <div class="easy-repo-row">
                    <div>
                      <strong>${escapeHtml(r.name)}</strong>
                      <span class="badge">${escapeHtml(r.source_type)}</span>
                      <div class="muted small">${escapeHtml(r.source_url || r.local_path || 'Pasted snippet')}</div>
                    </div>
                    <div class="easy-repo-meta">
                      <span class="grade-pill ${gradeColorClass(r.last_grade)}">Grade ${escapeHtml(r.last_grade)} (${r.last_score}/100)</span>
                      ${r.last_run_id ? `<button type="button" class="btn-secondary easy-view-run" data-run-id="${escapeHtml(r.last_run_id)}">View Report</button>` : ''}
                      <button type="button" class="btn-danger-ghost easy-delete-repo" data-repo-id="${escapeHtml(r.id)}">Remove</button>
                    </div>
                  </div>
                `,
                  )
                  .join('')}
              </div>`
        }
      </section>
    `;

    container.querySelectorAll('[data-source-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        callbacks.onTabChange(btn.getAttribute('data-source-tab'));
      });
    });

    const pasteBtn = container.querySelector('#easy-run-paste');
    if (pasteBtn) {
      pasteBtn.addEventListener('click', () => {
        const filename = container.querySelector('#easy-paste-filename')?.value || 'snippet.ts';
        const code = container.querySelector('#easy-paste-code')?.value || '';
        callbacks.onPasteCheck({ filename, code });
      });
    }

    const localBtn = container.querySelector('#easy-run-local');
    if (localBtn) {
      localBtn.addEventListener('click', () => {
        const localPath = container.querySelector('#easy-local-path')?.value || '';
        callbacks.onScanLocal({ path: localPath });
      });
    }

    const ghBtn = container.querySelector('#easy-run-github');
    if (ghBtn) {
      ghBtn.addEventListener('click', () => {
        const url = container.querySelector('#easy-github-url')?.value || '';
        const branch = container.querySelector('#easy-github-branch')?.value || 'main';
        callbacks.onConnectGithub({ url, branch });
      });
    }

    container.querySelectorAll('.easy-view-run').forEach((btn) => {
      btn.addEventListener('click', () => {
        callbacks.onViewRun(btn.getAttribute('data-run-id'));
      });
    });

    container.querySelectorAll('.easy-delete-repo').forEach((btn) => {
      btn.addEventListener('click', () => {
        callbacks.onDeleteRepo(btn.getAttribute('data-repo-id'));
      });
    });
  }

  function renderHealthGradeCard(report) {
    const s = report.summary;
    const unused = s.unused_files || [];
    return `
      <section class="easy-grade-card card">
        <div class="grade-card-layout">
          <div class="grade-badge-large ${gradeColorClass(s.grade)}">
            <span class="grade-letter">${escapeHtml(s.grade)}</span>
            <span class="grade-score">${s.numeric_score}/100</span>
          </div>
          <div class="grade-details">
            <h3>${escapeHtml(s.headline)}</h3>
            <p>${escapeHtml(s.summary_text)}</p>
            <div class="grade-metrics-strip">
              <span><strong>${s.total_files}</strong> files</span>
              <span><strong>${s.total_lines}</strong> lines</span>
              <span><strong>${s.cycle_count}</strong> circular deps</span>
              <span><strong>${s.unused_file_count}</strong> unused files</span>
              <span><strong>${s.high_risk_count}</strong> high-risk files</span>
            </div>
          </div>
        </div>
        ${
          unused.length > 0
            ? `<div class="unused-files-box">
                <h4>Unused / Orphan Files (${unused.length})</h4>
                <ul>${unused.slice(0, 10).map((f) => `<li><code>${escapeHtml(f)}</code></li>`).join('')}</ul>
              </div>`
            : ''
        }
      </section>
      <div id="easy-action-checklist-host"></div>
    `;
  }

  global.CodeGraphEasyHome = {
    renderEasyHome,
  };
})(window);
