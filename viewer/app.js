const state = {
  activePanel: 'connect',
  repoPath: '',
  repoName: '',
  scanResult: null,
  gitData: null,
  securityData: null,
  commentData: null,
  explainData: null,
  files: [],
  selectedFile: '',
  selectedFileContent: '',
  generatedText: '',
};

function showToast(msg) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.hidden = false;
  setTimeout(() => { el.hidden = true; }, 3000);
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

function updateBadge() {
  const badge = document.getElementById('activeRepoBadge');
  const textEl = document.getElementById('activeRepoText');
  const label = state.repoName ? `Active: ${state.repoName}` : 'No repository loaded';
  if (textEl) {
    textEl.textContent = label;
  } else if (badge) {
    badge.textContent = label;
  }
  if (badge) {
    badge.classList.toggle('is-active', Boolean(state.repoName));
  }
}

function renderEmptyGuard(title) {
  return `<div class="card"><h2>${title}</h2><p>No repository is loaded yet. Go to <strong>GitHub &amp; Git &rarr; Connect Repo / Upload</strong> to scan a local folder, GitHub URL, or upload files.</p></div>`;
}

async function loadFolderAll(folderPath, displayName) {
  const [scan, git, sec, fileRes] = await Promise.all([
    api('/api/easy/scan-local', { method: 'POST', body: JSON.stringify({ directoryPath: folderPath }) }),
    api('/api/forensics/git', { method: 'POST', body: JSON.stringify({ repoPath: folderPath }) }).catch(() => null),
    api('/api/forensics/security', { method: 'POST', body: JSON.stringify({ repoPath: folderPath }) }),
    api('/api/forensics/files', { method: 'POST', body: JSON.stringify({ repoPath: folderPath }) }).catch(() => ({ files: [] })),
  ]);
  state.repoPath = folderPath;
  state.repoName = displayName || folderPath.split(/[\\/]/).pop() || folderPath;
  state.scanResult = scan;
  state.gitData = git;
  state.securityData = sec;
  state.files = fileRes.files || [];
  updateBadge();
}

