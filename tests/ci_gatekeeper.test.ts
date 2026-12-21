import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  CiGatekeeper,
  ThresholdPolicyEngine,
  compareMetric,
  computePrDeltas,
  type GatePolicyProfile,
  type PrEvaluationInput,
  type PrMetricSnapshot,
} from '../src/query/ci_gatekeeper.ts';
import {
  RepoBenchmarkAnalyzer,
  linearRegression,
  pearsonCorrelation,
  type CommitSnapshotPoint,
  type HotspotHistoryEntry,
} from '../src/query/repo_benchmarks.ts';

function makeSnapshot(overrides: Partial<PrMetricSnapshot> = {}): PrMetricSnapshot {
  return {
    cyclesCount: 0,
    maxComplexity: 12,
    avgComplexity: 5.0,
    maintainabilityIndex: 76.0,
    boundaryViolations: 0,
    duplicateBlocks: 0,
    hotspotCount: 1,
    orphanModules: 0,
    jsdocCoveragePct: 65,
    highRiskFiles: 0,
    fanOutMax: 8,
    totalModules: 24,
    totalLines: 3200,
    ...overrides,
  };
}

function makePrInput(overrides: Partial<PrEvaluationInput> = {}): PrEvaluationInput {
  return {
    prNumber: 42,
    prTitle: 'feat: add caching layer',
    author: 'alice',
    baseBranch: 'main',
    headBranch: 'feat/cache',
    commitSha: 'abc1234567890def',
    repository: 'acme/codegraph',
    timestamp: '2026-12-01T10:00:00.000Z',
    baseline: makeSnapshot(),
    head: makeSnapshot(),
    changedFiles: [
      {
        filePath: 'src/cache/store.ts',
        changeType: 'added',
        linesAdded: 120,
        linesDeleted: 0,
        complexityBefore: 0,
        complexityAfter: 6,
        maintainabilityBefore: 100,
        maintainabilityAfter: 82,
        isHotspot: false,
        cyclesInvolved: 0,
        boundaryViolations: 0,
      },
    ],
    ...overrides,
  };
}

function makeCommitSeries(count: number, mode: 'improving' | 'degrading' | 'stable'): CommitSnapshotPoint[] {
  const points: CommitSnapshotPoint[] = [];
  for (let i = 0; i < count; i++) {
    const day = String(i + 1).padStart(2, '0');
    let avgComplexity = 6.0;
    let maintainabilityIndex = 75.0;
    let cyclesCount = 0;
    if (mode === 'improving') {
      avgComplexity = 10.0 - i * 0.4;
      maintainabilityIndex = 65.0 + i * 1.2;
    } else if (mode === 'degrading') {
      avgComplexity = 5.0 + i * 0.6 + (i > 3 ? (i - 3) * 0.3 : 0);
      maintainabilityIndex = 80.0 - i * 2.5;
      cyclesCount = i >= 4 ? 1 : 0;
    }
    points.push({
      commitSha: `commit-${i}-abcdef`,
      timestamp: `2026-11-${day}T12:00:00.000Z`,
      totalModules: 20 + i,
      totalLines: 2500 + i * 100,
      avgComplexity: Math.round(avgComplexity * 100) / 100,
      maxComplexity: Math.round((avgComplexity * 2.2) * 100) / 100,
      maintainabilityIndex: Math.round(maintainabilityIndex * 100) / 100,
      cyclesCount,
      boundaryViolations: mode === 'degrading' && i >= 5 ? 2 : 0,
      duplicateBlocks: mode === 'degrading' ? i : 0,
      hotspotCount: mode === 'degrading' ? Math.floor(i / 2) : 1,
    });
  }
  return points;
}

