import assert from 'node:assert/strict';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { MultiStageCompilerPipeline } from '../src/pipeline/compiler_pipeline.ts';
import {
  classifyMaintainabilityGrade,
  computeHalsteadMetrics,
} from '../src/pipeline/halstead_metrics.ts';
import {
  extractModuleSymbolsAndCalls,
  resolveCrossFileCallTargets,
} from '../src/pipeline/symbol_extractor.ts';
import { detectDuplicateCodeBlocks } from '../src/query/duplicate_detector.ts';
import { computeBlastRadius, computeTopologicalBuildOrder } from '../src/query/impact_analyzer.ts';
import { RuleRegistry } from '../src/rules/rule_registry.ts';
import { buildSarifReport, SARIF_SCHEMA_URL, validateSarifLog } from '../src/rules/sarif_exporter.ts';
import { SnapshotStorage } from '../src/storage.ts';

const MIGRATIONS_DIR = join(import.meta.dirname, '..', 'migrations');

describe('Multi-Stage Pipeline, Halstead, Rules, Impact, Duplicates & SARIF v2.1.0', () => {
  let storage: SnapshotStorage;

  beforeEach(() => {
    storage = new SnapshotStorage(':memory:');
    storage.runMigrationsDir(MIGRATIONS_DIR);
  });

  afterEach(() => {
    storage.close();
  });

  it('extracts classes, interfaces, types, functions, methods, JSDoc, parameter arity, and calls', () => {
    const typesSrc = [
      '/** Domain account contract. */',
      'export interface AccountRecord { id: string; balance: number; }',
      'export type CurrencyCode = "USD" | "EUR";',
    ].join('\n');

    const serviceSrc = [
      "import type { AccountRecord } from './types.ts';",
      '/** Manages account ledger updates. */',
      'export class LedgerService {',
      '  /** Posts a credit entry. */',
      '  public credit(acct: AccountRecord, amount: number, memo: string = "adj"): number {',
      '    return acct.balance + normalizeAmount(amount);',
      '  }',
      '}',
      'export function normalizeAmount(raw: number): number {',
      '  return raw > 0 ? raw : 0;',
      '}',
      'export const buildZeroAccount = (id: string): AccountRecord => ({ id, balance: 0 });',
    ].join('\n');

    const typesExtract = extractModuleSymbolsAndCalls('src/types.ts', typesSrc);
    const serviceExtract = extractModuleSymbolsAndCalls('src/service.ts', serviceSrc);

    const iface = typesExtract.symbols.find((s) => s.symbolName === 'AccountRecord');
    assert.ok(iface);
    assert.equal(iface.symbolKind, 'interface');
    assert.equal(iface.isExported, true);
    assert.equal(iface.hasJsdoc, true);

    const typeAlias = typesExtract.symbols.find((s) => s.symbolName === 'CurrencyCode');
    assert.ok(typeAlias);
    assert.equal(typeAlias.symbolKind, 'type');
    assert.equal(typeAlias.hasJsdoc, false);

    const cls = serviceExtract.symbols.find((s) => s.symbolName === 'LedgerService');
    assert.ok(cls);
    assert.equal(cls.symbolKind, 'class');
    assert.equal(cls.hasJsdoc, true);

    const method = serviceExtract.symbols.find((s) => s.symbolName === 'credit');
    assert.ok(method);
    assert.equal(method.symbolKind, 'method');
    assert.equal(method.parentSymbol, 'LedgerService');
    assert.equal(method.paramCount, 3);
    assert.deepEqual(method.paramNames, ['acct', 'amount', 'memo']);

    const arrowFn = serviceExtract.symbols.find((s) => s.symbolName === 'buildZeroAccount');
    assert.ok(arrowFn);
    assert.equal(arrowFn.symbolKind, 'function');
    assert.equal(arrowFn.paramCount, 1);

    const resolvedCalls = resolveCrossFileCallTargets(
      [...typesExtract.calls, ...serviceExtract.calls],
      [...typesExtract.symbols, ...serviceExtract.symbols],
    );
    const normCall = resolvedCalls.find((c) => c.calleeName === 'normalizeAmount');
    assert.ok(normCall);
    assert.equal(normCall.callerSymbol, 'LedgerService.credit');
    assert.equal(normCall.targetPath, 'src/service.ts');
  });

  it('computes Halstead complexity metrics and Maintainability Index accurately', () => {
    const simpleSrc = [
      'export function add(a: number, b: number): number {',
      '  return a + b;',
      '}',
    ].join('\n');

    const denseSrc = Array.from({ length: 45 }, (_, idx) => {
      return `  if (x > ${idx} && y !== ${idx * 2}) { total += (x * ${idx + 1}) - (y % 3); }`;
    });
    const complexSrc = [
      'export function complexKernel(x: number, y: number): number {',
      '  let total = 0;',
      ...denseSrc,
      '  return total;',
      '}',
    ].join('\n');

    const simpleMetrics = computeHalsteadMetrics('src/simple.ts', simpleSrc, 1, 3);
    const complexMetrics = computeHalsteadMetrics('src/complex.ts', complexSrc, 91, 48);

    assert.ok(simpleMetrics.volume > 0);
    assert.ok(simpleMetrics.maintainabilityIndex > complexMetrics.maintainabilityIndex);
    assert.ok(simpleMetrics.maintainabilityIndex >= 75);
    assert.ok(complexMetrics.effort > simpleMetrics.effort);
    assert.equal(classifyMaintainabilityGrade(90), 'A');
    assert.equal(classifyMaintainabilityGrade(70), 'B');
    assert.equal(classifyMaintainabilityGrade(50), 'C');
    assert.equal(classifyMaintainabilityGrade(30), 'D');
    assert.equal(classifyMaintainabilityGrade(10), 'F');
  });

  it('evaluates pluggable architectural, complexity, JSDoc, arity, and custom rules', () => {
    const registry = new RuleRegistry({
      maxModuleLocWarn: 10,
      maxComplexityWarn: 3,
      maxFanOutWarn: 1,
      maxParamsWarn: 3,
      requireJsdocOnExports: true,
    });

    registry.applyCustomRuleRecord({
      id: 'rule-custom-1',
      ruleId: 'NO_TODO_COMMENTS',
      name: 'No TODO Markers',
      category: 'custom',
      severity: 'WARN',
      enabled: true,
      config: { forbiddenPattern: '\\bTODO\\b' },
      description: 'Avoid leaving TODO markers in committed code',
      createdAt: '2026-11-29T00:00:00Z',
      updatedAt: '2026-11-29T00:00:00Z',
    });

    const files = {
      'src/a.ts': '// TODO: refactor this\nexport function manyArgs(a: number, b: number, c: number, d: number) {\n  return a + b + c + d;\n}\n',
    };

    const violations = registry.evaluateAll({
      modules: [
        {
          filePath: 'src/a.ts',
          layerTag: 'domain',
          logicalLoc: 15,
          commentLines: 1,
          cyclomaticComplexity: 5,
          fanIn: 0,
          fanOut: 2,
          contentSha256: 'abc',
        },
      ],
      edges: [],
      cycles: [],
      symbols: [
        {
          filePath: 'src/a.ts',
          symbolName: 'manyArgs',
          symbolKind: 'function',
          parentSymbol: null,
          isExported: true,
          hasJsdoc: false,
          lineNumber: 2,
          endLineNumber: 4,
          paramCount: 4,
          paramNames: ['a', 'b', 'c', 'd'],
          signatureText: 'export function manyArgs(...)',
        },
      ],
      halsteadByFile: [computeHalsteadMetrics('src/a.ts', files['src/a.ts'], 5, 15)],
      boundaryRules: [],
      files,
    });

    const ids = new Set(violations.map((v) => v.ruleId));
    assert.ok(ids.has('GOD_MODULE_LOC'));
    assert.ok(ids.has('HIGH_CYCLOMATIC_COMPLEXITY'));
    assert.ok(ids.has('EXCESSIVE_FAN_OUT'));
    assert.ok(ids.has('MISSING_JSDOC_EXPORT'));
    assert.ok(ids.has('EXCESSIVE_PARAMETERS'));
    assert.ok(ids.has('NO_TODO_COMMENTS'));
  });

  it('computes Kahn topological build order and reverse-BFS blast radius', () => {
    const modules = [
      { filePath: 'src/types.ts', layerTag: 'types', logicalLoc: 10, commentLines: 0, cyclomaticComplexity: 1, fanIn: 2, fanOut: 0, contentSha256: '1' },
      { filePath: 'src/repo.ts', layerTag: 'storage', logicalLoc: 20, commentLines: 0, cyclomaticComplexity: 2, fanIn: 1, fanOut: 1, contentSha256: '2' },
      { filePath: 'src/service.ts', layerTag: 'domain', logicalLoc: 30, commentLines: 0, cyclomaticComplexity: 3, fanIn: 1, fanOut: 1, contentSha256: '3' },
      { filePath: 'tests/service.test.ts', layerTag: 'tests', logicalLoc: 15, commentLines: 0, cyclomaticComplexity: 1, fanIn: 0, fanOut: 1, contentSha256: '4' },
    ];
    const edges = [
      { sourcePath: 'src/repo.ts', targetPath: 'src/types.ts', importKind: 'TYPE_ONLY' as const },
      { sourcePath: 'src/service.ts', targetPath: 'src/repo.ts', importKind: 'STATIC' as const },
      { sourcePath: 'tests/service.test.ts', targetPath: 'src/service.ts', importKind: 'STATIC' as const },
    ];

    const buildOrder = computeTopologicalBuildOrder(modules, edges, false);
    assert.equal(buildOrder.hasCycle, false);
    assert.ok(buildOrder.buildOrder.indexOf('src/repo.ts') < buildOrder.buildOrder.indexOf('src/service.ts'));
    assert.ok(buildOrder.buildOrder.indexOf('src/service.ts') < buildOrder.buildOrder.indexOf('tests/service.test.ts'));

    // Runtime-only impact of changing types.ts should be 0 because repo.ts imports it as TYPE_ONLY
    const runtimeImpact = computeBlastRadius({
      modules,
      edges,
      changedFiles: ['src/types.ts'],
      includeTypeOnly: false,
    });
    assert.equal(runtimeImpact.allImpactedFiles.length, 0);

    // Changing repo.ts impacts service.ts (depth 1) and tests/service.test.ts (depth 2)
    const repoImpact = computeBlastRadius({
      modules,
      edges,
      changedFiles: ['src/repo.ts'],
      includeTypeOnly: false,
    });
    assert.deepEqual(
      repoImpact.directImpacted.map((n) => n.filePath),
      ['src/service.ts'],
    );
    assert.deepEqual(
      repoImpact.transitiveImpacted.map((n) => n.filePath),
      ['tests/service.test.ts'],
    );
    assert.deepEqual(repoImpact.impactedTests, ['tests/service.test.ts']);

    // Including TYPE_ONLY propagates from types.ts through repo.ts -> service.ts -> tests
    const fullImpact = computeBlastRadius({
      modules,
      edges,
      changedFiles: ['types.ts'],
      includeTypeOnly: true,
    });
    assert.equal(fullImpact.allImpactedFiles.length, 3);
  });

  it('detects copied code blocks across modules via rolling shingle fingerprints', () => {
    const duplicatedBody = [
      '  let accumulator = 0;',
      '  for (const item of items) {',
      '    if (item.active && item.weight > 0) {',
      '      accumulator += item.weight * factor;',
      '    }',
      '  }',
      '  return accumulator;',
    ].join('\n');

    const report = detectDuplicateCodeBlocks(
      {
        'src/alpha.ts': `export function scoreAlpha(items: any[], factor: number) {\n${duplicatedBody}\n}\n`,
        'src/beta.ts': `export function scoreBeta(items: any[], factor: number) {\n${duplicatedBody}\n}\n`,
        'src/unique.ts': 'export const VERSION = 42;\n',
      },
      { windowLines: 5, minTokenCount: 15 },
    );

    assert.ok(report.clusters.length >= 1);
    assert.ok(report.duplicationPct > 0);
    assert.equal(report.clusters[0].occurrences.length, 2);
  });

  it('executes full 6-stage pipeline, persists migration-002 artifacts, and emits valid SARIF v2.1.0', () => {
    const pipeline = new MultiStageCompilerPipeline(storage);
    const execution = pipeline.execute({
      projectName: 'fin-ledger',
      commitSha: 'deadbeef',
      branchName: 'main',
      boundaryRules: [
        {
          ruleId: 'NO_STORAGE_TO_DOMAIN',
          fromLayer: 'storage',
          forbiddenTargetLayer: 'domain',
          severity: 'ERROR',
          rationale: 'Storage cannot depend on domain',
        },
      ],
      files: {
        'src/types.ts': 'export interface Entry { id: string; }\n',
        'src/storage.ts': "import { postEntry } from './ledger.ts';\nexport class Repo { run() { return postEntry(); } }\n",
        'src/ledger.ts': "import { Repo } from './storage.ts';\nexport function postEntry() { void Repo; return 1; }\n",
      },
    });

    assert.equal(execution.stages.length, 6);
    assert.equal(execution.snapshot.cycles.length, 1);

    const validation = validateSarifLog(execution.sarif);
    assert.equal(validation.valid, true);
    assert.equal(execution.sarif.$schema, SARIF_SCHEMA_URL);
    assert.equal(execution.sarif.version, '2.1.0');
    assert.ok(validation.errorCount >= 1);

    const reloaded = storage.loadExtendedArtifacts(execution.snapshot.run.id);
    assert.ok(reloaded.symbols.length >= 3);
    assert.ok(reloaded.halsteadByFile.length === 3);
    assert.ok(reloaded.latestSarif !== null);
    assert.equal(reloaded.latestSarif.schemaVersion, '2.1.0');

    // Also verify standalone buildSarifReport helper
    const standaloneSarif = buildSarifReport(execution.snapshot, execution.snapshot.violations);
    assert.equal(validateSarifLog(standaloneSarif).valid, true);
  });
});
