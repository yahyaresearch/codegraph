/**
 * Repo Benchmarks — Historical commit trend analyzer, complexity velocity,
 * hotspot stability scoring, regression window detection, and forecasting.
 *
 * Uses Node 24 erasable TypeScript syntax only (no `enum`, no parameter properties).
 */

export type TrendDirection = 'IMPROVING' | 'STABLE' | 'DEGRADING';
export type VelocityClassification =
  | 'IMPROVING'
  | 'STABLE'
  | 'DRIFTING'
  | 'ACCELERATING_DEBT';
export type StabilityTier =
  | 'ROCK_SOLID'
  | 'STABLE'
  | 'VOLATILE'
  | 'CHRONIC_HOTSPOT';

export interface CommitSnapshotPoint {
  commitSha: string;
  timestamp: string;
  author?: string;
  branch?: string;
  totalModules: number;
  totalLines: number;
  avgComplexity: number;
  maxComplexity: number;
  maintainabilityIndex: number;
  cyclesCount: number;
  boundaryViolations: number;
  duplicateBlocks: number;
  hotspotCount: number;
}

export interface ComplexityVelocityReport {
  commitCount: number;
  complexitySlope: number;
  complexityAcceleration: number;
  maintainabilitySlope: number;
  cyclesSlope: number;
  movingAverageWindow: number;
  movingAverageComplexity: number[];
  classification: VelocityClassification;
  summary: string;
}

export interface HotspotHistoryEntry {
  filePath: string;
  commitSha: string;
  timestamp: string;
  complexity: number;
  churnLines: number;
  riskScore: number;
  isHotspot: boolean;
}

export interface HotspotStabilityScore {
  filePath: string;
  observations: number;
  hotspotAppearances: number;
  persistenceRatio: number;
  avgComplexity: number;
  complexityStdDev: number;
  totalChurnLines: number;
  avgRiskScore: number;
  stabilityIndex: number;
  tier: StabilityTier;
}

export interface RegressionEvent {
  commitSha: string;
  timestamp: string;
  metric: 'avgComplexity' | 'maintainabilityIndex' | 'cyclesCount' | 'boundaryViolations';
  previousValue: number;
  currentValue: number;
  delta: number;
  severity: 'minor' | 'major' | 'critical';
}

export interface RegressionWindow {
  startCommitSha: string;
  endCommitSha: string;
  startTimestamp: string;
  endTimestamp: string;
  commitSpan: number;
  events: RegressionEvent[];
  netComplexityChange: number;
  netMaintainabilityChange: number;
  severity: 'minor' | 'major' | 'critical';
}

export interface ForecastPoint {
  stepIndex: number;
  projectedComplexity: number;
  projectedMaintainability: number;
  projectedCycles: number;
  lowerBoundComplexity: number;
  upperBoundComplexity: number;
}

export interface ForecastResult {
  horizonCommits: number;
  confidenceLevel: number;
  points: ForecastPoint[];
  projectedTrend: TrendDirection;
  warningMessage?: string;
}

export interface ChurnCorrelation {
  sampleSize: number;
  churnVsComplexityR: number;
  churnVsRiskR: number;
  interpretation: 'strong_positive' | 'moderate_positive' | 'weak_or_none' | 'negative';
  summary: string;
}

export interface BenchmarkComparison {
  baselineCommits: number;
  targetCommits: number;
  avgComplexityDelta: number;
  maintainabilityDelta: number;
  cyclesDelta: number;
  velocityDelta: number;
  overallTrend: TrendDirection;
  summary: string;
}

export interface BenchmarkReport {
  generatedAt: string;
  commitCount: number;
  dateRange: { start: string; end: string };
  latestSnapshot: CommitSnapshotPoint | null;
  earliestSnapshot: CommitSnapshotPoint | null;
  overallTrend: TrendDirection;
  healthScore: number;
  velocity: ComplexityVelocityReport;
  regressionWindows: RegressionWindow[];
  forecast: ForecastResult;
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

function mean(values: number[]): number {
  if (values.length === 0) return 0;
  let sum = 0;
  for (const v of values) sum += v;
  return sum / values.length;
}

function stdDev(values: number[]): number {
  if (values.length < 2) return 0;
  const avg = mean(values);
  let sqSum = 0;
  for (const v of values) {
    const diff = v - avg;
    sqSum += diff * diff;
  }
  return Math.sqrt(sqSum / values.length);
}

/**
 * Computes ordinary least-squares linear regression slope and intercept for y = slope * x + intercept.
 */
export function linearRegression(ys: number[]): { slope: number; intercept: number } {
  const n = ys.length;
  if (n < 2) {
    return { slope: 0, intercept: ys[0] ?? 0 };
  }
  let sumX = 0;
  let sumY = 0;
  let sumXY = 0;
  let sumXX = 0;
  for (let i = 0; i < n; i++) {
    sumX += i;
    sumY += ys[i];
    sumXY += i * ys[i];
    sumXX += i * i;
  }
  const denom = n * sumXX - sumX * sumX;
  if (Math.abs(denom) < 1e-12) {
    return { slope: 0, intercept: sumY / n };
  }
  const slope = (n * sumXY - sumX * sumY) / denom;
  const intercept = (sumY - slope * sumX) / n;
  return { slope, intercept };
}

/**
 * Computes Pearson correlation coefficient between two equal-length numeric arrays.
 */
export function pearsonCorrelation(xs: number[], ys: number[]): number {
  const n = Math.min(xs.length, ys.length);
  if (n < 2) return 0;
  const avgX = mean(xs.slice(0, n));
  const avgY = mean(ys.slice(0, n));
  let num = 0;
  let denX = 0;
  let denY = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - avgX;
    const dy = ys[i] - avgY;
    num += dx * dy;
    denX += dx * dx;
    denY += dy * dy;
  }
  const denom = Math.sqrt(denX * denY);
  if (denom < 1e-12) return 0;
  return clamp(num / denom, -1, 1);
}

