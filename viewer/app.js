import { DependencyGraphSvg } from './graph_svg.js';
import { initCrudViews } from './crud_views.js';

const INLINE_PRESETS = {
  cycle: {
    'src/types.ts': '/** Domain invoice contract. */\nexport interface Invoice { id: string; amountCents: number; }\n',
    'src/storage.ts':
      "import { computeTax } from './tax.ts';\nimport type { Invoice } from './types.ts';\nexport class InvoiceRepo {\n  public save(inv: Invoice): number { return inv.amountCents + computeTax(inv.amountCents); }\n}\n",
    'src/tax.ts':
      "import { InvoiceRepo } from './storage.ts';\nexport function computeTax(cents: number): number {\n  if (cents <= 0) { void InvoiceRepo; return 0; }\n  return Math.round(cents * 0.08);\n}\n",
  },
  clean: {
    'src/types.ts': '/** Account entity. */\nexport interface Account { id: string; balance: number; }\n',
    'src/storage.ts':
      "import type { Account } from './types.ts';\n/** Stores accounts. */\nexport class AccountStore { public find(id: string): Account { return { id, balance: 100 }; } }\n",
    'src/service.ts':
      "import { AccountStore } from './storage.ts';\n/** Credits account balance. */\nexport function creditAccount(store: AccountStore, id: string, delta: number): number {\n  const acct = store.find(id);\n  return delta > 0 ? acct.balance + delta : acct.balance;\n}\n",
  },
  duplicate: {
    'src/alpha.ts':
      'export function normalizeOrderA(items: number[], flag: boolean): number {\n  let total = 0;\n  for (const x of items) {\n    if (x > 0 && x < 1000) {\n      total += flag ? x * 2 : x;\n    }\n  }\n  return total;\n}\n',
    'src/beta.ts':
      'export function normalizeOrderB(items: number[], flag: boolean): number {\n  let total = 0;\n  for (const x of items) {\n    if (x > 0 && x < 1000) {\n      total += flag ? x * 2 : x;\n    }\n  }\n  return total;\n}\n',
  },
};

const state = {
  runs: [],
  activeRunId: null,
  activePayload: null,
  selectedFile: null,
  severityFilter: 'ALL',
  showTypeOnly: true,
  layerFilter: 'all',
  inlineFiles: { ...INLINE_PRESETS.cycle },
  activeInlineFile: 'src/storage.ts',
  inlineCounter: 1,
};

const $ = (id) => document.getElementById(id);

function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function showToast(message) {
  const toast = $('toastBanner');
  if (!toast) return;
  toast.textContent = message;
  toast.classList.add('visible');
  window.clearTimeout(toast._timer);
  toast._timer = window.setTimeout(() => toast.classList.remove('visible'), 3200);
}

async function fetchJson(url, options = {}) {
  const res = await fetch(url, options);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

const mainGraph = new DependencyGraphSvg($('dependencyGraphHost'), {
  onSelectNode: (filePath) => {
    state.selectedFile = filePath;
    renderNodeInspector(filePath);
  },
});
const impactGraph = new DependencyGraphSvg($('impactGraphHost'));
const inlineGraph = new DependencyGraphSvg($('inlineGraphHost'));

function switchView(viewName) {
  document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.view === viewName));
  document.querySelectorAll('.view-panel').forEach((p) => p.classList.toggle('active', p.id === `view-${viewName}`));
  $('sidebarNav')?.classList.remove('open');
}

async function refreshHealth() {
  try {
    const health = await fetchJson('/api/health');
    $('healthSubtitle').textContent = `${health.nodeVersion} · ${health.runCount} snapshots · v${health.version}`;
  } catch (err) {
    $('healthSubtitle').textContent = `Offline (${err.message})`;
  }
}

async function loadRunsList(preferredRunId = null) {
  const data = await fetchJson('/api/runs');
  state.runs = data.runs || [];
  const optionsHtml = state.runs
    .map(
      (r) =>
        `<option value="${escapeHtml(r.id)}">${escapeHtml(r.projectName)} @ ${escapeHtml(r.commitSha)} (${r.totalFiles} files, ${r.cycleCount} cycles)</option>`,
    )
    .join('');

  $('runSelector').innerHTML = optionsHtml;
  $('diffBaseSelect').innerHTML = optionsHtml;
  $('diffHeadSelect').innerHTML = optionsHtml;

  if (state.runs.length > 0) {
    const targetId = preferredRunId || state.activeRunId || state.runs[0].id;
    $('runSelector').value = targetId;
    if (state.runs.length > 1) $('diffBaseSelect').value = state.runs[state.runs.length - 1].id;
    $('diffHeadSelect').value = state.runs[0].id;
    await loadRunDetails(targetId);
  }
}