describe('CI Gatekeeper & ThresholdPolicyEngine', () => {
  it('evaluates metric operators and PR deltas accurately', () => {
    assert.equal(compareMetric(5, '<=', 5), true);
    assert.equal(compareMetric(6, '<=', 5), false);
    assert.equal(compareMetric(5, '<', 5), false);
    assert.equal(compareMetric(5, '>=', 5), true);
    assert.equal(compareMetric(6, '>', 5), true);
    assert.equal(compareMetric(5, '==', 5), true);
    assert.equal(compareMetric(5, '!=', 6), true);
    assert.equal(compareMetric(Number.NaN, '<=', 5), false);

    const deltas = computePrDeltas(
      makeSnapshot({ cyclesCount: 1, avgComplexity: 5.0, maintainabilityIndex: 75 }),
      makeSnapshot({ cyclesCount: 2, avgComplexity: 6.5, maintainabilityIndex: 71 }),
    );
    assert.equal(deltas.cyclesDelta, 1);
    assert.equal(deltas.complexityDelta, 1.5);
    assert.equal(deltas.maintainabilityDelta, -4);
  });

  it('passes a clean PR under standard preset and records audit log', () => {
    const gatekeeper = new CiGatekeeper();
    const report = gatekeeper.evaluatePullRequest(makePrInput(), 'standard');

    assert.equal(report.status, 'PASS');
    assert.equal(report.blockers.length, 0);
    assert.equal(report.warnings.length, 0);
    assert.ok(report.riskScore <= 10);
    assert.equal(report.confidenceScore, 100);
    assert.equal(gatekeeper.getAuditLog().length, 1);
  });

  it('fails a PR introducing circular dependencies and boundary violations', () => {
    const gatekeeper = new CiGatekeeper();
    const input = makePrInput({
      head: makeSnapshot({
        cyclesCount: 2,
        boundaryViolations: 3,
        maintainabilityIndex: 50,
      }),
      introducedCycles: [['src/a.ts', 'src/b.ts', 'src/a.ts']],
      changedFiles: [
        {
          filePath: 'src/a.ts',
          changeType: 'modified',
          linesAdded: 80,
          linesDeleted: 10,
          complexityBefore: 8,
          complexityAfter: 18,
          maintainabilityBefore: 72,
          maintainabilityAfter: 54,
          isHotspot: true,
          cyclesInvolved: 1,
          boundaryViolations: 2,
        },
      ],
    });

    const report = gatekeeper.evaluatePullRequest(input, 'standard');
    assert.equal(report.status, 'FAIL');
    assert.ok(report.blockers.length >= 2);
    assert.ok(report.recommendations.some((r) => r.priority === 'P0'));
    assert.equal(report.highRiskChangedFiles.length, 1);
  });

  it('supports rule suppressions with expiry and ignores expired waivers', () => {
    const engine = new ThresholdPolicyEngine();
    const base = engine.getPreset('standard');
    const withWaiver = engine.mergePolicyOverrides(base, {
      id: 'waived-policy',
      suppressions: [
        {
          ruleId: 'no-new-cycles',
          reason: 'Temporary migration bridge',
          approvedBy: 'tech-lead',
          expiresAt: '2027-01-01T00:00:00.000Z',
        },
      ],
    });

    const gatekeeper = new CiGatekeeper(engine);
    const input = makePrInput({
      timestamp: '2026-12-01T10:00:00.000Z',
      head: makeSnapshot({ cyclesCount: 1 }),
    });

    const waivedReport = gatekeeper.evaluatePullRequest(input, withWaiver);
    assert.equal(waivedReport.blockers.length, 0);
    const cycleRule = waivedReport.ruleResults.find((r) => r.ruleId === 'no-new-cycles');
    assert.equal(cycleRule?.suppressed, true);
    assert.equal(cycleRule?.passed, true);

    const expiredReport = gatekeeper.evaluatePullRequest(
      makePrInput({
        timestamp: '2027-06-01T10:00:00.000Z',
        head: makeSnapshot({ cyclesCount: 1 }),
      }),
      withWaiver,
    );
    assert.equal(expiredReport.status, 'FAIL');
    assert.equal(expiredReport.blockers.length, 1);
  });

  it('validates custom policies and round-trips policy JSON', () => {
    const engine = new ThresholdPolicyEngine();
    assert.deepEqual(engine.listPresets(), [
      'standard',
      'strict',
      'lenient',
      'security-focused',
      'architecture-only',
    ]);

    const strict = engine.getPreset('strict');
    const json = engine.exportPolicyJson(strict);
    const parsed = engine.parsePolicyJson(json);
    assert.equal(parsed.id, strict.id);
    assert.equal(parsed.rules.length, strict.rules.length);

    const invalid: GatePolicyProfile = {
      ...strict,
      id: '',
      maxAllowedRiskScore: 150,
    };
    const errors = engine.validatePolicy(invalid);
    assert.ok(errors.length >= 2);
  });

  it('generates PR Markdown comments, GitHub Check Run payloads, and compares runs', () => {
    const gatekeeper = new CiGatekeeper();
    const failing = gatekeeper.evaluatePullRequest(
      makePrInput({
        head: makeSnapshot({ cyclesCount: 1, boundaryViolations: 1 }),
      }),
      'standard',
    );
    const passing = gatekeeper.evaluatePullRequest(makePrInput(), 'standard');

    const markdown = gatekeeper.generatePrComment(failing, {
      observatoryBaseUrl: 'http://localhost:4173',
    });
    assert.ok(markdown.includes('CodeGraph Quality Gate: **FAIL**'));
    assert.ok(markdown.includes('Metric Deltas'));
    assert.ok(markdown.includes('Blockers'));
    assert.ok(markdown.includes('http://localhost:4173/?pr=42'));

    const checkRun = gatekeeper.generateCheckRunPayload(passing);
    assert.equal(checkRun.conclusion, 'success');
    assert.equal(checkRun.status, 'completed');

    const comparison = gatekeeper.compareGateRuns(failing, passing);
    assert.equal(comparison.improved, true);
    assert.ok(comparison.resolvedBlockers.includes('no-new-cycles'));
  });
});