/**
 * Analyzes historical commit snapshots to measure complexity velocity,
 * hotspot stability, regression windows, and future quality forecasts.
 */
export class RepoBenchmarkAnalyzer {
  analyzeCommitTrends(snapshots: CommitSnapshotPoint[]): BenchmarkReport {
    const sorted = [...snapshots].sort(
      (a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp),
    );
    const velocity = this.computeComplexityVelocity(sorted);
    const regressionWindows = this.detectRegressionWindows(sorted);
    const forecast = this.forecastMetrics(sorted, 5);

    const earliest = sorted[0] ?? null;
    const latest = sorted[sorted.length - 1] ?? null;

    let overallTrend: TrendDirection = 'STABLE';
    if (velocity.classification === 'IMPROVING') {
      overallTrend = 'IMPROVING';
    } else if (
      velocity.classification === 'ACCELERATING_DEBT' ||
      velocity.classification === 'DRIFTING'
    ) {
      overallTrend = 'DEGRADING';
    }

    const healthScore = this.computeBenchmarkHealthScore(latest, velocity, regressionWindows);

    return {
      generatedAt: new Date().toISOString(),
      commitCount: sorted.length,
      dateRange: {
        start: earliest?.timestamp ?? '',
        end: latest?.timestamp ?? '',
      },
      latestSnapshot: latest,
      earliestSnapshot: earliest,
      overallTrend,
      healthScore,
      velocity,
      regressionWindows,
      forecast,
    };
  }

  computeComplexityVelocity(
    snapshots: CommitSnapshotPoint[],
    windowSize = 3,
  ): ComplexityVelocityReport {
    if (snapshots.length === 0) {
      return {
        commitCount: 0,
        complexitySlope: 0,
        complexityAcceleration: 0,
        maintainabilitySlope: 0,
        cyclesSlope: 0,
        movingAverageWindow: windowSize,
        movingAverageComplexity: [],
        classification: 'STABLE',
        summary: 'No commit snapshots available.',
      };
    }

    const complexities = snapshots.map((s) => s.avgComplexity);
    const mis = snapshots.map((s) => s.maintainabilityIndex);
    const cycles = snapshots.map((s) => s.cyclesCount);

    const compReg = linearRegression(complexities);
    const miReg = linearRegression(mis);
    const cycReg = linearRegression(cycles);

    // Acceleration: compare slope of second half vs first half
    let acceleration = 0;
    if (complexities.length >= 4) {
      const mid = Math.floor(complexities.length / 2);
      const firstHalf = linearRegression(complexities.slice(0, mid));
      const secondHalf = linearRegression(complexities.slice(mid));
      acceleration = secondHalf.slope - firstHalf.slope;
    }

    const effectiveWindow = Math.max(1, Math.min(windowSize, complexities.length));
    const movingAvg: number[] = [];
    for (let i = 0; i < complexities.length; i++) {
      const start = Math.max(0, i - effectiveWindow + 1);
      const slice = complexities.slice(start, i + 1);
      movingAvg.push(roundTo(mean(slice), 3));
    }

    const slope = roundTo(compReg.slope, 4);
    const accel = roundTo(acceleration, 4);
    const miSlope = roundTo(miReg.slope, 4);
    const cycSlope = roundTo(cycReg.slope, 4);

    let classification: VelocityClassification = 'STABLE';
    if (slope <= -0.15 && miSlope >= 0) {
      classification = 'IMPROVING';
    } else if (slope > 0.35 || (slope > 0.15 && accel > 0.1)) {
      classification = 'ACCELERATING_DEBT';
    } else if (slope > 0.1 || miSlope < -0.25 || cycSlope > 0.1) {
      classification = 'DRIFTING';
    }

    const summary =
      `Complexity slope ${slope}/commit (accel ${accel}), ` +
      `MI slope ${miSlope}/commit — ${classification}.`;

    return {
      commitCount: snapshots.length,
      complexitySlope: slope,
      complexityAcceleration: accel,
      maintainabilitySlope: miSlope,
      cyclesSlope: cycSlope,
      movingAverageWindow: effectiveWindow,
      movingAverageComplexity: movingAvg,
      classification,
      summary,
    };
  }

