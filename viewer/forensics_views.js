export function initForensicsViews({ api, toast }) {
  const root = document.getElementById('forensics-views-root');
  if (!root) return { reload: async () => {} };

  const state = {
    activeSection: 'git-history',
    repoPath: '.',
    gitData: null,
    securityData: null,
    commentData: null,
    explainData: null,
    fileList: [],
    selectedFileContent: '',
    selectedFilePath: '',
    generatedReadme: '',
    generatedCi: '',
  };

  async function loadGit() {
    state.gitData = await api('/api/forensics/git', {
      method: 'POST',
      body: JSON.stringify({ repoPath: state.repoPath, maxCommits: 50 }),
    });
    render();
  }

  async function loadSecurity() {
    state.securityData = await api('/api/forensics/security', {
      method: 'POST',
      body: JSON.stringify({ repoPath: state.repoPath }),
    });
    render();
  }

  async function loadFiles() {
    const res = await api('/api/forensics/files', {
      method: 'POST',
      body: JSON.stringify({ repoPath: state.repoPath }),
    });
    state.fileList = res.files || [];
    render();
  }

  function render() {
    const sections = [
      { id: 'git-history', label: 'Git History & Committers' },
      { id: 'comment-search', label: 'Comment Search & Paste Explainer' },
      { id: 'security-hygiene', label: 'Security, Secrets & TODOs' },
      { id: 'files-generators', label: 'File Browser, README & CI' },
    ];

    let bodyHtml = '';
    if (state.activeSection === 'git-history') {
      const g = state.gitData;
      bodyHtml = `
        <div class="crud-card">
          <div class="crud-toolbar">
            <input id="fg-repo-path" class="input" value="${state.repoPath}" placeholder="Local repo path (e.g. .)" />
            <button id="fg-load-git" class="btn btn-primary" type="button">Inspect Git History</button>
          </div>
          ${
            g
              ? `<p><strong>Total Commits:</strong> ${g.totalCommits} | <strong>First:</strong> ${g.firstCommitAt || 'N/A'} | <strong>Latest:</strong> ${g.lastCommitAt || 'N/A'}</p>
                 <h3>Committers Leaderboard</h3>
                 <table class="data-table"><thead><tr><th>Author</th><th>Email</th><th>Commits</th><th>Share</th></tr></thead><tbody>
                 ${g.committers.map((c) => `<tr><td>${c.authorName}</td><td>${c.authorEmail}</td><td>${c.commitCount}</td><td>${c.sharePct}%</td></tr>`).join('')}
                 </tbody></table>
                 <h3>Recent Commits</h3>
                 <table class="data-table"><thead><tr><th>SHA</th><th>Author</th><th>Date</th><th>Message</th></tr></thead><tbody>
                 ${g.recentCommits.slice(0, 20).map((c) => `<tr><td><code>${c.shortSha}</code></td><td>${c.authorName}</td><td>${c.committedAt.slice(0, 10)}</td><td>${c.subject}</td></tr>`).join('')}
                 </tbody></table>`
              : '<p>Click "Inspect Git History" to load commits and contributors.</p>'
          }
        </div>`;
    } else if (state.activeSection === 'comment-search') {
      bodyHtml = `
        <div class="crud-card">
          <h3>Search Comments Across Repo</h3>
          <div class="crud-toolbar">
            <input id="fg-comment-query" class="input" placeholder="Search comments (e.g. TODO, tax, lock)..." />
            <button id="fg-search-comments" class="btn btn-primary" type="button">Search Comments</button>
          </div>
          ${
            state.commentData
              ? `<p>Found <strong>${state.commentData.totalMatches}</strong> matching comments:</p>
                 <table class="data-table"><thead><tr><th>File</th><th>Line</th><th>Kind</th><th>Comment</th></tr></thead><tbody>
                 ${state.commentData.matches.slice(0, 40).map((m) => `<tr><td>${m.filePath}</td><td>${m.lineNumber}</td><td>${m.kind}</td><td><code>${m.text}</code></td></tr>`).join('')}
                 </tbody></table>`
              : ''
          }
          <hr />
          <h3>Explain Pasted Code</h3>
          <textarea id="fg-paste-code" class="input" rows="6" placeholder="Paste TypeScript/JavaScript code here..."></textarea>
          <button id="fg-explain-btn" class="btn btn-primary" type="button" style="margin-top:8px;">Explain Lines</button>
          ${
            state.explainData
              ? `<div style="margin-top:10px;">
                   <p><strong>Total Lines:</strong> ${state.explainData.totalLines} | <strong>Code:</strong> ${state.explainData.codeLines} | <strong>Comments:</strong> ${state.explainData.commentLines} | <strong>Blank:</strong> ${state.explainData.blankLines}</p>
                   <p><strong>Functions:</strong> ${state.explainData.functionsDetected.join(', ') || 'None'}</p>
                   <p><strong>Imports:</strong> ${state.explainData.importsDetected.join(', ') || 'None'}</p>
                 </div>`
              : ''
          }
        </div>`;
    } else if (state.activeSection === 'security-hygiene') {
      const s = state.securityData;
      bodyHtml = `
        <div class="crud-card">
          <button id="fg-run-sec" class="btn btn-primary" type="button">Run Secret, .env, AI-Slop &amp; TODO Scan</button>
          ${
            s
              ? `<p style="margin-top:10px;"><strong>Secrets Found:</strong> ${s.secrets.length} | <strong>.env Files:</strong> ${s.envFiles.length} | <strong>TODO/FIXME:</strong> ${s.todos.length} | <strong>AI-Slop:</strong> ${s.slopFindings.length}</p>
                 <table class="data-table"><thead><tr><th>Type</th><th>File</th><th>Line</th><th>Detail</th></tr></thead><tbody>
                 ${s.secrets.map((x) => `<tr><td>SECRET (${x.severity})</td><td>${x.filePath}</td><td>${x.lineNumber}</td><td>${x.rule}</td></tr>`).join('')}
                 ${s.todos.slice(0, 30).map((t) => `<tr><td>${t.tag}</td><td>${t.filePath}</td><td>${t.lineNumber}</td><td>${t.text}</td></tr>`).join('')}
                 </tbody></table>`
              : ''
          }
        </div>`;
    } else {
      bodyHtml = `
        <div class="crud-card">
          <div class="crud-toolbar">
            <button id="fg-load-files" class="btn btn-secondary" type="button">Load File Tree</button>
            <button id="fg-gen-readme" class="btn btn-primary" type="button">Generate README.md</button>
            <button id="fg-gen-ci" class="btn btn-primary" type="button">Generate GitHub CI YAML</button>
          </div>
          ${state.fileList.length ? `<p><strong>Files (${state.fileList.length}):</strong> ${state.fileList.slice(0, 20).join(', ')}</p>` : ''}
          ${state.generatedReadme ? `<h4>Generated README.md</h4><pre class="code-preview">${state.generatedReadme}</pre>` : ''}
          ${state.generatedCi ? `<h4>Generated .github/workflows/codegraph.yml</h4><pre class="code-preview">${state.generatedCi}</pre>` : ''}
        </div>`;
    }

    root.innerHTML = `
      <div class="crud-tabs" style="margin-bottom:12px;">
        ${sections
          .map(
            (sec) =>
              `<button class="btn ${state.activeSection === sec.id ? 'btn-primary' : 'btn-secondary'}" data-fg-sec="${sec.id}" type="button">${sec.label}</button>`,
          )
          .join('')}
      </div>
      ${bodyHtml}
    `;

    root.querySelectorAll('[data-fg-sec]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.activeSection = btn.getAttribute('data-fg-sec');
        render();
      });
    });

    root.querySelector('#fg-load-git')?.addEventListener('click', async () => {
      state.repoPath = root.querySelector('#fg-repo-path')?.value || '.';
      try {
        await loadGit();
      } catch (e) {
        toast(e.message, 'error');
      }
    });

    root.querySelector('#fg-search-comments')?.addEventListener('click', async () => {
      const query = root.querySelector('#fg-comment-query')?.value || '';
      state.commentData = await api('/api/forensics/comments', {
        method: 'POST',
        body: JSON.stringify({ repoPath: state.repoPath, query }),
      });
      render();
    });

    root.querySelector('#fg-explain-btn')?.addEventListener('click', async () => {
      const content = root.querySelector('#fg-paste-code')?.value || '';
      state.explainData = await api('/api/forensics/explain-lines', {
        method: 'POST',
        body: JSON.stringify({ filePath: 'pasted.ts', content }),
      });
      render();
    });

    root.querySelector('#fg-run-sec')?.addEventListener('click', () => void loadSecurity());
    root.querySelector('#fg-load-files')?.addEventListener('click', () => void loadFiles());
    root.querySelector('#fg-gen-readme')?.addEventListener('click', async () => {
      const res = await api('/api/forensics/generate-readme', {
        method: 'POST',
        body: JSON.stringify({ repoPath: state.repoPath, projectName: 'codegraph' }),
      });
      state.generatedReadme = res.markdown || '';
      render();
    });
    root.querySelector('#fg-gen-ci')?.addEventListener('click', async () => {
      const res = await api('/api/forensics/generate-ci', {
        method: 'POST',
        body: JSON.stringify({ branch: 'main' }),
      });
      state.generatedCi = res.yaml || '';
      render();
    });
  }

  return {
    reload: async () => {
      if (!state.gitData) {
        try {
          await loadGit();
        } catch {
          render();
        }
      } else {
        render();
      }
    },
  };
}

