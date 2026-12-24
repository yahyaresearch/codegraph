// Interactive pure SVG dependency graph engine with circular/hierarchical/grid layouts,
// zoom/pan, node selection, neighbor highlighting, cycle edge coloring, and SVG export.
import { escapeHtml } from '../core/utils.js';

function layoutNodes(modules, layout, width, height) {
  const positions = new Map();
  const n = modules.length;
  if (n === 0) return positions;

  if (layout === 'hierarchical') {
    const byDepth = new Map();
    for (const m of modules) {
      const d = Number(m.layer_depth ?? 0);
      if (!byDepth.has(d)) byDepth.set(d, []);
      byDepth.get(d).push(m);
    }
    const depths = [...byDepth.keys()].sort((a, b) => a - b);
    const colGap = width / (depths.length + 1);
    depths.forEach((d, cIdx) => {
      const group = byDepth.get(d);
      const rowGap = height / (group.length + 1);
      group.forEach((m, rIdx) => {
        positions.set(m.path, { x: colGap * (cIdx + 1), y: rowGap * (rIdx + 1) });
      });
    });
    return positions;
  }

  if (layout === 'grid') {
    const cols = Math.max(1, Math.ceil(Math.sqrt(n * (width / height))));
    const rows = Math.max(1, Math.ceil(n / cols));
    const dx = width / (cols + 1);
    const dy = height / (rows + 1);
    modules.forEach((m, i) => {
      const col = i % cols;
      const row = Math.floor(i / cols);
      positions.set(m.path, { x: dx * (col + 1), y: dy * (row + 1) });
    });
    return positions;
  }

  // Default circular layout (clean, deterministic, zero jitter).
  const cx = width / 2;
  const cy = height / 2;
  const radius = Math.min(width, height) * 0.4;
  modules.forEach((m, i) => {
    const angle = (i / n) * Math.PI * 2 - Math.PI / 2;
    positions.set(m.path, { x: cx + Math.cos(angle) * radius, y: cy + Math.sin(angle) * radius });
  });
  return positions;
}