function renderPanel() {
  const main = document.getElementById('mainContent');
  if (!main) return;

  if (state.activePanel === 'connect') {
    main.innerHTML = `
      <div class="card">
        <h2>Connect Repository or Upload Code</h2>
        <p>Enter a local folder path, a GitHub repository URL, or upload files directly from your computer.</p>
        <div class="form-row">
          <input id="inpRepoPath" class="input" value="${state.repoPath}" placeholder="Local folder path (e.g. D:\\Codes\\codegraph)" />
          <button id="btnScanLocal" class="btn btn-primary" type="button">Scan Local Folder</button>
        </div>
        <div class="form-row">
          <input id="inpGithubUrl" class="input" placeholder="https://github.com/owner/repo" />
          <input id="inpGithubToken" class="input" type="password" placeholder="Optional Private Repo Token (session only)" />
          <button id="btnConnectGithub" class="btn btn-green" type="button">Connect GitHub</button>
        </div>
        <div class="form-row">
          <input id="inpFileUpload" class="input" type="file" multiple />
          <button id="btnUploadFiles" class="btn btn-secondary" type="button">Scan Uploaded Files</button>
        </div>
      </div>`;

    document.getElementById('btnScanLocal')?.addEventListener('click', async () => {
      const p = document.getElementById('inpRepoPath')?.value.trim();
      if (!p) return showToast('Enter a folder path first');
      try {
        showToast('Scanning local repository...');
        await loadFolderAll(p);
        showToast('Repository scanned cleanly');
        renderPanel();
      } catch (e) { showToast(e.message); }
    });

    document.getElementById('btnConnectGithub')?.addEventListener('click', async () => {
      const url = document.getElementById('inpGithubUrl')?.value.trim();
      if (!url) return showToast('Enter a GitHub URL first');
      try {
        showToast('Cloning & scanning GitHub repository...');
        const res = await api('/api/easy/connect-github', { method: 'POST', body: JSON.stringify({ url }) });
        state.repoName = url.split('/').slice(-2).join('/').replace(/\.git$/, '');
        state.scanResult = res;
        if (res.localPath) {
          await loadFolderAll(res.localPath, state.repoName).catch(() => {});
        }
        updateBadge();
        showToast('GitHub repository connected & scanned');
        renderPanel();
      } catch (e) { showToast(e.message); }
    });

    document.getElementById('btnUploadFiles')?.addEventListener('click', async () => {
      const input = document.getElementById('inpFileUpload');
      if (!input?.files?.length) return showToast('Select files to upload first');
      const files = {};
      for (const f of input.files) {
        files[f.name] = await f.text();
      }
      const [sec, comments] = await Promise.all([
        api('/api/forensics/security', { method: 'POST', body: JSON.stringify({ files }) }),
        api('/api/forensics/comments', { method: 'POST', body: JSON.stringify({ files, query: '' }) }),
      ]);
      state.securityData = sec;
      state.commentData = comments;
      state.files = Object.keys(files);
      state.repoName = `Uploaded (${input.files.length} files)`;
      updateBadge();
      showToast('Uploaded files scanned');
      renderPanel();
    });
    return;
  }

  if (state.activePanel === 'commits' || state.activePanel === 'branches') {
    if (!state.gitData) { main.innerHTML = renderEmptyGuard('Commit History & Committers'); return; }
    const g = state.gitData;
    main.innerHTML = `
      <div class="card">
        <h2>${state.activePanel === 'branches' ? 'Branch & Commit Activity' : 'Commit History & Committers Leaderboard'}</h2>
        <div class="kpi-grid">
          <div class="kpi-box"><div class="kpi-label">Total Commits</div><div class="kpi-val">${g.totalCommits}</div></div>
          <div class="kpi-box"><div class="kpi-label">Contributors</div><div class="kpi-val">${g.committers.length}</div></div>
          <div class="kpi-box"><div class="kpi-label">First Commit</div><div class="kpi-val" style="font-size:1rem;">${(g.firstCommitAt || 'N/A').slice(0, 10)}</div></div>
          <div class="kpi-box"><div class="kpi-label">Latest Commit</div><div class="kpi-val" style="font-size:1rem;">${(g.lastCommitAt || 'N/A').slice(0, 10)}</div></div>
        </div>
        <table class="data-table"><thead><tr><th>Author</th><th>Email</th><th>Commits</th><th>Share</th></tr></thead><tbody>
        ${g.committers.map((c) => `<tr><td>${c.authorName}</td><td>${c.authorEmail}</td><td>${c.commitCount}</td><td>${c.sharePct}%</td></tr>`).join('')}
        </tbody></table>
        <table class="data-table"><thead><tr><th>SHA</th><th>Author</th><th>Date</th><th>Message</th></tr></thead><tbody>
        ${g.recentCommits.slice(0, 30).map((c) => `<tr><td><code>${c.shortSha}</code></td><td>${c.authorName}</td><td>${c.committedAt.slice(0, 10)}</td><td>${c.subject}</td></tr>`).join('')}
        </tbody></table>
      </div>`;
    return;
  }

  if (state.activePanel === 'health' || state.activePanel === 'cycles' || state.activePanel === 'duplicates') {
    if (!state.scanResult) { main.innerHTML = renderEmptyGuard('Code Quality & Health'); return; }
    const h = state.scanResult.health || state.scanResult;
    const items = h.actionItems || [];
    const score = Math.max(0, Math.min(100, Number(h.score ?? 100)));
    const radius = 38;
    const circumference = 2 * Math.PI * radius;
    const targetOffset = circumference * (1 - score / 100);
    main.innerHTML = `
      <div class="card">
        <h2>Code Health Grade &amp; Top Fixes</h2>
        <div class="health-ring-row">
          <div class="health-ring-wrap">
            <svg class="health-ring" viewBox="0 0 92 92" aria-label="Health Grade ${h.grade || 'A'}">
              <circle class="health-ring-bg" cx="46" cy="46" r="${radius}" />
              <circle class="health-ring-progress" id="healthRingProgress" cx="46" cy="46" r="${radius}"
                stroke-dasharray="${circumference.toFixed(2)}"
                stroke-dashoffset="${circumference.toFixed(2)}" />
            </svg>
            <div class="health-ring-label">
              <div class="health-ring-grade">${h.grade || 'A'}</div>
              <div class="health-ring-score">${score}/100</div>
            </div>
          </div>
          <div class="kpi-grid" style="flex:1;margin:0;">
            <div class="kpi-box"><div class="kpi-label">Health Grade</div><div class="kpi-val">${h.grade || 'A'} (${score})</div></div>
            <div class="kpi-box"><div class="kpi-label">Total Files</div><div class="kpi-val">${h.totalFiles ?? state.files.length}</div></div>
            <div class="kpi-box"><div class="kpi-label">Logical LOC</div><div class="kpi-val">${h.totalLoc ?? 0}</div></div>
            <div class="kpi-box"><div class="kpi-label">Action Items</div><div class="kpi-val">${items.length}</div></div>
          </div>
        </div>
        <table class="data-table"><thead><tr><th>Severity</th><th>Category</th><th>Title</th><th>Fix</th></tr></thead><tbody>
        ${items.map((it) => `<tr><td>${it.severity}</td><td>${it.category}</td><td>${it.title}</td><td>${it.suggestion || ''}</td></tr>`).join('') || '<tr><td colspan="4">No issues detected.</td></tr>'}
        </tbody></table>
      </div>`;
    requestAnimationFrame(() => {
      const ring = document.getElementById('healthRingProgress');
      if (ring) ring.style.strokeDashoffset = targetOffset.toFixed(2);
    });
    return;
  }

  if (state.activePanel === 'secrets' || state.activePanel === 'todos') {
    if (!state.securityData) { main.innerHTML = renderEmptyGuard('Security, Secrets & TODOs'); return; }
    const s = state.securityData;
    main.innerHTML = `
      <div class="card">
        <h2>${state.activePanel === 'secrets' ? 'Secret & .env Leak Scanner' : 'TODO / FIXME & AI-Slop Tracker'}</h2>
        <div class="kpi-grid">
          <div class="kpi-box"><div class="kpi-label">Secrets Found</div><div class="kpi-val">${s.secrets.length}</div></div>
          <div class="kpi-box"><div class="kpi-label">.env Files</div><div class="kpi-val">${s.envFiles.length}</div></div>
          <div class="kpi-box"><div class="kpi-label">TODO / FIXME</div><div class="kpi-val">${s.todos.length}</div></div>
          <div class="kpi-box"><div class="kpi-label">AI-Slop Flags</div><div class="kpi-val">${s.slopFindings.length}</div></div>
        </div>
        <table class="data-table"><thead><tr><th>Category</th><th>File</th><th>Line</th><th>Detail</th></tr></thead><tbody>
        ${s.secrets.map((x) => `<tr><td>SECRET (${x.severity})</td><td>${x.filePath}</td><td>${x.lineNumber}</td><td>${x.rule}</td></tr>`).join('')}
        ${s.todos.slice(0, 40).map((t) => `<tr><td>${t.tag}</td><td>${t.filePath}</td><td>${t.lineNumber}</td><td>${t.text}</td></tr>`).join('')}
        </tbody></table>
      </div>`;
    return;
  }

  if (state.activePanel === 'paste') {
    main.innerHTML = `
      <div class="card">
        <h2>Explain Pasted Code (Line-by-Line)</h2>
        <textarea id="inpPasteCode" rows="8" placeholder="Paste any TypeScript or JavaScript code here..."></textarea>
        <div class="form-row" style="margin-top:10px;">
          <button id="btnExplainPaste" class="btn btn-primary" type="button">Analyze Lines</button>
        </div>
        ${
          state.explainData
            ? `<div class="kpi-grid">
                 <div class="kpi-box"><div class="kpi-label">Total Lines</div><div class="kpi-val">${state.explainData.totalLines}</div></div>
                 <div class="kpi-box"><div class="kpi-label">Code Lines</div><div class="kpi-val">${state.explainData.codeLines}</div></div>
                 <div class="kpi-box"><div class="kpi-label">Comments</div><div class="kpi-val">${state.explainData.commentLines}</div></div>
                 <div class="kpi-box"><div class="kpi-label">Functions</div><div class="kpi-val">${state.explainData.functionsDetected.length}</div></div>
               </div>
               <p><strong>Functions:</strong> ${state.explainData.functionsDetected.join(', ') || 'None'} | <strong>Imports:</strong> ${state.explainData.importsDetected.join(', ') || 'None'}</p>`
            : ''
        }
      </div>`;
    document.getElementById('btnExplainPaste')?.addEventListener('click', async () => {
      const content = document.getElementById('inpPasteCode')?.value || '';
      state.explainData = await api('/api/forensics/explain-lines', { method: 'POST', body: JSON.stringify({ content }) });
      renderPanel();
    });
    return;
  }

  if (state.activePanel === 'comments') {
    main.innerHTML = `
      <div class="card">
        <h2>Comment Search (Exact Line Numbers)</h2>
        <div class="form-row">
          <input id="inpCommentQuery" class="input" placeholder="Search comments (e.g. TODO, tax, lock)..." />
          <button id="btnSearchComments" class="btn btn-primary" type="button">Search</button>
        </div>
        ${
          state.commentData
            ? `<table class="data-table"><thead><tr><th>File</th><th>Line</th><th>Kind</th><th>Comment</th></tr></thead><tbody>
               ${state.commentData.matches.slice(0, 50).map((m) => `<tr><td>${m.filePath}</td><td>${m.lineNumber}</td><td>${m.kind}</td><td><code>${m.text}</code></td></tr>`).join('')}
               </tbody></table>`
            : '<p>Enter a keyword and click Search (scans loaded repository).</p>'
        }
      </div>`;
    document.getElementById('btnSearchComments')?.addEventListener('click', async () => {
      if (!state.repoPath) return showToast('Load a local repository first');
      const query = document.getElementById('inpCommentQuery')?.value || '';
      state.commentData = await api('/api/forensics/comments', { method: 'POST', body: JSON.stringify({ repoPath: state.repoPath, query }) });
      renderPanel();
    });
    return;
  }

  if (state.activePanel === 'files') {
    if (!state.files.length) { main.innerHTML = renderEmptyGuard('File Tree & Code Viewer'); return; }
    main.innerHTML = `
      <div class="card">
        <h2>File Tree &amp; Code Viewer (${state.files.length} files)</h2>
        <div class="form-row">
          <select id="selFileView" class="input">
            ${state.files.map((f) => `<option value="${f}" ${f === state.selectedFile ? 'selected' : ''}>${f}</option>`).join('')}
          </select>
          <button id="btnViewFile" class="btn btn-primary" type="button">Open File</button>
        </div>
        ${state.selectedFileContent ? `<pre class="code-preview">${state.selectedFileContent.replace(/</g, '&lt;')}</pre>` : '<p>Select a file and click Open File to inspect its source.</p>'}
      </div>`;
    document.getElementById('btnViewFile')?.addEventListener('click', async () => {
      const f = document.getElementById('selFileView')?.value;
      if (!f || !state.repoPath) return;
      const res = await api('/api/forensics/files', { method: 'POST', body: JSON.stringify({ repoPath: state.repoPath, filePath: f }) });
      state.selectedFile = f;
      state.selectedFileContent = res.content || '';
      renderPanel();
    });
    return;
  }

  if (state.activePanel === 'exports') {
    main.innerHTML = `
      <div class="card">
        <h2>Generate README.md &amp; GitHub Actions CI</h2>
        <div class="form-row">
          <button id="btnGenReadme" class="btn btn-primary" type="button">Generate README.md</button>
          <button id="btnGenCi" class="btn btn-green" type="button">Generate GitHub CI YAML</button>
        </div>
        ${state.generatedText ? `<pre class="code-preview">${state.generatedText}</pre>` : '<p>Click a generator above after loading a repository.</p>'}
      </div>`;
    document.getElementById('btnGenReadme')?.addEventListener('click', async () => {
      const res = await api('/api/forensics/generate-readme', { method: 'POST', body: JSON.stringify({ repoPath: state.repoPath || '.', projectName: state.repoName || 'project' }) });
      state.generatedText = res.markdown;
      renderPanel();
    });
    document.getElementById('btnGenCi')?.addEventListener('click', async () => {
      const res = await api('/api/forensics/generate-ci', { method: 'POST', body: JSON.stringify({ branch: 'main' }) });
      state.generatedText = res.yaml;
      renderPanel();
    });
    return;
  }

  main.innerHTML = renderEmptyGuard('Repository Inspector');
}

document.querySelectorAll('.cat-toggle').forEach((btn) => {
  btn.addEventListener('click', () => {
    const group = btn.closest('.cat-group');
    const isOpen = group?.classList.toggle('open');
    const arrow = btn.querySelector('.cat-arrow');
    if (arrow) arrow.textContent = isOpen ? '▾' : '▸';
  });
});

document.querySelectorAll('.nav-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.nav-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.activePanel = btn.getAttribute('data-panel') || 'connect';
    renderPanel();
  });
});

document.getElementById('clearWorkspaceBtn')?.addEventListener('click', async () => {
  await api('/api/workspace/clear', { method: 'POST', body: '{}' }).catch(() => {});
  state.repoPath = '';
  state.repoName = '';
  state.scanResult = null;
  state.gitData = null;
  state.securityData = null;
  state.commentData = null;
  state.explainData = null;
  state.files = [];
  state.selectedFile = '';
  state.selectedFileContent = '';
  state.generatedText = '';
  updateBadge();
  renderPanel();
  showToast('Workspace cleared — ready for a fresh scan');
});

updateBadge();
renderPanel();