async function loadRunDetails(runId) {
  const payload = await fetchJson(`/api/runs/${encodeURIComponent(runId)}`);
  state.activeRunId = runId;
  state.activePayload = payload;
  state.selectedFile = payload.modules?.[0]?.filePath ?? null;
  renderOverview(payload);
  renderInspector(payload);
  renderImpactSeeds(payload);
}

function renderOverview(payload) {
  const { run, modules, edges, cycles, halsteadByFile, healthSummary, buildOrder, sarifSummary } = payload;
  $('metaProject').textContent = run.projectName;
  $('metaCommit').textContent = run.commitSha;
  $('metaBranch').textContent = run.branchName;
  $('metaCreated').textContent = run.createdAt.slice(0, 19).replace('T', ' ');

  $('kpiFiles').textContent = String(run.totalFiles);
  $('kpiOrphans').textContent = `${healthSummary?.orphanModules?.length ?? 0} orphan modules`;
  $('kpiLoc').textContent = run.totalLogicalLoc.toLocaleString();
  $('kpiComments').textContent = `${run.totalCommentLines} comments (${healthSummary?.commentDensityPct ?? 0}%)`;
  $('kpiMi').textContent = String(payload.averageMaintainabilityIndex ?? 100);
  $('kpiComplexity').textContent = `Avg CC: ${healthSummary?.averageComplexity ?? 0}`;

  const issuesEl = $('kpiIssues');
  issuesEl.textContent = `${run.cycleCount} / ${run.violationCount}`;
  issuesEl.className = `kpi-value ${run.cycleCount > 0 ? 'coral-text' : 'mint-text'}`;
  $('kpiSarifStatus').textContent = sarifSummary
    ? `SARIF: ${sarifSummary.resultCount} findings (${sarifSummary.errorCount} err)`
    : 'SARIF v2.1.0 ready';

  $('hotspotList').innerHTML = (healthSummary?.topHotspots ?? [])
    .slice(0, 5)
    .map(
      (h) =>
        `<li class="hotspot-item"><span class="hotspot-path" title="${escapeHtml(h.filePath)}">${escapeHtml(h.filePath)}</span><span class="hotspot-score">risk=${h.riskHotspotScore} · I=${h.instabilityIndex}</span></li>`,
    )
    .join('');

  const layers = [...new Set(modules.map((m) => m.layerTag))].sort();
  const layerSelect = $('layerFilterSelect');
  layerSelect.innerHTML = '<option value="all">All Layers</option>' + layers.map((l) => `<option value="${escapeHtml(l)}">${escapeHtml(l)}</option>`).join('');
  layerSelect.value = layers.includes(state.layerFilter) ? state.layerFilter : 'all';
  state.layerFilter = layerSelect.value;

  mainGraph.setSelectedFile(state.selectedFile);
  mainGraph.render({ modules, edges, cycles, halsteadByFile, buildOrder, showTypeOnly: state.showTypeOnly, layerFilter: state.layerFilter });
  if (state.selectedFile) renderNodeInspector(state.selectedFile);

  if (buildOrder) {
    $('buildOrderSummary').textContent = buildOrder.hasCycle
      ? `Cycle blocked ${buildOrder.cyclicNodes.length} module(s); ${buildOrder.buildWaves.length} acyclic wave(s)`
      : `${buildOrder.buildOrder.length} modules ordered across ${buildOrder.buildWaves.length} build wave(s)`;
    $('buildWavesContainer').innerHTML = buildOrder.buildWaves
      .map(
        (wave, idx) =>
          `<div class="wave-col"><div class="wave-title">Wave ${idx + 1} (${wave.length})</div>${wave
            .map((f) => `<div class="wave-pill">${escapeHtml(f)}</div>`)
            .join('')}</div>`,
      )
      .join('');
  }
}

