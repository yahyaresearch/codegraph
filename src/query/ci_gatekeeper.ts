/**
 * CI Gatekeeper — PR quality gate evaluator, threshold policy engine,
 * and automated PR summary comment generator.
 *
 * Uses Node 24 erasable TypeScript syntax only (no `enum`, no parameter properties).
 */

export type GateSeverity = 'blocker' | 'warning' | 'info';
export type GateStatus = 'PASS' | 'WARN' | 'FAIL';
export type MetricOperator = '<=' | '<' | '>=' | '>' | '==' | '!=';
export type PolicyPresetName =
  | 'strict'
  | 'standard'
  | 'lenient'
  | 'security-focused'
  | 'architecture-only';

export type MetricKey =
  | 'cyclesCount'
  | 'cyclesDelta'
  | 'maxComplexity'
  | 'avgComplexity'
  | 'complexityDelta'
  | 'maintainabilityIndex'
  | 'maintainabilityDelta'
  | 'boundaryViolations'
  | 'boundaryViolationsDelta'
  | 'duplicateBlocks'
  | 'duplicateBlocksDelta'
  | 'hotspotCount'
  | 'hotspotDelta'
  | 'orphanModules'
  | 'orphanDelta'
  | 'jsdocCoveragePct'
  | 'jsdocCoverageDelta'
  | 'highRiskFiles'
  | 'fanOutMax';

export interface ThresholdRule {
  id: string;
  name: string;
  description: string;
  metric: MetricKey;
  operator: MetricOperator;
  threshold: number;
  severity: GateSeverity;
  enabled: boolean;
  category: 'architecture' | 'complexity' | 'maintainability' | 'duplication' | 'documentation';
  remediationHint: string;
}

export interface SuppressionEntry {
  ruleId: string;
  reason: string;
  approvedBy: string;
  expiresAt?: string;
  filePattern?: string;
}

export interface GatePolicyProfile {
  id: string;
  name: string;
  version: string;
  description: string;
  preset?: PolicyPresetName;
  failOnWarnings: boolean;
  maxAllowedRiskScore: number;
  rules: ThresholdRule[];
  suppressions: SuppressionEntry[];
}

export interface PrFileChange {
  filePath: string;
  changeType: 'added' | 'modified' | 'deleted' | 'renamed';
  linesAdded: number;
  linesDeleted: number;
  complexityBefore: number;
  complexityAfter: number;
  maintainabilityBefore: number;
  maintainabilityAfter: number;
  isHotspot: boolean;
  cyclesInvolved: number;
  boundaryViolations: number;
}

export interface PrMetricSnapshot {
  cyclesCount: number;
  maxComplexity: number;
  avgComplexity: number;
  maintainabilityIndex: number;
  boundaryViolations: number;
  duplicateBlocks: number;
  hotspotCount: number;
  orphanModules: number;
  jsdocCoveragePct: number;
  highRiskFiles: number;
  fanOutMax: number;
  totalModules: number;
  totalLines: number;
}

export interface PrEvaluationInput {
  prNumber: number;
  prTitle: string;
  author: string;
  baseBranch: string;
  headBranch: string;
  commitSha: string;
  repository: string;
  timestamp?: string;
  baseline: PrMetricSnapshot;
  head: PrMetricSnapshot;
  changedFiles: PrFileChange[];
  topHotspots?: Array<{ filePath: string; riskScore: number; complexity: number }>;
  introducedCycles?: string[][];
}

export interface RuleEvaluationResult {
  ruleId: string;
  ruleName: string;
  category: ThresholdRule['category'];
  metric: MetricKey;
  actualValue: number;
  operator: MetricOperator;
  threshold: number;
  passed: boolean;
  suppressed: boolean;
  suppressionReason?: string;
  severity: GateSeverity;
  message: string;
  remediationHint: string;
}

export interface GateBlocker {
  ruleId: string;
  title: string;
  severity: GateSeverity;
  actualValue: number;
  threshold: number;
  remediationHint: string;
}

export interface GateRecommendation {
  priority: 'P0' | 'P1' | 'P2';
  category: ThresholdRule['category'];
  title: string;
  detail: string;
  targetFiles: string[];
  estimatedImpact: string;
}

export interface ComputedPrDeltas {
  cyclesDelta: number;
  complexityDelta: number;
  maintainabilityDelta: number;
  boundaryViolationsDelta: number;
  duplicateBlocksDelta: number;
  hotspotDelta: number;
  orphanDelta: number;
  jsdocCoverageDelta: number;
}

export interface PrGateReport {
  prNumber: number;
  prTitle: string;
  repository: string;
  commitSha: string;
  baseBranch: string;
  headBranch: string;
  author: string;
  evaluatedAt: string;
  policyId: string;
  policyName: string;
  status: GateStatus;
  riskScore: number;
  confidenceScore: number;
  summaryLine: string;
  deltas: ComputedPrDeltas;
  ruleResults: RuleEvaluationResult[];
  blockers: GateBlocker[];
  warnings: GateBlocker[];
  recommendations: GateRecommendation[];
  changedFilesCount: number;
  highRiskChangedFiles: PrFileChange[];
  introducedCycles: string[][];
}

export interface PrCommentOptions {
  includeBadge?: boolean;
  includeDeltaTable?: boolean;
  includeRuleBreakdown?: boolean;
  includeFileAnnotations?: boolean;
  includeRecommendations?: boolean;
  collapsibleDetails?: boolean;
  maxFileAnnotations?: number;
  observatoryBaseUrl?: string;
}

export interface GateTrendComparison {
  previousStatus: GateStatus;
  currentStatus: GateStatus;
  riskScoreDelta: number;
  resolvedBlockers: string[];
  newBlockers: string[];
  persistingBlockers: string[];
  improved: boolean;
  summary: string;
}

export interface GateAuditRecord {
  auditId: string;
  prNumber: number;
  commitSha: string;
  policyId: string;
  status: GateStatus;
  riskScore: number;
  blockerCount: number;
  warningCount: number;
  evaluatedAt: string;
}

