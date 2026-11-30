import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

export type RuleCategory =
  | 'architecture'
  | 'complexity'
  | 'maintainability'
  | 'documentation'
  | 'security'
  | 'custom';

export type RuleSeverity = 'INFO' | 'WARN' | 'ERROR';
export type IgnoreScope = 'global' | 'project' | 'rule';

export interface MonitoredProject {
  id: string;
  name: string;
  repo_path: string;
  default_branch: string;
  owner_team: string;
  scan_enabled: boolean;
  notes: string;
  created_at: string;
  updated_at: string;
}

export interface CreateProjectInput {
  name: string;
  repo_path: string;
  default_branch?: string;
  owner_team?: string;
  scan_enabled?: boolean;
  notes?: string;
}

export interface UpdateProjectInput {
  name?: string;
  repo_path?: string;
  default_branch?: string;
  owner_team?: string;
  scan_enabled?: boolean;
  notes?: string;
}

export interface CustomRule {
  id: string;
  rule_id: string;
  name: string;
  category: RuleCategory;
  severity: RuleSeverity;
  enabled: boolean;
  config_json: string;
  description: string;
  created_at: string;
  updated_at: string;
}

export interface CreateRuleInput {
  rule_id: string;
  name: string;
  category?: RuleCategory;
  severity?: RuleSeverity;
  enabled?: boolean;
  config_json?: string;
  description?: string;
}

export interface UpdateRuleInput {
  rule_id?: string;
  name?: string;
  category?: RuleCategory;
  severity?: RuleSeverity;
  enabled?: boolean;
  config_json?: string;
  description?: string;
}

export interface IgnorePattern {
  id: string;
  pattern: string;
  scope: IgnoreScope;
  reason: string;
  enabled: boolean;
  created_at: string;
  updated_at: string;
}

export interface CreateIgnoreInput {
  pattern: string;
  scope?: IgnoreScope;
  reason?: string;
  enabled?: boolean;
}

export interface UpdateIgnoreInput {
  pattern?: string;
  scope?: IgnoreScope;
  reason?: string;
  enabled?: boolean;
}

export interface TeamOwner {
  id: string;
  team_name: string;
  lead_email: string;
  layer_scope: string;
  slack_channel: string;
  created_at: string;
  updated_at: string;
}

export interface CreateOwnerInput {
  team_name: string;
  lead_email: string;
  layer_scope?: string;
  slack_channel?: string;
}

export interface UpdateOwnerInput {
  team_name?: string;
  lead_email?: string;
  layer_scope?: string;
  slack_channel?: string;
}

function nowIso(): string {
  return new Date().toISOString();
}