function renderNodeInspector(filePath) {
  const payload = state.activePayload;
  const mod = payload?.modules.find((m) => m.filePath === filePath);
  const body = $('nodeInspectorBody');
  const layerBadge = $('selectedNodeLayer');
  if (!mod) {
    layerBadge.textContent = 'none';
    body.innerHTML = '<p class="muted">Select a module node to inspect its details.</p>';
    return;
  }

  layerBadge.textContent = mod.layerTag;
  const halstead = (payload.halsteadByFile || []).find((h) => h.filePath === filePath);
  const outgoing = payload.edges.filter((e) => e.sourcePath === filePath);
  const incoming = payload.edges.filter((e) => e.targetPath === filePath);
  const symbols = (payload.symbols || []).filter((s) => s.filePath === filePath);

  const edgePills = (list, key) =>
    list.length > 0
      ? list.map((e) => `<div class="wave-pill">[${escapeHtml(e.importKind)}] ${escapeHtml(e[key])}</div>`).join('')
      : '<div class="muted">None</div>';

  body.innerHTML = `
    <div class="mono" style="font-size:12px;word-break:break-all;color:#c4b5fd;">${escapeHtml(mod.filePath)}</div>
    <dl class="meta-list">
      <div><dt>Logical LOC</dt><dd>${mod.logicalLoc}</dd></div>
      <div><dt>Cyclomatic Complexity</dt><dd>${mod.cyclomaticComplexity}</dd></div>
      <div><dt>Fan-In / Fan-Out</dt><dd>${mod.fanIn} / ${mod.fanOut}</dd></div>
      ${halstead ? `<div><dt>Maintainability</dt><dd>${halstead.maintainabilityIndex} (${halstead.grade})</dd></div><div><dt>Halstead Vol</dt><dd>${halstead.volume}</dd></div>` : ''}
    </dl>
    <div><div class="panel-heading">Outgoing Imports (${outgoing.length})</div>${edgePills(outgoing, 'targetPath')}</div>
    <div><div class="panel-heading">Incoming Dependents (${incoming.length})</div>${edgePills(incoming, 'sourcePath')}</div>
    <div><div class="panel-heading">Symbols (${symbols.length})</div>${
      symbols.length > 0
        ? symbols.slice(0, 10).map((s) => `<div class="wave-pill">${escapeHtml(s.symbolKind)} <strong>${escapeHtml(s.symbolName)}</strong> :${s.lineNumber}</div>`).join('')
        : '<div class="muted">None</div>'
    }</div>`;
}

function renderInspector(payload) {
  $('cyclesBannerList').innerHTML =
    payload.cycles.length === 0
      ? '<div class="stage-pill">Zero Tarjan SCC runtime circular dependencies detected.</div>'
      : payload.cycles.map((c) => `<div class="cycle-alert">CYCLE: ${escapeHtml(c.join(' -> '))}</div>`).join('');

  const filtered = payload.violations.filter((v) => state.severityFilter === 'ALL' || v.severity === state.severityFilter);
  $('violationsTableBody').innerHTML =
    filtered.length > 0
      ? filtered
          .map(
            (v) =>
              `<tr><td><span class="badge ${escapeHtml(v.severity)}">${escapeHtml(v.severity)}</span></td><td class="mono">${escapeHtml(
                v.ruleId,
              )}</td><td class="mono">${escapeHtml(v.sourcePath)}</td><td class="mono">${escapeHtml(v.targetPath ?? '—')}</td><td>${escapeHtml(v.message)}</td></tr>`,
          )
          .join('')
      : '<tr><td colspan="5" class="muted">No violations match the selected severity filter.</td></tr>';

  renderHalsteadAndSymbols(payload);
}

