import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

export type GradeLetter = 'A' | 'B' | 'C' | 'D' | 'F';
export type PortfolioMemberRole = 'core' | 'service' | 'library' | 'frontend' | 'cli' | 'infra';
export type WebhookProvider = 'slack' | 'discord' | 'teams' | 'generic';

export interface RepoPortfolioRecord {
  id: string;
  name: string;
  description: string;
  ownerTeam: string;
  targetGrade: GradeLetter;
  createdAt: string;
  updatedAt: string;
}

export interface PortfolioMemberRecord {
  id: string;
  portfolioId: string;
  repoId: string;
  weight: number;
  role: PortfolioMemberRole;
  addedAt: string;
}

export interface PortfolioMemberHealth {
  memberId: string;
  repoId: string;
  repoName: string;
  role: PortfolioMemberRole;
  weight: number;
  grade: GradeLetter | 'N/A';
  score: number;
  status: string;
  lastRunId: string | null;
}

export interface PortfolioHealthSummary {
  portfolio: RepoPortfolioRecord;
  weightedScore: number;
  grade: GradeLetter;
  meetsTarget: boolean;
  memberCount: number;
  gradedMemberCount: number;
  atRiskCount: number;
  members: PortfolioMemberHealth[];
  generatedAt: string;
}

export interface AlertWebhookRecord {
  id: string;
  name: string;
  targetUrl: string;
  provider: WebhookProvider;
  portfolioId: string | null;
  repoId: string | null;
  minGradeThreshold: GradeLetter;
  notifyOnCycle: boolean;
  notifyOnGradeDrop: boolean;
  enabled: boolean;
  secretToken: string;
  lastTriggeredAt: string | null;
  lastStatusCode: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreatePortfolioInput {
  name: string;
  description?: string;
  ownerTeam?: string;
  targetGrade?: GradeLetter;
}

export interface UpdatePortfolioInput {
  name?: string;
  description?: string;
  ownerTeam?: string;
  targetGrade?: GradeLetter;
}

export interface AddPortfolioMemberInput {
  portfolioId: string;
  repoId: string;
  weight?: number;
  role?: PortfolioMemberRole;
}

export interface CreateWebhookInput {
  name: string;
  targetUrl: string;
  provider?: WebhookProvider;
  portfolioId?: string | null;
  repoId?: string | null;
  minGradeThreshold?: GradeLetter;
  notifyOnCycle?: boolean;
  notifyOnGradeDrop?: boolean;
  enabled?: boolean;
  secretToken?: string;
}

export interface UpdateWebhookInput {
  name?: string;
  targetUrl?: string;
  provider?: WebhookProvider;
  portfolioId?: string | null;
  repoId?: string | null;
  minGradeThreshold?: GradeLetter;
  notifyOnCycle?: boolean;
  notifyOnGradeDrop?: boolean;
  enabled?: boolean;
  secretToken?: string;
}

export interface WebhookAlertEvent {
  eventType: 'grade_drop' | 'cycle_detected' | 'threshold_breach' | 'manual_test';
  repoName: string;
  portfolioName?: string;
  grade: GradeLetter | 'N/A';
  score: number;
  cycleCount: number;
  summary: string;
  timestamp: string;
}

const GRADE_RANK: Record<GradeLetter, number> = {
  A: 5,
  B: 4,
  C: 3,
  D: 2,
  F: 1,
};

export function scoreToGrade(score: number): GradeLetter {
  if (score >= 90) return 'A';
  if (score >= 80) return 'B';
  if (score >= 70) return 'C';
  if (score >= 60) return 'D';
  return 'F';
}

export function isGradeBelowThreshold(grade: GradeLetter | 'N/A', threshold: GradeLetter): boolean {
  if (grade === 'N/A') return false;
  return GRADE_RANK[grade] < GRADE_RANK[threshold];
}

export class PortfolioManagerService {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
    this.ensureSchema();
  }