  scoreHotspotStability(entries: HotspotHistoryEntry[]): HotspotStabilityScore[] {
    const byFile = new Map<string, HotspotHistoryEntry[]>();
    for (const entry of entries) {
      const list = byFile.get(entry.filePath) ?? [];
      list.push(entry);
      byFile.set(entry.filePath, list);
    }

    const scores: HotspotStabilityScore[] = [];
    for (const [filePath, list] of byFile.entries()) {
      const observations = list.length;
      const hotspotAppearances = list.filter((e) => e.isHotspot).length;
      const persistenceRatio = roundTo(hotspotAppearances / observations, 3);
      const avgComplexity = roundTo(mean(list.map((e) => e.complexity)), 2);
      const complexityStdDev = roundTo(stdDev(list.map((e) => e.complexity)), 2);
      const totalChurnLines = list.reduce((acc, e) => acc + e.churnLines, 0);
      const avgRiskScore = roundTo(mean(list.map((e) => e.riskScore)), 2);

      // Stability index: 100 is rock solid, 0 is chronic hotspot
      const penalty =
        persistenceRatio * 45 +
        Math.min(25, complexityStdDev * 3) +
        Math.min(30, avgRiskScore * 0.3);
      const stabilityIndex = roundTo(clamp(100 - penalty, 0, 100), 1);

      let tier: StabilityTier = 'STABLE';
      if (stabilityIndex >= 85 && persistenceRatio === 0) {
        tier = 'ROCK_SOLID';
      } else if (persistenceRatio >= 0.6 || stabilityIndex < 40) {
        tier = 'CHRONIC_HOTSPOT';
      } else if (stabilityIndex < 70 || complexityStdDev >= 4) {
        tier = 'VOLATILE';
      }

      scores.push({
        filePath,
        observations,
        hotspotAppearances,
        persistenceRatio,
        avgComplexity,
        complexityStdDev,
        totalChurnLines,
        avgRiskScore,
        stabilityIndex,
        tier,
      });
    }

    return scores.sort((a, b) => a.stabilityIndex - b.stabilityIndex);
  }

  detectRegressionWindows(
    snapshots: CommitSnapshotPoint[],
    sensitivity = 1.0,
  ): RegressionWindow[] {
    if (snapshots.length < 2) return [];
    const windows: RegressionWindow[] = [];
    let activeEvents: RegressionEvent[] = [];
    let windowStart: CommitSnapshotPoint | null = null;
    let windowEnd: CommitSnapshotPoint | null = null;

    const compThreshold = 1.0 / Math.max(0.25, sensitivity);
    const miThreshold = -2.0 / Math.max(0.25, sensitivity);

    for (let i = 1; i < snapshots.length; i++) {
      const prev = snapshots[i - 1];
      const curr = snapshots[i];
      const stepEvents: RegressionEvent[] = [];

      const compDelta = roundTo(curr.avgComplexity - prev.avgComplexity, 3);
      if (compDelta >= compThreshold) {
        stepEvents.push({
          commitSha: curr.commitSha,
          timestamp: curr.timestamp,
          metric: 'avgComplexity',
          previousValue: prev.avgComplexity,
          currentValue: curr.avgComplexity,
          delta: compDelta,
          severity: compDelta >= compThreshold * 2.5 ? 'critical' : 'major',
        });
      }

      const miDelta = roundTo(curr.maintainabilityIndex - prev.maintainabilityIndex, 3);
      if (miDelta <= miThreshold) {
        stepEvents.push({
          commitSha: curr.commitSha,
          timestamp: curr.timestamp,
          metric: 'maintainabilityIndex',
          previousValue: prev.maintainabilityIndex,
          currentValue: curr.maintainabilityIndex,
          delta: miDelta,
          severity: miDelta <= miThreshold * 2 ? 'critical' : 'major',
        });
      }

      const cycDelta = curr.cyclesCount - prev.cyclesCount;
      if (cycDelta > 0) {
        stepEvents.push({
          commitSha: curr.commitSha,
          timestamp: curr.timestamp,
          metric: 'cyclesCount',
          previousValue: prev.cyclesCount,
          currentValue: curr.cyclesCount,
          delta: cycDelta,
          severity: 'critical',
        });
      }

      const boundDelta = curr.boundaryViolations - prev.boundaryViolations;
      if (boundDelta > 0) {
        stepEvents.push({
          commitSha: curr.commitSha,
          timestamp: curr.timestamp,
          metric: 'boundaryViolations',
          previousValue: prev.boundaryViolations,
          currentValue: curr.boundaryViolations,
          delta: boundDelta,
          severity: 'major',
        });
      }

      if (stepEvents.length > 0) {
        if (!windowStart) windowStart = prev;
        windowEnd = curr;
        activeEvents.push(...stepEvents);
      } else if (activeEvents.length > 0 && windowStart && windowEnd) {
        windows.push(this.finalizeWindow(windowStart, windowEnd, activeEvents));
        activeEvents = [];
        windowStart = null;
        windowEnd = null;
      }
    }

    if (activeEvents.length > 0 && windowStart && windowEnd) {
      windows.push(this.finalizeWindow(windowStart, windowEnd, activeEvents));
    }

    return windows;
  }

  private finalizeWindow(
    start: CommitSnapshotPoint,
    end: CommitSnapshotPoint,
    events: RegressionEvent[],
  ): RegressionWindow {
    const hasCritical = events.some((e) => e.severity === 'critical');
    const hasMajor = events.some((e) => e.severity === 'major');
    return {
      startCommitSha: start.commitSha,
      endCommitSha: end.commitSha,
      startTimestamp: start.timestamp,
      endTimestamp: end.timestamp,
      commitSpan: events.length,
      events,
      netComplexityChange: roundTo(end.avgComplexity - start.avgComplexity, 3),
      netMaintainabilityChange: roundTo(
        end.maintainabilityIndex - start.maintainabilityIndex,
        3,
      ),
      severity: hasCritical ? 'critical' : hasMajor ? 'major' : 'minor',
    };
  }

