/**
 * Interactive SVG directed dependency graph renderer for CodeGraph Observatory.
 * Renders topological/layer-grouped nodes, curved Bezier edges, Tarjan cycle highlights,
 * blast-radius overlays, pan/zoom gestures, and node selection callbacks.
 */

const LAYER_ORDER = ['types', 'storage', 'pipeline', 'rules', 'query', 'domain', 'api', 'web', 'cli', 'tests'];
const LAYER_COLORS = {
  types: '#38bdf8',
  storage: '#f5b942',
  pipeline: '#7c5cff',
  rules: '#f472b6',
  query: '#2ee6a6',
  domain: '#a78bfa',
  api: '#fb7185',
  web: '#60a5fa',
  cli: '#34d399',
  tests: '#94a3b8',
};

function svgEl(tag, attrs = {}) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}

function shortLabel(filePath) {
  const parts = filePath.split('/');
  return parts.length <= 2 ? filePath : `${parts[parts.length - 2]}/${parts[parts.length - 1]}`;
}

export class DependencyGraphSvg {
  constructor(containerEl, options = {}) {
    this.containerEl = containerEl;
    this.onSelectNode = typeof options.onSelectNode === 'function' ? options.onSelectNode : () => {};
    this.zoom = 1;
    this.panX = 0;
    this.panY = 0;
    this.selectedFile = null;
    this.lastPayload = null;
    this.dragging = false;
    this.dragStart = { x: 0, y: 0, panX: 0, panY: 0 };
  }

  setZoom(nextZoom) {
    this.zoom = Math.max(0.35, Math.min(2.4, nextZoom));
    this.applyViewportTransform();
  }

  zoomIn() { this.setZoom(this.zoom * 1.18); }
  zoomOut() { this.setZoom(this.zoom / 1.18); }

  resetView() {
    this.zoom = 1;
    this.panX = 0;
    this.panY = 0;
    this.applyViewportTransform();
  }

  setSelectedFile(filePath) {
    this.selectedFile = filePath;
    if (this.lastPayload) this.render(this.lastPayload);
  }

  applyViewportTransform() {
    const viewport = this.containerEl.querySelector('g[data-role="viewport"]');
    if (viewport) viewport.setAttribute('transform', `translate(${this.panX}, ${this.panY}) scale(${this.zoom})`);
  }

  computeLayout(modules, buildWaves) {
    const colMap = new Map();
    if (Array.isArray(buildWaves)) {
      buildWaves.forEach((wave, waveIdx) => wave.forEach((f) => colMap.set(f, waveIdx)));
    }
    for (const m of modules) {
      if (!colMap.has(m.filePath)) {
        const idx = LAYER_ORDER.indexOf(m.layerTag);
        colMap.set(m.filePath, idx >= 0 ? idx : 4);
      }
    }

    const columns = new Map();
    for (const m of modules) {
      const col = colMap.get(m.filePath) ?? 0;
      const list = columns.get(col) ?? [];
      list.push(m);
      columns.set(col, list);
    }

    const sortedCols = [...columns.keys()].sort((a, b) => a - b);
    const nodeWidth = 176;
    const nodeHeight = 56;
    const xGap = 240;
    const yGap = 82;
    const pad = 34;

    const positions = new Map();
    let maxRows = 1;
    sortedCols.forEach((colKey, visualColIdx) => {
      const items = columns.get(colKey).sort((a, b) => a.filePath.localeCompare(b.filePath));
      maxRows = Math.max(maxRows, items.length);
      items.forEach((mod, rowIdx) => {
        const x = pad + visualColIdx * xGap;
        const y = pad + rowIdx * yGap;
        positions.set(mod.filePath, {
          x, y, width: nodeWidth, height: nodeHeight, cx: x + nodeWidth / 2, cy: y + nodeHeight / 2,
        });
      });
    });

    return {
      positions,
      width: Math.max(760, pad * 2 + Math.max(1, sortedCols.length) * xGap),
      height: Math.max(360, pad * 2 + maxRows * yGap),
    };
  }