const DEFAULT_RULES: ThresholdRule[] = [
  {
    id: 'no-new-cycles',
    name: 'No New Circular Dependencies',
    description: 'Pull requests must not introduce new runtime circular dependencies.',
    metric: 'cyclesDelta',
    operator: '<=',
    threshold: 0,
    severity: 'blocker',
    enabled: true,
    category: 'architecture',
    remediationHint: 'Break the cycle by extracting shared types/interfaces or inverting the dependency.',
  },
  {
    id: 'zero-cycles-total',
    name: 'Zero Total Circular Dependencies',
    description: 'Repository must maintain zero runtime circular dependencies.',
    metric: 'cyclesCount',
    operator: '==',
    threshold: 0,
    severity: 'warning',
    enabled: true,
    category: 'architecture',
    remediationHint: 'Run `codegraph scan` to locate Tarjan SCC cycles and decouple modules.',
  },
  {
    id: 'no-boundary-violations',
    name: 'No New Layer Boundary Violations',
    description: 'Changes must respect architectural layer boundaries.',
    metric: 'boundaryViolationsDelta',
    operator: '<=',
    threshold: 0,
    severity: 'blocker',
    enabled: true,
    category: 'architecture',
    remediationHint: 'Move cross-layer imports behind an approved service or repository interface.',
  },
  {
    id: 'max-cyclomatic-complexity',
    name: 'Max Cyclomatic Complexity Ceiling',
    description: 'No single module may exceed the cyclomatic complexity ceiling.',
    metric: 'maxComplexity',
    operator: '<=',
    threshold: 25,
    severity: 'warning',
    enabled: true,
    category: 'complexity',
    remediationHint: 'Split large functions into smaller, single-responsibility helpers.',
  },
  {
    id: 'avg-complexity-drift',
    name: 'Average Complexity Drift Guard',
    description: 'Average module complexity must not increase sharply in a single PR.',
    metric: 'complexityDelta',
    operator: '<=',
    threshold: 2.0,
    severity: 'warning',
    enabled: true,
    category: 'complexity',
    remediationHint: 'Simplify conditional branching or extract pure utility functions.',
  },
  {
    id: 'maintainability-floor',
    name: 'Maintainability Index Floor',
    description: 'Repository-wide Maintainability Index must stay above the minimum floor.',
    metric: 'maintainabilityIndex',
    operator: '>=',
    threshold: 55,
    severity: 'blocker',
    enabled: true,
    category: 'maintainability',
    remediationHint: 'Reduce Halstead volume and cyclomatic complexity in newly added modules.',
  },
  {
    id: 'maintainability-regression',
    name: 'Maintainability Index Regression Guard',
    description: 'PR must not drop Maintainability Index by more than 3 points.',
    metric: 'maintainabilityDelta',
    operator: '>=',
    threshold: -3.0,
    severity: 'warning',
    enabled: true,
    category: 'maintainability',
    remediationHint: 'Refactor dense functions and add concise docstrings to improve MI.',
  },
  {
    id: 'no-new-duplicates',
    name: 'No New Duplicate Code Blocks',
    description: 'PR should not introduce additional copy-pasted code blocks.',
    metric: 'duplicateBlocksDelta',
    operator: '<=',
    threshold: 0,
    severity: 'warning',
    enabled: true,
    category: 'duplication',
    remediationHint: 'Extract repeated logic into a shared helper module.',
  },
  {
    id: 'hotspot-growth-limit',
    name: 'Hotspot Count Growth Limit',
    description: 'PR must not add more than 1 new high-risk hotspot.',
    metric: 'hotspotDelta',
    operator: '<=',
    threshold: 1,
    severity: 'warning',
    enabled: true,
    category: 'maintainability',
    remediationHint: 'Decompose high-churn, high-complexity files before adding new features.',
  },
  {
    id: 'jsdoc-coverage-floor',
    name: 'JSDoc Coverage Floor',
    description: 'Public APIs should maintain at least 40% JSDoc coverage.',
    metric: 'jsdocCoveragePct',
    operator: '>=',
    threshold: 40,
    severity: 'info',
    enabled: true,
    category: 'documentation',
    remediationHint: 'Add JSDoc comments to exported functions, classes, and interfaces.',
  },
  {
    id: 'max-fan-out',
    name: 'Maximum Module Fan-Out',
    description: 'A single module should not depend on too many direct imports.',
    metric: 'fanOutMax',
    operator: '<=',
    threshold: 20,
    severity: 'info',
    enabled: true,
    category: 'architecture',
    remediationHint: 'Group related dependencies behind a facade or barrel module.',
  },
];

function cloneRules(rules: ThresholdRule[]): ThresholdRule[] {
  return rules.map((r) => ({ ...r }));
}