  forecastMetrics(snapshots: CommitSnapshotPoint[], horizonCommits = 5): ForecastResult {
    if (snapshots.length === 0 || horizonCommits <= 0) {
      return {
        horizonCommits: Math.max(0, horizonCommits),
        confidenceLevel: 0,
        points: [],
        projectedTrend: 'STABLE',
      };
    }

    const complexities = snapshots.map((s) => s.avgComplexity);
    const mis = snapshots.map((s) => s.maintainabilityIndex);
    const cycles = snapshots.map((s) => s.cyclesCount);

    const compReg = linearRegression(complexities);
    const miReg = linearRegression(mis);
    const cycReg = linearRegression(cycles);
    const compStd = stdDev(complexities);

    const n = snapshots.length;
    const points: ForecastPoint[] = [];
    for (let step = 1; step <= horizonCommits; step++) {
      const x = n - 1 + step;
      const projComp = roundTo(Math.max(1, compReg.slope * x + compReg.intercept), 2);
      const projMi = roundTo(clamp(miReg.slope * x + miReg.intercept, 0, 100), 2);
      const projCyc = roundTo(Math.max(0, cycReg.slope * x + cycReg.intercept), 2);
      const band = roundTo(compStd * Math.sqrt(1 + step / Math.max(1, n)), 2);

      points.push({
        stepIndex: step,
        projectedComplexity: projComp,
        projectedMaintainability: projMi,
        projectedCycles: projCyc,
        lowerBoundComplexity: roundTo(Math.max(1, projComp - band), 2),
        upperBoundComplexity: roundTo(projComp + band, 2),
      });
    }

    let projectedTrend: TrendDirection = 'STABLE';
    if (compReg.slope <= -0.1 && miReg.slope >= 0) {
      projectedTrend = 'IMPROVING';
    } else if (compReg.slope > 0.1 || miReg.slope < -0.2) {
      projectedTrend = 'DEGRADING';
    }

    const confidenceLevel = roundTo(clamp(40 + snapshots.length * 4, 40, 95), 0);
    const warningMessage =
      projectedTrend === 'DEGRADING'
        ? `Projected complexity will reach ${points[points.length - 1].projectedComplexity} in ${horizonCommits} commits.`
        : undefined;

    return {
      horizonCommits,
      confidenceLevel,
      points,
      projectedTrend,
      warningMessage,
    };
  }

  computeChurnCorrelation(entries: HotspotHistoryEntry[]): ChurnCorrelation {
    if (entries.length < 2) {
      return {
        sampleSize: entries.length,
        churnVsComplexityR: 0,
        churnVsRiskR: 0,
        interpretation: 'weak_or_none',
        summary: 'Insufficient observations to compute churn correlation.',
      };
    }

    const churns = entries.map((e) => e.churnLines);
    const complexities = entries.map((e) => e.complexity);
    const risks = entries.map((e) => e.riskScore);

    const rComp = roundTo(pearsonCorrelation(churns, complexities), 3);
    const rRisk = roundTo(pearsonCorrelation(churns, risks), 3);
    const maxR = Math.max(rComp, rRisk);

    let interpretation: ChurnCorrelation['interpretation'] = 'weak_or_none';
    if (maxR >= 0.7) {
      interpretation = 'strong_positive';
    } else if (maxR >= 0.4) {
      interpretation = 'moderate_positive';
    } else if (rComp < -0.3 && rRisk < -0.3) {
      interpretation = 'negative';
    }

    return {
      sampleSize: entries.length,
      churnVsComplexityR: rComp,
      churnVsRiskR: rRisk,
      interpretation,
      summary: `Churn-complexity r=${rComp}, churn-risk r=${rRisk} (${interpretation}).`,
    };
  }

  compareBenchmarks(
    baseline: BenchmarkReport,
    target: BenchmarkReport,
  ): BenchmarkComparison {
    const baseComp = baseline.latestSnapshot?.avgComplexity ?? 0;
    const targComp = target.latestSnapshot?.avgComplexity ?? 0;
    const baseMi = baseline.latestSnapshot?.maintainabilityIndex ?? 0;
    const targMi = target.latestSnapshot?.maintainabilityIndex ?? 0;
    const baseCyc = baseline.latestSnapshot?.cyclesCount ?? 0;
    const targCyc = target.latestSnapshot?.cyclesCount ?? 0;

    const avgComplexityDelta = roundTo(targComp - baseComp, 3);
    const maintainabilityDelta = roundTo(targMi - baseMi, 3);
    const cyclesDelta = targCyc - baseCyc;
    const velocityDelta = roundTo(
      target.velocity.complexitySlope - baseline.velocity.complexitySlope,
      4,
    );

    let overallTrend: TrendDirection = 'STABLE';
    if (maintainabilityDelta >= 2 && cyclesDelta <= 0 && avgComplexityDelta <= 0) {
      overallTrend = 'IMPROVING';
    } else if (maintainabilityDelta < -2 || cyclesDelta > 0 || avgComplexityDelta > 1.5) {
      overallTrend = 'DEGRADING';
    }

    return {
      baselineCommits: baseline.commitCount,
      targetCommits: target.commitCount,
      avgComplexityDelta,
      maintainabilityDelta,
      cyclesDelta,
      velocityDelta,
      overallTrend,
      summary:
        `Benchmark ${overallTrend}: complexity ${avgComplexityDelta >= 0 ? '+' : ''}${avgComplexityDelta}, ` +
        `MI ${maintainabilityDelta >= 0 ? '+' : ''}${maintainabilityDelta}, cycles ${cyclesDelta >= 0 ? '+' : ''}${cyclesDelta}.`,
    };
  }

