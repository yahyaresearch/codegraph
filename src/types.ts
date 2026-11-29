export type ImportKind = 'STATIC' | 'TYPE_ONLY' | 'DYNAMIC';

export type RuleSeverity = 'WARN' | 'ERROR';

export interface ParsedImportRef {
  specifier: string;
  importKind: ImportKind;
}

export interface ParsedSourceModule {
  filePath: string;
  logicalLoc: number;
  commentLines: number;
  blankLines: number;
  cyclomaticComplexity: number;
  imports: ParsedImportRef[];
  contentSha256: string;
}

export interface ModuleNodeMetrics {
  filePath: string;
  layerTag: string;
  logicalLoc: number;
  commentLines: number;
  cyclomaticComplexity: number;
  fanIn: number;
  fanOut: number;
  contentSha256: string;
}

export interface DependencyEdge {
  sourcePath: string;
  targetPath: string;
  importKind: ImportKind;
}

export interface LayerBoundaryRule {
  ruleId: string;
  fromLayer: string;
  forbiddenTargetLayer: string;
  severity: RuleSeverity;
  rationale: string;
}

export interface RuleViolation {
  ruleId: string;
  severity: RuleSeverity;
  sourcePath: string;
  targetPath: string | null;
  message: string;
}

export interface AnalysisRunRecord {
  id: string;
  projectName: string;
  commitSha: string;
  branchName: string;
  totalFiles: number;
  totalLogicalLoc: number;
  totalCommentLines: number;
  cycleCount: number;
  violationCount: number;
  createdAt: string;
}

export interface SnapshotReport {
  run: AnalysisRunRecord;
  modules: ModuleNodeMetrics[];
  edges: DependencyEdge[];
  cycles: string[][];
  violations: RuleViolation[];
}

export interface SnapshotDiff {
  baseRunId: string;
  headRunId: string;
  locDelta: number;
  complexityDelta: number;
  newCycles: string[][];
  resolvedCycles: string[][];
  newViolationsCount: number;
  addedModules: string[];
  removedModules: string[];
}

