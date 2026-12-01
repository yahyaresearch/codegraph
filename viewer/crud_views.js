const ENTITIES = {
  projects: {
    label: 'Monitored Projects',
    singular: 'Project',
    endpoint: '/api/crud/projects',
    listKey: 'projects',
    itemKey: 'project',
    fields: [
      { name: 'name', label: 'Project Name', type: 'text', required: true, placeholder: 'codegraph-core' },
      { name: 'repo_path', label: 'Repository Path', type: 'text', required: true, placeholder: 'd:/Codes/codegraph' },
      { name: 'default_branch', label: 'Default Branch', type: 'text', placeholder: 'main' },
      { name: 'owner_team', label: 'Owner Team', type: 'text', placeholder: 'platform' },
      { name: 'notes', label: 'Notes', type: 'text', placeholder: 'Primary static analysis target' },
      { name: 'scan_enabled', label: 'Scan Enabled', type: 'checkbox', defaultValue: true },
    ],
    columns: [
      { key: 'name', label: 'Name' },
      { key: 'repo_path', label: 'Repo Path' },
      { key: 'default_branch', label: 'Branch' },
      { key: 'owner_team', label: 'Team' },
      { key: 'scan_enabled', label: 'Status', isBoolean: true },
    ],
  },
  rules: {
    label: 'Custom Rules',
    singular: 'Rule',
    endpoint: '/api/crud/rules',
    listKey: 'rules',
    itemKey: 'rule',
    fields: [
      { name: 'rule_id', label: 'Rule ID', type: 'text', required: true, placeholder: 'CG-CUSTOM-001' },
      { name: 'name', label: 'Rule Name', type: 'text', required: true, placeholder: 'No circular core imports' },
      {
        name: 'category',
        label: 'Category',
        type: 'select',
        options: ['architecture', 'complexity', 'maintainability', 'documentation', 'security', 'custom'],
        defaultValue: 'architecture',
      },
      { name: 'severity', label: 'Severity', type: 'select', options: ['INFO', 'WARN', 'ERROR'], defaultValue: 'WARN' },
      { name: 'description', label: 'Description', type: 'text', placeholder: 'Enforce clean layer boundaries' },
      { name: 'enabled', label: 'Enabled', type: 'checkbox', defaultValue: true },
    ],
    columns: [
      { key: 'rule_id', label: 'Rule ID' },
      { key: 'name', label: 'Name' },
      { key: 'category', label: 'Category' },
      { key: 'severity', label: 'Severity' },
      { key: 'enabled', label: 'Status', isBoolean: true },
    ],
  },
  ignores: {
    label: 'Ignore Patterns',
    singular: 'Ignore Pattern',
    endpoint: '/api/crud/ignores',
    listKey: 'ignores',
    itemKey: 'ignore',
    fields: [
      { name: 'pattern', label: 'Glob / Path Pattern', type: 'text', required: true, placeholder: '**/dist/**' },
      { name: 'scope', label: 'Scope', type: 'select', options: ['global', 'project', 'rule'], defaultValue: 'global' },
      { name: 'reason', label: 'Reason', type: 'text', placeholder: 'Generated build output' },
      { name: 'enabled', label: 'Enabled', type: 'checkbox', defaultValue: true },
    ],
    columns: [
      { key: 'pattern', label: 'Pattern' },
      { key: 'scope', label: 'Scope' },
      { key: 'reason', label: 'Reason' },
      { key: 'enabled', label: 'Status', isBoolean: true },
    ],
  },
  owners: {
    label: 'Team Owners',
    singular: 'Team Owner',
    endpoint: '/api/crud/owners',
    listKey: 'owners',
    itemKey: 'owner',
    fields: [
      { name: 'team_name', label: 'Team Name', type: 'text', required: true, placeholder: 'platform-core' },
      { name: 'lead_email', label: 'Lead Email', type: 'text', required: true, placeholder: 'lead@example.com' },
      { name: 'layer_scope', label: 'Layer Scope', type: 'text', placeholder: 'core,query' },
      { name: 'slack_channel', label: 'Slack Channel', type: 'text', placeholder: '#arch-alerts' },
    ],
    columns: [
      { key: 'team_name', label: 'Team' },
      { key: 'lead_email', label: 'Lead Email' },
      { key: 'layer_scope', label: 'Layer Scope' },
      { key: 'slack_channel', label: 'Channel' },
    ],
  },
};

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function initCrudViews(mountEl) {
  if (!mountEl) return;

  const state = {
    activeTab: 'projects',
    editingId: null,
    items: [],
    statusMessage: '',
    statusError: false,
  };

  async function loadItems() {
    const cfg = ENTITIES[state.activeTab];
    try {
      const res = await fetch(cfg.endpoint);
      const data = await res.json();
      state.items = Array.isArray(data[cfg.listKey]) ? data[cfg.listKey] : [];
      state.statusError = false;
    } catch (err) {
      state.items = [];
      state.statusMessage = err instanceof Error ? err.message : 'Failed to load records';
      state.statusError = true;
    }
    render();
  }

  async function saveItem(payload) {
    const cfg = ENTITIES[state.activeTab];
    const isEdit = Boolean(state.editingId);
    const url = isEdit ? `${cfg.endpoint}/${encodeURIComponent(state.editingId)}` : cfg.endpoint;
    const method = isEdit ? 'PUT' : 'POST';

    const res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || `Request failed (${res.status})`);
    }
    state.editingId = null;
    state.statusMessage = isEdit ? `${cfg.singular} updated.` : `${cfg.singular} created.`;
    state.statusError = false;
    await loadItems();
  }

  async function deleteItem(id) {
    const cfg = ENTITIES[state.activeTab];
    const res = await fetch(`${cfg.endpoint}/${encodeURIComponent(id)}`, { method: 'DELETE' });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || `Delete failed (${res.status})`);
    }
    if (state.editingId === id) state.editingId = null;
    state.statusMessage = `${cfg.singular} deleted.`;
    state.statusError = false;
    await loadItems();
  }

  function render() {
    const cfg = ENTITIES[state.activeTab];
    const editingItem = state.editingId ? state.items.find((x) => x.id === state.editingId) : null;

    const tabsHtml = Object.entries(ENTITIES)
      .map(
        ([key, item]) => `
        <button type="button" class="crud-tab ${state.activeTab === key ? 'active' : ''}" data-crud-tab="${key}">
          <svg class="btn-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16" stroke-linecap="round"/></svg>
          <span>${esc(item.label)}</span>
        </button>`,
      )
      .join('');

    const formFieldsHtml = cfg.fields
      .map((f) => {
        const val = editingItem ? editingItem[f.name] : f.defaultValue ?? '';
        if (f.type === 'checkbox') {
          const checked = val ? 'checked' : '';
          return `
            <label class="crud-checkbox">
              <input type="checkbox" name="${f.name}" ${checked} />
              <span>${esc(f.label)}</span>
            </label>`;
        }
        if (f.type === 'select') {
          const opts = f.options
            .map((opt) => `<option value="${esc(opt)}" ${val === opt ? 'selected' : ''}>${esc(opt)}</option>`)
            .join('');
          return `
            <div class="crud-field">
              <label for="crud-${f.name}">${esc(f.label)}</label>
              <select id="crud-${f.name}" name="${f.name}" class="select-input">${opts}</select>
            </div>`;
        }
        return `
          <div class="crud-field">
            <label for="crud-${f.name}">${esc(f.label)}</label>
            <input id="crud-${f.name}" name="${f.name}" type="text" class="text-input"
              value="${esc(val)}" placeholder="${esc(f.placeholder || '')}" ${f.required ? 'required' : ''} />
          </div>`;
      })
      .join('');

    const rowsHtml =
      state.items.length === 0
        ? `<tr><td colspan="${cfg.columns.length + 1}" class="empty-cell">No ${esc(cfg.label.toLowerCase())} configured yet.</td></tr>`
        : state.items
            .map((item) => {
              const cells = cfg.columns
                .map((col) => {
                  const raw = item[col.key];
                  if (col.isBoolean) {
                    return `<td><span class="${raw ? 'badge-enabled' : 'badge-disabled'}">${raw ? 'Enabled' : 'Disabled'}</span></td>`;
                  }
                  return `<td>${esc(raw)}</td>`;
                })
                .join('');
              return `
                <tr>
                  ${cells}
                  <td>
                    <div class="crud-actions">
                      <button type="button" class="btn btn-secondary btn-sm" data-crud-edit="${esc(item.id)}">Edit</button>
                      <button type="button" class="btn btn-danger btn-sm" data-crud-delete="${esc(item.id)}">Delete</button>
                    </div>
                  </td>
                </tr>`;
            })
            .join('');

    const statusHtml = state.statusMessage
      ? `<div class="status-banner ${state.statusError ? 'error' : ''}">${esc(state.statusMessage)}</div>`
      : '';

    mountEl.innerHTML = `
      <div class="crud-header-card">
        <div>
          <h2 class="panel-heading" style="margin:0 0 4px 0;">Entity Management</h2>
          <div class="brand-subtitle">Create, inspect, update, and delete monitored projects, rules, ignore patterns, and team owners.</div>
        </div>
        <div class="crud-tabs">${tabsHtml}</div>
      </div>
      ${statusHtml}
      <div class="crud-grid">
        <article class="card">
          <div class="card-header">
            <h3>${editingItem ? `Edit ${esc(cfg.singular)}` : `New ${esc(cfg.singular)}`}</h3>
          </div>
          <form id="crudEntityForm" class="crud-form">
            ${formFieldsHtml}
            <div class="crud-form-actions">
              <button type="submit" class="btn btn-primary">${editingItem ? 'Save Changes' : `Create ${esc(cfg.singular)}`}</button>
              ${editingItem ? '<button type="button" id="crudCancelEdit" class="btn btn-secondary">Cancel</button>' : ''}
            </div>
          </form>
        </article>
        <article class="card">
          <div class="card-header">
            <h3>${esc(cfg.label)} (${state.items.length})</h3>
          </div>
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  ${cfg.columns.map((c) => `<th>${esc(c.label)}</th>`).join('')}
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>${rowsHtml}</tbody>
            </table>
          </div>
        </article>
      </div>
    `;

    mountEl.querySelectorAll('[data-crud-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.activeTab = btn.getAttribute('data-crud-tab');
        state.editingId = null;
        state.statusMessage = '';
        void loadItems();
      });
    });

    const form = mountEl.querySelector('#crudEntityForm');
    if (form) {
      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const payload = {};
        for (const f of cfg.fields) {
          const el = form.elements.namedItem(f.name);
          if (!el) continue;
          payload[f.name] = f.type === 'checkbox' ? Boolean(el.checked) : String(el.value ?? '').trim();
        }
        try {
          await saveItem(payload);
        } catch (err) {
          state.statusMessage = err instanceof Error ? err.message : 'Save failed';
          state.statusError = true;
          render();
        }
      });
    }

    const cancelBtn = mountEl.querySelector('#crudCancelEdit');
    if (cancelBtn) {
      cancelBtn.addEventListener('click', () => {
        state.editingId = null;
        render();
      });
    }

    mountEl.querySelectorAll('[data-crud-edit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.editingId = btn.getAttribute('data-crud-edit');
        state.statusMessage = '';
        render();
      });
    });

    mountEl.querySelectorAll('[data-crud-delete]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-crud-delete');
        if (!id) return;
        try {
          await deleteItem(id);
        } catch (err) {
          state.statusMessage = err instanceof Error ? err.message : 'Delete failed';
          state.statusError = true;
          render();
        }
      });
    });
  }

  void loadItems();
}