describe('RepoBenchmarkAnalyzer & Historical Trends', () => {
  it('computes linear regression and Pearson correlation accurately', () => {
    const reg = linearRegression([2, 4, 6, 8]);
    assert.ok(Math.abs(reg.slope - 2) < 1e-9);
    assert.ok(Math.abs(reg.intercept - 2) < 1e-9);

    const r = pearsonCorrelation([1, 2, 3, 4], [10, 20, 30, 40]);
    assert.ok(Math.abs(r - 1) < 1e-9);
  });

  it('classifies improving and degrading complexity velocity', () => {
    const analyzer = new RepoBenchmarkAnalyzer();
    const improving = analyzer.analyzeCommitTrends(makeCommitSeries(8, 'improving'));
    assert.equal(improving.overallTrend, 'IMPROVING');
    assert.equal(improving.velocity.classification, 'IMPROVING');
    assert.ok(improving.healthScore > 65);

    const degrading = analyzer.analyzeCommitTrends(makeCommitSeries(8, 'degrading'));
    assert.equal(degrading.overallTrend, 'DEGRADING');
    assert.equal(degrading.velocity.classification, 'ACCELERATING_DEBT');
    assert.ok(degrading.regressionWindows.length >= 1);
    assert.equal(degrading.forecast.projectedTrend, 'DEGRADING');
    assert.ok(degrading.forecast.points.length === 5);
  });

  it('scores hotspot stability across ROCK_SOLID and CHRONIC_HOTSPOT tiers', () => {
    const analyzer = new RepoBenchmarkAnalyzer();
    const entries: HotspotHistoryEntry[] = [
      {
        filePath: 'src/core/engine.ts',
        commitSha: 'c1',
        timestamp: '2026-11-01T00:00:00Z',
        complexity: 28,
        churnLines: 180,
        riskScore: 85,
        isHotspot: true,
      },
      {
        filePath: 'src/core/engine.ts',
        commitSha: 'c2',
        timestamp: '2026-11-02T00:00:00Z',
        complexity: 34,
        churnLines: 220,
        riskScore: 90,
        isHotspot: true,
      },
      {
        filePath: 'src/utils/format.ts',
        commitSha: 'c1',
        timestamp: '2026-11-01T00:00:00Z',
        complexity: 3,
        churnLines: 10,
        riskScore: 10,
        isHotspot: false,
      },
      {
        filePath: 'src/utils/format.ts',
        commitSha: 'c2',
        timestamp: '2026-11-02T00:00:00Z',
        complexity: 3,
        churnLines: 5,
        riskScore: 10,
        isHotspot: false,
      },
    ];

    const scores = analyzer.scoreHotspotStability(entries);
    assert.equal(scores.length, 2);
    assert.equal(scores[0].filePath, 'src/core/engine.ts');
    assert.equal(scores[0].tier, 'CHRONIC_HOTSPOT');
    assert.equal(scores[1].filePath, 'src/utils/format.ts');
    assert.equal(scores[1].tier, 'ROCK_SOLID');

    const corr = analyzer.computeChurnCorrelation(entries);
    assert.equal(corr.interpretation, 'strong_positive');
  });

  it('compares two benchmark reports and renders Markdown', () => {
    const analyzer = new RepoBenchmarkAnalyzer();
    const baseline = analyzer.analyzeCommitTrends(makeCommitSeries(6, 'degrading'));
    const target = analyzer.analyzeCommitTrends(makeCommitSeries(6, 'improving'));

    const comparison = analyzer.compareBenchmarks(baseline, target);
    assert.equal(comparison.overallTrend, 'IMPROVING');

    const md = analyzer.renderBenchmarkMarkdown(target);
    assert.ok(md.includes('# CodeGraph Repository Benchmark Report'));
    assert.ok(md.includes('## Complexity Velocity'));
    assert.ok(md.includes('## Forecast'));
  });
});