function roundTo(value: number, decimals: number): number {
  if (!Number.isFinite(value)) return 0;
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

export function compareMetric(actual: number, operator: MetricOperator, threshold: number): boolean {
  if (!Number.isFinite(actual) || !Number.isFinite(threshold)) {
    return false;
  }
  switch (operator) {
    case '<=':
      return actual <= threshold;
    case '<':
      return actual < threshold;
    case '>=':
      return actual >= threshold;
    case '>':
      return actual > threshold;
    case '==':
      return Math.abs(actual - threshold) < 1e-9;
    case '!=':
      return Math.abs(actual - threshold) >= 1e-9;
  }
}

export function computePrDeltas(baseline: PrMetricSnapshot, head: PrMetricSnapshot): ComputedPrDeltas {
  return {
    cyclesDelta: head.cyclesCount - baseline.cyclesCount,
    complexityDelta: roundTo(head.avgComplexity - baseline.avgComplexity, 3),
    maintainabilityDelta: roundTo(head.maintainabilityIndex - baseline.maintainabilityIndex, 3),
    boundaryViolationsDelta: head.boundaryViolations - baseline.boundaryViolations,
    duplicateBlocksDelta: head.duplicateBlocks - baseline.duplicateBlocks,
    hotspotDelta: head.hotspotCount - baseline.hotspotCount,
    orphanDelta: head.orphanModules - baseline.orphanModules,
    jsdocCoverageDelta: roundTo(head.jsdocCoveragePct - baseline.jsdocCoveragePct, 2),
  };
}

export function extractMetricValue(
  metric: MetricKey,
  head: PrMetricSnapshot,
  deltas: ComputedPrDeltas,
): number {
  switch (metric) {
    case 'cyclesCount':
      return head.cyclesCount;
    case 'cyclesDelta':
      return deltas.cyclesDelta;
    case 'maxComplexity':
      return head.maxComplexity;
    case 'avgComplexity':
      return head.avgComplexity;
    case 'complexityDelta':
      return deltas.complexityDelta;
    case 'maintainabilityIndex':
      return head.maintainabilityIndex;
    case 'maintainabilityDelta':
      return deltas.maintainabilityDelta;
    case 'boundaryViolations':
      return head.boundaryViolations;
    case 'boundaryViolationsDelta':
      return deltas.boundaryViolationsDelta;
    case 'duplicateBlocks':
      return head.duplicateBlocks;
    case 'duplicateBlocksDelta':
      return deltas.duplicateBlocksDelta;
    case 'hotspotCount':
      return head.hotspotCount;
    case 'hotspotDelta':
      return deltas.hotspotDelta;
    case 'orphanModules':
      return head.orphanModules;
    case 'orphanDelta':
      return deltas.orphanDelta;
    case 'jsdocCoveragePct':
      return head.jsdocCoveragePct;
    case 'jsdocCoverageDelta':
      return deltas.jsdocCoverageDelta;
    case 'highRiskFiles':
      return head.highRiskFiles;
    case 'fanOutMax':
      return head.fanOutMax;
  }
}

/**
 * Manages threshold policies, presets, rule overrides, and suppressions.
 */
export class ThresholdPolicyEngine {
  private readonly policies = new Map<string, GatePolicyProfile>();

  constructor() {
    this.registerBuiltInPresets();
  }

  private registerBuiltInPresets(): void {
    const standardRules = cloneRules(DEFAULT_RULES);
    this.policies.set('standard', {
      id: 'preset-standard',
      name: 'Standard Quality Gate',
      version: '1.0.0',
      description: 'Balanced gate blocking new cycles, boundary violations, and severe MI drops.',
      preset: 'standard',
      failOnWarnings: false,
      maxAllowedRiskScore: 70,
      rules: standardRules,
      suppressions: [],
    });

    const strictRules = cloneRules(DEFAULT_RULES).map((r) => {
      if (r.id === 'max-cyclomatic-complexity') return { ...r, threshold: 18, severity: 'blocker' as const };
      if (r.id === 'maintainability-floor') return { ...r, threshold: 65, severity: 'blocker' as const };
      if (r.id === 'no-new-duplicates') return { ...r, severity: 'blocker' as const };
      if (r.id === 'jsdoc-coverage-floor') return { ...r, threshold: 60, severity: 'warning' as const };
      return r;
    });
    this.policies.set('strict', {
      id: 'preset-strict',
      name: 'Strict Production Gate',
      version: '1.0.0',
      description: 'Zero-tolerance gate for core libraries and release branches.',
      preset: 'strict',
      failOnWarnings: true,
      maxAllowedRiskScore: 45,
      rules: strictRules,
      suppressions: [],
    });

    const lenientRules = cloneRules(DEFAULT_RULES).map((r) => {
      if (r.id === 'zero-cycles-total') return { ...r, enabled: false };
      if (r.id === 'max-cyclomatic-complexity') return { ...r, threshold: 35, severity: 'info' as const };
      if (r.id === 'maintainability-floor') return { ...r, threshold: 40, severity: 'warning' as const };
      if (r.id === 'no-boundary-violations') return { ...r, severity: 'warning' as const };
      return r;
    });
    this.policies.set('lenient', {
      id: 'preset-lenient',
      name: 'Lenient Prototype Gate',
      version: '1.0.0',
      description: 'Advisory gate for experimental branches and rapid prototyping.',
      preset: 'lenient',
      failOnWarnings: false,
      maxAllowedRiskScore: 85,
      rules: lenientRules,
      suppressions: [],
    });

    const securityRules = cloneRules(DEFAULT_RULES).map((r) => {
      if (r.category === 'architecture' || r.id === 'max-cyclomatic-complexity') {
        return { ...r, severity: 'blocker' as const };
      }
      return r;
    });
    this.policies.set('security-focused', {
      id: 'preset-security-focused',
      name: 'Security & Architecture Gate',
      version: '1.0.0',
      description: 'Enforces strict architectural isolation and complexity ceilings.',
      preset: 'security-focused',
      failOnWarnings: false,
      maxAllowedRiskScore: 55,
      rules: securityRules,
      suppressions: [],
    });

    const archRules = cloneRules(DEFAULT_RULES).map((r) => ({
      ...r,
      enabled: r.category === 'architecture',
    }));
    this.policies.set('architecture-only', {
      id: 'preset-architecture-only',
      name: 'Architecture-Only Gate',
      version: '1.0.0',
      description: 'Checks only circular dependencies, layer boundaries, and fan-out.',
      preset: 'architecture-only',
      failOnWarnings: false,
      maxAllowedRiskScore: 75,
      rules: archRules,
      suppressions: [],
    });
  }

  getPreset(name: PolicyPresetName): GatePolicyProfile {
    const found = this.policies.get(name);
    if (!found) {
      throw new Error(`Unknown policy preset: ${name}`);
    }
    return {
      ...found,
      rules: cloneRules(found.rules),
      suppressions: found.suppressions.map((s) => ({ ...s })),
    };
  }

  listPresets(): PolicyPresetName[] {
    return ['standard', 'strict', 'lenient', 'security-focused', 'architecture-only'];
  }

  registerPolicy(policy: GatePolicyProfile): void {
    const errors = this.validatePolicy(policy);
    if (errors.length > 0) {
      throw new Error(`Invalid policy "${policy.id}": ${errors.join('; ')}`);
    }
    this.policies.set(policy.id, {
      ...policy,
      rules: cloneRules(policy.rules),
      suppressions: policy.suppressions.map((s) => ({ ...s })),
    });
  }

  getPolicy(idOrPreset: string): GatePolicyProfile | undefined {
    const found = this.policies.get(idOrPreset);
    if (!found) return undefined;
    return {
      ...found,
      rules: cloneRules(found.rules),
      suppressions: found.suppressions.map((s) => ({ ...s })),
    };
  }

  validatePolicy(policy: GatePolicyProfile): string[] {
    const errors: string[] = [];
    if (!policy.id || policy.id.trim().length === 0) {
      errors.push('Policy id is required');
    }
    if (!policy.name || policy.name.trim().length === 0) {
      errors.push('Policy name is required');
    }
    if (!Number.isFinite(policy.maxAllowedRiskScore) || policy.maxAllowedRiskScore < 0 || policy.maxAllowedRiskScore > 100) {
      errors.push('maxAllowedRiskScore must be between 0 and 100');
    }
    if (!Array.isArray(policy.rules) || policy.rules.length === 0) {
      errors.push('Policy must contain at least one rule');
    } else {
      const seenIds = new Set<string>();
      for (const rule of policy.rules) {
        if (!rule.id || rule.id.trim().length === 0) {
          errors.push('Rule id cannot be empty');
        } else if (seenIds.has(rule.id)) {
          errors.push(`Duplicate rule id: ${rule.id}`);
        }
        seenIds.add(rule.id);
        if (!Number.isFinite(rule.threshold)) {
          errors.push(`Rule "${rule.id}" has non-finite threshold`);
        }
      }
    }
    return errors;
  }

  mergePolicyOverrides(
    base: GatePolicyProfile,
    overrides: Partial<Omit<GatePolicyProfile, 'rules'>> & {
      ruleOverrides?: Array<Partial<ThresholdRule> & { id: string }>;
      additionalRules?: ThresholdRule[];
    },
  ): GatePolicyProfile {
    const mergedRules = cloneRules(base.rules);
    if (overrides.ruleOverrides) {
      for (const patch of overrides.ruleOverrides) {
        const idx = mergedRules.findIndex((r) => r.id === patch.id);
        if (idx >= 0) {
          mergedRules[idx] = { ...mergedRules[idx], ...patch };
        }
      }
    }
    if (overrides.additionalRules) {
      for (const extra of overrides.additionalRules) {
        if (!mergedRules.some((r) => r.id === extra.id)) {
          mergedRules.push({ ...extra });
        }
      }
    }
    return {
      ...base,
      ...overrides,
      rules: mergedRules,
      suppressions: overrides.suppressions
        ? overrides.suppressions.map((s) => ({ ...s }))
        : base.suppressions.map((s) => ({ ...s })),
    };
  }

  isRuleSuppressed(
    ruleId: string,
    suppressions: SuppressionEntry[],
    nowIso: string,
  ): { suppressed: boolean; reason?: string } {
    const nowMs = Date.parse(nowIso);
    for (const entry of suppressions) {
      if (entry.ruleId !== ruleId) continue;
      if (entry.expiresAt) {
        const expMs = Date.parse(entry.expiresAt);
        if (Number.isFinite(expMs) && Number.isFinite(nowMs) && expMs < nowMs) {
          continue;
        }
      }
      return {
        suppressed: true,
        reason: `${entry.reason} (approved by ${entry.approvedBy})`,
      };
    }
    return { suppressed: false };
  }

  exportPolicyJson(policy: GatePolicyProfile): string {
    return JSON.stringify(policy, null, 2);
  }

  parsePolicyJson(json: string): GatePolicyProfile {
    const parsed = JSON.parse(json) as GatePolicyProfile;
    const errors = this.validatePolicy(parsed);
    if (errors.length > 0) {
      throw new Error(`Invalid policy JSON: ${errors.join('; ')}`);
    }
    return parsed;
  }
}

/**
 * Evaluates pull requests against a ThresholdPolicyEngine policy,
 * generates PR summary comments, and produces CI check payloads.
 */
export class CiGatekeeper {
  readonly policyEngine: ThresholdPolicyEngine;
  private readonly auditLog: GateAuditRecord[] = [];

  constructor(policyEngine?: ThresholdPolicyEngine) {
    this.policyEngine = policyEngine ?? new ThresholdPolicyEngine();
  }

  evaluatePullRequest(
    input: PrEvaluationInput,
    policyOrPreset: GatePolicyProfile | PolicyPresetName = 'standard',
  ): PrGateReport {
    const policy =
      typeof policyOrPreset === 'string'
        ? this.policyEngine.getPreset(policyOrPreset)
        : policyOrPreset;

    const evaluatedAt = input.timestamp ?? new Date().toISOString();
    const deltas = computePrDeltas(input.baseline, input.head);
    const ruleResults: RuleEvaluationResult[] = [];
    const blockers: GateBlocker[] = [];
    const warnings: GateBlocker[] = [];

    for (const rule of policy.rules) {
      if (!rule.enabled) continue;
      const actualValue = extractMetricValue(rule.metric, input.head, deltas);
      const rawPassed = compareMetric(actualValue, rule.operator, rule.threshold);
      const suppression = this.policyEngine.isRuleSuppressed(
        rule.id,
        policy.suppressions,
        evaluatedAt,
      );
      const passed = rawPassed || suppression.suppressed;

      const message = rawPassed
        ? `${rule.name}: ${actualValue} ${rule.operator} ${rule.threshold} (OK)`
        : suppression.suppressed
          ? `${rule.name}: ${actualValue} ${rule.operator} ${rule.threshold} (SUPPRESSED: ${suppression.reason})`
          : `${rule.name}: ${actualValue} violated ${rule.operator} ${rule.threshold}`;

      ruleResults.push({
        ruleId: rule.id,
        ruleName: rule.name,
        category: rule.category,
        metric: rule.metric,
        actualValue,
        operator: rule.operator,
        threshold: rule.threshold,
        passed,
        suppressed: !rawPassed && suppression.suppressed,
        suppressionReason: suppression.reason,
        severity: rule.severity,
        message,
        remediationHint: rule.remediationHint,
      });

      if (!passed) {
        const item: GateBlocker = {
          ruleId: rule.id,
          title: rule.name,
          severity: rule.severity,
          actualValue,
          threshold: rule.threshold,
          remediationHint: rule.remediationHint,
        };
        if (rule.severity === 'blocker') {
          blockers.push(item);
        } else if (rule.severity === 'warning') {
          warnings.push(item);
        }
      }
    }

    const riskScore = this.computeRiskScore(input, deltas, blockers.length, warnings.length);
    const confidenceScore = this.computeConfidenceScore(input);

    let status: GateStatus = 'PASS';
    if (blockers.length > 0 || riskScore > policy.maxAllowedRiskScore) {
      status = 'FAIL';
    } else if (warnings.length > 0) {
      status = policy.failOnWarnings ? 'FAIL' : 'WARN';
    }

    const highRiskChangedFiles = input.changedFiles
      .filter(
        (f) =>
          f.isHotspot ||
          f.cyclesInvolved > 0 ||
          f.boundaryViolations > 0 ||
          f.complexityAfter - f.complexityBefore >= 5,
      )
      .sort((a, b) => b.complexityAfter - a.complexityAfter);

    const recommendations = this.buildRecommendations(
      ruleResults,
      highRiskChangedFiles,
      input.introducedCycles ?? [],
    );

    const summaryLine = this.buildSummaryLine(status, blockers.length, warnings.length, riskScore);

    const report: PrGateReport = {
      prNumber: input.prNumber,
      prTitle: input.prTitle,
      repository: input.repository,
      commitSha: input.commitSha,
      baseBranch: input.baseBranch,
      headBranch: input.headBranch,
      author: input.author,
      evaluatedAt,
      policyId: policy.id,
      policyName: policy.name,
      status,
      riskScore,
      confidenceScore,
      summaryLine,
      deltas,
      ruleResults,
      blockers,
      warnings,
      recommendations,
      changedFilesCount: input.changedFiles.length,
      highRiskChangedFiles,
      introducedCycles: input.introducedCycles ?? [],
    };

    this.auditLog.push({
      auditId: `gate-${input.prNumber}-${input.commitSha.slice(0, 7)}-${this.auditLog.length + 1}`,
      prNumber: input.prNumber,
      commitSha: input.commitSha,
      policyId: policy.id,
      status,
      riskScore,
      blockerCount: blockers.length,
      warningCount: warnings.length,
      evaluatedAt,
    });

    return report;
  }

  private computeRiskScore(
    input: PrEvaluationInput,
    deltas: ComputedPrDeltas,
    blockerCount: number,
    warningCount: number,
  ): number {
    let score = 0;
    score += blockerCount * 22;
    score += warningCount * 8;
    if (deltas.cyclesDelta > 0) score += deltas.cyclesDelta * 20;
    if (deltas.boundaryViolationsDelta > 0) score += deltas.boundaryViolationsDelta * 15;
    if (deltas.complexityDelta > 0) score += deltas.complexityDelta * 4;
    if (deltas.maintainabilityDelta < 0) score += Math.abs(deltas.maintainabilityDelta) * 3;
    if (deltas.duplicateBlocksDelta > 0) score += deltas.duplicateBlocksDelta * 5;

    const hotspotTouches = input.changedFiles.filter((f) => f.isHotspot).length;
    score += hotspotTouches * 4;

    return roundTo(clamp(score, 0, 100), 1);
  }

  private computeConfidenceScore(input: PrEvaluationInput): number {
    let confidence = 70;
    if (input.head.totalModules > 0) confidence += 10;
    if (input.changedFiles.length > 0) confidence += 10;
    if (input.baseline.totalModules > 0) confidence += 10;
    return clamp(confidence, 0, 100);
  }

  private buildSummaryLine(
    status: GateStatus,
    blockers: number,
    warnings: number,
    riskScore: number,
  ): string {
    if (status === 'PASS') {
      return `Quality gate passed with risk score ${riskScore}/100 and 0 blockers.`;
    }
    if (status === 'WARN') {
      return `Quality gate passed with ${warnings} warning(s) (risk score ${riskScore}/100).`;
    }
    return `Quality gate failed: ${blockers} blocker(s), ${warnings} warning(s) (risk score ${riskScore}/100).`;
  }

  private buildRecommendations(
    ruleResults: RuleEvaluationResult[],
    highRiskFiles: PrFileChange[],
    introducedCycles: string[][],
  ): GateRecommendation[] {
    const recs: GateRecommendation[] = [];
    const failedRules = ruleResults.filter((r) => !r.passed);

    for (const rule of failedRules) {
      const priority = rule.severity === 'blocker' ? 'P0' : rule.severity === 'warning' ? 'P1' : 'P2';
      const targetFiles = highRiskFiles.slice(0, 5).map((f) => f.filePath);
      recs.push({
        priority,
        category: rule.category,
        title: `Resolve: ${rule.ruleName}`,
        detail: `${rule.message}. ${rule.remediationHint}`,
        targetFiles,
        estimatedImpact: rule.severity === 'blocker' ? 'Unblocks PR merge' : 'Reduces technical debt',
      });
    }

    if (introducedCycles.length > 0 && !recs.some((r) => r.category === 'architecture')) {
      recs.push({
        priority: 'P0',
        category: 'architecture',
        title: 'Break newly introduced circular dependencies',
        detail: `Detected ${introducedCycles.length} new cycle(s). Extract shared contracts into a leaf module.`,
        targetFiles: introducedCycles[0] ?? [],
        estimatedImpact: 'Restores acyclic module graph',
      });
    }

    return recs.sort((a, b) => a.priority.localeCompare(b.priority));
  }

  /**
   * Generates a rich Markdown PR summary comment suitable for GitHub/GitLab/Bitbucket.
   */
  generatePrComment(report: PrGateReport, options: PrCommentOptions = {}): string {
    const {
      includeBadge = true,
      includeDeltaTable = true,
      includeRuleBreakdown = true,
      includeFileAnnotations = true,
      includeRecommendations = true,
      collapsibleDetails = true,
      maxFileAnnotations = 10,
      observatoryBaseUrl,
    } = options;

    const lines: string[] = [];
    const statusIcon =
      report.status === 'PASS' ? '✅' : report.status === 'WARN' ? '⚠️' : '❌';

    lines.push(`## ${statusIcon} CodeGraph Quality Gate: **${report.status}**`);
    lines.push('');

    if (includeBadge) {
      const color =
        report.status === 'PASS' ? 'brightgreen' : report.status === 'WARN' ? 'yellow' : 'red';
      lines.push(
        `![CodeGraph Gate](https://img.shields.io/badge/CodeGraph-${report.status}-${color}) ` +
          `![Risk Score](https://img.shields.io/badge/Risk-${report.riskScore}%2F100-blue)`,
      );
      lines.push('');
    }

    lines.push(`> ${report.summaryLine}`);
    lines.push('');
    lines.push(
      `**PR:** #${report.prNumber} (${report.headBranch} → ${report.baseBranch}) · ` +
        `**Policy:** ${report.policyName} · **Commit:** \`${report.commitSha.slice(0, 8)}\``,
    );
    lines.push('');

    if (includeDeltaTable) {
      lines.push('### Metric Deltas');
      lines.push('');
      lines.push('| Metric | Delta | Status |');
      lines.push('| --- | ---: | :---: |');
      lines.push(`| Circular Dependencies | ${formatSigned(report.deltas.cyclesDelta)} | ${report.deltas.cyclesDelta <= 0 ? '✅' : '❌'} |`);
      lines.push(`| Avg Complexity | ${formatSigned(report.deltas.complexityDelta)} | ${report.deltas.complexityDelta <= 2 ? '✅' : '⚠️'} |`);
      lines.push(`| Maintainability Index | ${formatSigned(report.deltas.maintainabilityDelta)} | ${report.deltas.maintainabilityDelta >= -3 ? '✅' : '⚠️'} |`);
      lines.push(`| Boundary Violations | ${formatSigned(report.deltas.boundaryViolationsDelta)} | ${report.deltas.boundaryViolationsDelta <= 0 ? '✅' : '❌'} |`);
      lines.push(`| Duplicate Blocks | ${formatSigned(report.deltas.duplicateBlocksDelta)} | ${report.deltas.duplicateBlocksDelta <= 0 ? '✅' : '⚠️'} |`);
      lines.push(`| Hotspots | ${formatSigned(report.deltas.hotspotDelta)} | ${report.deltas.hotspotDelta <= 1 ? '✅' : '⚠️'} |`);
      lines.push('');
    }

    if (report.blockers.length > 0) {
      lines.push('### Blockers');
      lines.push('');
      for (const b of report.blockers) {
        lines.push(`- **${b.title}** (\`${b.actualValue}\` vs threshold \`${b.threshold}\`): ${b.remediationHint}`);
      }
      lines.push('');
    }

    if (includeRuleBreakdown && report.ruleResults.length > 0) {
      if (collapsibleDetails) {
        lines.push('<details>');
        lines.push(`<summary>Rule Evaluation Breakdown (${report.ruleResults.length} rules)</summary>`);
        lines.push('');
      } else {
        lines.push('### Rule Evaluation Breakdown');
        lines.push('');
      }
      lines.push('| Rule | Category | Actual | Threshold | Result |');
      lines.push('| --- | --- | ---: | ---: | :---: |');
      for (const r of report.ruleResults) {
        const icon = r.suppressed ? '🔇' : r.passed ? '✅' : r.severity === 'blocker' ? '❌' : '⚠️';
        lines.push(`| ${r.ruleName} | ${r.category} | ${r.actualValue} | ${r.operator} ${r.threshold} | ${icon} |`);
      }
      lines.push('');
      if (collapsibleDetails) {
        lines.push('</details>');
        lines.push('');
      }
    }

    if (includeFileAnnotations && report.highRiskChangedFiles.length > 0) {
      lines.push('### High-Risk Changed Files');
      lines.push('');
      const slice = report.highRiskChangedFiles.slice(0, maxFileAnnotations);
      for (const f of slice) {
        const compDelta = f.complexityAfter - f.complexityBefore;
        lines.push(
          `- \`${f.filePath}\` (${f.changeType}): complexity ${f.complexityBefore} → ${f.complexityAfter} (${formatSigned(compDelta)})` +
            (f.isHotspot ? ' · 🔥 Hotspot' : '') +
            (f.cyclesInvolved > 0 ? ` · 🔄 ${f.cyclesInvolved} cycle(s)` : ''),
        );
      }
      lines.push('');
    }

    if (includeRecommendations && report.recommendations.length > 0) {
      lines.push('### Recommended Actions');
      lines.push('');
      for (const rec of report.recommendations) {
        lines.push(`1. **[${rec.priority}] ${rec.title}** — ${rec.detail}`);
      }
      lines.push('');
    }

    if (observatoryBaseUrl) {
      lines.push(`[Open in CodeGraph Observatory](${observatoryBaseUrl}/?pr=${report.prNumber})`);
      lines.push('');
    }

    return lines.join('\n').trimEnd() + '\n';
  }

  /**
   * Generates a GitHub Check Run compatible JSON payload.
   */
  generateCheckRunPayload(report: PrGateReport): Record<string, unknown> {
    const conclusion =
      report.status === 'PASS' ? 'success' : report.status === 'WARN' ? 'neutral' : 'failure';
    return {
      name: 'CodeGraph Quality Gate',
      head_sha: report.commitSha,
      status: 'completed',
      conclusion,
      completed_at: report.evaluatedAt,
      output: {
        title: `CodeGraph Gate: ${report.status} (Risk ${report.riskScore}/100)`,
        summary: report.summaryLine,
        text: this.generatePrComment(report, { includeBadge: false, collapsibleDetails: false }),
      },
    };
  }

  compareGateRuns(previous: PrGateReport, current: PrGateReport): GateTrendComparison {
    const prevIds = new Set(previous.blockers.map((b) => b.ruleId));
    const currIds = new Set(current.blockers.map((b) => b.ruleId));

    const resolvedBlockers = [...prevIds].filter((id) => !currIds.has(id));
    const newBlockers = [...currIds].filter((id) => !prevIds.has(id));
    const persistingBlockers = [...currIds].filter((id) => prevIds.has(id));
    const riskScoreDelta = roundTo(current.riskScore - previous.riskScore, 1);

    const improved =
      (previous.status === 'FAIL' && current.status !== 'FAIL') ||
      (riskScoreDelta < 0 && newBlockers.length === 0);

    const summary = improved
      ? `PR quality improved: risk ${previous.riskScore} → ${current.riskScore}, resolved ${resolvedBlockers.length} blocker(s).`
      : `PR quality ${riskScoreDelta > 0 ? 'degraded' : 'unchanged'}: risk ${previous.riskScore} → ${current.riskScore}, ${newBlockers.length} new blocker(s).`;

    return {
      previousStatus: previous.status,
      currentStatus: current.status,
      riskScoreDelta,
      resolvedBlockers,
      newBlockers,
      persistingBlockers,
      improved,
      summary,
    };
  }

  getAuditLog(): GateAuditRecord[] {
    return this.auditLog.map((r) => ({ ...r }));
  }
}

function formatSigned(n: number): string {
  if (!Number.isFinite(n)) return '0';
  return n > 0 ? `+${n}` : `${n}`;
}

export interface PolicyDiffResult {
  addedRules: ThresholdRule[];
  removedRules: ThresholdRule[];
  modifiedRules: Array<{
    ruleId: string;
    field: string;
    before: unknown;
    after: unknown;
  }>;
  suppressionsAdded: number;
  suppressionsRemoved: number;
}

export interface BatchPrSummary {
  totalPrs: number;
  passedCount: number;
  warnedCount: number;
  failedCount: number;
  passRatePct: number;
  avgRiskScore: number;
  topRecurringBlockers: Array<{ ruleId: string; count: number }>;
  reports: PrGateReport[];
}

export function diffPolicies(base: GatePolicyProfile, target: GatePolicyProfile): PolicyDiffResult {
  const baseMap = new Map(base.rules.map((r) => [r.id, r]));
  const targetMap = new Map(target.rules.map((r) => [r.id, r]));

  const addedRules: ThresholdRule[] = [];
  const removedRules: ThresholdRule[] = [];
  const modifiedRules: PolicyDiffResult['modifiedRules'] = [];

  for (const [id, rule] of targetMap.entries()) {
    const prev = baseMap.get(id);
    if (!prev) {
      addedRules.push({ ...rule });
      continue;
    }
    if (prev.threshold !== rule.threshold) {
      modifiedRules.push({ ruleId: id, field: 'threshold', before: prev.threshold, after: rule.threshold });
    }
    if (prev.severity !== rule.severity) {
      modifiedRules.push({ ruleId: id, field: 'severity', before: prev.severity, after: rule.severity });
    }
    if (prev.enabled !== rule.enabled) {
      modifiedRules.push({ ruleId: id, field: 'enabled', before: prev.enabled, after: rule.enabled });
    }
    if (prev.operator !== rule.operator) {
      modifiedRules.push({ ruleId: id, field: 'operator', before: prev.operator, after: rule.operator });
    }
  }

  for (const [id, rule] of baseMap.entries()) {
    if (!targetMap.has(id)) {
      removedRules.push({ ...rule });
    }
  }

  return {
    addedRules,
    removedRules,
    modifiedRules,
    suppressionsAdded: Math.max(0, target.suppressions.length - base.suppressions.length),
    suppressionsRemoved: Math.max(0, base.suppressions.length - target.suppressions.length),
  };
}

export function evaluatePrBatch(
  gatekeeper: CiGatekeeper,
  inputs: PrEvaluationInput[],
  policyOrPreset: GatePolicyProfile | PolicyPresetName = 'standard',
): BatchPrSummary {
  const reports = inputs.map((input) => gatekeeper.evaluatePullRequest(input, policyOrPreset));
  let passedCount = 0;
  let warnedCount = 0;
  let failedCount = 0;
  let totalRisk = 0;
  const blockerCounts = new Map<string, number>();

  for (const r of reports) {
    if (r.status === 'PASS') passedCount++;
    else if (r.status === 'WARN') warnedCount++;
    else failedCount++;
    totalRisk += r.riskScore;
    for (const b of r.blockers) {
      blockerCounts.set(b.ruleId, (blockerCounts.get(b.ruleId) ?? 0) + 1);
    }
  }

  const topRecurringBlockers = [...blockerCounts.entries()]
    .map(([ruleId, count]) => ({ ruleId, count }))
    .sort((a, b) => b.count - a.count);

  return {
    totalPrs: reports.length,
    passedCount,
    warnedCount,
    failedCount,
    passRatePct: reports.length > 0 ? roundTo((passedCount / reports.length) * 100, 1) : 0,
    avgRiskScore: reports.length > 0 ? roundTo(totalRisk / reports.length, 1) : 0,
    topRecurringBlockers,
    reports,
  };
}

export function toSarifAnnotations(report: PrGateReport): Array<Record<string, unknown>> {
  const annotations: Array<Record<string, unknown>> = [];
  for (const rule of report.ruleResults) {
    if (rule.passed) continue;
    const level = rule.severity === 'blocker' ? 'error' : rule.severity === 'warning' ? 'warning' : 'note';
    annotations.push({
      ruleId: rule.ruleId,
      level,
      message: { text: `${rule.message}. ${rule.remediationHint}` },
      properties: {
        category: rule.category,
        actualValue: rule.actualValue,
        threshold: rule.threshold,
        prNumber: report.prNumber,
      },
    });
  }
  return annotations;
}

export interface FileRiskHeatmapEntry {
  filePath: string;
  riskLevel: 'low' | 'medium' | 'high' | 'critical';
  riskPoints: number;
  complexityDelta: number;
  maintainabilityDelta: number;
  reasons: string[];
}

export interface GateAggregateMetrics {
  totalEvaluations: number;
  passRatePct: number;
  warnRatePct: number;
  failRatePct: number;
  avgRiskScore: number;
  maxRiskScore: number;
  minRiskScore: number;
  mostCommonPolicyId: string | null;
}

export function generateFileRiskHeatmap(changedFiles: PrFileChange[]): FileRiskHeatmapEntry[] {
  const entries: FileRiskHeatmapEntry[] = [];
  for (const file of changedFiles) {
    const complexityDelta = roundTo(file.complexityAfter - file.complexityBefore, 2);
    const maintainabilityDelta = roundTo(file.maintainabilityAfter - file.maintainabilityBefore, 2);
    const reasons: string[] = [];
    let points = 0;

    if (file.cyclesInvolved > 0) {
      points += file.cyclesInvolved * 30;
      reasons.push(`Involved in ${file.cyclesInvolved} circular dependency cycle(s)`);
    }
    if (file.boundaryViolations > 0) {
      points += file.boundaryViolations * 25;
      reasons.push(`${file.boundaryViolations} layer boundary violation(s)`);
    }
    if (file.isHotspot) {
      points += 20;
      reasons.push('Known high-churn hotspot');
    }
    if (complexityDelta >= 5) {
      points += complexityDelta * 2;
      reasons.push(`Complexity increased by +${complexityDelta}`);
    }
    if (maintainabilityDelta <= -5) {
      points += Math.abs(maintainabilityDelta) * 2;
      reasons.push(`Maintainability dropped by ${maintainabilityDelta}`);
    }
    if (file.linesAdded >= 300) {
      points += 10;
      reasons.push(`Large diff (+${file.linesAdded} lines)`);
    }

    const clamped = roundTo(clamp(points, 0, 100), 1);
    let riskLevel: FileRiskHeatmapEntry['riskLevel'] = 'low';
    if (clamped >= 70) riskLevel = 'critical';
    else if (clamped >= 45) riskLevel = 'high';
    else if (clamped >= 20) riskLevel = 'medium';

    entries.push({
      filePath: file.filePath,
      riskLevel,
      riskPoints: clamped,
      complexityDelta,
      maintainabilityDelta,
      reasons,
    });
  }
  return entries.sort((a, b) => b.riskPoints - a.riskPoints);
}

export function aggregateGateAuditLog(records: GateAuditRecord[]): GateAggregateMetrics {
  if (records.length === 0) {
    return {
      totalEvaluations: 0,
      passRatePct: 0,
      warnRatePct: 0,
      failRatePct: 0,
      avgRiskScore: 0,
      maxRiskScore: 0,
      minRiskScore: 0,
      mostCommonPolicyId: null,
    };
  }

  let passCount = 0;
  let warnCount = 0;
  let failCount = 0;
  let riskSum = 0;
  let maxRisk = -Infinity;
  let minRisk = Infinity;
  const policyCounts = new Map<string, number>();

  for (const r of records) {
    if (r.status === 'PASS') passCount++;
    else if (r.status === 'WARN') warnCount++;
    else failCount++;

    riskSum += r.riskScore;
    if (r.riskScore > maxRisk) maxRisk = r.riskScore;
    if (r.riskScore < minRisk) minRisk = r.riskScore;
    policyCounts.set(r.policyId, (policyCounts.get(r.policyId) ?? 0) + 1);
  }

  let mostCommonPolicyId: string | null = null;
  let bestCount = -1;
  for (const [policyId, count] of policyCounts.entries()) {
    if (count > bestCount) {
      bestCount = count;
      mostCommonPolicyId = policyId;
    }
  }

  const n = records.length;
  return {
    totalEvaluations: n,
    passRatePct: roundTo((passCount / n) * 100, 1),
    warnRatePct: roundTo((warnCount / n) * 100, 1),
    failRatePct: roundTo((failCount / n) * 100, 1),
    avgRiskScore: roundTo(riskSum / n, 1),
    maxRiskScore: maxRisk,
    minRiskScore: minRisk,
    mostCommonPolicyId,
  };
}

export interface PolicyComplianceResult {
  standard: 'enterprise' | 'oss' | 'minimal';
  compliant: boolean;
  missingRequirements: string[];
  score: number;
}

export function checkPolicyCompliance(
  policy: GatePolicyProfile,
  standard: PolicyComplianceResult['standard'] = 'enterprise',
): PolicyComplianceResult {
  const missing: string[] = [];
  const enabledRules = new Map(policy.rules.filter((r) => r.enabled).map((r) => [r.id, r]));

  if (!enabledRules.has('no-new-cycles')) {
    missing.push('Must enable "no-new-cycles" rule');
  }
  if (standard === 'enterprise' || standard === 'oss') {
    if (!enabledRules.has('no-boundary-violations')) {
      missing.push('Must enable "no-boundary-violations" rule');
    }
    if (!enabledRules.has('maintainability-floor')) {
      missing.push('Must enable "maintainability-floor" rule');
    }
  }
  if (standard === 'enterprise') {
    if (policy.maxAllowedRiskScore > 65) {
      missing.push(`maxAllowedRiskScore (${policy.maxAllowedRiskScore}) exceeds enterprise limit of 65`);
    }
    if (policy.suppressions.length > 5) {
      missing.push(`Too many active suppressions (${policy.suppressions.length} > 5)`);
    }
  }

  const score = Math.max(0, 100 - missing.length * 25);
  return {
    standard,
    compliant: missing.length === 0,
    missingRequirements: missing,
    score,
  };
}

export function renderPrCommentHtml(report: PrGateReport): string {
  const badgeColor =
    report.status === 'PASS' ? '#16a34a' : report.status === 'WARN' ? '#ca8a04' : '#dc2626';
  const rows = report.ruleResults
    .map(
      (r) =>
        `<tr><td>${escapeHtml(r.ruleName)}</td><td>${escapeHtml(r.category)}</td>` +
        `<td>${r.actualValue}</td><td>${escapeHtml(r.operator)} ${r.threshold}</td>` +
        `<td>${r.passed ? 'PASS' : 'FAIL'}</td></tr>`,
    )
    .join('\n');

  return [
    `<div class="codegraph-gate-report" data-status="${report.status}">`,
    `  <h2>CodeGraph Quality Gate: <span style="color:${badgeColor}">${report.status}</span></h2>`,
    `  <p>${escapeHtml(report.summaryLine)}</p>`,
    `  <p>PR #${report.prNumber} (${escapeHtml(report.headBranch)} &rarr; ${escapeHtml(report.baseBranch)})</p>`,
    `  <table>`,
    `    <thead><tr><th>Rule</th><th>Category</th><th>Actual</th><th>Threshold</th><th>Result</th></tr></thead>`,
    `    <tbody>`,
    rows,
    `    </tbody>`,
    `  </table>`,
    `</div>`,
  ].join('\n');
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export interface SlackBlockKitPayload {
  text: string;
  blocks: Array<Record<string, unknown>>;
}

export function formatGateSlackPayload(report: PrGateReport): SlackBlockKitPayload {
  const emoji =
    report.status === 'PASS'
      ? ':white_check_mark:'
      : report.status === 'WARN'
        ? ':warning:'
        : ':x:';
  const text = `${emoji} PR #${report.prNumber} (${report.repository}): Quality Gate ${report.status} (Risk ${report.riskScore}/100)`;

  const blocks: Array<Record<string, unknown>> = [
    {
      type: 'header',
      text: {
        type: 'plain_text',
        text: `CodeGraph Gate: ${report.status} — PR #${report.prNumber}`,
      },
    },
    {
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: `*${report.prTitle}*\n${report.summaryLine}`,
      },
    },
    {
      type: 'section',
      fields: [
        { type: 'mrkdwn', text: `*Author:*\n${report.author}` },
        { type: 'mrkdwn', text: `*Policy:*\n${report.policyName}` },
        { type: 'mrkdwn', text: `*Risk Score:*\n${report.riskScore}/100` },
        { type: 'mrkdwn', text: `*Blockers / Warnings:*\n${report.blockers.length} / ${report.warnings.length}` },
      ],
    },
  ];

  if (report.blockers.length > 0) {
    const blockerText = report.blockers
      .slice(0, 5)
      .map((b) => `• *${b.title}*: ${b.actualValue} (limit ${b.threshold})`)
      .join('\n');
    blocks.push({
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: `*Top Blockers:*\n${blockerText}`,
      },
    });
  }

  return { text, blocks };
}

