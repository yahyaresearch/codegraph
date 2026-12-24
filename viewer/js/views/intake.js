// New Scan Intake screen: 4 tabs (Git link, Upload zip, Local folder, Paste code).
import { api } from '../core/api.js';
import { escapeHtml, iconSvg } from '../core/utils.js';
import { bindTabs, renderTabs } from '../ui/tabs.js';
import { toast } from '../ui/toast.js';

export async function mount(container, { navigate }) {
  const tabs = [
    { id: 'git', label: 'Git link', icon: 'git-branch' },
    { id: 'zip', label: 'Upload zip', icon: 'upload' },
    { id: 'folder', label: 'Local folder', icon: 'folder' },
    { id: 'paste', label: 'Paste code', icon: 'code' },
  ];

  let activeTab = 'git';
  let gitUrl = '';
  let gitBranch = '';
  let gitDepth = 'latest';
  let folderPath = '';
  let folderName = '';
  let extraIgnores = '';
  let selectedZipFile = null;
  let pasteTitle = 'Pasted Snippet';
  let pasteFiles = [{ filename: 'index.ts', content: '' }];
  let activePasteIdx = 0;
  let errorMsg = '';
  let busy = false;

  const renderGitTab = () => `
    <div class="alert alert-info mb-4">
      <div><strong>Public repositories only.</strong> Private repositories need login tokens which CodeGraph does not store—download a <code>.zip</code> archive or scan a local folder instead.</div>
    </div>
    <form class="flex-col gap-4" id="in-git-form">
      <div class="field">
        <label class="field-label" for="in-git-url">Repository URL</label>
        <input class="input" id="in-git-url" type="url" value="${escapeHtml(gitUrl)}" placeholder="https://github.com/owner/repository.git" required />
        <span class="field-hint">Allowed: https://, http://, or git@host:owner/repo. Localhost and private IP ranges are blocked.</span>
      </div>
      <div class="grid-2">
        <div class="field">
          <label class="field-label" for="in-git-branch">Branch (optional)</label>
          <input class="input" id="in-git-branch" type="text" value="${escapeHtml(gitBranch)}" placeholder="Default branch" />
        </div>
        <div class="field">
          <label class="field-label" for="in-git-depth">History depth</label>
          <select class="select" id="in-git-depth">
            <option value="latest" ${gitDepth === 'latest' ? 'selected' : ''}>Latest commit only (fastest)</option>
            <option value="100" ${gitDepth === '100' ? 'selected' : ''}>Last 100 commits</option>
            <option value="full" ${gitDepth === 'full' ? 'selected' : ''}>Full history</option>
          </select>
        </div>
      </div>
      <div class="field">
        <label class="field-label" for="in-ignores">Extra ignore patterns (optional)</label>
        <input class="input" id="in-ignores" value="${escapeHtml(extraIgnores)}" placeholder="e.g. fixtures, docs, *.snap" />
      </div>
      <div>
        <button type="submit" class="btn btn-primary" ${busy ? 'disabled' : ''}>
          ${busy ? '<span class="btn-spinner"></span>' : iconSvg('play', 'icon icon-sm')}
          <span>Clone &amp; Scan Repository</span>
        </button>
      </div>
    </form>
  `;

  const renderZipTab = () => `
    <div class="flex-col gap-4">
      <div id="in-dropzone" style="border:2px dashed var(--lavender-300);border-radius:16px;padding:38px 24px;text-align:center;background:var(--lavender-50);cursor:pointer;">
        <div style="margin:0 auto 10px;width:44px;height:44px;border-radius:12px;background:var(--grad-primary);color:#fff;display:flex;align-items:center;justify-content:center;">${iconSvg('upload', 'icon')}</div>
        <h3>${selectedZipFile ? escapeHtml(selectedZipFile.name) : 'Drop a .zip archive here or click to browse'}</h3>
        <p class="small muted mt-2">Pure local extraction with zip-slip and zip-bomb protection. Works completely offline.</p>
        <input type="file" id="in-zip-file" accept=".zip,application/zip" class="hidden" />
      </div>
      <div class="field">
        <label class="field-label" for="in-zip-ignores">Extra ignore patterns (optional)</label>
        <input class="input" id="in-zip-ignores" value="${escapeHtml(extraIgnores)}" placeholder="e.g. vendor, fixtures" />
      </div>
      <div>
        <button type="button" class="btn btn-primary" id="in-zip-start" ${!selectedZipFile || busy ? 'disabled' : ''}>
          ${busy ? '<span class="btn-spinner"></span>' : iconSvg('play', 'icon icon-sm')}
          <span>Upload &amp; Scan ZIP</span>
        </button>
      </div>
    </div>
  `;

  const renderFolderTab = () => `
    <form class="flex-col gap-4" id="in-folder-form">
      <div class="field">
        <label class="field-label" for="in-folder-path">Local folder path</label>
        <input class="input" id="in-folder-path" value="${escapeHtml(folderPath)}" placeholder="D:\\Codes\\my-project" required />
        <span class="field-hint">Scanned directly in place without copying large directories. Symlinks outside the root are skipped.</span>
      </div>
      <div class="grid-2">
        <div class="field">
          <label class="field-label" for="in-folder-name">Display name (optional)</label>
          <input class="input" id="in-folder-name" value="${escapeHtml(folderName)}" placeholder="Defaults to folder name" />
        </div>
        <div class="field">
          <label class="field-label" for="in-folder-ignores">Extra ignore patterns (optional)</label>
          <input class="input" id="in-folder-ignores" value="${escapeHtml(extraIgnores)}" placeholder="e.g. generated, cache" />
        </div>
      </div>
      <div>
        <button type="submit" class="btn btn-primary" ${busy ? 'disabled' : ''}>
          ${busy ? '<span class="btn-spinner"></span>' : iconSvg('play', 'icon icon-sm')}
          <span>Scan Local Folder</span>
        </button>
      </div>
    </form>
  `;

  const renderPasteTab = () => {
    const current = pasteFiles[activePasteIdx] || pasteFiles[0];
    return `
      <div class="flex-col gap-4">
        <div class="grid-2">
          <div class="field">
            <label class="field-label" for="in-paste-title">Scan Title</label>
            <input class="input" id="in-paste-title" value="${escapeHtml(pasteTitle)}" />
          </div>
          <div class="field">
            <label class="field-label" for="in-paste-fn">Active Filename</label>
            <input class="input" id="in-paste-fn" value="${escapeHtml(current.filename)}" placeholder="app.ts" />
          </div>
        </div>
        <div class="flex gap-2 items-center" style="flex-wrap:wrap;">
          ${pasteFiles
            .map(
              (f, i) => `
              <button type="button" class="btn btn-sm ${i === activePasteIdx ? 'btn-primary' : ''}" data-paste-tab="${i}">
                ${escapeHtml(f.filename || `file_${i + 1}`)}
              </button>
            `,
            )
            .join('')}
          <button type="button" class="btn btn-sm" id="in-paste-add">${iconSvg('plus', 'icon icon-sm')}<span>Add File</span></button>
        </div>
        <textarea class="textarea" id="in-paste-code" rows="12" style="font-family:var(--font-mono);font-size:13px;" placeholder="Paste source code here...">${escapeHtml(current.content)}</textarea>
        <div>
          <button type="button" class="btn btn-primary" id="in-paste-start" ${busy ? 'disabled' : ''}>
            ${busy ? '<span class="btn-spinner"></span>' : iconSvg('play', 'icon icon-sm')}
            <span>Analyze Pasted Code</span>
          </button>
        </div>
      </div>
    `;
  };

  const render = () => {
    let body = '';
    if (activeTab === 'git') body = renderGitTab();
    else if (activeTab === 'zip') body = renderZipTab();
    else if (activeTab === 'folder') body = renderFolderTab();
    else body = renderPasteTab();

    container.innerHTML = `
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">New Code Scan</h2>
            <p class="card-subtitle">Scan comments, TODOs, masked secrets, and static risk patterns locally.</p>
          </div>
        </div>
        ${renderTabs(tabs, activeTab)}
        ${errorMsg ? `<div class="alert alert-danger mb-4">${escapeHtml(errorMsg)}</div>` : ''}
        ${body}
      </div>
    `;
    bindEvents();
  };

  const bindEvents = () => {
    container.querySelector('#in-git-form')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      gitUrl = container.querySelector('#in-git-url')?.value.trim() || '';
      gitBranch = container.querySelector('#in-git-branch')?.value.trim() || '';
      gitDepth = container.querySelector('#in-git-depth')?.value || 'latest';
      extraIgnores = container.querySelector('#in-ignores')?.value.trim() || '';
      busy = true;
      errorMsg = '';
      render();
      try {
        const res = await api.post('/api/intake/git', { url: gitUrl, branch: gitBranch, depth: gitDepth, extraIgnores });
        toast({ type: 'success', title: 'Clone started', message: `Streaming progress for ${res.job.title}.` });
        navigate(`/jobs/${encodeURIComponent(res.job.id)}?scan=${encodeURIComponent(res.scanId)}`);
      } catch (err) {
        busy = false;
        errorMsg = err?.message || 'Could not start Git scan.';
        render();
      }
    });

    const dz = container.querySelector('#in-dropzone');
    const fileInput = container.querySelector('#in-zip-file');
    dz?.addEventListener('click', () => fileInput?.click());
    dz?.addEventListener('dragover', (ev) => { ev.preventDefault(); dz.style.borderColor = 'var(--purple-600)'; });
    dz?.addEventListener('dragleave', () => { dz.style.borderColor = 'var(--lavender-300)'; });
    dz?.addEventListener('drop', (ev) => {
      ev.preventDefault();
      const f = ev.dataTransfer?.files?.[0];
      if (f) { selectedZipFile = f; render(); }
    });
    fileInput?.addEventListener('change', () => {
      selectedZipFile = fileInput.files?.[0] || null;
      render();
    });

    container.querySelector('#in-zip-start')?.addEventListener('click', async () => {
      if (!selectedZipFile) return;
      extraIgnores = container.querySelector('#in-zip-ignores')?.value.trim() || '';
      busy = true;
      errorMsg = '';
      render();
      try {
        const fd = new FormData();
        fd.append('file', selectedZipFile);
        if (extraIgnores) fd.append('extraIgnores', extraIgnores);
        const res = await api.post('/api/intake/zip', fd, { timeoutMs: 120_000 });
        navigate(`/jobs/${encodeURIComponent(res.job.id)}?scan=${encodeURIComponent(res.scanId)}`);
      } catch (err) {
        busy = false;
        errorMsg = err?.message || 'ZIP upload failed.';
        render();
      }
    });

    container.querySelector('#in-folder-form')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      folderPath = container.querySelector('#in-folder-path')?.value.trim() || '';
      folderName = container.querySelector('#in-folder-name')?.value.trim() || '';
      extraIgnores = container.querySelector('#in-folder-ignores')?.value.trim() || '';
      busy = true;
      errorMsg = '';
      render();
      try {
        const res = await api.post('/api/intake/folder', { path: folderPath, name: folderName, extraIgnores });
        navigate(`/jobs/${encodeURIComponent(res.job.id)}?scan=${encodeURIComponent(res.scanId)}`);
      } catch (err) {
        busy = false;
        errorMsg = err?.message || 'Could not start folder scan.';
        render();
      }
    });

    container.querySelector('#in-paste-add')?.addEventListener('click', () => {
      pasteFiles.push({ filename: `file_${pasteFiles.length + 1}.ts`, content: '' });
      activePasteIdx = pasteFiles.length - 1;
      render();
    });
    container.querySelectorAll('[data-paste-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activePasteIdx = Number(btn.getAttribute('data-paste-tab'));
        render();
      });
    });
    container.querySelector('#in-paste-fn')?.addEventListener('input', (ev) => {
      pasteFiles[activePasteIdx].filename = ev.target.value;
    });
    container.querySelector('#in-paste-code')?.addEventListener('input', (ev) => {
      pasteFiles[activePasteIdx].content = ev.target.value;
    });
    container.querySelector('#in-paste-title')?.addEventListener('input', (ev) => {
      pasteTitle = ev.target.value;
    });
    container.querySelector('#in-paste-start')?.addEventListener('click', async () => {
      const nonEmpty = pasteFiles.filter((f) => f.content.trim().length > 0);
      if (nonEmpty.length === 0) {
        errorMsg = 'Paste some source code before starting the scan.';
        render();
        return;
      }
      busy = true;
      errorMsg = '';
      render();
      try {
        const res = await api.post('/api/intake/paste', { title: pasteTitle, files: nonEmpty });
        navigate(`/jobs/${encodeURIComponent(res.job.id)}?scan=${encodeURIComponent(res.scanId)}`);
      } catch (err) {
        busy = false;
        errorMsg = err?.message || 'Could not start paste scan.';
        render();
      }
    });
  };

  const unbindTabs = bindTabs(container, (next) => {
    activeTab = next;
    errorMsg = '';
    render();
  });

  render();
  return () => unbindTabs();
}