function renderHalsteadAndSymbols(payload) {
  const query = ($('symbolSearchInput')?.value || '').trim().toLowerCase();
  const modMap = new Map(payload.modules.map((m) => [m.filePath, m]));

  $('halsteadTableBody').innerHTML = (payload.halsteadByFile || [])
    .filter((h) => !query || h.filePath.toLowerCase().includes(query))
    .map((h) => {
      const mod = modMap.get(h.filePath);
      return `<tr><td class="mono">${escapeHtml(h.filePath)}</td><td>${mod?.logicalLoc ?? '—'}</td><td>${mod?.cyclomaticComplexity ?? '—'}</td><td>${
        h.volume
      }</td><td class="${h.maintainabilityIndex >= 65 ? 'mint-text' : 'amber-text'}">${h.maintainabilityIndex}</td><td><span class="badge">${escapeHtml(
        h.grade,
      )}</span></td></tr>`;
    })
    .join('');

  const symRows = (payload.symbols || [])
    .filter((s) => !query || s.symbolName.toLowerCase().includes(query) || s.filePath.toLowerCase().includes(query))
    .slice(0, 120);
  $('symbolsTableBody').innerHTML =
    symRows.length > 0
      ? symRows
          .map(
            (s) =>
              `<tr><td class="mono">${escapeHtml(s.symbolKind)}</td><td class="mono">${escapeHtml(
                s.parentSymbol ? `${s.parentSymbol}.${s.symbolName}` : s.symbolName,
              )}</td><td class="mono">${escapeHtml(s.filePath)}:${s.lineNumber}</td><td>${s.paramCount}</td><td>${
                s.hasJsdoc ? '<span class="mint-text">yes</span>' : '<span class="muted">no</span>'
              }</td></tr>`,
          )
          .join('')
      : '<tr><td colspan="5" class="muted">No matching symbols.</td></tr>';
}

function renderImpactSeeds(payload) {
  $('impactSeedList').innerHTML = payload.modules
    .map((m, idx) => `<label class="seed-item"><input type="checkbox" value="${escapeHtml(m.filePath)}" ${idx === 0 ? 'checked' : ''} /><span>${escapeHtml(m.filePath)}</span></label>`)
    .join('');
}

async function runImpactSimulation() {
  if (!state.activeRunId) return;
  const checked = [...document.querySelectorAll('#impactSeedList input:checked')].map((el) => el.value);
  if (checked.length === 0) return showToast('Select at least one changed file.');

  const includeTypeOnly = Boolean($('impactIncludeTypeOnly')?.checked);
  const data = await fetchJson('/api/impact', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ runId: state.activeRunId, changedFiles: checked, includeTypeOnly }),
  });

  const { impact } = data;
  $('impactDirectCount').textContent = String(impact.directImpacted.length);
  $('impactTransitiveCount').textContent = String(impact.transitiveImpacted.length);
  $('impactTestsCount').textContent = String(impact.impactedTests.length);
  $('impactScoreVal').textContent = String(impact.blastRadiusScore);
  $('impactSummaryText').textContent = `${impact.impactRatioPct}% of repository affected (${impact.allImpactedFiles.length} callers)`;

  const rows = [...impact.directImpacted, ...impact.transitiveImpacted];
  $('impactTableBody').innerHTML =
    rows.length > 0
      ? rows
          .map(
            (n) =>
              `<tr><td><span class="badge ${n.depth === 1 ? 'WARN' : 'INFO'}">hop ${n.depth}</span></td><td class="mono">${escapeHtml(
                n.filePath,
              )}</td><td class="mono">${escapeHtml(n.viaEdgeKind)}</td><td class="mono">${escapeHtml(n.shortestPath.join(' -> '))}</td></tr>`,
          )
          .join('')
      : '<tr><td colspan="4" class="muted">Zero downstream callers impacted.</td></tr>';

  impactGraph.render({
    modules: state.activePayload.modules,
    edges: state.activePayload.edges,
    cycles: state.activePayload.cycles,
    halsteadByFile: state.activePayload.halsteadByFile,
    buildOrder: data.buildOrder,
    showTypeOnly: includeTypeOnly,
    impactOverlay: impact,
  });
}

function renderInlineTabs() {
  const fileNames = Object.keys(state.inlineFiles);
  if (!fileNames.includes(state.activeInlineFile)) state.activeInlineFile = fileNames[0];

  const tabsHost = $('inlineFileTabs');
  tabsHost.innerHTML = fileNames
    .map((name) => `<button class="file-tab ${name === state.activeInlineFile ? 'active' : ''}" data-file="${escapeHtml(name)}" type="button">${escapeHtml(name)}</button>`)
    .join('');

  tabsHost.querySelectorAll('.file-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      syncInlineEditorToState();
      state.activeInlineFile = btn.dataset.file;
      renderInlineTabs();
    });
  });
  $('inlineCodeEditor').value = state.inlineFiles[state.activeInlineFile] || '';
}

function syncInlineEditorToState() {
  const editor = $('inlineCodeEditor');
  if (editor && state.activeInlineFile) state.inlineFiles[state.activeInlineFile] = editor.value;
}