export function suggestPolicyPreset(snapshot: PrMetricSnapshot): {
  recommendedPreset: PolicyPresetName;
  rationale: string;
} {
  if (snapshot.totalModules >= 50 && snapshot.cyclesCount === 0 && snapshot.maintainabilityIndex >= 70) {
    return {
      recommendedPreset: 'strict',
      rationale: 'Large, healthy repository with zero cycles is ready for strict production gating.',
    };
  }
  if (snapshot.cyclesCount > 3 || snapshot.maintainabilityIndex < 50) {
    return {
      recommendedPreset: 'lenient',
      rationale: 'Repository has existing technical debt; start with lenient gating while refactoring.',
    };
  }
  if (snapshot.boundaryViolations > 0) {
    return {
      recommendedPreset: 'architecture-only',
      rationale: 'Active layer boundary violations detected; prioritize architectural isolation.',
    };
  }
  return {
    recommendedPreset: 'standard',
    rationale: 'Balanced standard gate fits current repository size and health profile.',
  };
}

export interface PresetComparisonEntry {
  preset: PolicyPresetName;
  status: GateStatus;
  riskScore: number;
  blockerCount: number;
  warningCount: number;
}

export function evaluateAcrossPresets(
  gatekeeper: CiGatekeeper,
  input: PrEvaluationInput,
): PresetComparisonEntry[] {
  const presets = gatekeeper.policyEngine.listPresets();
  return presets.map((preset) => {
    const report = gatekeeper.evaluatePullRequest(input, preset);
    return {
      preset,
      status: report.status,
      riskScore: report.riskScore,
      blockerCount: report.blockers.length,
      warningCount: report.warnings.length,
    };
  });
}