  renderBenchmarkMarkdown(report: BenchmarkReport): string {
    const lines: string[] = [];
    lines.push('# CodeGraph Repository Benchmark Report');
    lines.push('');
    lines.push(
      `**Commits Analyzed:** ${report.commitCount} · **Overall Trend:** ${report.overallTrend} · **Health Score:** ${report.healthScore}/100`,
    );
    lines.push('');
    lines.push('## Complexity Velocity');
    lines.push('');
    lines.push(`- **Classification:** ${report.velocity.classification}`);
    lines.push(`- **Complexity Slope:** ${report.velocity.complexitySlope} / commit`);
    lines.push(`- **Maintainability Slope:** ${report.velocity.maintainabilitySlope} / commit`);
    lines.push(`- **Cycles Slope:** ${report.velocity.cyclesSlope} / commit`);
    lines.push('');

    if (report.regressionWindows.length > 0) {
      lines.push('## Regression Windows');
      lines.push('');
      for (const w of report.regressionWindows) {
        lines.push(
          `- \`${w.startCommitSha.slice(0, 7)}\` → \`${w.endCommitSha.slice(0, 7)}\` (${w.severity}): ` +
            `complexity ${w.netComplexityChange >= 0 ? '+' : ''}${w.netComplexityChange}, ` +
            `MI ${w.netMaintainabilityChange >= 0 ? '+' : ''}${w.netMaintainabilityChange}`,
        );
      }
      lines.push('');
    }

    if (report.forecast.points.length > 0) {
      lines.push('## Forecast');
      lines.push('');
      lines.push('| Step | Projected Complexity | Projected MI | Projected Cycles |');
      lines.push('| ---: | ---: | ---: | ---: |');
      for (const p of report.forecast.points) {
        lines.push(
          `| +${p.stepIndex} | ${p.projectedComplexity} | ${p.projectedMaintainability} | ${p.projectedCycles} |`,
        );
      }
      lines.push('');
    }

    return lines.join('\n').trimEnd() + '\n';
  }

  private computeBenchmarkHealthScore(
    latest: CommitSnapshotPoint | null,
    velocity: ComplexityVelocityReport,
    windows: RegressionWindow[],
  ): number {
    if (!latest) return 50;
    let score = latest.maintainabilityIndex;
    score -= latest.cyclesCount * 8;
    score -= latest.boundaryViolations * 4;
    if (velocity.classification === 'ACCELERATING_DEBT') score -= 15;
    else if (velocity.classification === 'DRIFTING') score -= 7;
    else if (velocity.classification === 'IMPROVING') score += 5;
    score -= windows.filter((w) => w.severity === 'critical').length * 6;
    return roundTo(clamp(score, 0, 100), 1);
  }
}

export interface RollingBenchmarkPoint {
  windowEndSha: string;
  windowEndTimestamp: string;
  avgComplexity: number;
  avgMaintainability: number;
  avgCycles: number;
  windowSize: number;
}

export interface ReleaseReadinessResult {
  ready: boolean;
  healthScore: number;
  minRequiredScore: number;
  blockingReasons: string[];
  advisoryNotes: string[];
}

export function computeRollingBenchmarks(
  snapshots: CommitSnapshotPoint[],
  windowSize = 4,
): RollingBenchmarkPoint[] {
  if (snapshots.length === 0) return [];
  const effective = Math.max(1, windowSize);
  const points: RollingBenchmarkPoint[] = [];
  for (let i = 0; i < snapshots.length; i++) {
    const start = Math.max(0, i - effective + 1);
    const slice = snapshots.slice(start, i + 1);
    points.push({
      windowEndSha: snapshots[i].commitSha,
      windowEndTimestamp: snapshots[i].timestamp,
      avgComplexity: roundTo(mean(slice.map((s) => s.avgComplexity)), 2),
      avgMaintainability: roundTo(mean(slice.map((s) => s.maintainabilityIndex)), 2),
      avgCycles: roundTo(mean(slice.map((s) => s.cyclesCount)), 2),
      windowSize: slice.length,
    });
  }
  return points;
}

export function assessReleaseReadiness(
  report: BenchmarkReport,
  minHealthScore = 65,
): ReleaseReadinessResult {
  const blockingReasons: string[] = [];
  const advisoryNotes: string[] = [];

  if (report.healthScore < minHealthScore) {
    blockingReasons.push(
      `Health score ${report.healthScore} is below required minimum ${minHealthScore}.`,
    );
  }
  if (report.latestSnapshot && report.latestSnapshot.cyclesCount > 0) {
    blockingReasons.push(
      `Latest snapshot has ${report.latestSnapshot.cyclesCount} active circular dependency cycle(s).`,
    );
  }
  if (report.velocity.classification === 'ACCELERATING_DEBT') {
    blockingReasons.push('Complexity velocity is classified as ACCELERATING_DEBT.');
  }
  if (report.regressionWindows.some((w) => w.severity === 'critical')) {
    advisoryNotes.push('Recent history contains critical regression windows.');
  }
  if (report.forecast.warningMessage) {
    advisoryNotes.push(report.forecast.warningMessage);
  }

  return {
    ready: blockingReasons.length === 0,
    healthScore: report.healthScore,
    minRequiredScore: minHealthScore,
    blockingReasons,
    advisoryNotes,
  };
}

