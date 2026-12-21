// Multi-Repo Portfolio Health & Alert Webhooks UI Controller
(function initPortfolioViews(global) {
  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function renderPortfolioCard(summary) {
    const p = summary.portfolio;
    const statusLabel = summary.meetsTarget ? 'On Target' : 'Below Target';
    const statusClass = summary.meetsTarget ? 'badge-ok' : 'badge-warn';

    const membersHtml = (summary.members || [])
      .map(
        (m) => `
          <div class="portfolio-member-row">
            <span class="member-name">${escapeHtml(m.repoName)}</span>
            <span class="member-role">${escapeHtml(m.role)} (w=${m.weight})</span>
            <span class="member-grade">Grade ${escapeHtml(m.grade)} (${m.score}/100)</span>
            <button class="btn-remove-member" data-portfolio-id="${escapeHtml(p.id)}" data-repo-id="${escapeHtml(m.repoId)}">Remove</button>
          </div>
        `,
      )
      .join('');

    return `
      <article class="portfolio-card" data-portfolio-id="${escapeHtml(p.id)}">
        <header class="portfolio-card-header">
          <div>
            <h3>${escapeHtml(p.name)}</h3>
            <p class="portfolio-meta">Team: ${escapeHtml(p.ownerTeam)} · Target: Grade ${escapeHtml(p.targetGrade)}</p>
          </div>
          <div class="portfolio-score-box">
            <span class="portfolio-grade">Grade ${escapeHtml(summary.grade)} (${summary.weightedScore}/100)</span>
            <span class="${statusClass}">${statusLabel}</span>
          </div>
        </header>
        <p class="portfolio-desc">${escapeHtml(p.description || 'No description provided.')}</p>
        <div class="portfolio-stats">
          <span>Repos: ${summary.memberCount}</span>
          <span>Graded: ${summary.gradedMemberCount}</span>
          <span>At Risk: ${summary.atRiskCount}</span>
        </div>
        <div class="portfolio-members-list">
          ${membersHtml || '<p class="muted">No repositories assigned yet.</p>'}
        </div>
        <footer class="portfolio-card-actions">
          <button class="btn-delete-portfolio" data-portfolio-id="${escapeHtml(p.id)}">Delete Portfolio</button>
        </footer>
      </article>
    `;
  }

  function renderWebhookRow(webhook) {
    return `
      <div class="webhook-row" data-webhook-id="${escapeHtml(webhook.id)}">
        <div>
          <strong>${escapeHtml(webhook.name)}</strong>
          <span class="webhook-provider">[${escapeHtml(webhook.provider)}]</span>
          <div class="webhook-url">${escapeHtml(webhook.targetUrl)}</div>
          <div class="webhook-meta">Threshold: Grade ${escapeHtml(webhook.minGradeThreshold)} · ${webhook.enabled ? 'Enabled' : 'Paused'}</div>
        </div>
        <div class="webhook-actions">
          <button class="btn-test-webhook" data-webhook-id="${escapeHtml(webhook.id)}">Send Test</button>
          <button class="btn-delete-webhook" data-webhook-id="${escapeHtml(webhook.id)}">Delete</button>
        </div>
      </div>
    `;
  }

  function renderPortfolioViews(root, state, handlers) {
    if (!root) return;
    const summaries = state.portfolioSummaries || [];
    const webhooks = state.webhooks || [];

    root.innerHTML = `
      <div class="portfolio-section">
        <div class="section-header">
          <h2>Multi-Repo Portfolio Health</h2>
          <form id="create-portfolio-form" class="inline-form">
            <input type="text" id="portfolio-name-input" placeholder="Portfolio name (e.g. Core Platform)" required />
            <input type="text" id="portfolio-team-input" placeholder="Team (e.g. platform)" />
            <select id="portfolio-target-select">
              <option value="A">Target A</option>
              <option value="B" selected>Target B</option>
              <option value="C">Target C</option>
            </select>
            <button type="submit">Create Portfolio</button>
          </form>
        </div>
        <div class="portfolio-grid">
          ${summaries.map(renderPortfolioCard).join('') || '<p class="muted">No portfolios created yet.</p>'}
        </div>
      </div>

      <div class="webhooks-section">
        <div class="section-header">
          <h2>Alert Webhooks</h2>
          <form id="create-webhook-form" class="inline-form">
            <input type="text" id="webhook-name-input" placeholder="Alert name" required />
            <input type="url" id="webhook-url-input" placeholder="https://hooks.slack.com/..." required />
            <select id="webhook-provider-select">
              <option value="slack">Slack</option>
              <option value="discord">Discord</option>
              <option value="teams">Teams</option>
              <option value="generic" selected>Generic</option>
            </select>
            <button type="submit">Add Webhook</button>
          </form>
        </div>
        <div class="webhooks-list">
          ${webhooks.map(renderWebhookRow).join('') || '<p class="muted">No alert webhooks configured.</p>'}
        </div>
      </div>
    `;

    const createPortfolioForm = root.querySelector('#create-portfolio-form');
    if (createPortfolioForm && handlers.onCreatePortfolio) {
      createPortfolioForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const name = root.querySelector('#portfolio-name-input')?.value || '';
        const ownerTeam = root.querySelector('#portfolio-team-input')?.value || 'engineering';
        const targetGrade = root.querySelector('#portfolio-target-select')?.value || 'B';
        handlers.onCreatePortfolio({ name, ownerTeam, targetGrade });
      });
    }

    const createWebhookForm = root.querySelector('#create-webhook-form');
    if (createWebhookForm && handlers.onCreateWebhook) {
      createWebhookForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const name = root.querySelector('#webhook-name-input')?.value || '';
        const targetUrl = root.querySelector('#webhook-url-input')?.value || '';
        const provider = root.querySelector('#webhook-provider-select')?.value || 'generic';
        handlers.onCreateWebhook({ name, targetUrl, provider });
      });
    }

    root.querySelectorAll('.btn-delete-portfolio').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-portfolio-id');
        if (id && handlers.onDeletePortfolio) handlers.onDeletePortfolio(id);
      });
    });

    root.querySelectorAll('.btn-remove-member').forEach((btn) => {
      btn.addEventListener('click', () => {
        const portfolioId = btn.getAttribute('data-portfolio-id');
        const repoId = btn.getAttribute('data-repo-id');
        if (portfolioId && repoId && handlers.onRemoveMember) {
          handlers.onRemoveMember(portfolioId, repoId);
        }
      });
    });

    root.querySelectorAll('.btn-test-webhook').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-webhook-id');
        if (id && handlers.onTestWebhook) handlers.onTestWebhook(id);
      });
    });

    root.querySelectorAll('.btn-delete-webhook').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-webhook-id');
        if (id && handlers.onDeleteWebhook) handlers.onDeleteWebhook(id);
      });
    });
  }

  global.CodeGraphPortfolioViews = {
    renderPortfolioViews,
  };
})(window);