export function formatPrDiffSummary(files: PrFileChange[]): string {
  if (files.length === 0) return 'No files changed.';
  let totalAdded = 0;
  let totalDeleted = 0;
  let hotspotCount = 0;
  for (const f of files) {
    totalAdded += f.linesAdded;
    totalDeleted += f.linesDeleted;
    if (f.isHotspot) hotspotCount++;
  }
  return (
    `${files.length} file(s) changed (+${totalAdded} / -${totalDeleted} lines), ` +
    `${hotspotCount} hotspot(s) touched.`
  );
}

export interface GatePolicySummary {
  id: string;
  name: string;
  enabledRulesCount: number;
  blockerRulesCount: number;
  warningRulesCount: number;
  infoRulesCount: number;
  activeSuppressionsCount: number;
}

export function summarizePolicy(policy: GatePolicyProfile): GatePolicySummary {
  const enabled = policy.rules.filter((r) => r.enabled);
  return {
    id: policy.id,
    name: policy.name,
    enabledRulesCount: enabled.length,
    blockerRulesCount: enabled.filter((r) => r.severity === 'blocker').length,
    warningRulesCount: enabled.filter((r) => r.severity === 'warning').length,
    infoRulesCount: enabled.filter((r) => r.severity === 'info').length,
    activeSuppressionsCount: policy.suppressions.length,
  };
}