export interface CommitAnomaly {
  commitSha: string;
  timestamp: string;
  metric: 'avgComplexity' | 'maintainabilityIndex' | 'cyclesCount';
  value: number;
  zScore: number;
  direction: 'spike' | 'drop';
}

export interface AuthorContributionProfile {
  author: string;
  commitCount: number;
  avgComplexityDelta: number;
  avgMaintainabilityDelta: number;
  netCyclesIntroduced: number;
}

export function detectCommitAnomalies(
  snapshots: CommitSnapshotPoint[],
  zThreshold = 1.8,
): CommitAnomaly[] {
  if (snapshots.length < 4) return [];
  const anomalies: CommitAnomaly[] = [];

  const checkMetric = (
    metric: CommitAnomaly['metric'],
    getter: (s: CommitSnapshotPoint) => number,
  ): void => {
    const values = snapshots.map(getter);
    const avg = mean(values);
    const sd = stdDev(values);
    if (sd < 1e-6) return;

    for (let i = 0; i < snapshots.length; i++) {
      const val = values[i];
      const z = (val - avg) / sd;
      if (Math.abs(z) >= zThreshold) {
        anomalies.push({
          commitSha: snapshots[i].commitSha,
          timestamp: snapshots[i].timestamp,
          metric,
          value: val,
          zScore: roundTo(z, 2),
          direction: z > 0 ? 'spike' : 'drop',
        });
      }
    }
  };

  checkMetric('avgComplexity', (s) => s.avgComplexity);
  checkMetric('maintainabilityIndex', (s) => s.maintainabilityIndex);
  checkMetric('cyclesCount', (s) => s.cyclesCount);

  return anomalies.sort((a, b) => Math.abs(b.zScore) - Math.abs(a.zScore));
}

export function profileAuthorContributions(
  snapshots: CommitSnapshotPoint[],
): AuthorContributionProfile[] {
  if (snapshots.length < 2) return [];
  const sorted = [...snapshots].sort(
    (a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp),
  );
  const byAuthor = new Map<
    string,
    { count: number; compDeltas: number[]; miDeltas: number[]; cyclesNet: number }
  >();

  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1];
    const curr = sorted[i];
    const author = curr.author ?? 'unknown';
    const entry = byAuthor.get(author) ?? {
      count: 0,
      compDeltas: [],
      miDeltas: [],
      cyclesNet: 0,
    };
    entry.count += 1;
    entry.compDeltas.push(curr.avgComplexity - prev.avgComplexity);
    entry.miDeltas.push(curr.maintainabilityIndex - prev.maintainabilityIndex);
    entry.cyclesNet += curr.cyclesCount - prev.cyclesCount;
    byAuthor.set(author, entry);
  }

  const profiles: AuthorContributionProfile[] = [];
  for (const [author, data] of byAuthor.entries()) {
    profiles.push({
      author,
      commitCount: data.count,
      avgComplexityDelta: roundTo(mean(data.compDeltas), 3),
      avgMaintainabilityDelta: roundTo(mean(data.miDeltas), 3),
      netCyclesIntroduced: data.cyclesNet,
    });
  }
  return profiles.sort((a, b) => b.commitCount - a.commitCount);
}

export interface TechnicalDebtEstimate {
  totalDebtHours: number;
  estimatedCostUsd: number;
  cycleRemediationHours: number;
  complexityRemediationHours: number;
  duplicationRemediationHours: number;
  hotspotRemediationHours: number;
}

export interface BranchComparisonEntry {
  branch: string;
  latestComplexity: number;
  latestMaintainability: number;
  latestCycles: number;
  healthScore: number;
  trend: TrendDirection;
}

export function estimateTechnicalDebt(
  snapshot: CommitSnapshotPoint,
  hourlyRateUsd = 120,
): TechnicalDebtEstimate {
  const cycleRemediationHours = roundTo(snapshot.cyclesCount * 4.5, 1);
  const complexityRemediationHours = roundTo(
    Math.max(0, snapshot.avgComplexity - 6) * snapshot.totalModules * 0.15,
    1,
  );
  const duplicationRemediationHours = roundTo(snapshot.duplicateBlocks * 1.25, 1);
  const hotspotRemediationHours = roundTo(snapshot.hotspotCount * 3.0, 1);

  const totalDebtHours = roundTo(
    cycleRemediationHours +
      complexityRemediationHours +
      duplicationRemediationHours +
      hotspotRemediationHours,
    1,
  );

  return {
    totalDebtHours,
    estimatedCostUsd: roundTo(totalDebtHours * hourlyRateUsd, 2),
    cycleRemediationHours,
    complexityRemediationHours,
    duplicationRemediationHours,
    hotspotRemediationHours,
  };
}

export function exportBenchmarksCsv(snapshots: CommitSnapshotPoint[]): string {
  const header = [
    'commitSha',
    'timestamp',
    'totalModules',
    'totalLines',
    'avgComplexity',
    'maxComplexity',
    'maintainabilityIndex',
    'cyclesCount',
    'boundaryViolations',
    'duplicateBlocks',
    'hotspotCount',
  ].join(',');

  const rows = snapshots.map((s) =>
    [
      s.commitSha,
      s.timestamp,
      s.totalModules,
      s.totalLines,
      s.avgComplexity,
      s.maxComplexity,
      s.maintainabilityIndex,
      s.cyclesCount,
      s.boundaryViolations,
      s.duplicateBlocks,
      s.hotspotCount,
    ].join(','),
  );

  return [header, ...rows].join('\n') + '\n';
}

