export type HealthGrade = 'A' | 'B' | 'C' | 'D' | 'F';

export interface HealthFactor {
  key: string;
  label: string;
  value: number;
  weight: number;
  score: number;
  sentence: string;
}

export interface HealthWeights {
  complexity: number;
  duplication: number;
  deadCode: number;
  cycles: number;
  fanOut: number;
  comments: number;
  secrets: number;
  risks: number;
  tests: number;
  fileSize: number;
}

export interface GradeBands {
  A: number;
  B: number;
  C: number;
  D: number;
}

export const DEFAULT_HEALTH_WEIGHTS: HealthWeights = {
  complexity: 14,
  duplication: 10,
  deadCode: 8,
  cycles: 14,
  fanOut: 8,
  comments: 6,
  secrets: 18,
  risks: 12,
  tests: 5,
  fileSize: 5,
};

export const DEFAULT_GRADE_BANDS: GradeBands = {
  A: 88,
  B: 74,
  C: 58,
  D: 40,
};

export function scoreToGrade(score: number, bands: GradeBands = DEFAULT_GRADE_BANDS): HealthGrade {
  if (score >= bands.A) return 'A';
  if (score >= bands.B) return 'B';
  if (score >= bands.C) return 'C';
  if (score >= bands.D) return 'D';
  return 'F';
}

function clamp100(n: number): number {
  return Math.max(0, Math.min(100, Number(n.toFixed(1))));
}

export function scoreFileHealth(params: {
  loc: number;
  complexity: number;
  longFunctions: number;
  totalFunctions: number;
  fanOut: number;
  inCycle: boolean;
  secretCount: number;
  riskHighCount: number;
  riskLowCount: number;
  commentDensityPct: number;
  deadCount: number;
}, bands: GradeBands = DEFAULT_GRADE_BANDS): { score: number; grade: HealthGrade; factors: HealthFactor[] } {
  const factors: HealthFactor[] = [
    {
      key: 'secrets',
      label: 'Secrets Hygiene',
      value: params.secretCount,
      weight: 22,
      score: params.secretCount === 0 ? 100 : Math.max(0, 100 - params.secretCount * 55),
      sentence: params.secretCount === 0 ? 'No potential secrets detected.' : `${params.secretCount} potential secret(s) need rotation and removal.`,
    },
    {
      key: 'risks',
      label: 'Risk Patterns',
      value: params.riskHighCount + params.riskLowCount,
      weight: 16,
      score: clamp100(100 - params.riskHighCount * 24 - params.riskLowCount * 8),
      sentence: params.riskHighCount + params.riskLowCount === 0 ? 'No risky code patterns matched.' : `${params.riskHighCount} high/critical and ${params.riskLowCount} lower-severity risk pattern(s).`,
    },
    {
      key: 'complexity',
      label: 'Complexity',
      value: params.complexity,
      weight: 18,
      score: clamp100(params.complexity <= 10 ? 100 : 100 - (params.complexity - 10) * 3),
      sentence: params.complexity <= 10 ? 'Branching complexity stays easy to follow.' : `Cyclomatic complexity is ${params.complexity} (consider splitting into smaller helpers).`,
    },
    {
      key: 'function_length',
      label: 'Function Length',
      value: params.longFunctions,
      weight: 10,
      score: params.longFunctions === 0 ? 100 : clamp100(100 - params.longFunctions * 18),
      sentence: params.longFunctions === 0 ? 'All detected functions are reasonably sized.' : `${params.longFunctions} of ${Math.max(1, params.totalFunctions)} function(s) exceed 60 lines.`,
    },
    {
      key: 'cycles',
      label: 'Dependency Cycles',
      value: params.inCycle ? 1 : 0,
      weight: 14,
      score: params.inCycle ? 35 : 100,
      sentence: params.inCycle ? 'Participates in a circular import cycle.' : 'No circular dependencies.',
    },
    {
      key: 'fan_out',
      label: 'Coupling (Fan-Out)',
      value: params.fanOut,
      weight: 8,
      score: clamp100(params.fanOut <= 6 ? 100 : 100 - (params.fanOut - 6) * 8),
      sentence: params.fanOut <= 6 ? 'Module coupling is moderate.' : `Imports ${params.fanOut} internal modules directly.`,
    },
    {
      key: 'file_size',
      label: 'File Size',
      value: params.loc,
      weight: 6,
      score: clamp100(params.loc <= 350 ? 100 : 100 - (params.loc - 350) * 0.14),
      sentence: params.loc <= 350 ? `Compact module (${params.loc} lines).` : `Large module (${params.loc} lines); consider decomposing.`,
    },
    {
      key: 'comments',
      label: 'Comment Ratio',
      value: params.commentDensityPct,
      weight: 6,
      score: params.commentDensityPct >= 5 && params.commentDensityPct <= 40 ? 100 : params.commentDensityPct < 2 ? 68 : 84,
      sentence: `Comment density is ${params.commentDensityPct}%.`,
    },
  ];

  const totalWeight = factors.reduce((s, f) => s + f.weight, 0);
  const weighted = factors.reduce((s, f) => s + f.score * f.weight, 0);
  const score = clamp100(totalWeight > 0 ? weighted / totalWeight : 100);
  return { score, grade: scoreToGrade(score, bands), factors };
}