async function runInlineAnalysis() {
  syncInlineEditorToState();
  const data = await fetchJson('/api/scan/inline', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      projectName: 'inline-sandbox',
      commitSha: 'SANDBOX',
      branchName: 'live',
      files: state.inlineFiles,
      persist: false,
      boundaryRules: [
        { ruleId: 'NO_STORAGE_TO_DOMAIN', fromLayer: 'storage', forbiddenTargetLayer: 'domain', severity: 'ERROR', rationale: 'Storage must not import domain logic' },
      ],
    }),
  });

  $('inlineStagesBar').innerHTML = (data.stages || [])
    .map((s) => `<span class="stage-pill">${escapeHtml(s.stage)} (${s.durationMs}ms)</span>`)
    .join('');

  $('inlineSummaryCards').innerHTML = `
    <span class="badge">Files: ${data.run.totalFiles}</span>
    <span class="badge">LOC: ${data.run.totalLogicalLoc}</span>
    <span class="badge">Avg MI: ${data.averageMaintainabilityIndex}</span>
    <span class="badge ${data.run.cycleCount > 0 ? 'ERROR' : 'INFO'}">Cycles: ${data.run.cycleCount}</span>
    <span class="badge">Duplication: ${data.duplicates.duplicationPct}%</span>`;

  inlineGraph.render({ modules: data.modules, edges: data.edges, cycles: data.cycles, halsteadByFile: data.halsteadByFile, buildOrder: data.buildOrder, showTypeOnly: true });

  const findings = [
    ...(data.enhancedViolations || []).map(
      (v) =>
        `<div class="hotspot-item"><span class="badge ${escapeHtml(v.severity)}">${escapeHtml(v.ruleId)}</span> <span class="mono">${escapeHtml(v.sourcePath)}:${
          v.lineNumber
        }</span> — ${escapeHtml(v.message)}</div>`,
    ),
    ...(data.duplicates?.clusters || []).map(
      (c) =>
        `<div class="hotspot-item"><span class="badge WARN">DUPLICATE_SHINGLE</span> ${c.lineCount} lines duplicated across ${c.occurrences
          .map((o) => `${o.filePath}:${o.startLine}-${o.endLine}`)
          .join(', ')}</div>`,
    ),
  ];
  $('inlineFindingsList').innerHTML = findings.length > 0 ? findings.join('') : '<div class="stage-pill">Zero violations or duplicates found.</div>';
}

async function compareSnapshots() {
  const baseId = $('diffBaseSelect').value;
  const headId = $('diffHeadSelect').value;
  if (!baseId || !headId) return;

  const { diff, changedModules } = await fetchJson(`/api/diff?base=${encodeURIComponent(baseId)}&head=${encodeURIComponent(headId)}`);
  $('diffLocDelta').textContent = `${diff.locDelta >= 0 ? '+' : ''}${diff.locDelta}`;
  $('diffComplexityDelta').textContent = `${diff.complexityDelta >= 0 ? '+' : ''}${diff.complexityDelta}`;
  $('diffNewCycles').textContent = String(diff.newCycles.length);
  $('diffResolvedCycles').textContent = String(diff.resolvedCycles.length);

  $('diffDetailsBody').innerHTML = `
    <div class="hotspot-item"><strong>Added:</strong> <span class="mono">${escapeHtml(diff.addedModules.join(', ') || 'none')}</span></div>
    <div class="hotspot-item"><strong>Removed:</strong> <span class="mono">${escapeHtml(diff.removedModules.join(', ') || 'none')}</span></div>
    <div class="hotspot-item"><strong>New Cycles:</strong> <span class="mono">${escapeHtml(diff.newCycles.map((c) => c.join(' -> ')).join(' | ') || 'none')}</span></div>
    <div class="hotspot-item"><strong>Resolved Cycles:</strong> <span class="mono">${escapeHtml(diff.resolvedCycles.map((c) => c.join(' -> ')).join(' | ') || 'none')}</span></div>
    <div class="table-scroll"><table class="data-table"><thead><tr><th>Modified File</th><th>LOC Delta</th><th>Complexity Delta</th></tr></thead><tbody>${
      changedModules.length > 0
        ? changedModules.map((m) => `<tr><td class="mono">${escapeHtml(m.filePath)}</td><td>${m.locDelta}</td><td>${m.complexityDelta}</td></tr>`).join('')
        : '<tr><td colspan="3" class="muted">No modified modules.</td></tr>'
    }</tbody></table></div>`;
}