export function compareBranches(
  branchSnapshots: Record<string, CommitSnapshotPoint[]>,
): BranchComparisonEntry[] {
  const analyzer = new RepoBenchmarkAnalyzer();
  const entries: BranchComparisonEntry[] = [];
  for (const [branch, snaps] of Object.entries(branchSnapshots)) {
    const report = analyzer.analyzeCommitTrends(snaps);
    entries.push({
      branch,
      latestComplexity: report.latestSnapshot?.avgComplexity ?? 0,
      latestMaintainability: report.latestSnapshot?.maintainabilityIndex ?? 0,
      latestCycles: report.latestSnapshot?.cyclesCount ?? 0,
      healthScore: report.healthScore,
      trend: report.overallTrend,
    });
  }
  return entries.sort((a, b) => b.healthScore - a.healthScore);
}

export interface HealthSloTarget {
  name: string;
  minMaintainability: number;
  maxCycles: number;
  maxAvgComplexity: number;
}

export interface HealthSloStatus {
  sloName: string;
  compliantCommits: number;
  totalCommits: number;
  compliancePct: number;
  errorBudgetRemainingPct: number;
  status: 'HEALTHY' | 'AT_RISK' | 'BREACHED';
}

export interface HotspotMigrationReport {
  enteredHotspots: string[];
  exitedHotspots: string[];
  persistingHotspots: string[];
}

export function evaluateHealthSlo(
  snapshots: CommitSnapshotPoint[],
  target: HealthSloTarget,
  targetCompliancePct = 90,
): HealthSloStatus {
  if (snapshots.length === 0) {
    return {
      sloName: target.name,
      compliantCommits: 0,
      totalCommits: 0,
      compliancePct: 100,
      errorBudgetRemainingPct: 100,
      status: 'HEALTHY',
    };
  }

  let compliantCommits = 0;
  for (const s of snapshots) {
    const ok =
      s.maintainabilityIndex >= target.minMaintainability &&
      s.cyclesCount <= target.maxCycles &&
      s.avgComplexity <= target.maxAvgComplexity;
    if (ok) compliantCommits++;
  }

  const compliancePct = roundTo((compliantCommits / snapshots.length) * 100, 1);
  const allowedFailurePct = Math.max(1, 100 - targetCompliancePct);
  const actualFailurePct = 100 - compliancePct;
  const errorBudgetRemainingPct = roundTo(
    clamp(((allowedFailurePct - actualFailurePct) / allowedFailurePct) * 100, 0, 100),
    1,
  );

  let status: HealthSloStatus['status'] = 'HEALTHY';
  if (compliancePct < targetCompliancePct) {
    status = 'BREACHED';
  } else if (errorBudgetRemainingPct < 30) {
    status = 'AT_RISK';
  }

  return {
    sloName: target.name,
    compliantCommits,
    totalCommits: snapshots.length,
    compliancePct,
    errorBudgetRemainingPct,
    status,
  };
}

export function trackHotspotMigration(
  previousEntries: HotspotHistoryEntry[],
  currentEntries: HotspotHistoryEntry[],
): HotspotMigrationReport {
  const prevHot = new Set(previousEntries.filter((e) => e.isHotspot).map((e) => e.filePath));
  const currHot = new Set(currentEntries.filter((e) => e.isHotspot).map((e) => e.filePath));

  const enteredHotspots = [...currHot].filter((f) => !prevHot.has(f)).sort();
  const exitedHotspots = [...prevHot].filter((f) => !currHot.has(f)).sort();
  const persistingHotspots = [...currHot].filter((f) => prevHot.has(f)).sort();

  return {
    enteredHotspots,
    exitedHotspots,
    persistingHotspots,
  };
}

export interface CommitCadenceReport {
  totalCommits: number;
  spanDays: number;
  commitsPerDay: number;
  maxCommitsInSingleDay: number;
  busiestDay: string | null;
}

export function analyzeCommitCadence(snapshots: CommitSnapshotPoint[]): CommitCadenceReport {
  if (snapshots.length === 0) {
    return {
      totalCommits: 0,
      spanDays: 0,
      commitsPerDay: 0,
      maxCommitsInSingleDay: 0,
      busiestDay: null,
    };
  }

  const timestamps = snapshots
    .map((s) => Date.parse(s.timestamp))
    .filter((t) => Number.isFinite(t));
  const minTs = Math.min(...timestamps);
  const maxTs = Math.max(...timestamps);
  const spanDays = Math.max(1, roundTo((maxTs - minTs) / (1000 * 60 * 60 * 24), 2));

  const byDay = new Map<string, number>();
  for (const s of snapshots) {
    const day = s.timestamp.slice(0, 10);
    byDay.set(day, (byDay.get(day) ?? 0) + 1);
  }

  let busiestDay: string | null = null;
  let maxCommitsInSingleDay = 0;
  for (const [day, count] of byDay.entries()) {
    if (count > maxCommitsInSingleDay) {
      maxCommitsInSingleDay = count;
      busiestDay = day;
    }
  }

  return {
    totalCommits: snapshots.length,
    spanDays,
    commitsPerDay: roundTo(snapshots.length / spanDays, 2),
    maxCommitsInSingleDay,
    busiestDay,
  };
}