export function mountGraphCanvas(container, {
  modules = [],
  edges = [],
  layout = 'circular',
  onSelectNode,
} = {}) {
  const width = 920;
  const height = 540;
  let scale = 1;
  let panX = 0;
  let panY = 0;
  let selectedPath = null;
  let isPanning = false;
  let lastX = 0;
  let lastY = 0;

  const positions = layoutNodes(modules, layout, width, height);
  const cycleSet = new Set(modules.filter((m) => Number(m.in_cycle) === 1).map((m) => m.path));

  const renderSvg = () => {
    const neighbors = new Set();
    if (selectedPath) {
      neighbors.add(selectedPath);
      for (const e of edges) {
        if (e.from_path === selectedPath) neighbors.add(e.to_path);
        if (e.to_path === selectedPath) neighbors.add(e.from_path);
      }
    }

    const edgeMarkup = edges
      .map((e) => {
        const a = positions.get(e.from_path);
        const b = positions.get(e.to_path);
        if (!a || !b) return '';
        const isCycleEdge = cycleSet.has(e.from_path) && cycleSet.has(e.to_path);
        const dimmed = selectedPath && !(e.from_path === selectedPath || e.to_path === selectedPath);
        const stroke = isCycleEdge ? '#dc2626' : e.kind === 'type_only' ? '#94a3b8' : '#8b5cf6';
        const dash = e.kind === 'type_only' ? 'stroke-dasharray="4 3"' : '';
        return `<line x1="${a.x.toFixed(1)}" y1="${a.y.toFixed(1)}" x2="${b.x.toFixed(1)}" y2="${b.y.toFixed(1)}" stroke="${stroke}" stroke-width="${isCycleEdge ? 2.2 : 1.3}" ${dash} opacity="${dimmed ? 0.14 : 0.65}" marker-end="url(#cg-arrow)"/>`;
      })
      .join('');

    const nodeMarkup = modules
      .map((m) => {
        const pos = positions.get(m.path);
        if (!pos) return '';
        const isCycle = Number(m.in_cycle) === 1;
        const isSel = selectedPath === m.path;
        const dimmed = selectedPath && !neighbors.has(m.path);
        const r = Math.max(8, Math.min(20, 8 + Number(m.fan_in || 0) * 1.4));
        const fill = isCycle ? '#fee2e2' : isSel ? '#5b21b6' : '#ede9fe';
        const stroke = isCycle ? '#dc2626' : isSel ? '#2e1065' : '#7c3aed';
        const label = m.path.split('/').pop();
        return `
          <g data-node-path="${escapeHtml(m.path)}" style="cursor:pointer;" opacity="${dimmed ? 0.2 : 1}">
            <circle cx="${pos.x.toFixed(1)}" cy="${pos.y.toFixed(1)}" r="${r.toFixed(1)}" fill="${fill}" stroke="${stroke}" stroke-width="${isSel ? 2.8 : 1.8}">
              <title>${escapeHtml(m.path)} (in:${m.fan_in} out:${m.fan_out} loc:${m.loc})</title>
            </circle>
            ${modules.length <= 80 || isSel ? `<text x="${pos.x.toFixed(1)}" y="${(pos.y + r + 12).toFixed(1)}" text-anchor="middle" font-size="10.5" fill="var(--ink)" font-weight="${isSel ? 700 : 500}">${escapeHtml(label)}</text>` : ''}
          </g>
        `;
      })
      .join('');

    container.innerHTML = `
      <div style="position:relative;border:1px solid var(--border);border-radius:14px;overflow:hidden;background:var(--surface-alt);">
        <div class="flex gap-2" style="position:absolute;top:10px;right:10px;z-index:2;">
          <button type="button" class="btn btn-sm" data-gc="zoom-in">+</button>
          <button type="button" class="btn btn-sm" data-gc="zoom-out">-</button>
          <button type="button" class="btn btn-sm" data-gc="reset">Reset</button>
          <button type="button" class="btn btn-sm" data-gc="export">Export SVG</button>
        </div>
        <svg id="cg-graph-svg" viewBox="0 0 ${width} ${height}" style="width:100%;height:520px;display:block;cursor:grab;">
          <defs>
            <marker id="cg-arrow" viewBox="0 0 10 10" refX="14" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#7c3aed" opacity="0.7"/>
            </marker>
          </defs>
          <g id="cg-graph-viewport" transform="translate(${panX} ${panY}) scale(${scale})">
            ${edgeMarkup}
            ${nodeMarkup}
          </g>
        </svg>
      </div>
    `;

    const svg = container.querySelector('#cg-graph-svg');
    container.querySelector('[data-gc="zoom-in"]')?.addEventListener('click', () => { scale = Math.min(3, scale * 1.2); renderSvg(); });
    container.querySelector('[data-gc="zoom-out"]')?.addEventListener('click', () => { scale = Math.max(0.35, scale / 1.2); renderSvg(); });
    container.querySelector('[data-gc="reset"]')?.addEventListener('click', () => { scale = 1; panX = 0; panY = 0; selectedPath = null; renderSvg(); });
    container.querySelector('[data-gc="export"]')?.addEventListener('click', () => {
      if (!svg) return;
      const blob = new Blob([svg.outerHTML], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'codegraph-dependency.svg';
      a.click();
      URL.revokeObjectURL(url);
    });

    svg?.addEventListener('mousedown', (ev) => {
      if (ev.target.closest('[data-node-path]')) return;
      isPanning = true;
      lastX = ev.clientX;
      lastY = ev.clientY;
    });
    svg?.addEventListener('mousemove', (ev) => {
      if (!isPanning) return;
      panX += ev.clientX - lastX;
      panY += ev.clientY - lastY;
      lastX = ev.clientX;
      lastY = ev.clientY;
      container.querySelector('#cg-graph-viewport')?.setAttribute('transform', `translate(${panX} ${panY}) scale(${scale})`);
    });
    svg?.addEventListener('mouseup', () => { isPanning = false; });
    svg?.addEventListener('mouseleave', () => { isPanning = false; });

    container.querySelectorAll('[data-node-path]').forEach((nodeEl) => {
      nodeEl.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const p = nodeEl.getAttribute('data-node-path');
        selectedPath = p;
        const mod = modules.find((m) => m.path === p);
        if (mod) onSelectNode?.(mod);
        renderSvg();
      });
    });
  };

  renderSvg();
}