import {
  diffPolicies,
  evaluatePrBatch,
  toSarifAnnotations,
} from '../src/query/ci_gatekeeper.ts';
import {
  assessReleaseReadiness,
  computeRollingBenchmarks,
} from '../src/query/repo_benchmarks.ts';

describe('Policy Diff, Batch Evaluation, SARIF & Release Readiness', () => {
  it('diffs two policies and evaluates PR batches with SARIF annotations', () => {
    const engine = new ThresholdPolicyEngine();
    const standard = engine.getPreset('standard');
    const strict = engine.getPreset('strict');
    const diff = diffPolicies(standard, strict);
    assert.ok(diff.modifiedRules.length >= 3);

    const gatekeeper = new CiGatekeeper(engine);
    const batch = evaluatePrBatch(gatekeeper, [
      makePrInput({ prNumber: 1 }),
      makePrInput({ prNumber: 2, head: makeSnapshot({ cyclesCount: 1 }) }),
    ]);
    assert.equal(batch.totalPrs, 2);
    assert.equal(batch.passedCount, 1);
    assert.equal(batch.failedCount, 1);
    assert.equal(batch.passRatePct, 50);
    assert.equal(batch.topRecurringBlockers[0]?.ruleId, 'no-new-cycles');

    const sarif = toSarifAnnotations(batch.reports[1]);
    assert.ok(sarif.length >= 1);
    assert.equal(sarif[0].level, 'error');
  });

  it('computes rolling benchmarks and assesses release readiness', () => {
    const analyzer = new RepoBenchmarkAnalyzer();
    const improvingSeries = makeCommitSeries(6, 'improving');
    const rolling = computeRollingBenchmarks(improvingSeries, 3);
    assert.equal(rolling.length, 6);
    assert.equal(rolling[0].windowSize, 1);
    assert.equal(rolling[5].windowSize, 3);

    const improvingReport = analyzer.analyzeCommitTrends(improvingSeries);
    const ready = assessReleaseReadiness(improvingReport, 60);
    assert.equal(ready.ready, true);
    assert.equal(ready.blockingReasons.length, 0);

    const degradingReport = analyzer.analyzeCommitTrends(makeCommitSeries(8, 'degrading'));
    const blocked = assessReleaseReadiness(degradingReport, 75);
    assert.equal(blocked.ready, false);
    assert.ok(blocked.blockingReasons.length >= 2);
  });
});

import {
  aggregateGateAuditLog,
  generateFileRiskHeatmap,
} from '../src/query/ci_gatekeeper.ts';
import {
  detectCommitAnomalies,
  profileAuthorContributions,
} from '../src/query/repo_benchmarks.ts';