  render(payload) {
    this.lastPayload = payload;
    const {
      modules = [], edges = [], cycles = [], halsteadByFile = [],
      buildOrder = null, showTypeOnly = true, layerFilter = 'all', impactOverlay = null,
    } = payload;

    this.containerEl.innerHTML = '';
    const visibleModules = layerFilter === 'all' ? modules : modules.filter((m) => m.layerTag === layerFilter);
    if (visibleModules.length === 0) {
      this.containerEl.innerHTML = '<div style="padding:28px;color:#7080a8;text-align:center;">No modules match filter.</div>';
      return;
    }

    const visibleSet = new Set(visibleModules.map((m) => m.filePath));
    const visibleEdges = edges.filter(
      (e) => visibleSet.has(e.sourcePath) && visibleSet.has(e.targetPath) && (showTypeOnly || e.importKind !== 'TYPE_ONLY'),
    );

    const cycleNodes = new Set();
    const cycleEdgeKeys = new Set();
    for (const cycle of cycles) {
      const members = new Set(cycle);
      cycle.forEach((n) => cycleNodes.add(n));
      for (const e of visibleEdges) {
        if (e.importKind !== 'TYPE_ONLY' && members.has(e.sourcePath) && members.has(e.targetPath)) {
          cycleEdgeKeys.add(`${e.sourcePath}->${e.targetPath}`);
        }
      }
    }

    const halsteadMap = new Map(halsteadByFile.map((h) => [h.filePath, h]));
    const { positions, width, height } = this.computeLayout(visibleModules, buildOrder?.buildWaves ?? []);

    const svg = svgEl('svg', { viewBox: `0 0 ${width} ${height}`, preserveAspectRatio: 'xMidYMid meet' });
    const defs = svgEl('defs');
    for (const m of [
      { id: 'arrow-normal', color: '#7c5cff' },
      { id: 'arrow-type', color: '#38bdf8' },
      { id: 'arrow-cycle', color: '#ff5c7c' },
      { id: 'arrow-selected', color: '#2ee6a6' },
    ]) {
      const marker = svgEl('marker', {
        id: m.id, viewBox: '0 0 10 10', refX: '9', refY: '5', markerWidth: '7', markerHeight: '7', orient: 'auto-start-reverse',
      });
      marker.appendChild(svgEl('path', { d: 'M 0 1 L 10 5 L 0 9 z', fill: m.color }));
      defs.appendChild(marker);
    }
    svg.appendChild(defs);

    const viewport = svgEl('g', { 'data-role': 'viewport' });
    svg.appendChild(viewport);

    const edgeLayer = svgEl('g', { 'data-role': 'edges' });
    for (const edge of visibleEdges) {
      const from = positions.get(edge.sourcePath);
      const to = positions.get(edge.targetPath);
      if (!from || !to) continue;

      const isCycle = cycleEdgeKeys.has(`${edge.sourcePath}->${edge.targetPath}`);
      const isConnected = this.selectedFile && (edge.sourcePath === this.selectedFile || edge.targetPath === this.selectedFile);
      let stroke = edge.importKind === 'TYPE_ONLY' ? '#38bdf8' : '#6d5dfc';
      let markerId = edge.importKind === 'TYPE_ONLY' ? 'arrow-type' : 'arrow-normal';
      let strokeWidth = 1.6;
      let opacity = this.selectedFile ? (isConnected ? 0.95 : 0.22) : 0.65;

      if (isConnected) { stroke = '#2ee6a6'; markerId = 'arrow-selected'; strokeWidth = 2.4; }
      if (isCycle) { stroke = '#ff5c7c'; markerId = 'arrow-cycle'; strokeWidth = 2.4; opacity = 0.95; }

      const forward = to.x >= from.x;
      const sx = forward ? from.x + from.width : from.x;
      const ex = forward ? to.x : to.x + to.width;
      const dx = Math.max(45, Math.abs(ex - sx) * 0.45);
      const lift = from.x === to.x ? 46 : 0;
      const d = `M ${sx} ${from.cy} C ${forward ? sx + dx : sx - dx} ${from.cy - lift}, ${forward ? ex - dx : ex + dx} ${to.cy - lift}, ${ex} ${to.cy}`;

      const pathEl = svgEl('path', {
        d, fill: 'none', stroke, 'stroke-width': strokeWidth, 'stroke-opacity': opacity, 'marker-end': `url(#${markerId})`,
      });
      if (edge.importKind === 'TYPE_ONLY') pathEl.setAttribute('stroke-dasharray', '5 4');
      const tip = svgEl('title');
      tip.textContent = `${edge.sourcePath} -> ${edge.targetPath} (${edge.importKind})`;
      pathEl.appendChild(tip);
      edgeLayer.appendChild(pathEl);
    }
    viewport.appendChild(edgeLayer);

    const nodeLayer = svgEl('g', { 'data-role': 'nodes' });
    const seedSet = new Set(impactOverlay?.seedFiles ?? []);
    const directSet = new Set((impactOverlay?.directImpacted ?? []).map((n) => n.filePath));
    const transSet = new Set((impactOverlay?.transitiveImpacted ?? []).map((n) => n.filePath));

    for (const mod of visibleModules) {
      const pos = positions.get(mod.filePath);
      if (!pos) continue;

      let strokeColor = 'rgba(148, 163, 219, 0.35)';
      let fillColor = '#141d38';
      let strokeWidth = 1.4;
      if (cycleNodes.has(mod.filePath)) { strokeColor = '#ff5c7c'; fillColor = '#2a1324'; strokeWidth = 2.2; }
      if (seedSet.has(mod.filePath)) { strokeColor = '#ff5c7c'; fillColor = '#311428'; strokeWidth = 2.6; }
      else if (directSet.has(mod.filePath)) { strokeColor = '#f5b942'; fillColor = '#292114'; strokeWidth = 2.2; }
      else if (transSet.has(mod.filePath)) { strokeColor = '#2ee6a6'; fillColor = '#112a29'; strokeWidth = 2.0; }
      if (mod.filePath === this.selectedFile) { strokeColor = '#2ee6a6'; strokeWidth = 2.6; }

      const g = svgEl('g', { transform: `translate(${pos.x}, ${pos.y})`, style: 'cursor:pointer' });
      g.appendChild(svgEl('rect', { width: pos.width, height: pos.height, rx: 9, ry: 9, fill: fillColor, stroke: strokeColor, 'stroke-width': strokeWidth }));
      g.appendChild(svgEl('rect', { x: 0, y: 0, width: 5, height: pos.height, rx: 3, fill: LAYER_COLORS[mod.layerTag] ?? '#a78bfa' }));

      const label = svgEl('text', { x: 13, y: 21, fill: '#eef2ff', 'font-size': '11.5', 'font-weight': '700', 'font-family': 'JetBrains Mono, Consolas, monospace' });
      label.textContent = shortLabel(mod.filePath).slice(0, 22);
      g.appendChild(label);

      const halstead = halsteadMap.get(mod.filePath);
      const sub = svgEl('text', { x: 13, y: 39, fill: '#9aa8cc', 'font-size': '10', 'font-family': 'JetBrains Mono, Consolas, monospace' });
      sub.textContent = `${mod.layerTag} · ${mod.logicalLoc}L · ${halstead ? `MI:${Math.round(halstead.maintainabilityIndex)}` : `CC:${mod.cyclomaticComplexity}`}`;
      g.appendChild(sub);

      const tip = svgEl('title');
      tip.textContent = `${mod.filePath}\nLayer: ${mod.layerTag} | LOC: ${mod.logicalLoc} | CC: ${mod.cyclomaticComplexity}`;
      g.appendChild(tip);

      g.addEventListener('click', (evt) => {
        evt.stopPropagation();
        this.selectedFile = mod.filePath;
        this.render(this.lastPayload);
        this.onSelectNode(mod.filePath);
      });
      nodeLayer.appendChild(g);
    }

    viewport.appendChild(nodeLayer);
    this.containerEl.appendChild(svg);
    this.applyViewportTransform();
    this.attachPanHandlers(svg);
  }

  attachPanHandlers(svg) {
    svg.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      this.dragging = true;
      this.dragStart = { x: e.clientX, y: e.clientY, panX: this.panX, panY: this.panY };
    });
    const onMove = (e) => {
      if (!this.dragging) return;
      this.panX = this.dragStart.panX + (e.clientX - this.dragStart.x);
      this.panY = this.dragStart.panY + (e.clientY - this.dragStart.y);
      this.applyViewportTransform();
    };
    const onUp = () => { this.dragging = false; };
    svg.addEventListener('mousemove', onMove);
    svg.addEventListener('mouseup', onUp);
    svg.addEventListener('mouseleave', onUp);
    svg.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.setZoom(this.zoom * (e.deltaY < 0 ? 1.1 : 0.9));
    }, { passive: false });
  }
}