export function scoreProjectHealth(params: {
  totalFiles: number;
  avgComplexity: number;
  duplicationPct: number;
  deadCodeCount: number;
  cycleCount: number;
  avgFanOut: number;
  commentDensityPct: number;
  openSecretCount: number;
  highRiskCount: number;
  testToSourceRatio: number;
  largeFileCount: number;
  weights?: Partial<HealthWeights>;
  bands?: GradeBands;
}): { score: number; grade: HealthGrade; factors: HealthFactor[] } {
  const w: HealthWeights = { ...DEFAULT_HEALTH_WEIGHTS, ...(params.weights ?? {}) };
  const bands = params.bands ?? DEFAULT_GRADE_BANDS;

  const factors: HealthFactor[] = [
    {
      key: 'secrets',
      label: 'Secrets & Credentials',
      value: params.openSecretCount,
      weight: w.secrets,
      score: params.openSecretCount === 0 ? 100 : Math.max(0, 100 - params.openSecretCount * 30),
      sentence: params.openSecretCount === 0 ? 'No open potential secrets found.' : `${params.openSecretCount} open potential secret(s) detected.`,
    },
    {
      key: 'cycles',
      label: 'Circular Dependencies',
      value: params.cycleCount,
      weight: w.cycles,
      score: params.cycleCount === 0 ? 100 : Math.max(15, 100 - params.cycleCount * 18),
      sentence: params.cycleCount === 0 ? 'Acyclic dependency graph.' : `${params.cycleCount} dependency cycle(s) increase coupling.`,
    },
    {
      key: 'complexity',
      label: 'Avg Complexity',
      value: params.avgComplexity,
      weight: w.complexity,
      score: clamp100(params.avgComplexity <= 8 ? 100 : 100 - (params.avgComplexity - 8) * 3.8),
      sentence: `Average module complexity is ${params.avgComplexity}.`,
    },
    {
      key: 'risks',
      label: 'Security & Risk Patterns',
      value: params.highRiskCount,
      weight: w.risks,
      score: clamp100(100 - params.highRiskCount * 10),
      sentence: params.highRiskCount === 0 ? 'No high/critical risk patterns flagged.' : `${params.highRiskCount} high/critical static risk finding(s).`,
    },
    {
      key: 'duplication',
      label: 'Code Duplication',
      value: params.duplicationPct,
      weight: w.duplication,
      score: clamp100(100 - params.duplicationPct * 3.5),
      sentence: `Estimated duplication is ${params.duplicationPct}% of scanned code.`,
    },
    {
      key: 'dead_code',
      label: 'Dead Code',
      value: params.deadCodeCount,
      weight: w.deadCode,
      score: clamp100(100 - params.deadCodeCount * 1.8),
      sentence: `${params.deadCodeCount} conservative dead-code candidate(s).`,
    },
    {
      key: 'fan_out',
      label: 'Average Fan-Out',
      value: params.avgFanOut,
      weight: w.fanOut,
      score: clamp100(params.avgFanOut <= 5 ? 100 : 100 - (params.avgFanOut - 5) * 9),
      sentence: `Modules import an average of ${params.avgFanOut} internal files.`,
    },
    {
      key: 'comments',
      label: 'Comment Quality',
      value: params.commentDensityPct,
      weight: w.comments,
      score: params.commentDensityPct >= 5 && params.commentDensityPct <= 35 ? 100 : params.commentDensityPct < 2 ? 62 : 85,
      sentence: `Overall comment density is ${params.commentDensityPct}%.`,
    },
    {
      key: 'tests',
      label: 'Test Presence',
      value: params.testToSourceRatio,
      weight: w.tests,
      score: clamp100(params.testToSourceRatio >= 0.35 ? 100 : 40 + params.testToSourceRatio * 170),
      sentence: params.testToSourceRatio > 0 ? `Test-to-source file ratio is ${params.testToSourceRatio}.` : 'No dedicated test files detected.',
    },
    {
      key: 'file_size',
      label: 'Large Files',
      value: params.largeFileCount,
      weight: w.fileSize,
      score: clamp100(100 - params.largeFileCount * 8),
      sentence: params.largeFileCount === 0 ? 'No oversized source files.' : `${params.largeFileCount} file(s) exceed the large-file threshold.`,
    },
  ];

  const totalWeight = factors.reduce((s, f) => s + f.weight, 0);
  const score = clamp100(totalWeight > 0 ? factors.reduce((s, f) => s + f.score * f.weight, 0) / totalWeight : 100);
  return { score, grade: scoreToGrade(score, bands), factors };
}

