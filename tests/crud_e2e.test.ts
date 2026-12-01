import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { CrudEntityService } from '../src/query/crud_entities.ts';
import { SnapshotStorage } from '../src/storage.ts';
import { createObservatoryServer } from '../src/web/viewer_server.ts';

const REPO_ROOT = resolve(import.meta.dirname, '..');

describe('CRUD Entity Service & Observatory REST API E2E', () => {
  it('performs full Create, Read, Update, Delete on all 4 entity types via CrudEntityService', () => {
    const storage = new SnapshotStorage(':memory:');
    storage.runMigrationsDir(join(REPO_ROOT, 'migrations'));
    const service = new CrudEntityService(storage.db);

    const project = service.createProject({
      name: 'alpha-service',
      repo_path: '/repos/alpha',
      default_branch: 'main',
      owner_team: 'core-team',
    });
    assert.equal(project.name, 'alpha-service');
    assert.equal(project.scan_enabled, true);
    assert.equal(service.listProjects().length, 1);

    const updatedProject = service.updateProject(project.id, { scan_enabled: false, notes: 'Paused' });
    assert.equal(updatedProject?.scan_enabled, false);
    assert.equal(updatedProject?.notes, 'Paused');
    assert.equal(service.deleteProject(project.id), true);
    assert.equal(service.getProject(project.id), null);

    const rule = service.createRule({
      rule_id: 'CG-TEST-01',
      name: 'No cycles in domain',
      category: 'architecture',
      severity: 'ERROR',
    });
    assert.equal(rule.rule_id, 'CG-TEST-01');
    const updatedRule = service.updateRule(rule.id, { severity: 'WARN', enabled: false });
    assert.equal(updatedRule?.severity, 'WARN');
    assert.equal(updatedRule?.enabled, false);
    assert.equal(service.deleteRule(rule.id), true);

    const ignore = service.createIgnore({ pattern: '**/dist/**', scope: 'global', reason: 'Build output' });
    assert.equal(ignore.pattern, '**/dist/**');
    const updatedIgnore = service.updateIgnore(ignore.id, { scope: 'project', enabled: false });
    assert.equal(updatedIgnore?.scope, 'project');
    assert.equal(updatedIgnore?.enabled, false);
    assert.equal(service.deleteIgnore(ignore.id), true);

    const owner = service.createOwner({
      team_name: 'platform',
      lead_email: 'lead@example.com',
      layer_scope: 'core',
      slack_channel: '#platform',
    });
    assert.equal(owner.team_name, 'platform');
    const updatedOwner = service.updateOwner(owner.id, { slack_channel: '#platform-alerts' });
    assert.equal(updatedOwner?.slack_channel, '#platform-alerts');
    assert.equal(service.deleteOwner(owner.id), true);

    storage.close();
  });

  it('supports GET/POST/PUT/DELETE over HTTP for /api/crud/{projects,rules,ignores,owners} and serves crud_views.js', async () => {
    const server = createObservatoryServer({
      port: 0,
      dbPath: ':memory:',
      seedIfEmpty: false,
      repoRoot: REPO_ROOT,
    });
    const info = await server.start();

    try {
      // Projects CRUD
      const projCreate = await fetch(`${info.url}/api/crud/projects`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'web-app', repo_path: '/repos/web-app' }),
      });
      assert.equal(projCreate.status, 201);
      const { project } = (await projCreate.json()) as { project: { id: string; name: string } };
      assert.equal(project.name, 'web-app');

      const projList = await fetch(`${info.url}/api/crud/projects`);
      assert.equal(projList.status, 200);
      const { projects } = (await projList.json()) as { projects: Array<{ id: string }> };
      assert.equal(projects.length, 1);

      const projUpdate = await fetch(`${info.url}/api/crud/projects/${project.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ default_branch: 'develop' }),
      });
      assert.equal(projUpdate.status, 200);

      const projDelete = await fetch(`${info.url}/api/crud/projects/${project.id}`, { method: 'DELETE' });
      assert.equal(projDelete.status, 200);

      // Rules CRUD + 400 validation
      const badRule = await fetch(`${info.url}/api/crud/rules`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rule_id: '' }),
      });
      assert.equal(badRule.status, 400);

      const ruleCreate = await fetch(`${info.url}/api/crud/rules`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rule_id: 'CG-HTTP-1', name: 'Max 5 params' }),
      });
      assert.equal(ruleCreate.status, 201);
      const { rule } = (await ruleCreate.json()) as { rule: { id: string } };
      assert.equal((await fetch(`${info.url}/api/crud/rules/${rule.id}`, { method: 'DELETE' })).status, 200);

      // Ignores CRUD
      const ignoreCreate = await fetch(`${info.url}/api/crud/ignores`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pattern: '**/*.generated.ts' }),
      });
      assert.equal(ignoreCreate.status, 201);
      const { ignore } = (await ignoreCreate.json()) as { ignore: { id: string } };
      assert.equal((await fetch(`${info.url}/api/crud/ignores/${ignore.id}`, { method: 'DELETE' })).status, 200);

      // Owners CRUD + 404
      const ownerCreate = await fetch(`${info.url}/api/crud/owners`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ team_name: 'secops', lead_email: 'sec@example.com' }),
      });
      assert.equal(ownerCreate.status, 201);
      const { owner } = (await ownerCreate.json()) as { owner: { id: string } };
      assert.equal((await fetch(`${info.url}/api/crud/owners/${owner.id}`, { method: 'DELETE' })).status, 200);
      assert.equal((await fetch(`${info.url}/api/crud/owners/non-existent`)).status, 404);

      // Static asset check
      const crudJsRes = await fetch(`${info.url}/crud_views.js`);
      assert.equal(crudJsRes.status, 200);
    } finally {
      await server.stop();
    }
  });
});
