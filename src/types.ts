export type ImportKind = 'STATIC' | 'TYPE_ONLY' | 'DYNAMIC';
export type RuleSeverity = 'WARN' | 'ERROR';
export type ExtendedRuleSeverity = 'INFO' | RuleSeverity;
export type SymbolKind = 'class' | 'interface' | 'type' | 'function' | 'method' | 'const';
export type CallKind = 'CALL' | 'METHOD_CALL' | 'CONSTRUCT';
export type MaintainabilityGrade = 'A' | 'B' | 'C' | 'D' | 'F';
export type RuleCategory = 'architecture' | 'complexity' | 'maintainability' | 'documentation' | 'security' | 'custom';

export interface ParsedImportRef { specifier: string; importKind: ImportKind; }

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

export interface DependencyEdge { sourcePath: string; targetPath: string; importKind: ImportKind; }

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

export interface EnhancedRuleViolation {
  ruleId: string;
  ruleName: string;
  category: RuleCategory;
  severity: ExtendedRuleSeverity;
  sourcePath: string;
  targetPath: string | null;
  lineNumber: number;
  columnNumber: number;
  symbolName: string | null;
  message: string;
  remediation: string;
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

export interface SymbolDefinition {
  filePath: string;
  symbolName: string;
  symbolKind: SymbolKind;
  parentSymbol: string | null;
  isExported: boolean;
  hasJsdoc: boolean;
  lineNumber: number;
  endLineNumber: number;
  paramCount: number;
  paramNames: string[];
  signatureText: string;
}

export interface CallReference {
  sourcePath: string;
  callerSymbol: string | null;
  calleeName: string;
  targetPath: string | null;
  lineNumber: number;
  callKind: CallKind;
}

export interface ModuleSymbolExtraction { filePath: string; symbols: SymbolDefinition[]; calls: CallReference[]; }

export interface HalsteadMetrics {
  filePath: string;
  distinctOperators: number;
  distinctOperands: number;
  totalOperators: number;
  totalOperands: number;
  vocabulary: number;
  programLength: number;
  calculatedLength: number;
  volume: number;
  difficulty: number;
  effort: number;
  timeSeconds: number;
  estimatedBugs: number;
  maintainabilityIndex: number;
  grade: MaintainabilityGrade;
}

export interface RuleEngineThresholds {
  maxModuleLocWarn: number;
  maxModuleLocError: number;
  maxComplexityWarn: number;
  maxComplexityError: number;
  maxFanOutWarn: number;
  maxFanOutError: number;
  minMaintainabilityWarn: number;
  minMaintainabilityError: number;
  maxParamsWarn: number;
  requireJsdocOnExports: boolean;
  flagOrphanModules: boolean;
}

export interface CustomRuleRecord {
  id: string;
  ruleId: string;
  name: string;
  category: RuleCategory;
  severity: ExtendedRuleSeverity;
  enabled: boolean;
  config: Record<string, unknown>;
  description: string;
  createdAt: string;
  updatedAt: string;
}

export interface SarifReportingDescriptor {
  id: string;
  name: string;
  shortDescription: { text: string };
  fullDescription: { text: string };
  help: { text: string; markdown?: string };
  defaultConfiguration: { level: 'error' | 'warning' | 'note' };
  properties: { category: RuleCategory; tags: string[] };
}

export interface SarifPhysicalLocation {
  artifactLocation: { uri: string; uriBaseId?: string };
  region: { startLine: number; startColumn: number };
}

export interface SarifResult {
  ruleId: string;
  ruleIndex: number;
  level: 'error' | 'warning' | 'note';
  message: { text: string };
  locations: Array<{ physicalLocation: SarifPhysicalLocation }>;
  relatedLocations?: Array<{ id: number; physicalLocation: SarifPhysicalLocation; message?: { text: string } }>;
  partialFingerprints: { primaryLocationLineHash: string };
}

export interface SarifRun {
  tool: { driver: { name: string; semanticVersion: string; informationUri: string; rules: SarifReportingDescriptor[] } };
  invocations: Array<{ executionSuccessful: boolean; endTimeUtc: string }>;
  results: SarifResult[];
  properties?: Record<string, unknown>;
}

export interface SarifLog { $schema: string; version: '2.1.0'; runs: SarifRun[]; }

export interface SarifExportRecord {
  id: string;
  runId: string;
  schemaVersion: string;
  toolName: string;
  toolVersion: string;
  resultCount: number;
  errorCount: number;
  warningCount: number;
  sarif: SarifLog;
  createdAt: string;
}

export interface ImpactNode {
  filePath: string;
  depth: number;
  layerTag: string;
  viaEdgeKind: ImportKind;
  shortestPath: string[];
  isTestFile: boolean;
}

export interface ImpactAnalysisResult {
  seedFiles: string[];
  unmatchedSeeds: string[];
  includeTypeOnly: boolean;
  directImpacted: ImpactNode[];
  transitiveImpacted: ImpactNode[];
  allImpactedFiles: string[];
  impactedTests: string[];
  impactRatioPct: number;
  blastRadiusScore: number;
}

export interface TopologicalBuildOrderResult {
  buildOrder: string[];
  buildWaves: string[][];
  hasCycle: boolean;
  cyclicNodes: string[];
  unresolvedDependencies: number;
}

export interface DuplicateOccurrence { filePath: string; startLine: number; endLine: number; snippetPreview: string; }

export interface DuplicateBlockCluster {
  fingerprint: string;
  lineCount: number;
  tokenCount: number;
  wastedLines: number;
  occurrences: DuplicateOccurrence[];
}

export interface DuplicateDetectionReport {
  windowLines: number;
  totalLogicalLinesScanned: number;
  duplicatedLinesCount: number;
  duplicationPct: number;
  clusters: DuplicateBlockCluster[];
}

export interface PipelineStageSummary { stage: string; durationMs: number; itemsProcessed: number; detail: string; }

export interface PipelineExecutionReport {
  snapshot: SnapshotReport;
  symbols: SymbolDefinition[];
  callReferences: CallReference[];
  halsteadByFile: HalsteadMetrics[];
  averageMaintainabilityIndex: number;
  enhancedViolations: EnhancedRuleViolation[];
  buildOrder: TopologicalBuildOrderResult;
  duplicates: DuplicateDetectionReport;
  sarif: SarifLog;
  stages: PipelineStageSummary[];
}