describe('File Risk Heatmap, Audit Aggregation, Anomalies & Author Profiles', () => {
  it('generates file risk heatmap and aggregates gate audit logs', () => {
    const heatmap = generateFileRiskHeatmap([
      {
        filePath: 'src/hot.ts',
        changeType: 'modified',
        linesAdded: 350,
        linesDeleted: 20,
        complexityBefore: 10,
        complexityAfter: 20,
        maintainabilityBefore: 70,
        maintainabilityAfter: 58,
        isHotspot: true,
        cyclesInvolved: 1,
        boundaryViolations: 1,
      },
      {
        filePath: 'src/clean.ts',
        changeType: 'modified',
        linesAdded: 10,
        linesDeleted: 2,
        complexityBefore: 3,
        complexityAfter: 3,
        maintainabilityBefore: 85,
        maintainabilityAfter: 85,
        isHotspot: false,
        cyclesInvolved: 0,
        boundaryViolations: 0,
      },
    ]);

    assert.equal(heatmap.length, 2);
    assert.equal(heatmap[0].filePath, 'src/hot.ts');
    assert.equal(heatmap[0].riskLevel, 'critical');
    assert.equal(heatmap[1].riskLevel, 'low');

    const gatekeeper = new CiGatekeeper();
    gatekeeper.evaluatePullRequest(makePrInput({ prNumber: 101 }), 'standard');
    gatekeeper.evaluatePullRequest(
      makePrInput({ prNumber: 102, head: makeSnapshot({ cyclesCount: 1 }) }),
      'standard',
    );
    const agg = aggregateGateAuditLog(gatekeeper.getAuditLog());
    assert.equal(agg.totalEvaluations, 2);
    assert.equal(agg.passRatePct, 50);
    assert.equal(agg.failRatePct, 50);
    assert.equal(agg.mostCommonPolicyId, 'preset-standard');
  });

  it('detects commit anomalies and profiles author contributions', () => {
    const series = makeCommitSeries(8, 'stable').map((s, idx) => ({
      ...s,
      author: idx % 2 === 0 ? 'alice' : 'bob',
      avgComplexity: idx === 5 ? 25 : s.avgComplexity,
    }));

    const anomalies = detectCommitAnomalies(series, 1.5);
    assert.ok(anomalies.length >= 1);
    assert.equal(anomalies[0].metric, 'avgComplexity');
    assert.equal(anomalies[0].direction, 'spike');

    const profiles = profileAuthorContributions(series);
    assert.equal(profiles.length, 2);
  });
});

import {
  checkPolicyCompliance,
  renderPrCommentHtml,
} from '../src/query/ci_gatekeeper.ts';
import {
  compareBranches,
  estimateTechnicalDebt,
  exportBenchmarksCsv,
} from '../src/query/repo_benchmarks.ts';

describe('Compliance, HTML Rendering, Debt Estimation & CSV Export', () => {
  it('checks policy compliance and renders HTML PR comment', () => {
    const engine = new ThresholdPolicyEngine();
    const strict = engine.getPreset('strict');
    const lenient = engine.getPreset('lenient');

    const strictCompliance = checkPolicyCompliance(strict, 'enterprise');
    assert.equal(strictCompliance.compliant, true);
    assert.equal(strictCompliance.score, 100);

    const lenientCompliance = checkPolicyCompliance(lenient, 'enterprise');
    assert.equal(lenientCompliance.compliant, false);
    assert.ok(lenientCompliance.missingRequirements.length >= 1);

    const gatekeeper = new CiGatekeeper(engine);
    const report = gatekeeper.evaluatePullRequest(makePrInput(), 'standard');
    const html = renderPrCommentHtml(report);
    assert.ok(html.includes('class="codegraph-gate-report"'));
    assert.ok(html.includes('PASS'));
  });

  it('estimates technical debt, exports CSV, and compares branches', () => {
    const series = makeCommitSeries(4, 'degrading');
    const debt = estimateTechnicalDebt(series[series.length - 1], 100);
    assert.ok(debt.totalDebtHours > 0);
    assert.equal(debt.estimatedCostUsd, Math.round(debt.totalDebtHours * 100 * 100) / 100);

    const csv = exportBenchmarksCsv(series);
    const lines = csv.trim().split('\n');
    assert.equal(lines.length, 5);
    assert.ok(lines[0].startsWith('commitSha,timestamp,totalModules'));

    const matrix = compareBranches({
      main: makeCommitSeries(5, 'improving'),
      legacy: makeCommitSeries(5, 'degrading'),
    });
    assert.equal(matrix.length, 2);
    assert.equal(matrix[0].branch, 'main');
  });
});

