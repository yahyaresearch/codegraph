// Branches, tags, ahead/behind indicators, and local ref-to-ref compare with blast radius.
import { api } from '../core/api.js';
import { escapeHtml, formatDate } from '../core/utils.js';
import { renderEmptyState } from '../ui/empty_state.js';
import { toast } from '../ui/toast.js';

export async function mount(container, { params }) {
  let scanId = params?.id || '';
  if (!scanId) {
    try {
      const list = await api.get('/api/intake/scans?limit=1');
      scanId = list.items?.[0]?.id || '';
    } catch { scanId = ''; }
  }
  if (!scanId) {
    container.innerHTML = renderEmptyState({ illustration: 'graph', title: 'No scan selected', message: 'Select a scan with local Git history to view branches and tags.', actionLabel: 'New Scan', actionHref: '#/scan/new' });
    return;
  }

  const [branchesRes, tagsRes] = await Promise.all([
    api.get(`/api/git/${encodeURIComponent(scanId)}/branches`),
    api.get(`/api/git/${encodeURIComponent(scanId)}/tags`),
  ]);
  const branches = branchesRes.items || [];
  const tags = tagsRes.items || [];
  const allRefs = [...branches.map((b) => b.name), ...tags.map((t) => t.name)];
  let baseRef = allRefs[0] || '';
  let headRef = allRefs[1] || allRefs[0] || '';
  let compareResult = null;

  const render = () => {
    container.innerHTML = `
      <div class="flex-col gap-4">
        <div class="card">
          <h2 class="card-title mb-2">Compare Two Local Refs</h2>
          <p class="small muted mb-3">Shows changed files, authors, risky modules, and transitive dependents hit (offline Git diff + static graph).</p>
          <div class="flex gap-2 items-center" style="flex-wrap:wrap;">
            <select class="input" data-field="baseRef" style="min-width:180px;">${allRefs.map((r) => `<option value="${escapeHtml(r)}" ${r === baseRef ? 'selected' : ''}>${escapeHtml(r)}</option>`).join('')}</select>
            <span class="muted">&rarr;</span>
            <select class="input" data-field="headRef" style="min-width:180px;">${allRefs.map((r) => `<option value="${escapeHtml(r)}" ${r === headRef ? 'selected' : ''}>${escapeHtml(r)}</option>`).join('')}</select>
            <button type="button" class="btn btn-primary btn-sm" data-action="compare">Compare</button>
          </div>
          ${compareResult ? `
            <div class="mt-4">
              <div class="flex gap-3 small mb-2" style="flex-wrap:wrap;">
                <span class="badge">${escapeHtml(String(compareResult.ahead))} ahead / ${escapeHtml(String(compareResult.behind))} behind</span>
                <span class="badge">+${escapeHtml(String(compareResult.totalAdditions))} / -${escapeHtml(String(compareResult.totalDeletions))}</span>
                <span class="badge">${escapeHtml(String(compareResult.riskyFilesCount))} risky file(s)</span>
                <span class="badge">${escapeHtml(String((compareResult.impactedDependents || []).length))} dependent(s) hit</span>
              </div>
              <div class="table-wrap">
                <table class="table">
                  <thead><tr><th>Changed File</th><th class="num">+/-</th><th>Risk Flags</th></tr></thead>
                  <tbody>
                    ${(compareResult.files || []).map((f) => `
                      <tr>
                        <td><code>${escapeHtml(f.path)}</code></td>
                        <td class="num xs tabular">+${escapeHtml(String(f.additions))} / -${escapeHtml(String(f.deletions))}</td>
                        <td>${(f.riskFlags || []).map((fl) => `<span class="badge">${escapeHtml(fl)}</span>`).join(' ') || '<span class="xs muted">-</span>'}</td>
                      </tr>
                    `).join('')}
                  </tbody>
                </table>
              </div>
            </div>
          ` : ''}
        </div>

        <div class="grid-2">
          <div class="card">
            <h3 class="card-title mb-3">Branches (${branches.length})</h3>
            <div class="table-wrap">
              <table class="table">
                <thead><tr><th>Branch</th><th class="num">Ahead / Behind</th><th>Updated</th></tr></thead>
                <tbody>
                  ${branches.map((b) => `
                    <tr>
                      <td><strong>${escapeHtml(b.name)}</strong> ${Number(b.is_default) === 1 ? '<span class="badge">default</span>' : ''}</td>
                      <td class="num xs tabular">+${escapeHtml(String(b.ahead))} / -${escapeHtml(String(b.behind))}</td>
                      <td class="xs muted">${b.last_commit_at ? escapeHtml(formatDate(b.last_commit_at)) : '-'}</td>
                    </tr>
                  `).join('') || '<tr><td colspan="3" class="muted">No branches found.</td></tr>'}
                </tbody>
              </table>
            </div>
          </div>

          <div class="card">
            <h3 class="card-title mb-3">Tags (${tags.length})</h3>
            <div class="table-wrap">
              <table class="table">
                <thead><tr><th>Tag</th><th>SHA</th><th>Date</th></tr></thead>
                <tbody>
                  ${tags.map((t) => `
                    <tr>
                      <td><strong>${escapeHtml(t.name)}</strong></td>
                      <td class="xs"><code>${escapeHtml((t.sha || '').slice(0, 7))}</code></td>
                      <td class="xs muted">${t.tagged_at ? escapeHtml(formatDate(t.tagged_at)) : '-'}</td>
                    </tr>
                  `).join('') || '<tr><td colspan="3" class="muted">No tags found.</td></tr>'}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    `;
  };

  const onChange = (ev) => {
    const field = ev.target.getAttribute('data-field');
    if (field === 'baseRef') baseRef = ev.target.value;
    if (field === 'headRef') headRef = ev.target.value;
  };

  const onClick = async (ev) => {
    if (!ev.target.closest('[data-action="compare"]')) return;
    try {
      compareResult = await api.post(`/api/git/${encodeURIComponent(scanId)}/branch-compare`, { baseRef, headRef });
      render();
    } catch (err) {
      toast({ type: 'danger', message: err.message });
    }
  };

  render();
  container.addEventListener('change', onChange);
  container.addEventListener('click', onClick);
  return () => {
    container.removeEventListener('change', onChange);
    container.removeEventListener('click', onClick);
  };
}

