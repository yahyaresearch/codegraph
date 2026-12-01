import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  CrudEntityService,
  type IgnoreScope,
  type RuleCategory,
  type RuleSeverity,
} from '../query/crud_entities.ts';

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload, null, 2);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body, 'utf-8'),
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readJsonBody(req: IncomingMessage, maxBytes = 256 * 1024): Promise<Record<string, unknown>> {
  return new Promise((resolveBody, rejectBody) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        rejectBody(new Error('Request body exceeds 256KB limit'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) {
        resolveBody({});
        return;
      }
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf-8')) as unknown;
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          rejectBody(new Error('Request body must be a JSON object'));
          return;
        }
        resolveBody(parsed as Record<string, unknown>);
      } catch {
        rejectBody(new Error('Invalid JSON request body'));
      }
    });
    req.on('error', rejectBody);
  });
}

function isUniqueConstraintError(err: unknown): boolean {
  return err instanceof Error && err.message.toLowerCase().includes('unique');
}

export async function handleCrudRoutes(
  method: string,
  pathname: string,
  req: IncomingMessage,
  res: ServerResponse,
  service: CrudEntityService,
): Promise<boolean> {
  if (!pathname.startsWith('/api/crud/')) return false;

  const match = /^\/api\/crud\/(projects|rules|ignores|owners)(?:\/([^/]+))?$/.exec(pathname);
  if (!match) {
    sendJson(res, 404, { error: `Unknown CRUD resource: ${pathname}` });
    return true;
  }

  const resource = match[1];
  const id = match[2] ? decodeURIComponent(match[2]) : null;

  try {
    if (resource === 'projects') {
      if (method === 'GET' && !id) {
        sendJson(res, 200, { projects: service.listProjects() });
        return true;
      }
      if (method === 'GET' && id) {
        const item = service.getProject(id);
        if (!item) {
          sendJson(res, 404, { error: `Project '${id}' not found` });
          return true;
        }
        sendJson(res, 200, { project: item });
        return true;
      }
      if (method === 'POST' && !id) {
        const body = await readJsonBody(req);
        if (typeof body.name !== 'string' || !body.name.trim() || typeof body.repo_path !== 'string' || !body.repo_path.trim()) {
          sendJson(res, 400, { error: '`name` and `repo_path` are required' });
          return true;
        }
        const created = service.createProject({
          name: body.name,
          repo_path: body.repo_path,
          default_branch: typeof body.default_branch === 'string' ? body.default_branch : undefined,
          owner_team: typeof body.owner_team === 'string' ? body.owner_team : undefined,
          scan_enabled: typeof body.scan_enabled === 'boolean' ? body.scan_enabled : undefined,
          notes: typeof body.notes === 'string' ? body.notes : undefined,
        });
        sendJson(res, 201, { project: created });
        return true;
      }
      if (method === 'PUT' && id) {
        const body = await readJsonBody(req);
        const updated = service.updateProject(id, {
          name: typeof body.name === 'string' ? body.name : undefined,
          repo_path: typeof body.repo_path === 'string' ? body.repo_path : undefined,
          default_branch: typeof body.default_branch === 'string' ? body.default_branch : undefined,
          owner_team: typeof body.owner_team === 'string' ? body.owner_team : undefined,
          scan_enabled: typeof body.scan_enabled === 'boolean' ? body.scan_enabled : undefined,
          notes: typeof body.notes === 'string' ? body.notes : undefined,
        });
        if (!updated) {
          sendJson(res, 404, { error: `Project '${id}' not found` });
          return true;
        }
        sendJson(res, 200, { project: updated });
        return true;
      }
      if (method === 'DELETE' && id) {
        const deleted = service.deleteProject(id);
        if (!deleted) {
          sendJson(res, 404, { error: `Project '${id}' not found` });
          return true;
        }
        sendJson(res, 200, { deleted: true, id });
        return true;
      }
    }

    if (resource === 'rules') {
      if (method === 'GET' && !id) {
        sendJson(res, 200, { rules: service.listRules() });
        return true;
      }
      if (method === 'GET' && id) {
        const item = service.getRule(id);
        if (!item) {
          sendJson(res, 404, { error: `Rule '${id}' not found` });
          return true;
        }
        sendJson(res, 200, { rule: item });
        return true;
      }
      if (method === 'POST' && !id) {
        const body = await readJsonBody(req);
        if (typeof body.rule_id !== 'string' || !body.rule_id.trim() || typeof body.name !== 'string' || !body.name.trim()) {
          sendJson(res, 400, { error: '`rule_id` and `name` are required' });
          return true;
        }
        const created = service.createRule({
          rule_id: body.rule_id,
          name: body.name,
          category: typeof body.category === 'string' ? (body.category as RuleCategory) : undefined,
          severity: typeof body.severity === 'string' ? (body.severity as RuleSeverity) : undefined,
          enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
          config_json: typeof body.config_json === 'string' ? body.config_json : undefined,
          description: typeof body.description === 'string' ? body.description : undefined,
        });
        sendJson(res, 201, { rule: created });
        return true;
      }
      if (method === 'PUT' && id) {
        const body = await readJsonBody(req);
        const updated = service.updateRule(id, {
          rule_id: typeof body.rule_id === 'string' ? body.rule_id : undefined,
          name: typeof body.name === 'string' ? body.name : undefined,
          category: typeof body.category === 'string' ? (body.category as RuleCategory) : undefined,
          severity: typeof body.severity === 'string' ? (body.severity as RuleSeverity) : undefined,
          enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
          config_json: typeof body.config_json === 'string' ? body.config_json : undefined,
          description: typeof body.description === 'string' ? body.description : undefined,
        });
        if (!updated) {
          sendJson(res, 404, { error: `Rule '${id}' not found` });
          return true;
        }
        sendJson(res, 200, { rule: updated });
        return true;
      }
      if (method === 'DELETE' && id) {
        const deleted = service.deleteRule(id);
        if (!deleted) {
          sendJson(res, 404, { error: `Rule '${id}' not found` });
          return true;
        }
        sendJson(res, 200, { deleted: true, id });
        return true;
      }
    }

    if (resource === 'ignores') {
      if (method === 'GET' && !id) {
        sendJson(res, 200, { ignores: service.listIgnores() });
        return true;
      }
      if (method === 'GET' && id) {
        const item = service.getIgnore(id);
        if (!item) {
          sendJson(res, 404, { error: `Ignore pattern '${id}' not found` });
          return true;
        }
        sendJson(res, 200, { ignore: item });
        return true;
      }
      if (method === 'POST' && !id) {
        const body = await readJsonBody(req);
        if (typeof body.pattern !== 'string' || !body.pattern.trim()) {
          sendJson(res, 400, { error: '`pattern` is required' });
          return true;
        }
        const created = service.createIgnore({
          pattern: body.pattern,
          scope: typeof body.scope === 'string' ? (body.scope as IgnoreScope) : undefined,
          reason: typeof body.reason === 'string' ? body.reason : undefined,
          enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
        });
        sendJson(res, 201, { ignore: created });
        return true;
      }
      if (method === 'PUT' && id) {
        const body = await readJsonBody(req);
        const updated = service.updateIgnore(id, {
          pattern: typeof body.pattern === 'string' ? body.pattern : undefined,
          scope: typeof body.scope === 'string' ? (body.scope as IgnoreScope) : undefined,
          reason: typeof body.reason === 'string' ? body.reason : undefined,
          enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
        });
        if (!updated) {
          sendJson(res, 404, { error: `Ignore pattern '${id}' not found` });
          return true;
        }
        sendJson(res, 200, { ignore: updated });
        return true;
      }
      if (method === 'DELETE' && id) {
        const deleted = service.deleteIgnore(id);
        if (!deleted) {
          sendJson(res, 404, { error: `Ignore pattern '${id}' not found` });
          return true;
        }
        sendJson(res, 200, { deleted: true, id });
        return true;
      }
    }

    if (resource === 'owners') {
      if (method === 'GET' && !id) {
        sendJson(res, 200, { owners: service.listOwners() });
        return true;
      }
      if (method === 'GET' && id) {
        const item = service.getOwner(id);
        if (!item) {
          sendJson(res, 404, { error: `Team owner '${id}' not found` });
          return true;
        }
        sendJson(res, 200, { owner: item });
        return true;
      }
      if (method === 'POST' && !id) {
        const body = await readJsonBody(req);
        if (typeof body.team_name !== 'string' || !body.team_name.trim() || typeof body.lead_email !== 'string' || !body.lead_email.trim()) {
          sendJson(res, 400, { error: '`team_name` and `lead_email` are required' });
          return true;
        }
        const created = service.createOwner({
          team_name: body.team_name,
          lead_email: body.lead_email,
          layer_scope: typeof body.layer_scope === 'string' ? body.layer_scope : undefined,
          slack_channel: typeof body.slack_channel === 'string' ? body.slack_channel : undefined,
        });
        sendJson(res, 201, { owner: created });
        return true;
      }
      if (method === 'PUT' && id) {
        const body = await readJsonBody(req);
        const updated = service.updateOwner(id, {
          team_name: typeof body.team_name === 'string' ? body.team_name : undefined,
          lead_email: typeof body.lead_email === 'string' ? body.lead_email : undefined,
          layer_scope: typeof body.layer_scope === 'string' ? body.layer_scope : undefined,
          slack_channel: typeof body.slack_channel === 'string' ? body.slack_channel : undefined,
        });
        if (!updated) {
          sendJson(res, 404, { error: `Team owner '${id}' not found` });
          return true;
        }
        sendJson(res, 200, { owner: updated });
        return true;
      }
      if (method === 'DELETE' && id) {
        const deleted = service.deleteOwner(id);
        if (!deleted) {
          sendJson(res, 404, { error: `Team owner '${id}' not found` });
          return true;
        }
        sendJson(res, 200, { deleted: true, id });
        return true;
      }
    }

    sendJson(res, 405, { error: `Method ${method} not allowed for ${pathname}` });
    return true;
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      sendJson(res, 409, { error: 'Duplicate record violates unique constraint' });
      return true;
    }
    const message = err instanceof Error ? err.message : 'Internal server error';
    sendJson(res, message.includes('JSON') || message.includes('limit') ? 400 : 500, { error: message });
    return true;
  }
}
