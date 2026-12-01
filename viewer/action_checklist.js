/**
 * Action Checklist View: Plain-English "Top Issues to Fix" checklist
 * Allows users to check off completed items and see effort estimates.
 */
(function initActionChecklist(global) {
  function escapeHtml(text) {
    return String(text ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function renderActionChecklist(container, actionItems, onToggle) {
    if (!container) return;
    const items = Array.isArray(actionItems) ? actionItems : [];
    const doneCount = items.filter((i) => i.completed).length;

    container.innerHTML = `
      <section class="action-checklist card">
        <div class="checklist-header">
          <div>
            <h3>Top Issues to Fix</h3>
            <p class="muted">Plain-English recommendations ordered by impact.</p>
          </div>
          <span class="badge">${doneCount} / ${items.length} completed</span>
        </div>
        ${
          items.length === 0
            ? '<p class="muted">No issues found — your code looks clean!</p>'
            : `<ul class="checklist-items">
                ${items
                  .map(
                    (item) => `
                  <li class="checklist-item ${item.completed ? 'completed' : ''}">
                    <label class="checklist-label">
                      <input type="checkbox" class="checklist-checkbox" data-item-id="${escapeHtml(item.id)}" ${item.completed ? 'checked' : ''} />
                      <div class="checklist-body">
                        <div class="checklist-title-row">
                          <span class="priority-pill priority-${escapeHtml(item.priority)}">${escapeHtml(item.priority)}</span>
                          <strong>${escapeHtml(item.title)}</strong>
                          <span class="effort-pill">${escapeHtml(item.effort_label || '10 min')}</span>
                        </div>
                        <p class="checklist-desc">${escapeHtml(item.plain_english)}</p>
                        ${item.file_path ? `<div class="checklist-file"><code>${escapeHtml(item.file_path)}${item.line_number ? ':' + item.line_number : ''}</code></div>` : ''}
                      </div>
                    </label>
                  </li>
                `,
                  )
                  .join('')}
              </ul>`
        }
      </section>
    `;

    container.querySelectorAll('.checklist-checkbox').forEach((cb) => {
      cb.addEventListener('change', () => {
        const id = cb.getAttribute('data-item-id');
        if (onToggle) onToggle(id, cb.checked);
      });
    });
  }

  global.CodeGraphActionChecklist = {
    renderActionChecklist,
  };
})(window);
