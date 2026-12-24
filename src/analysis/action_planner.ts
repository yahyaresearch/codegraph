import type { CycleDetail, GraphModuleMetrics } from './graph_builder.ts';
import type { DeadCodeFinding } from './dead_code.ts';
import type { ParsedDependency } from './dependency_manifests.ts';
import type { SecretFinding } from '../scan/secret_scanner.ts';
import type { RiskFinding } from '../scan/risk_scanner.ts';

export type ActionEffort = 'S' | 'M' | 'L';
export type ActionBucket = 'quick_win' | 'big_win' | 'backlog';

export interface PlannedAction {
  rank: number;
  kind: string;
  bucket: ActionBucket;
  title: string;
  reason: string;
  effort: ActionEffort;
  impact: number;
  score: number;
  targets: string[];
}

const EFFORT_WEIGHT: Record<ActionEffort, number> = { S: 1, M: 2, L: 3 };

function classifyBucket(effort: ActionEffort, impact: number): ActionBucket {
  if (effort === 'S' && impact >= 3) return 'quick_win';
  if (impact >= 4) return 'big_win';
  return 'backlog';
}

function computePriorityScore(impact: number, effort: ActionEffort, severityBoost = 0): number {
  return Number(((impact / EFFORT_WEIGHT[effort]) + severityBoost).toFixed(2));
}