import {
  formatGateSlackPayload,
  suggestPolicyPreset,
} from '../src/query/ci_gatekeeper.ts';
import {
  evaluateHealthSlo,
  trackHotspotMigration,
} from '../src/query/repo_benchmarks.ts';

describe('Slack Notifications, Policy Suggester, Health SLO & Hotspot Migration', () => {
  it('formats Slack Block Kit payload and suggests policy presets', () => {
    const gatekeeper = new CiGatekeeper();
    const report = gatekeeper.evaluatePullRequest(
      makePrInput({ head: makeSnapshot({ cyclesCount: 1 }) }),
      'standard',
    );
    const slack = formatGateSlackPayload(report);
    assert.ok(slack.text.includes('FAIL'));
    assert.ok(slack.blocks.length >= 4);

    const strictSuggestion = suggestPolicyPreset(
      makeSnapshot({ totalModules: 60, cyclesCount: 0, maintainabilityIndex: 75 }),
    );
    assert.equal(strictSuggestion.recommendedPreset, 'strict');

    const lenientSuggestion = suggestPolicyPreset(
      makeSnapshot({ cyclesCount: 5, maintainabilityIndex: 42 }),
    );
    assert.equal(lenientSuggestion.recommendedPreset, 'lenient');
  });

  it('evaluates Health SLO compliance and tracks hotspot migration', () => {
    const series = makeCommitSeries(6, 'improving');
    const slo = evaluateHealthSlo(
      series,
      { name: 'Production Health SLO', minMaintainability: 60, maxCycles: 0, maxAvgComplexity: 12 },
      90,
    );
    assert.equal(slo.status, 'HEALTHY');
    assert.equal(slo.compliancePct, 100);

    const migration = trackHotspotMigration(
      [
        { filePath: 'src/a.ts', commitSha: '1', timestamp: '2026-11-01T00:00:00Z', complexity: 20, churnLines: 50, riskScore: 80, isHotspot: true },
        { filePath: 'src/b.ts', commitSha: '1', timestamp: '2026-11-01T00:00:00Z', complexity: 15, churnLines: 40, riskScore: 70, isHotspot: true },
      ],
      [
        { filePath: 'src/b.ts', commitSha: '2', timestamp: '2026-11-02T00:00:00Z', complexity: 16, churnLines: 45, riskScore: 72, isHotspot: true },
        { filePath: 'src/c.ts', commitSha: '2', timestamp: '2026-11-02T00:00:00Z', complexity: 22, churnLines: 90, riskScore: 85, isHotspot: true },
      ],
    );
    assert.deepEqual(migration.enteredHotspots, ['src/c.ts']);
    assert.deepEqual(migration.exitedHotspots, ['src/a.ts']);
    assert.deepEqual(migration.persistingHotspots, ['src/b.ts']);
  });
});

import {
  evaluateAcrossPresets,
  formatPrDiffSummary,
} from '../src/query/ci_gatekeeper.ts';
import { analyzeCommitCadence } from '../src/query/repo_benchmarks.ts';

describe('Preset Matrix, Diff Summary & Commit Cadence', () => {
  it('evaluates a PR across all presets and formats diff summary', () => {
    const gatekeeper = new CiGatekeeper();
    const input = makePrInput({
      head: makeSnapshot({ maxComplexity: 22, maintainabilityIndex: 62 }),
    });
    const matrix = evaluateAcrossPresets(gatekeeper, input);
    assert.equal(matrix.length, 5);
    const strictEntry = matrix.find((m) => m.preset === 'strict');
    const lenientEntry = matrix.find((m) => m.preset === 'lenient');
    assert.equal(strictEntry?.status, 'FAIL');
    assert.equal(lenientEntry?.status, 'WARN');

    const summary = formatPrDiffSummary(input.changedFiles);
    assert.ok(summary.includes('1 file(s) changed'));
    assert.equal(formatPrDiffSummary([]), 'No files changed.');
  });

  it('analyzes commit cadence and handles empty snapshots safely', () => {
    const emptyCadence = analyzeCommitCadence([]);
    assert.equal(emptyCadence.totalCommits, 0);
    assert.equal(emptyCadence.busiestDay, null);

    const series = makeCommitSeries(6, 'stable');
    const cadence = analyzeCommitCadence(series);
    assert.equal(cadence.totalCommits, 6);
    assert.ok(cadence.spanDays >= 1);
    assert.equal(cadence.maxCommitsInSingleDay, 1);
  });
});

