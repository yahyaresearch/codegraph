import type { DatabaseSync } from 'node:sqlite';

function esc(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderInlineBarSvg(items: Array<{ label: string; value: number }>, color = '#7c3aed'): string {
  if (items.length === 0) return '<p class="muted">No data recorded.</p>';
  const max = Math.max(1, ...items.map((i) => i.value));
  return items
    .slice(0, 10)
    .map(
      (i) => `
      <div class="bar-row">
        <span class="bar-label">${esc(i.label)}</span>
        <div class="bar-track"><div class="bar-fill" style="width:${Math.max(2, (i.value / max) * 100).toFixed(1)}%;background:${color};"></div></div>
        <span class="bar-val">${esc(i.value)}</span>
      </div>`,
    )
    .join('');
}

export interface HtmlReportOptions {
  orgName?: string;
  maskSecrets?: boolean;
  sections?: string[];
}

export function buildSingleFileHtmlReport(db: DatabaseSync, scanId: string, options: HtmlReportOptions = {}): string {
  const scan = db.prepare('SELECT * FROM scans WHERE id = ?').get(scanId) as Record<string, unknown> | undefined;
  const health = db.prepare(`SELECT score, grade, factors_json FROM scan_health WHERE scan_id = ? AND scope = 'project'`).get(scanId) as Record<string, unknown> | undefined;
  const actions = db.prepare('SELECT rank, bucket, title, reason, effort, impact, status FROM scan_actions WHERE scan_id = ? ORDER BY rank ASC LIMIT 40').all(scanId) as Array<Record<string, unknown>>;
  const secrets = db.prepare('SELECT file_path, line, rule_name, severity, masked_value, status FROM scan_secrets WHERE scan_id = ? ORDER BY severity ASC LIMIT 100').all(scanId) as Array<Record<string, unknown>>;
  const risks = db.prepare('SELECT file_path, line, severity, category, message FROM scan_risks WHERE scan_id = ? ORDER BY severity ASC LIMIT 120').all(scanId) as Array<Record<string, unknown>>;
  const todos = db.prepare(`SELECT file_path, line_start, tag, text FROM scan_comments WHERE scan_id = ? AND tag != 'none' ORDER BY file_path ASC LIMIT 120`).all(scanId) as Array<Record<string, unknown>>;
  const cycles = db.prepare('SELECT cycle_id, size, severity, paths_json FROM scan_cycles WHERE scan_id = ? ORDER BY size DESC LIMIT 50').all(scanId) as Array<Record<string, unknown>>;
  const dead = db.prepare('SELECT path, symbol, kind, line, confidence, reason FROM scan_dead_code WHERE scan_id = ? LIMIT 100').all(scanId) as Array<Record<string, unknown>>;
  const dups = db.prepare('SELECT group_id, path, line_start, line_end, token_count FROM scan_duplicates WHERE scan_id = ? ORDER BY group_id ASC LIMIT 100').all(scanId) as Array<Record<string, unknown>>;
  const deps = db.prepare('SELECT ecosystem, name, version_spec, dev, pinned FROM scan_dependencies WHERE scan_id = ? ORDER BY ecosystem ASC, name ASC LIMIT 150').all(scanId) as Array<Record<string, unknown>>;
  const gitRepo = db.prepare('SELECT * FROM git_repos WHERE scan_id = ?').get(scanId) as Record<string, unknown> | undefined;
  const authors = db.prepare('SELECT name, commits, share_pct, additions, deletions, is_bot FROM git_authors WHERE scan_id = ? ORDER BY commits DESC LIMIT 30').all(scanId) as Array<Record<string, unknown>>;

  let langs: Record<string, { lines?: number }> = {};
  try { langs = JSON.parse(String(scan?.languages_json ?? '{}')); } catch { langs = {}; }
  const langBars = Object.entries(langs)
    .map(([k, v]) => ({ label: k, value: Number(v?.lines ?? 0) }))
    .sort((a, b) => b.value - a.value);

  let factors: Array<{ label?: string; score?: number; sentence?: string }> = [];
  try { factors = JSON.parse(String(health?.factors_json ?? '[]')); } catch { factors = []; }

  const showSection = (id: string): boolean => !options.sections || options.sections.length === 0 || options.sections.includes(id);
  const title = String(scan?.title ?? scanId);
  const grade = String(health?.grade ?? '-');
  const score = Number(health?.score ?? 0).toFixed(1);
  const org = options.orgName?.trim() ? `${esc(options.orgName)} &middot; ` : '';

  const toc = [
    ['summary', 'Summary'],
    ['grade', 'Health Grade'],
    ['actions', 'Fix First'],
    showSection('secrets') && options.maskSecrets !== false ? ['secrets', `Secrets (${secrets.length})`] : null,
    ['risks', `Risks (${risks.length})`],
    ['todos', `TODOs (${todos.length})`],
    ['cycles', `Cycles (${cycles.length})`],
    ['dead', `Dead Code (${dead.length})`],
    ['dups', `Duplicates (${dups.length})`],
    ['deps', `Dependencies (${deps.length})`],
    gitRepo ? ['git', 'Git & Contributors'] : null,
  ].filter(Boolean) as Array<[string, string]>;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>CodeGraph Report - ${esc(title)}</title>
<style>
  :root { --purple:#6d28d9; --lavender:#ede9fe; --bg:#f8f7fc; --card:#fff; --text:#0f172a; --muted:#64748b; --border:#e2e8f0; }
  * { box-sizing:border-box; }
  body { margin:0; font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif; background:var(--bg); color:var(--text); display:flex; min-height:100vh; }
  nav { width:240px; flex:0 0 240px; background:#fff; border-right:1px solid var(--border); padding:20px 14px; position:sticky; top:0; height:100vh; overflow:auto; }
  nav h1 { font-size:15px; margin:0 0 6px; color:var(--purple); }
  nav a { display:block; padding:6px 10px; border-radius:8px; color:#334155; text-decoration:none; font-size:13px; margin:2px 0; }
  nav a:hover { background:var(--lavender); color:var(--purple); }
  nav input { width:100%; padding:7px 10px; border:1px solid var(--border); border-radius:8px; margin:10px 0 12px; font-size:12px; }
  main { flex:1; padding:26px 32px; max-width:1120px; }
  header { background:linear-gradient(135deg,#6d28d9,#8b5cf6); color:#fff; border-radius:14px; padding:22px 26px; margin-bottom:20px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:12px; }
  header h2 { margin:0; font-size:22px; }
  header p { margin:4px 0 0; opacity:.88; font-size:13px; }
  .grade-pill { background:#fff; color:var(--purple); font-weight:800; font-size:22px; padding:10px 20px; border-radius:12px; }
  details { background:var(--card); border:1px solid var(--border); border-radius:12px; margin-bottom:14px; overflow:hidden; }
  summary { cursor:pointer; padding:14px 18px; font-weight:700; font-size:15px; background:#faf9ff; border-bottom:1px solid var(--border); }
  .sec-body { padding:16px 18px; }
  .kpi-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(140px,1fr)); gap:12px; }
  .kpi { background:#faf9ff; border:1px solid #ddd6fe; border-radius:10px; padding:12px; }
  .kpi .lbl { font-size:11px; color:var(--muted); text-transform:uppercase; }
  .kpi .val { font-size:20px; font-weight:800; margin-top:4px; }
  table { width:100%; border-collapse:collapse; font-size:12.5px; }
  th, td { text-align:left; padding:7px 9px; border-bottom:1px solid var(--border); vertical-align:top; }
  th { background:#f5f3ff; color:#4c1d95; font-size:11.5px; text-transform:uppercase; }
  .bar-row { display:flex; align-items:center; gap:10px; margin:6px 0; font-size:12px; }
  .bar-label { width:130px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .bar-track { flex:1; height:10px; background:var(--lavender); border-radius:6px; overflow:hidden; }
  .bar-fill { height:100%; border-radius:6px; }
  .bar-val { width:56px; text-align:right; font-variant-numeric:tabular-nums; }
  .muted { color:var(--muted); font-size:12.5px; }
  .note { background:#f5f3ff; border-left:3px solid var(--purple); padding:9px 12px; border-radius:6px; font-size:12px; margin-top:12px; }
  @media print { nav { display:none; } main { padding:0; max-width:none; } details { break-inside:avoid; } }
</style>
</head>
<body>
<nav>
  <h1>CodeGraph Report</h1>
  <div class="muted">${esc(title)}</div>
  <input type="search" id="report-search" placeholder="Search findings..." oninput="filterRows(this.value)">
  ${toc.map(([id, label]) => `<a href="#sec-${id}">${esc(label)}</a>`).join('')}
  <div class="note">Offline local report. Stars, forks, issues and pull requests are not available offline.</div>
</nav>
<main>
  <header>
    <div>
      <h2>${esc(title)}</h2>
      <p>${org}Generated ${esc(new Date().toISOString())} &middot; ${esc(scan?.files_scanned ?? 0)} files &middot; ${esc(scan?.total_lines ?? 0)} lines</p>
    </div>
    <div class="grade-pill">${esc(grade)} &middot; ${esc(score)}/100</div>
  </header>

  <details open id="sec-summary"><summary>Summary &amp; Languages</summary><div class="sec-body">
    <div class="kpi-grid">
      <div class="kpi"><div class="lbl">Files</div><div class="val">${esc(scan?.files_scanned ?? 0)}</div></div>
      <div class="kpi"><div class="lbl">Total Lines</div><div class="val">${esc(scan?.total_lines ?? 0)}</div></div>
      <div class="kpi"><div class="lbl">Cycles</div><div class="val">${cycles.length}</div></div>
      <div class="kpi"><div class="lbl">Open Secrets</div><div class="val">${secrets.length}</div></div>
      <div class="kpi"><div class="lbl">Risks</div><div class="val">${risks.length}</div></div>
      <div class="kpi"><div class="lbl">TODOs</div><div class="val">${todos.length}</div></div>
    </div>
    <h3 style="margin:18px 0 8px;font-size:14px;">Languages by Lines</h3>
    ${renderInlineBarSvg(langBars)}
  </div></details>

  <details open id="sec-grade"><summary>Health Grade Breakdown</summary><div class="sec-body">
    <table><thead><tr><th>Factor</th><th>Score</th><th>Explanation</th></tr></thead><tbody>
    ${factors.map((f) => `<tr><td><strong>${esc(f.label)}</strong></td><td>${esc(f.score)}/100</td><td>${esc(f.sentence)}</td></tr>`).join('') || '<tr><td colspan="3" class="muted">No health factors recorded.</td></tr>'}
    </tbody></table>
  </div></details>

  <details open id="sec-actions"><summary>Fix First Actions (${actions.length})</summary><div class="sec-body">
    <table><thead><tr><th>#</th><th>Title</th><th>Effort / Impact</th><th>Reason</th><th>Status</th></tr></thead><tbody>
    ${actions.map((a) => `<tr><td>${esc(a.rank)}</td><td><strong>${esc(a.title)}</strong></td><td>${esc(a.effort)} / P${esc(a.impact)}</td><td>${esc(a.reason)}</td><td>${esc(a.status)}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">No actions recorded.</td></tr>'}
    </tbody></table>
  </div></details>

  ${showSection('secrets') && options.maskSecrets !== false ? `<details id="sec-secrets"><summary>Secrets (Masked) (${secrets.length})</summary><div class="sec-body">
    <table><thead><tr><th>File</th><th>Line</th><th>Rule</th><th>Severity</th><th>Preview</th></tr></thead><tbody>
    ${secrets.map((s) => `<tr><td><code>${esc(s.file_path)}</code></td><td>${esc(s.line)}</td><td>${esc(s.rule_name)}</td><td>${esc(s.severity)}</td><td><code>${esc(s.masked_value)}</code></td></tr>`).join('') || '<tr><td colspan="5" class="muted">No secrets detected.</td></tr>'}
    </tbody></table>
  </div></details>` : ''}

  <details id="sec-risks"><summary>Code Risks (${risks.length})</summary><div class="sec-body">
    <table><thead><tr><th>File</th><th>Line</th><th>Severity</th><th>Category</th><th>Message</th></tr></thead><tbody>
    ${risks.map((r) => `<tr><td><code>${esc(r.file_path)}</code></td><td>${esc(r.line)}</td><td>${esc(r.severity)}</td><td>${esc(r.category)}</td><td>${esc(r.message)}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">No risks detected.</td></tr>'}
    </tbody></table>
  </div></details>

  <details id="sec-todos"><summary>Comments &amp; TODOs (${todos.length})</summary><div class="sec-body">
    <table><thead><tr><th>File</th><th>Line</th><th>Tag</th><th>Comment</th></tr></thead><tbody>
    ${todos.map((t) => `<tr><td><code>${esc(t.file_path)}</code></td><td>${esc(t.line_start)}</td><td><strong>${esc(t.tag)}</strong></td><td>${esc(t.text)}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">No action tags found.</td></tr>'}
    </tbody></table>
  </div></details>

  <details id="sec-cycles"><summary>Dependency Cycles (${cycles.length})</summary><div class="sec-body">
    <table><thead><tr><th>Cycle</th><th>Size</th><th>Severity</th><th>Modules</th></tr></thead><tbody>
    ${cycles.map((c) => {
      let paths: string[] = [];
      try { paths = JSON.parse(String(c.paths_json ?? '[]')); } catch { paths = []; }
      return `<tr><td>${esc(c.cycle_id)}</td><td>${esc(c.size)}</td><td>${esc(c.severity)}</td><td><code>${esc(paths.join(' -> '))}</code></td></tr>`;
    }).join('') || '<tr><td colspan="4" class="muted">No dependency cycles detected.</td></tr>'}
    </tbody></table>
  </div></details>

  <details id="sec-dead"><summary>Dead Code Candidates (${dead.length})</summary><div class="sec-body">
    <table><thead><tr><th>File</th><th>Symbol</th><th>Kind</th><th>Confidence</th><th>Reason</th></tr></thead><tbody>
    ${dead.map((d) => `<tr><td><code>${esc(d.path)}</code></td><td>${esc(d.symbol)}</td><td>${esc(d.kind)}</td><td>${esc(d.confidence)}</td><td>${esc(d.reason)}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">No dead code candidates found.</td></tr>'}
    </tbody></table>
  </div></details>

  <details id="sec-dups"><summary>Duplicate Blocks (${dups.length})</summary><div class="sec-body">
    <table><thead><tr><th>Group</th><th>File</th><th>Lines</th><th>Tokens</th></tr></thead><tbody>
    ${dups.map((d) => `<tr><td>${esc(d.group_id)}</td><td><code>${esc(d.path)}</code></td><td>${esc(d.line_start)}-${esc(d.line_end)}</td><td>${esc(d.token_count)}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">No duplicate blocks detected.</td></tr>'}
    </tbody></table>
  </div></details>

  <details id="sec-deps"><summary>Dependencies (${deps.length})</summary><div class="sec-body">
    <table><thead><tr><th>Ecosystem</th><th>Package</th><th>Version</th><th>Pinned</th></tr></thead><tbody>
    ${deps.map((d) => `<tr><td>${esc(d.ecosystem)}</td><td>${esc(d.name)}</td><td><code>${esc(d.version_spec)}</code></td><td>${Number(d.pinned) === 1 ? 'Yes' : 'No'}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">No manifests parsed.</td></tr>'}
    </tbody></table>
  </div></details>

  ${gitRepo ? `<details open id="sec-git"><summary>Git Insights &amp; Contributors</summary><div class="sec-body">
    <div class="kpi-grid" style="margin-bottom:14px;">
      <div class="kpi"><div class="lbl">Commits</div><div class="val">${esc(gitRepo.commit_count)}</div></div>
      <div class="kpi"><div class="lbl">Contributors</div><div class="val">${esc(gitRepo.author_count)}</div></div>
      <div class="kpi"><div class="lbl">Bus Factor</div><div class="val">${esc(gitRepo.bus_factor)}</div></div>
      <div class="kpi"><div class="lbl">Momentum</div><div class="val">${esc(gitRepo.momentum)}</div></div>
    </div>
    <table><thead><tr><th>Author</th><th>Commits</th><th>Share</th><th>+/- Lines</th><th>Bot</th></tr></thead><tbody>
    ${authors.map((a) => `<tr><td>${esc(a.name)}</td><td>${esc(a.commits)}</td><td>${esc(a.share_pct)}%</td><td>+${esc(a.additions)} / -${esc(a.deletions)}</td><td>${Number(a.is_bot) === 1 ? 'Yes' : 'No'}</td></tr>`).join('')}
    </tbody></table>
  </div></details>` : ''}
</main>
<script>
function filterRows(q) {
  var term = (q || '').toLowerCase();
  document.querySelectorAll('tbody tr').forEach(function (tr) {
    tr.style.display = !term || tr.textContent.toLowerCase().indexOf(term) !== -1 ? '' : 'none';
  });
}
</script>
</body>
</html>`;
}