async function loadSarifPreview(download = false) {
  if (!state.activeRunId) return;
  const sarif = await fetchJson(`/api/runs/${encodeURIComponent(state.activeRunId)}/sarif`);
  const formatted = JSON.stringify(sarif, null, 2);
  if ($('sarifPreviewCode')) $('sarifPreviewCode').textContent = formatted;
  if (download) {
    const url = URL.createObjectURL(new Blob([formatted], { type: 'application/sarif+json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `codegraph-${state.activeRunId.slice(0, 8)}.sarif.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('SARIF v2.1.0 report exported.');
  }
}

function wireEventListeners() {
  $('mobileNavBtn')?.addEventListener('click', () => $('sidebarNav')?.classList.toggle('open'));
  document.querySelectorAll('.nav-item').forEach((btn) => btn.addEventListener('click', () => switchView(btn.dataset.view)));
  $('runSelector')?.addEventListener('change', (e) => loadRunDetails(e.target.value).catch((err) => showToast(err.message)));
  $('toggleTypeEdges')?.addEventListener('change', (e) => {
    state.showTypeOnly = Boolean(e.target.checked);
    if (state.activePayload) renderOverview(state.activePayload);
  });
  $('layerFilterSelect')?.addEventListener('change', (e) => {
    state.layerFilter = e.target.value;
    if (state.activePayload) renderOverview(state.activePayload);
  });
  $('btnZoomIn')?.addEventListener('click', () => mainGraph.zoomIn());
  $('btnZoomOut')?.addEventListener('click', () => mainGraph.zoomOut());
  $('btnZoomReset')?.addEventListener('click', () => mainGraph.resetView());
  document.querySelectorAll('#severityFilterGroup .pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      state.severityFilter = pill.dataset.severity;
      document.querySelectorAll('#severityFilterGroup .pill').forEach((p) => p.classList.toggle('active', p === pill));
      if (state.activePayload) renderInspector(state.activePayload);
    });
  });
  $('symbolSearchInput')?.addEventListener('input', () => state.activePayload && renderHalsteadAndSymbols(state.activePayload));
  $('btnLoadSarifPreview')?.addEventListener('click', () => loadSarifPreview(false).catch((err) => showToast(err.message)));
  $('btnDownloadSarif')?.addEventListener('click', () => loadSarifPreview(true).catch((err) => showToast(err.message)));
  $('btnSelfScan')?.addEventListener('click', async () => {
    try {
      const result = await fetchJson('/api/scan/inline', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectName: 'codegraph-self', commitSha: 'LIVE', branchName: 'main', scanWorkspace: true, persist: true }),
      });
      await refreshHealth();
      await loadRunsList(result.run.id);
      showToast(`Scanned ${result.run.totalFiles} workspace files (${result.run.totalLogicalLoc} LOC).`);
    } catch (err) {
      showToast(`Workspace scan failed: ${err.message}`);
    }
  });
  $('btnRunImpact')?.addEventListener('click', () => runImpactSimulation().catch((err) => showToast(err.message)));
  $('inlinePresetSelect')?.addEventListener('change', (e) => {
    const preset = INLINE_PRESETS[e.target.value];
    if (preset) {
      state.inlineFiles = { ...preset };
      state.activeInlineFile = Object.keys(preset)[0];
      renderInlineTabs();
      runInlineAnalysis().catch((err) => showToast(err.message));
    }
  });
  $('btnAddInlineFile')?.addEventListener('click', () => {
    syncInlineEditorToState();
    const newPath = `src/module_${state.inlineCounter++}.ts`;
    state.inlineFiles[newPath] = `export function helper_${state.inlineCounter}(x: number): number {\n  return x + 1;\n}\n`;
    state.activeInlineFile = newPath;
    renderInlineTabs();
  });
  $('btnRunInlineScan')?.addEventListener('click', () => runInlineAnalysis().catch((err) => showToast(err.message)));
  $('btnCompareDiff')?.addEventListener('click', () => compareSnapshots().catch((err) => showToast(err.message)));
}

async function bootstrap() {
  wireEventListeners();
  renderInlineTabs();
  await refreshHealth();
  await loadRunsList();
  await loadSarifPreview(false);
  await runInlineAnalysis();
}

initCrudViews(document.getElementById('crudMount'));
bootstrap().catch((err) => showToast(`Observatory init error: ${err.message}`));