export interface BenchmarkSummaryCard {
  title: string;
  commitCount: number;
  healthScore: number;
  trend: TrendDirection;
  velocityClassification: VelocityClassification;
  criticalRegressions: number;
}

export function buildBenchmarkSummaryCard(
  title: string,
  report: BenchmarkReport,
): BenchmarkSummaryCard {
  return {
    title,
    commitCount: report.commitCount,
    healthScore: report.healthScore,
    trend: report.overallTrend,
    velocityClassification: report.velocity.classification,
    criticalRegressions: report.regressionWindows.filter((w) => w.severity === 'critical').length,
  };
}

export function filterSnapshotsByDateRange(
  snapshots: CommitSnapshotPoint[],
  startIso: string,
  endIso: string,
): CommitSnapshotPoint[] {
  const startMs = Date.parse(startIso);
  const endMs = Date.parse(endIso);
  return snapshots.filter((s) => {
    const t = Date.parse(s.timestamp);
    if (!Number.isFinite(t)) return false;
    if (Number.isFinite(startMs) && t < startMs) return false;
    if (Number.isFinite(endMs) && t > endMs) return false;
    return true;
  });
}

export function rankHotspotsByRisk(
  scores: HotspotStabilityScore[],
  limit = 10,
): HotspotStabilityScore[] {
  return [...scores]
    .sort((a, b) => b.avgRiskScore - a.avgRiskScore || a.stabilityIndex - b.stabilityIndex)
    .slice(0, Math.max(0, limit));
}

export function computePercentileRank(values: number[], target: number): number {
  if (values.length === 0) return 0;
  let belowOrEqual = 0;
  for (const v of values) {
    if (v <= target) belowOrEqual++;
  }
  return roundTo((belowOrEqual / values.length) * 100, 1);
}

export function generateBenchmarkDigest(report: BenchmarkReport): string {
  const latest = report.latestSnapshot;
  if (!latest) {
    return 'No benchmark snapshots available.';
  }
  return (
    `[${report.overallTrend}] Health ${report.healthScore}/100 | ` +
    `Commits: ${report.commitCount} | ` +
    `Complexity: ${latest.avgComplexity} (${report.velocity.classification}) | ` +
    `MI: ${latest.maintainabilityIndex} | ` +
    `Cycles: ${latest.cyclesCount}`
  );
}

export function computeMovingAverageSeries(values: number[], windowSize = 3): number[] {
  if (values.length === 0) return [];
  const effective = Math.max(1, windowSize);
  const result: number[] = [];
  for (let i = 0; i < values.length; i++) {
    const start = Math.max(0, i - effective + 1);
    result.push(roundTo(mean(values.slice(start, i + 1)), 3));
  }
  return result;
}

export function computeExponentialMovingAverage(values: number[], alpha = 0.3): number[] {
  if (values.length === 0) return [];
  const clampedAlpha = clamp(alpha, 0.01, 1);
  const result: number[] = [roundTo(values[0], 3)];
  for (let i = 1; i < values.length; i++) {
    const ema = clampedAlpha * values[i] + (1 - clampedAlpha) * result[i - 1];
    result.push(roundTo(ema, 3));
  }
  return result;
}

export interface MetricDistributionSummary {
  count: number;
  min: number;
  max: number;
  mean: number;
  median: number;
  stdDev: number;
}

export function computeMedian(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

export function summarizeMetricDistribution(values: number[]): MetricDistributionSummary {
  if (values.length === 0) {
    return { count: 0, min: 0, max: 0, mean: 0, median: 0, stdDev: 0 };
  }
  return {
    count: values.length,
    min: Math.min(...values),
    max: Math.max(...values),
    mean: roundTo(mean(values), 3),
    median: roundTo(computeMedian(values), 3),
    stdDev: roundTo(stdDev(values), 3),
  };
}

export function computeQualityMomentum(snapshots: CommitSnapshotPoint[]): number {
  if (snapshots.length < 2) return 0;
  const first = snapshots[0];
  const last = snapshots[snapshots.length - 1];
  const miGain = last.maintainabilityIndex - first.maintainabilityIndex;
  const compDrop = first.avgComplexity - last.avgComplexity;
  const cycleDrop = first.cyclesCount - last.cyclesCount;
  return roundTo(miGain * 0.5 + compDrop * 3 + cycleDrop * 10, 2);
}

export function getLatestSnapshot(snapshots: CommitSnapshotPoint[]): CommitSnapshotPoint | null {
  if (snapshots.length === 0) return null;
  let latest = snapshots[0];
  for (let i = 1; i < snapshots.length; i++) {
    if (Date.parse(snapshots[i].timestamp) > Date.parse(latest.timestamp)) {
      latest = snapshots[i];
    }
  }
  return latest;
}

export function getEarliestSnapshot(snapshots: CommitSnapshotPoint[]): CommitSnapshotPoint | null {
  if (snapshots.length === 0) return null;
  let earliest = snapshots[0];
  for (let i = 1; i < snapshots.length; i++) {
    if (Date.parse(snapshots[i].timestamp) < Date.parse(earliest.timestamp)) {
      earliest = snapshots[i];
    }
  }
  return earliest;
}