  private ensureSchema(): void {
    this.db.exec(`
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS repo_portfolios (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        owner_team TEXT NOT NULL DEFAULT 'engineering',
        target_grade TEXT NOT NULL DEFAULT 'B' CHECK (target_grade IN ('A', 'B', 'C', 'D', 'F')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS portfolio_members (
        id TEXT PRIMARY KEY,
        portfolio_id TEXT NOT NULL REFERENCES repo_portfolios(id) ON DELETE CASCADE,
        repo_id TEXT NOT NULL REFERENCES connected_repos(id) ON DELETE CASCADE,
        weight REAL NOT NULL DEFAULT 1.0 CHECK (weight > 0.0 AND weight <= 10.0),
        role TEXT NOT NULL DEFAULT 'service' CHECK (role IN ('core', 'service', 'library', 'frontend', 'cli', 'infra')),
        added_at TEXT NOT NULL,
        UNIQUE (portfolio_id, repo_id)
      );
      CREATE TABLE IF NOT EXISTS alert_webhooks (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        target_url TEXT NOT NULL,
        provider TEXT NOT NULL DEFAULT 'generic' CHECK (provider IN ('slack', 'discord', 'teams', 'generic')),
        portfolio_id TEXT REFERENCES repo_portfolios(id) ON DELETE SET NULL,
        repo_id TEXT REFERENCES connected_repos(id) ON DELETE SET NULL,
        min_grade_threshold TEXT NOT NULL DEFAULT 'C' CHECK (min_grade_threshold IN ('A', 'B', 'C', 'D', 'F')),
        notify_on_cycle INTEGER NOT NULL DEFAULT 1 CHECK (notify_on_cycle IN (0, 1)),
        notify_on_grade_drop INTEGER NOT NULL DEFAULT 1 CHECK (notify_on_grade_drop IN (0, 1)),
        enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
        secret_token TEXT NOT NULL DEFAULT '',
        last_triggered_at TEXT DEFAULT NULL,
        last_status_code INTEGER DEFAULT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
  }

  createPortfolio(input: CreatePortfolioInput): RepoPortfolioRecord {
    const name = input.name.trim();
    if (!name) {
      throw new Error('Portfolio name is required.');
    }
    const now = new Date().toISOString();
    const record: RepoPortfolioRecord = {
      id: randomUUID(),
      name,
      description: (input.description ?? '').trim(),
      ownerTeam: (input.ownerTeam ?? 'engineering').trim() || 'engineering',
      targetGrade: input.targetGrade ?? 'B',
      createdAt: now,
      updatedAt: now,
    };

    this.db
      .prepare(
        `INSERT INTO repo_portfolios (id, name, description, owner_team, target_grade, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.id,
        record.name,
        record.description,
        record.ownerTeam,
        record.targetGrade,
        record.createdAt,
        record.updatedAt,
      );

    return record;
  }

  listPortfolios(): RepoPortfolioRecord[] {
    const rows = this.db
      .prepare(
        `SELECT id, name, description, owner_team, target_grade, created_at, updated_at
         FROM repo_portfolios
         ORDER BY updated_at DESC, name ASC`,
      )
      .all() as Array<Record<string, unknown>>;
    return rows.map((row) => this.mapPortfolioRow(row));
  }

  getPortfolio(id: string): RepoPortfolioRecord | null {
    const row = this.db
      .prepare(
        `SELECT id, name, description, owner_team, target_grade, created_at, updated_at
         FROM repo_portfolios
         WHERE id = ?`,
      )
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.mapPortfolioRow(row) : null;
  }

  updatePortfolio(id: string, input: UpdatePortfolioInput): RepoPortfolioRecord | null {
    const existing = this.getPortfolio(id);
    if (!existing) return null;

    const next: RepoPortfolioRecord = {
      ...existing,
      name: input.name !== undefined ? input.name.trim() || existing.name : existing.name,
      description: input.description !== undefined ? input.description.trim() : existing.description,
      ownerTeam: input.ownerTeam !== undefined ? input.ownerTeam.trim() || existing.ownerTeam : existing.ownerTeam,
      targetGrade: input.targetGrade ?? existing.targetGrade,
      updatedAt: new Date().toISOString(),
    };

    this.db
      .prepare(
        `UPDATE repo_portfolios
         SET name = ?, description = ?, owner_team = ?, target_grade = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(next.name, next.description, next.ownerTeam, next.targetGrade, next.updatedAt, id);

    return next;
  }

  deletePortfolio(id: string): boolean {
    const result = this.db.prepare('DELETE FROM repo_portfolios WHERE id = ?').run(id);
    return result.changes > 0;
  }

  addMember(input: AddPortfolioMemberInput): PortfolioMemberRecord {
    const portfolio = this.getPortfolio(input.portfolioId);
    if (!portfolio) {
      throw new Error(`Portfolio not found: ${input.portfolioId}`);
    }
    const weight = input.weight ?? 1.0;
    if (weight <= 0 || weight > 10) {
      throw new Error('Member weight must be between 0.1 and 10.0.');
    }
    const role: PortfolioMemberRole = input.role ?? 'service';
    const now = new Date().toISOString();
    const id = randomUUID();

    this.db
      .prepare(
        `INSERT INTO portfolio_members (id, portfolio_id, repo_id, weight, role, added_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(portfolio_id, repo_id) DO UPDATE SET
           weight = excluded.weight,
           role = excluded.role`,
      )
      .run(id, input.portfolioId, input.repoId, weight, role, now);

    const row = this.db
      .prepare(
        `SELECT id, portfolio_id, repo_id, weight, role, added_at
         FROM portfolio_members
         WHERE portfolio_id = ? AND repo_id = ?`,
      )
      .get(input.portfolioId, input.repoId) as Record<string, unknown>;

    return this.mapMemberRow(row);
  }

  removeMember(portfolioId: string, repoId: string): boolean {
    const result = this.db
      .prepare('DELETE FROM portfolio_members WHERE portfolio_id = ? AND repo_id = ?')
      .run(portfolioId, repoId);
    return result.changes > 0;
  }

  listMembers(portfolioId: string): PortfolioMemberRecord[] {
    const rows = this.db
      .prepare(
        `SELECT id, portfolio_id, repo_id, weight, role, added_at
         FROM portfolio_members
         WHERE portfolio_id = ?
         ORDER BY added_at DESC`,
      )
      .all(portfolioId) as Array<Record<string, unknown>>;
    return rows.map((row) => this.mapMemberRow(row));
  }

  computePortfolioHealth(portfolioId: string): PortfolioHealthSummary | null {
    const portfolio = this.getPortfolio(portfolioId);
    if (!portfolio) return null;

    const rows = this.db
      .prepare(
        `SELECT
           pm.id AS member_id,
           pm.repo_id AS repo_id,
           pm.weight AS weight,
           pm.role AS role,
           cr.name AS repo_name,
           cr.last_grade AS last_grade,
           cr.last_score AS last_score,
           cr.status AS status,
           cr.last_run_id AS last_run_id
         FROM portfolio_members pm
         JOIN connected_repos cr ON cr.id = pm.repo_id
         WHERE pm.portfolio_id = ?
         ORDER BY pm.weight DESC, cr.name ASC`,
      )
      .all(portfolioId) as Array<Record<string, unknown>>;

    const members: PortfolioMemberHealth[] = rows.map((row) => ({
      memberId: String(row.member_id),
      repoId: String(row.repo_id),
      repoName: String(row.repo_name),
      role: String(row.role) as PortfolioMemberRole,
      weight: Number(row.weight),
      grade: String(row.last_grade) as GradeLetter | 'N/A',
      score: Number(row.last_score),
      status: String(row.status),
      lastRunId: row.last_run_id ? String(row.last_run_id) : null,
    }));

    const graded = members.filter((m) => m.grade !== 'N/A');
    let weightedScore = 0;
    if (graded.length > 0) {
      const totalWeight = graded.reduce((sum, m) => sum + m.weight, 0);
      const weightedSum = graded.reduce((sum, m) => sum + m.score * m.weight, 0);
      weightedScore = totalWeight > 0 ? Math.round(weightedSum / totalWeight) : 0;
    }

    const grade = scoreToGrade(weightedScore);
    const meetsTarget = GRADE_RANK[grade] >= GRADE_RANK[portfolio.targetGrade];
    const atRiskCount = members.filter(
      (m) => m.grade !== 'N/A' && isGradeBelowThreshold(m.grade, portfolio.targetGrade),
    ).length;

    return {
      portfolio,
      weightedScore,
      grade,
      meetsTarget,
      memberCount: members.length,
      gradedMemberCount: graded.length,
      atRiskCount,
      members,
      generatedAt: new Date().toISOString(),
    };
  }

  createWebhook(input: CreateWebhookInput): AlertWebhookRecord {
    const name = input.name.trim();
    const targetUrl = input.targetUrl.trim();
    if (!name) throw new Error('Webhook name is required.');
    if (!targetUrl.startsWith('http://') && !targetUrl.startsWith('https://')) {
      throw new Error('Webhook targetUrl must start with http:// or https://.');
    }

    const now = new Date().toISOString();
    const record: AlertWebhookRecord = {
      id: randomUUID(),
      name,
      targetUrl,
      provider: input.provider ?? 'generic',
      portfolioId: input.portfolioId ?? null,
      repoId: input.repoId ?? null,
      minGradeThreshold: input.minGradeThreshold ?? 'C',
      notifyOnCycle: input.notifyOnCycle ?? true,
      notifyOnGradeDrop: input.notifyOnGradeDrop ?? true,
      enabled: input.enabled ?? true,
      secretToken: input.secretToken ?? '',
      lastTriggeredAt: null,
      lastStatusCode: null,
      createdAt: now,
      updatedAt: now,
    };

    this.db
      .prepare(
        `INSERT INTO alert_webhooks (
           id, name, target_url, provider, portfolio_id, repo_id,
           min_grade_threshold, notify_on_cycle, notify_on_grade_drop,
           enabled, secret_token, last_triggered_at, last_status_code,
           created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.id,
        record.name,
        record.targetUrl,
        record.provider,
        record.portfolioId,
        record.repoId,
        record.minGradeThreshold,
        record.notifyOnCycle ? 1 : 0,
        record.notifyOnGradeDrop ? 1 : 0,
        record.enabled ? 1 : 0,
        record.secretToken,
        record.lastTriggeredAt,
        record.lastStatusCode,
        record.createdAt,
        record.updatedAt,
      );

    return record;
  }

  listWebhooks(): AlertWebhookRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM alert_webhooks
         ORDER BY updated_at DESC, name ASC`,
      )
      .all() as Array<Record<string, unknown>>;
    return rows.map((row) => this.mapWebhookRow(row));
  }

  getWebhook(id: string): AlertWebhookRecord | null {
    const row = this.db
      .prepare('SELECT * FROM alert_webhooks WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.mapWebhookRow(row) : null;
  }

  updateWebhook(id: string, input: UpdateWebhookInput): AlertWebhookRecord | null {
    const existing = this.getWebhook(id);
    if (!existing) return null;

    const next: AlertWebhookRecord = {
      ...existing,
      name: input.name !== undefined ? input.name.trim() || existing.name : existing.name,
      targetUrl: input.targetUrl !== undefined ? input.targetUrl.trim() || existing.targetUrl : existing.targetUrl,
      provider: input.provider ?? existing.provider,
      portfolioId: input.portfolioId !== undefined ? input.portfolioId : existing.portfolioId,
      repoId: input.repoId !== undefined ? input.repoId : existing.repoId,
      minGradeThreshold: input.minGradeThreshold ?? existing.minGradeThreshold,
      notifyOnCycle: input.notifyOnCycle ?? existing.notifyOnCycle,
      notifyOnGradeDrop: input.notifyOnGradeDrop ?? existing.notifyOnGradeDrop,
      enabled: input.enabled ?? existing.enabled,
      secretToken: input.secretToken ?? existing.secretToken,
      updatedAt: new Date().toISOString(),
    };

    this.db
      .prepare(
        `UPDATE alert_webhooks
         SET name = ?, target_url = ?, provider = ?, portfolio_id = ?, repo_id = ?,
             min_grade_threshold = ?, notify_on_cycle = ?, notify_on_grade_drop = ?,
             enabled = ?, secret_token = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        next.name,
        next.targetUrl,
        next.provider,
        next.portfolioId,
        next.repoId,
        next.minGradeThreshold,
        next.notifyOnCycle ? 1 : 0,
        next.notifyOnGradeDrop ? 1 : 0,
        next.enabled ? 1 : 0,
        next.secretToken,
        next.updatedAt,
        id,
      );

    return next;
  }

  deleteWebhook(id: string): boolean {
    const result = this.db.prepare('DELETE FROM alert_webhooks WHERE id = ?').run(id);
    return result.changes > 0;
  }

  recordWebhookDelivery(id: string, statusCode: number): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE alert_webhooks
         SET last_triggered_at = ?, last_status_code = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(now, statusCode, now, id);
  }