export function formatGateBadgeSvg(report: PrGateReport): string {
  const color =
    report.status === 'PASS' ? '#16a34a' : report.status === 'WARN' ? '#ca8a04' : '#dc2626';
  const label = `CodeGraph: ${report.status} (${report.riskScore})`;
  const width = Math.max(140, label.length * 7 + 20);
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="24" role="img" aria-label="${label}">`,
    `  <rect width="${width}" height="24" rx="4" fill="${color}" />`,
    `  <text x="${Math.round(width / 2)}" y="16" fill="#ffffff" font-family="sans-serif" font-size="12" text-anchor="middle">${label}</text>`,
    `</svg>`,
  ].join('\n');
}

export function createCustomRule(
  id: string,
  name: string,
  metric: MetricKey,
  operator: MetricOperator,
  threshold: number,
  severity: GateSeverity = 'warning',
  category: ThresholdRule['category'] = 'complexity',
): ThresholdRule {
  return {
    id,
    name,
    description: `Custom rule for ${metric} ${operator} ${threshold}`,
    metric,
    operator,
    threshold,
    severity,
    enabled: true,
    category,
    remediationHint: `Adjust code so ${metric} satisfies ${operator} ${threshold}.`,
  };
}

export function buildDomainPolicyTemplate(
  domain: 'frontend-spa' | 'backend-api' | 'monorepo-core' | 'cli-tool',
  engine: ThresholdPolicyEngine,
): GatePolicyProfile {
  const base = engine.getPreset('standard');
  switch (domain) {
    case 'frontend-spa':
      return engine.mergePolicyOverrides(base, {
        id: 'template-frontend-spa',
        name: 'Frontend SPA Quality Gate',
        ruleOverrides: [
          { id: 'max-cyclomatic-complexity', threshold: 20 },
          { id: 'max-fan-out', threshold: 25 },
        ],
      });
    case 'backend-api':
      return engine.mergePolicyOverrides(base, {
        id: 'template-backend-api',
        name: 'Backend API Quality Gate',
        ruleOverrides: [
          { id: 'no-boundary-violations', severity: 'blocker' },
          { id: 'maintainability-floor', threshold: 60 },
        ],
      });
    case 'monorepo-core':
      return engine.mergePolicyOverrides(base, {
        id: 'template-monorepo-core',
        name: 'Monorepo Core Package Gate',
        failOnWarnings: true,
        maxAllowedRiskScore: 50,
        ruleOverrides: [
          { id: 'no-new-cycles', severity: 'blocker' },
          { id: 'jsdoc-coverage-floor', threshold: 70, severity: 'warning' },
        ],
      });
    case 'cli-tool':
      return engine.mergePolicyOverrides(base, {
        id: 'template-cli-tool',
        name: 'CLI Tool Quality Gate',
        ruleOverrides: [
          { id: 'max-cyclomatic-complexity', threshold: 28 },
          { id: 'jsdoc-coverage-floor', threshold: 30 },
        ],
      });
  }
}

export function exportPolicyCatalogMarkdown(engine: ThresholdPolicyEngine): string {
  const presets = engine.listPresets();
  const lines: string[] = ['# CodeGraph Gate Policy Catalog', ''];
  for (const preset of presets) {
    const policy = engine.getPreset(preset);
    const summary = summarizePolicy(policy);
    lines.push(`## ${policy.name} (\`${preset}\`)`);
    lines.push('');
    lines.push(policy.description);
    lines.push('');
    lines.push(
      `- **Enabled Rules:** ${summary.enabledRulesCount} (${summary.blockerRulesCount} blockers, ${summary.warningRulesCount} warnings, ${summary.infoRulesCount} info)`,
    );
    lines.push(`- **Fail on Warnings:** ${policy.failOnWarnings ? 'Yes' : 'No'}`);
    lines.push(`- **Max Allowed Risk Score:** ${policy.maxAllowedRiskScore}`);
    lines.push('');
  }
  return lines.join('\n').trimEnd() + '\n';
}