import {
  buildDomainPolicyTemplate,
  createCustomRule,
  formatGateBadgeSvg,
  summarizePolicy,
} from '../src/query/ci_gatekeeper.ts';
import {
  buildBenchmarkSummaryCard,
  computePercentileRank,
  filterSnapshotsByDateRange,
  generateBenchmarkDigest,
  rankHotspotsByRisk,
} from '../src/query/repo_benchmarks.ts';

describe('Domain Templates, SVG Badges, Summary Cards & Digest', () => {
  it('builds domain policy templates, custom rules, and SVG gate badges', () => {
    const engine = new ThresholdPolicyEngine();
    const backend = buildDomainPolicyTemplate('backend-api', engine);
    const summary = summarizePolicy(backend);
    assert.equal(summary.id, 'template-backend-api');
    assert.ok(summary.enabledRulesCount >= 5);

    const custom = createCustomRule('max-orphans', 'Max Orphans', 'orphanModules', '<=', 2);
    assert.equal(custom.id, 'max-orphans');
    assert.equal(custom.enabled, true);

    const gatekeeper = new CiGatekeeper(engine);
    const report = gatekeeper.evaluatePullRequest(makePrInput(), backend);
    const svg = formatGateBadgeSvg(report);
    assert.ok(svg.startsWith('<svg'));
    assert.ok(svg.includes('CodeGraph: PASS'));
  });

  it('builds benchmark summary cards, filters by date, ranks hotspots, and formats digest', () => {
    const series = makeCommitSeries(6, 'improving');
    const filtered = filterSnapshotsByDateRange(
      series,
      '2026-11-02T00:00:00.000Z',
      '2026-11-05T00:00:00.000Z',
    );
    assert.equal(filtered.length, 3);

    const analyzer = new RepoBenchmarkAnalyzer();
    const report = analyzer.analyzeCommitTrends(series);
    const card = buildBenchmarkSummaryCard('codegraph', report);
    assert.equal(card.title, 'codegraph');
    assert.equal(card.trend, 'IMPROVING');

    const digest = generateBenchmarkDigest(report);
    assert.ok(digest.includes('[IMPROVING]'));

    const pct = computePercentileRank([10, 20, 30, 40, 50], 30);
    assert.equal(pct, 60);

    const ranked = rankHotspotsByRisk([
      {
        filePath: 'a.ts',
        observations: 2,
        hotspotAppearances: 2,
        persistenceRatio: 1,
        avgComplexity: 20,
        complexityStdDev: 2,
        totalChurnLines: 100,
        avgRiskScore: 90,
        stabilityIndex: 20,
        tier: 'CHRONIC_HOTSPOT',
      },
      {
        filePath: 'b.ts',
        observations: 2,
        hotspotAppearances: 0,
        persistenceRatio: 0,
        avgComplexity: 4,
        complexityStdDev: 0,
        totalChurnLines: 10,
        avgRiskScore: 15,
        stabilityIndex: 95,
        tier: 'ROCK_SOLID',
      },
    ], 1);
    assert.equal(ranked.length, 1);
    assert.equal(ranked[0].filePath, 'a.ts');
  });
});

import { exportPolicyCatalogMarkdown } from '../src/query/ci_gatekeeper.ts';
import {
  computeExponentialMovingAverage,
  computeMovingAverageSeries,
} from '../src/query/repo_benchmarks.ts';

describe('Policy Catalog & Moving Averages', () => {
  it('exports policy catalog markdown and computes SMA/EMA series', () => {
    const engine = new ThresholdPolicyEngine();
    const md = exportPolicyCatalogMarkdown(engine);
    assert.ok(md.includes('# CodeGraph Gate Policy Catalog'));
    assert.ok(md.includes('`strict`'));

    const sma = computeMovingAverageSeries([2, 4, 6, 8], 2);
    assert.deepEqual(sma, [2, 3, 5, 7]);

    const ema = computeExponentialMovingAverage([10, 20, 30], 0.5);
    assert.deepEqual(ema, [10, 15, 22.5]);
  });
});