export function buildActionPlan(params: {
  secrets: SecretFinding[];
  cycles: CycleDetail[];
  modules: GraphModuleMetrics[];
  complexityByPath: Map<string, number>;
  deadCode: DeadCodeFinding[];
  risks: RiskFinding[];
  dependencies: ParsedDependency[];
  duplicateGroups: Array<{ groupId: string; paths: string[]; lineCount: number }>;
  commentedOutCount: number;
  todoCount: number;
}): PlannedAction[] {
  const actions: Array<Omit<PlannedAction, 'rank'>> = [];

  // 1. Secrets always outrank structural refactors.
  const secretsByRule = new Map<string, SecretFinding[]>();
  for (const s of params.secrets) {
    const list = secretsByRule.get(s.ruleId) ?? [];
    list.push(s);
    secretsByRule.set(s.ruleId, list);
  }
  for (const [, list] of secretsByRule) {
    const sample = list[0];
    const isCrit = sample.severity === 'critical' || sample.severity === 'high';
    actions.push({
      kind: 'remove_secret',
      bucket: 'quick_win',
      title: `Rotate and remove ${sample.ruleName} (${list.length})`,
      reason: `Potential credential detected in code. Rotate the key at the provider first, then move it to environment configuration.`,
      effort: 'S',
      impact: 5,
      score: computePriorityScore(5, 'S', isCrit ? 4 : 2),
      targets: list.slice(0, 6).map((s) => `${s.filePath}:${s.line}`),
    });
  }

  // 2. Break circular dependencies.
  for (const cycle of params.cycles.slice(0, 8)) {
    const effort: ActionEffort = cycle.size <= 2 ? 'S' : cycle.size <= 4 ? 'M' : 'L';
    const impact = cycle.size >= 4 ? 5 : 4;
    actions.push({
      kind: 'break_cycle',
      bucket: classifyBucket(effort, impact),
      title: `Break ${cycle.size}-file import cycle (${cycle.cycleId})`,
      reason: cycle.suggestedBreak.reason,
      effort,
      impact,
      score: computePriorityScore(impact, effort, 1.2),
      targets: cycle.paths.slice(0, 8),
    });
  }

  // 3. High/critical risk patterns grouped by rule.
  const highRisksByRule = new Map<string, RiskFinding[]>();
  for (const r of params.risks) {
    if (r.severity !== 'critical' && r.severity !== 'high') continue;
    const list = highRisksByRule.get(r.ruleId) ?? [];
    list.push(r);
    highRisksByRule.set(r.ruleId, list);
  }
  for (const [ruleId, list] of highRisksByRule) {
    const effort: ActionEffort = list.length <= 2 ? 'S' : 'M';
    const impact = list[0].severity === 'critical' ? 5 : 4;
    actions.push({
      kind: 'fix_risk',
      bucket: classifyBucket(effort, impact),
      title: `Address ${list.length} "${ruleId}" risk finding(s)`,
      reason: `${list[0].message} ${list[0].fixHint}`,
      effort,
      impact,
      score: computePriorityScore(impact, effort, list[0].severity === 'critical' ? 1.8 : 0.9),
      targets: list.slice(0, 6).map((r) => `${r.filePath}:${r.line}`),
    });
  }

  // 4. Split oversized / high-complexity files.
  const bigComplex = params.modules
    .filter((m) => !m.isTest && (m.loc >= 500 || (params.complexityByPath.get(m.path) ?? 0) >= 35))
    .sort((a, b) => (params.complexityByPath.get(b.path) ?? 0) - (params.complexityByPath.get(a.path) ?? 0))
    .slice(0, 6);
  for (const m of bigComplex) {
    const cc = params.complexityByPath.get(m.path) ?? 0;
    actions.push({
      kind: 'split_file',
      bucket: 'big_win',
      title: `Split large module ${m.path}`,
      reason: `${m.loc} lines with complexity ${cc}. Splitting responsibilities lowers defect risk and speeds reviews.`,
      effort: m.loc >= 900 ? 'L' : 'M',
      impact: 4,
      score: computePriorityScore(4, m.loc >= 900 ? 'L' : 'M', 0.4),
      targets: [m.path],
    });
  }

  // 5. Remove unused files (conservative).
  const unusedFiles = params.deadCode.filter((d) => d.kind === 'file');
  if (unusedFiles.length > 0) {
    actions.push({
      kind: 'remove_unused_files',
      bucket: 'quick_win',
      title: `Review ${unusedFiles.length} potentially unused file(s)`,
      reason: 'These files have no inbound static imports. Confirm they are not dynamic entry points before removing.',
      effort: unusedFiles.length <= 5 ? 'S' : 'M',
      impact: 3,
      score: computePriorityScore(3, unusedFiles.length <= 5 ? 'S' : 'M', 0.1),
      targets: unusedFiles.slice(0, 8).map((u) => u.path),
    });
  }

  // 6. Refactor largest duplicate blocks.
  for (const grp of params.duplicateGroups.slice(0, 4)) {
    actions.push({
      kind: 'remove_duplicate',
      bucket: 'big_win',
      title: `Extract shared helper for duplicate block ${grp.groupId}`,
      reason: `About ${grp.lineCount} duplicated lines appear across ${grp.paths.length} occurrence(s). Consolidate to reduce maintenance drift.`,
      effort: 'M',
      impact: 3,
      score: computePriorityScore(3, 'M', 0.2),
      targets: grp.paths.slice(0, 6),
    });
  }

  // 7. Pin wildcard or git dependencies.
  const riskyDeps = params.dependencies.filter((d) => d.pinKind === 'wildcard' || d.pinKind === 'git' || d.pinKind === 'url');
  if (riskyDeps.length > 0) {
    actions.push({
      kind: 'pin_dependency',
      bucket: 'quick_win',
      title: `Pin ${riskyDeps.length} unpinned or URL dependency spec(s)`,
      reason: 'Wildcard, latest, or direct URL specs can introduce unexpected breaking changes across builds.',
      effort: 'S',
      impact: 3,
      score: computePriorityScore(3, 'S', 0.3),
      targets: riskyDeps.slice(0, 8).map((d) => `${d.manifest}: ${d.name}@${d.versionSpec}`),
    });
  }

  // 8. Commented-out code cleanup & TODO cluster.
  if (params.commentedOutCount >= 5) {
    actions.push({
      kind: 'clean_commented_code',
      bucket: 'quick_win',
      title: `Clean up ${params.commentedOutCount} commented-out code block(s)`,
      reason: 'Old commented code adds noise; rely on version control history instead.',
      effort: 'S',
      impact: 2,
      score: computePriorityScore(2, 'S', 0),
      targets: [],
    });
  }
  if (params.todoCount >= 10) {
    actions.push({
      kind: 'triage_todos',
      bucket: 'backlog',
      title: `Triage ${params.todoCount} TODO/FIXME comment(s)`,
      reason: 'Convert long-lived TODO and FIXME markers into tracked work items or resolve obsolete notes.',
      effort: 'M',
      impact: 2,
      score: computePriorityScore(2, 'M', 0),
      targets: [],
    });
  }

  return actions
    .sort((a, b) => b.score - a.score)
    .map((item, idx) => ({ ...item, rank: idx + 1 }));
}