  evaluateWebhookTriggers(event: WebhookAlertEvent): AlertWebhookRecord[] {
    const active = this.listWebhooks().filter((w) => w.enabled);
    return active.filter((webhook) => {
      if (event.eventType === 'manual_test') return true;
      if (event.eventType === 'cycle_detected' && webhook.notifyOnCycle && event.cycleCount > 0) {
        return true;
      }
      if (event.eventType === 'grade_drop' && webhook.notifyOnGradeDrop) {
        return true;
      }
      if (isGradeBelowThreshold(event.grade, webhook.minGradeThreshold)) {
        return true;
      }
      return false;
    });
  }

  buildWebhookPayload(provider: WebhookProvider, event: WebhookAlertEvent): Record<string, unknown> {
    const title = `CodeGraph Alert: ${event.repoName} (Grade ${event.grade}, ${event.score}/100)`;
    if (provider === 'slack') {
      return {
        text: title,
        blocks: [
          {
            type: 'section',
            text: {
              type: 'mrkdwn',
              text: `*${title}*\n${event.summary}\n• Cycles: ${event.cycleCount}\n• Event: \`${event.eventType}\``,
            },
          },
        ],
      };
    }
    if (provider === 'discord') {
      return {
        content: title,
        embeds: [
          {
            title,
            description: event.summary,
            color: event.grade === 'A' || event.grade === 'B' ? 3066993 : 15158332,
            fields: [
              { name: 'Grade', value: `${event.grade} (${event.score}/100)`, inline: true },
              { name: 'Cycles', value: String(event.cycleCount), inline: true },
            ],
            timestamp: event.timestamp,
          },
        ],
      };
    }
    if (provider === 'teams') {
      return {
        '@type': 'MessageCard',
        '@context': 'https://schema.org/extensions',
        summary: title,
        themeColor: event.grade === 'A' || event.grade === 'B' ? '2ECC71' : 'E74C3C',
        title,
        text: `${event.summary} (Cycles: ${event.cycleCount})`,
      };
    }
    return {
      event: event.eventType,
      repoName: event.repoName,
      portfolioName: event.portfolioName ?? null,
      grade: event.grade,
      score: event.score,
      cycleCount: event.cycleCount,
      summary: event.summary,
      timestamp: event.timestamp,
    };
  }