import {
  clonePolicy,
  setRuleEnabled,
  setRuleThreshold,
} from '../src/query/ci_gatekeeper.ts';
import {
  computeMedian,
  summarizeMetricDistribution,
} from '../src/query/repo_benchmarks.ts';

describe('Policy Helpers & Metric Distribution', () => {
  it('clones policies and mutates rule enabled/threshold immutably', () => {
    const engine = new ThresholdPolicyEngine();
    const base = engine.getPreset('standard');
    const cloned = clonePolicy(base, 'custom-clone');
    assert.equal(cloned.id, 'custom-clone');

    const disabled = setRuleEnabled(cloned, 'no-new-cycles', false);
    assert.equal(disabled.rules.find((r) => r.id === 'no-new-cycles')?.enabled, false);
    assert.equal(cloned.rules.find((r) => r.id === 'no-new-cycles')?.enabled, true);

    const tightened = setRuleThreshold(cloned, 'max-cyclomatic-complexity', 15);
    assert.equal(tightened.rules.find((r) => r.id === 'max-cyclomatic-complexity')?.threshold, 15);
  });

  it('computes median and metric distribution summaries', () => {
    assert.equal(computeMedian([10, 2, 6]), 6);
    assert.equal(computeMedian([10, 2, 6, 8]), 7);
    const dist = summarizeMetricDistribution([2, 4, 6, 8, 10]);
    assert.equal(dist.count, 5);
    assert.equal(dist.min, 2);
    assert.equal(dist.max, 10);
    assert.equal(dist.mean, 6);
    assert.equal(dist.median, 6);
  });
});

import { formatGateStatusText } from '../src/query/ci_gatekeeper.ts';
import { computeQualityMomentum } from '../src/query/repo_benchmarks.ts';

describe('Gate Status Text & Quality Momentum', () => {
  it('formats gate status text and computes quality momentum', () => {
    const gatekeeper = new CiGatekeeper();
    const report = gatekeeper.evaluatePullRequest(makePrInput(), 'standard');
    const text = formatGateStatusText(report);
    assert.ok(text.includes('PR #42: PASS'));

    const improving = computeQualityMomentum(makeCommitSeries(5, 'improving'));
    assert.ok(improving > 0);
    const degrading = computeQualityMomentum(makeCommitSeries(5, 'degrading'));
    assert.ok(degrading < 0);
  });
});

import { getFailedRules, getPassedRules } from '../src/query/ci_gatekeeper.ts';
import { getEarliestSnapshot, getLatestSnapshot } from '../src/query/repo_benchmarks.ts';

describe('Rule Filters & Snapshot Bounds', () => {
  it('filters passed and failed rules and finds earliest/latest snapshots', () => {
    const gatekeeper = new CiGatekeeper();
    const report = gatekeeper.evaluatePullRequest(
      makePrInput({ head: makeSnapshot({ cyclesCount: 1 }) }),
      'standard',
    );
    assert.ok(getFailedRules(report).length >= 1);
    assert.ok(getPassedRules(report).length >= 1);

    const series = makeCommitSeries(4, 'stable');
    assert.equal(getEarliestSnapshot(series)?.commitSha, series[0].commitSha);
    assert.equal(getLatestSnapshot(series)?.commitSha, series[3].commitSha);
    assert.equal(getEarliestSnapshot([]), null);
    assert.equal(getLatestSnapshot([]), null);
  });
});

import { countSuppressedRules, hasBlockingFailures } from '../src/query/ci_gatekeeper.ts';

describe('Gate Failure & Suppression Counters', () => {
  it('checks blocking failures and counts suppressed rules', () => {
    const gatekeeper = new CiGatekeeper();
    const passReport = gatekeeper.evaluatePullRequest(makePrInput(), 'standard');
    assert.equal(hasBlockingFailures(passReport), false);
    assert.equal(countSuppressedRules(passReport), 0);

    const failReport = gatekeeper.evaluatePullRequest(
      makePrInput({ head: makeSnapshot({ cyclesCount: 1 }) }),
      'standard',
    );
    assert.equal(hasBlockingFailures(failReport), true);
  });
});