export function clonePolicy(policy: GatePolicyProfile, newId?: string): GatePolicyProfile {
  return {
    ...policy,
    id: newId ?? policy.id,
    rules: cloneRules(policy.rules),
    suppressions: policy.suppressions.map((s) => ({ ...s })),
  };
}

export function setRuleEnabled(
  policy: GatePolicyProfile,
  ruleId: string,
  enabled: boolean,
): GatePolicyProfile {
  const next = clonePolicy(policy);
  const target = next.rules.find((r) => r.id === ruleId);
  if (target) target.enabled = enabled;
  return next;
}

export function setRuleThreshold(
  policy: GatePolicyProfile,
  ruleId: string,
  threshold: number,
): GatePolicyProfile {
  const next = clonePolicy(policy);
  const target = next.rules.find((r) => r.id === ruleId);
  if (target && Number.isFinite(threshold)) target.threshold = threshold;
  return next;
}

export function formatGateStatusText(report: PrGateReport): string {
  const parts = [
    `PR #${report.prNumber}: ${report.status}`,
    `Risk ${report.riskScore}/100`,
    `Blockers ${report.blockers.length}`,
    `Warnings ${report.warnings.length}`,
  ];
  return parts.join(' | ');
}

export function getFailedRules(report: PrGateReport): RuleEvaluationResult[] {
  return report.ruleResults.filter((r) => !r.passed);
}

export function getPassedRules(report: PrGateReport): RuleEvaluationResult[] {
  return report.ruleResults.filter((r) => r.passed);
}

export function hasBlockingFailures(report: PrGateReport): boolean {
  return report.blockers.length > 0 || report.status === 'FAIL';
}

export function countSuppressedRules(report: PrGateReport): number {
  return report.ruleResults.filter((r) => r.suppressed).length;
}

export function isGatePassing(report: PrGateReport): boolean {
  return report.status === 'PASS';
}

export function isGateWarning(report: PrGateReport): boolean {
  return report.status === 'WARN';
}

export function isGateFailing(report: PrGateReport): boolean {
  return report.status === 'FAIL';
}