  private mapPortfolioRow(row: Record<string, unknown>): RepoPortfolioRecord {
    return {
      id: String(row.id),
      name: String(row.name),
      description: String(row.description ?? ''),
      ownerTeam: String(row.owner_team ?? 'engineering'),
      targetGrade: String(row.target_grade ?? 'B') as GradeLetter,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  private mapMemberRow(row: Record<string, unknown>): PortfolioMemberRecord {
    return {
      id: String(row.id),
      portfolioId: String(row.portfolio_id),
      repoId: String(row.repo_id),
      weight: Number(row.weight ?? 1.0),
      role: String(row.role ?? 'service') as PortfolioMemberRole,
      addedAt: String(row.added_at),
    };
  }

  private mapWebhookRow(row: Record<string, unknown>): AlertWebhookRecord {
    return {
      id: String(row.id),
      name: String(row.name),
      targetUrl: String(row.target_url),
      provider: String(row.provider ?? 'generic') as WebhookProvider,
      portfolioId: row.portfolio_id ? String(row.portfolio_id) : null,
      repoId: row.repo_id ? String(row.repo_id) : null,
      minGradeThreshold: String(row.min_grade_threshold ?? 'C') as GradeLetter,
      notifyOnCycle: Number(row.notify_on_cycle ?? 1) === 1,
      notifyOnGradeDrop: Number(row.notify_on_grade_drop ?? 1) === 1,
      enabled: Number(row.enabled ?? 1) === 1,
      secretToken: String(row.secret_token ?? ''),
      lastTriggeredAt: row.last_triggered_at ? String(row.last_triggered_at) : null,
      lastStatusCode: row.last_status_code !== null && row.last_status_code !== undefined
        ? Number(row.last_status_code)
        : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }
}
