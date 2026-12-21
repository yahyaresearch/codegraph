// Quality Badges & HTML/Markdown Report Export UI Controller
(function initBadgeExport(global) {
  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function renderBadgeExport(root, state, handlers) {
    if (!root) return;
    const badges = state.badges || [];
    const lastExport = state.lastExport || null;

    root.innerHTML = `
      <div class="badge-export-section">
        <div class="section-header">
          <h2>Quality Badges &amp; Report Export</h2>
          <form id="generate-badge-form" class="inline-form">
            <input type="text" id="badge-label-input" value="codegraph" placeholder="Badge label" />
            <select id="badge-style-select">
              <option value="flat" selected>Flat</option>
              <option value="flat-square">Flat Square</option>
              <option value="plastic">Plastic</option>
              <option value="for-the-badge">For The Badge</option>
            </select>
            <select id="badge-grade-select">
              <option value="A">Grade A (95)</option>
              <option value="B" selected>Grade B (85)</option>
              <option value="C">Grade C (74)</option>
              <option value="D">Grade D (62)</option>
              <option value="F">Grade F (40)</option>
            </select>
            <button type="submit">Generate Badge</button>
          </form>
        </div>

        <div class="export-buttons">
          <button id="btn-export-markdown" type="button">Export Markdown Report</button>
          <button id="btn-export-html" type="button">Export HTML Report</button>
        </div>

        ${
          lastExport
            ? `<div class="export-preview">
                 <h4>Exported ${escapeHtml(lastExport.format.toUpperCase())}</h4>
                 <textarea readonly rows="8">${escapeHtml(lastExport.content)}</textarea>
               </div>`
            : ''
        }

        <div class="badges-list">
          ${
            badges
              .map(
                (b) => `
                  <div class="badge-item">
                    <div class="badge-svg-preview">${b.svgMarkup}</div>
                    <div class="badge-snippets">
                      <div><strong>Markdown:</strong> <code>${escapeHtml(b.markdownSnippet)}</code></div>
                      <div><strong>HTML:</strong> <code>${escapeHtml(b.htmlSnippet)}</code></div>
                    </div>
                  </div>
                `,
              )
              .join('') || '<p class="muted">No quality badges generated yet.</p>'
          }
        </div>
      </div>
    `;

    const badgeForm = root.querySelector('#generate-badge-form');
    if (badgeForm && handlers.onGenerateBadge) {
      badgeForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const label = root.querySelector('#badge-label-input')?.value || 'codegraph';
        const style = root.querySelector('#badge-style-select')?.value || 'flat';
        const grade = root.querySelector('#badge-grade-select')?.value || 'B';
        const scoreMap = { A: 95, B: 85, C: 74, D: 62, F: 40 };
        handlers.onGenerateBadge({ label, style, grade, score: scoreMap[grade] ?? 85 });
      });
    }

    const mdBtn = root.querySelector('#btn-export-markdown');
    if (mdBtn && handlers.onExportMarkdown) {
      mdBtn.addEventListener('click', () => handlers.onExportMarkdown());
    }

    const htmlBtn = root.querySelector('#btn-export-html');
    if (htmlBtn && handlers.onExportHtml) {
      htmlBtn.addEventListener('click', () => handlers.onExportHtml());
    }
  }

  global.CodeGraphBadgeExport = {
    renderBadgeExport,
  };
})(window);