function mapProject(row: Record<string, unknown>): MonitoredProject {
  return {
    id: String(row.id),
    name: String(row.name),
    repo_path: String(row.repo_path),
    default_branch: String(row.default_branch),
    owner_team: String(row.owner_team),
    scan_enabled: Number(row.scan_enabled) === 1,
    notes: String(row.notes ?? ''),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

function mapRule(row: Record<string, unknown>): CustomRule {
  return {
    id: String(row.id),
    rule_id: String(row.rule_id),
    name: String(row.name),
    category: String(row.category) as RuleCategory,
    severity: String(row.severity) as RuleSeverity,
    enabled: Number(row.enabled) === 1,
    config_json: String(row.config_json ?? '{}'),
    description: String(row.description ?? ''),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

function mapIgnore(row: Record<string, unknown>): IgnorePattern {
  return {
    id: String(row.id),
    pattern: String(row.pattern),
    scope: String(row.scope) as IgnoreScope,
    reason: String(row.reason ?? ''),
    enabled: Number(row.enabled) === 1,
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

function mapOwner(row: Record<string, unknown>): TeamOwner {
  return {
    id: String(row.id),
    team_name: String(row.team_name),
    lead_email: String(row.lead_email),
    layer_scope: String(row.layer_scope ?? 'all'),
    slack_channel: String(row.slack_channel ?? ''),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

export class CrudEntityService {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  // --- Monitored Projects ---

  listProjects(): MonitoredProject[] {
    const rows = this.db
      .prepare('SELECT * FROM monitored_projects ORDER BY name ASC')
      .all() as Array<Record<string, unknown>>;
    return rows.map(mapProject);
  }

  getProject(id: string): MonitoredProject | null {
    const row = this.db
      .prepare('SELECT * FROM monitored_projects WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    return row ? mapProject(row) : null;
  }

  createProject(input: CreateProjectInput): MonitoredProject {
    const id = randomUUID();
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO monitored_projects
         (id, name, repo_path, default_branch, owner_team, scan_enabled, notes, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.name.trim(),
        input.repo_path.trim(),
        (input.default_branch ?? 'main').trim(),
        (input.owner_team ?? 'platform').trim(),
        input.scan_enabled === false ? 0 : 1,
        (input.notes ?? '').trim(),
        ts,
        ts,
      );
    return this.getProject(id)!;
  }

  updateProject(id: string, input: UpdateProjectInput): MonitoredProject | null {
    const existing = this.getProject(id);
    if (!existing) return null;
    const ts = nowIso();
    this.db
      .prepare(
        `UPDATE monitored_projects
         SET name = ?, repo_path = ?, default_branch = ?, owner_team = ?,
             scan_enabled = ?, notes = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        input.name !== undefined ? input.name.trim() : existing.name,
        input.repo_path !== undefined ? input.repo_path.trim() : existing.repo_path,
        input.default_branch !== undefined ? input.default_branch.trim() : existing.default_branch,
        input.owner_team !== undefined ? input.owner_team.trim() : existing.owner_team,
        input.scan_enabled !== undefined ? (input.scan_enabled ? 1 : 0) : existing.scan_enabled ? 1 : 0,
        input.notes !== undefined ? input.notes.trim() : existing.notes,
        ts,
        id,
      );
    return this.getProject(id);
  }

  deleteProject(id: string): boolean {
    const result = this.db.prepare('DELETE FROM monitored_projects WHERE id = ?').run(id);
    return Number(result.changes) > 0;
  }

  // --- Custom Rules ---

  listRules(): CustomRule[] {
    const rows = this.db
      .prepare('SELECT * FROM custom_rules ORDER BY rule_id ASC')
      .all() as Array<Record<string, unknown>>;
    return rows.map(mapRule);
  }

  getRule(id: string): CustomRule | null {
    const row = this.db
      .prepare('SELECT * FROM custom_rules WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    return row ? mapRule(row) : null;
  }

  createRule(input: CreateRuleInput): CustomRule {
    const id = randomUUID();
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO custom_rules
         (id, rule_id, name, category, severity, enabled, config_json, description, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.rule_id.trim(),
        input.name.trim(),
        input.category ?? 'custom',
        input.severity ?? 'WARN',
        input.enabled === false ? 0 : 1,
        input.config_json ?? '{}',
        (input.description ?? '').trim(),
        ts,
        ts,
      );
    return this.getRule(id)!;
  }

  updateRule(id: string, input: UpdateRuleInput): CustomRule | null {
    const existing = this.getRule(id);
    if (!existing) return null;
    const ts = nowIso();
    this.db
      .prepare(
        `UPDATE custom_rules
         SET rule_id = ?, name = ?, category = ?, severity = ?,
             enabled = ?, config_json = ?, description = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        input.rule_id !== undefined ? input.rule_id.trim() : existing.rule_id,
        input.name !== undefined ? input.name.trim() : existing.name,
        input.category ?? existing.category,
        input.severity ?? existing.severity,
        input.enabled !== undefined ? (input.enabled ? 1 : 0) : existing.enabled ? 1 : 0,
        input.config_json ?? existing.config_json,
        input.description !== undefined ? input.description.trim() : existing.description,
        ts,
        id,
      );
    return this.getRule(id);
  }

  deleteRule(id: string): boolean {
    const result = this.db.prepare('DELETE FROM custom_rules WHERE id = ?').run(id);
    return Number(result.changes) > 0;
  }

  // --- Ignore Patterns ---

  listIgnores(): IgnorePattern[] {
    const rows = this.db
      .prepare('SELECT * FROM ignore_patterns ORDER BY pattern ASC')
      .all() as Array<Record<string, unknown>>;
    return rows.map(mapIgnore);
  }

  getIgnore(id: string): IgnorePattern | null {
    const row = this.db
      .prepare('SELECT * FROM ignore_patterns WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    return row ? mapIgnore(row) : null;
  }

  createIgnore(input: CreateIgnoreInput): IgnorePattern {
    const id = randomUUID();
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO ignore_patterns
         (id, pattern, scope, reason, enabled, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.pattern.trim(),
        input.scope ?? 'global',
        (input.reason ?? '').trim(),
        input.enabled === false ? 0 : 1,
        ts,
        ts,
      );
    return this.getIgnore(id)!;
  }

  updateIgnore(id: string, input: UpdateIgnoreInput): IgnorePattern | null {
    const existing = this.getIgnore(id);
    if (!existing) return null;
    const ts = nowIso();
    this.db
      .prepare(
        `UPDATE ignore_patterns
         SET pattern = ?, scope = ?, reason = ?, enabled = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        input.pattern !== undefined ? input.pattern.trim() : existing.pattern,
        input.scope ?? existing.scope,
        input.reason !== undefined ? input.reason.trim() : existing.reason,
        input.enabled !== undefined ? (input.enabled ? 1 : 0) : existing.enabled ? 1 : 0,
        ts,
        id,
      );
    return this.getIgnore(id);
  }

  deleteIgnore(id: string): boolean {
    const result = this.db.prepare('DELETE FROM ignore_patterns WHERE id = ?').run(id);
    return Number(result.changes) > 0;
  }

  // --- Team Owners ---

  listOwners(): TeamOwner[] {
    const rows = this.db
      .prepare('SELECT * FROM team_owners ORDER BY team_name ASC')
      .all() as Array<Record<string, unknown>>;
    return rows.map(mapOwner);
  }

  getOwner(id: string): TeamOwner | null {
    const row = this.db
      .prepare('SELECT * FROM team_owners WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    return row ? mapOwner(row) : null;
  }

  createOwner(input: CreateOwnerInput): TeamOwner {
    const id = randomUUID();
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO team_owners
         (id, team_name, lead_email, layer_scope, slack_channel, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.team_name.trim(),
        input.lead_email.trim(),
        (input.layer_scope ?? 'all').trim(),
        (input.slack_channel ?? '').trim(),
        ts,
        ts,
      );
    return this.getOwner(id)!;
  }

  updateOwner(id: string, input: UpdateOwnerInput): TeamOwner | null {
    const existing = this.getOwner(id);
    if (!existing) return null;
    const ts = nowIso();
    this.db
      .prepare(
        `UPDATE team_owners
         SET team_name = ?, lead_email = ?, layer_scope = ?, slack_channel = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        input.team_name !== undefined ? input.team_name.trim() : existing.team_name,
        input.lead_email !== undefined ? input.lead_email.trim() : existing.lead_email,
        input.layer_scope !== undefined ? input.layer_scope.trim() : existing.layer_scope,
        input.slack_channel !== undefined ? input.slack_channel.trim() : existing.slack_channel,
        ts,
        id,
      );
    return this.getOwner(id);
  }

  deleteOwner(id: string): boolean {
    const result = this.db.prepare('DELETE FROM team_owners WHERE id = ?').run(id);
    return Number(result.changes) > 0;
  }
}
