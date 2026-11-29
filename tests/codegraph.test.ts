import assert from 'node:assert/strict';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { CodeGraphAnalyzer, detectStronglyConnectedCycles, inferLayerTag } from '../src/graph.ts';
import {
  buildProjectHealthSummary,
  computeInstabilityIndex,
  formatMarkdownHealthReport,
} from '../src/metrics.ts';
import { estimateCyclomaticComplexity, extractImports, parseSourceModule } from '../src/parser.ts';
import { collectWorkspaceSourceFiles } from '../src/scanner.ts';
import { SnapshotStorage } from '../src/storage.ts';

const MIGRATION_PATH = join(import.meta.dirname, '..', 'migrations', '001_init.sql');

describe('codegraph static AST/import analyzer, cycle detector & snapshot diffing', () => {
  let storage: SnapshotStorage;
  let analyzer: CodeGraphAnalyzer;

  beforeEach(() => {
    storage = new SnapshotStorage(':memory:');
    storage.runMigration(MIGRATION_PATH);
    analyzer = new CodeGraphAnalyzer(storage);
  });

  afterEach(() => {
    storage.close();
  });

  it('extracts static, type-only, and dynamic imports and ignores branch words inside comments', () => {
    const sample = [
      '// if while case catch inside a comment should not count!',
      "import type { LedgerRecord } from './types.ts';",
      "import { Storage } from './storage.ts';",
      "const msg = 'if x && y || z';",
      'export function evaluate(x: number): number {',
      '  if (x > 10 && x < 20) {',
      '    return x;',
      '  } else if (x === 0) {',
      '    return 1;',
      '  }',
      '  return x ?? 0;',
      '}',
    ].join('\n');

    const parsed = parseSourceModule('src/service.ts', sample);
    assert.equal(parsed.commentLines, 1);
    assert.equal(parsed.logicalLoc, 11);
    assert.equal(parsed.imports.length, 2);
    assert.equal(parsed.imports[0].importKind, 'TYPE_ONLY');
    assert.equal(parsed.imports[1].importKind, 'STATIC');

    // Branches: `if`, `&&`, `else if`, `??` -> 1 + 4 = 5 (note: `else if` matches `else if` once as \belse\s+if\b? Wait: regex has `\belse\s+if\b` OR `\bif\b` -> let's verify exact count!)
    const complexity = estimateCyclomaticComplexity(sample);
    assert.equal(complexity, 5);
  });

  it('detects runtime circular dependencies with Tarjan SCC while ignoring TYPE_ONLY edges', () => {
    const typeOnlyCycle = detectStronglyConnectedCycles(
      ['src/a.ts', 'src/b.ts'],
      [
        { sourcePath: 'src/a.ts', targetPath: 'src/b.ts', importKind: 'STATIC' },
        { sourcePath: 'src/b.ts', targetPath: 'src/a.ts', importKind: 'TYPE_ONLY' },
      ],
      false,
    );
    assert.equal(typeOnlyCycle.length, 0);

    const runtimeCycle = detectStronglyConnectedCycles(
      ['src/a.ts', 'src/b.ts', 'src/c.ts', 'src/leaf.ts'],
      [
        { sourcePath: 'src/a.ts', targetPath: 'src/b.ts', importKind: 'STATIC' },
        { sourcePath: 'src/b.ts', targetPath: 'src/c.ts', importKind: 'STATIC' },
        { sourcePath: 'src/c.ts', targetPath: 'src/a.ts', importKind: 'DYNAMIC' },
        { sourcePath: 'src/c.ts', targetPath: 'src/leaf.ts', importKind: 'STATIC' },
      ],
      false,
    );
    assert.equal(runtimeCycle.length, 1);
    assert.deepEqual(runtimeCycle[0], ['src/a.ts', 'src/b.ts', 'src/c.ts']);
  });

  it('enforces architectural layer boundaries, persists snapshots, and diffs commit regressions', () => {
    assert.equal(inferLayerTag('src/storage.ts'), 'storage');
    assert.equal(inferLayerTag('src/types.ts'), 'types');

    const rules = [
      {
        ruleId: 'NO_STORAGE_TO_DOMAIN',
        fromLayer: 'storage',
        forbiddenTargetLayer: 'domain',
        severity: 'ERROR' as const,
        rationale: 'Storage layer must remain decoupled from domain services',
      },
    ];

    const baseReport = analyzer.analyzeAndSave({
      projectName: 'acme-erp',
      commitSha: '111aaaa',
      branchName: 'main',
      boundaryRules: rules,
      createdAtIso: '2026-11-01T10:00:00Z',
      files: {
        'src/types.ts': 'export interface Item { id: string; }\n',
        'src/storage.ts': "import type { Item } from './types.ts';\nexport class Store {}\n",
        'src/billing.ts': "import { Store } from './storage.ts';\nexport function bill(x: number) { return x > 0 ? x : 0; }\n",
      },
    });

    assert.equal(baseReport.cycles.length, 0);
    assert.equal(baseReport.violations.length, 0);
    assert.equal(baseReport.run.totalFiles, 3);

    // Second commit introduces a cycle (storage -> billing -> storage) and a layer violation!
    const headReport = analyzer.analyzeAndSave({
      projectName: 'acme-erp',
      commitSha: '222bbbb',
      branchName: 'feat/cycle-bug',
      boundaryRules: rules,
      createdAtIso: '2026-11-02T10:00:00Z',
      files: {
        'src/types.ts': 'export interface Item { id: string; }\n',
        'src/storage.ts': "import { bill } from './billing.ts';\nexport class Store { run() { return bill(5); } }\n",
        'src/billing.ts': "import { Store } from './storage.ts';\nexport function bill(x: number) { if (x > 0) { return x; } return 0; }\n",
        'src/audit.ts': 'export const AUDIT_VERSION = 1;\n',
      },
    });

    assert.equal(headReport.cycles.length, 1);
    assert.ok(headReport.violations.some((v) => v.ruleId === 'NO_STORAGE_TO_DOMAIN'));
    assert.ok(headReport.violations.some((v) => v.ruleId === 'NO_CIRCULAR_DEPENDENCY'));

    const diff = analyzer.diffSnapshots(baseReport.run.id, headReport.run.id);
    assert.equal(diff.newCycles.length, 1);
    assert.deepEqual(diff.addedModules, ['src/audit.ts']);
    assert.ok(diff.locDelta > 0);
    assert.ok(diff.complexityDelta >= 1);

    const loaded = storage.loadSnapshot(headReport.run.id);
    assert.equal(loaded?.run.commitSha, '222bbbb');
    assert.equal(storage.listRunsForProject('acme-erp').length, 2);
  });

  it('extracts re-exports and dynamic require/import calls cleanly', () => {
    const src = [
      "export { Foo } from './foo.ts';",
      "export type { Bar } from './bar.ts';",
      "const mod = await import('./lazy.ts');",
      "const legacy = require('./legacy.js');",
    ].join('\n');

    const imports = extractImports(src);
    assert.equal(imports.length, 4);
    assert.deepEqual(
      imports.map((i) => `${i.importKind}:${i.specifier}`),
      ['STATIC:./foo.ts', 'TYPE_ONLY:./bar.ts', 'DYNAMIC:./lazy.ts', 'DYNAMIC:./legacy.js'],
    );
  });

  it('computes coupling instability, risk hotspots, orphan modules, and markdown reports', () => {
    assert.equal(computeInstabilityIndex(0, 0), 0);
    assert.equal(computeInstabilityIndex(3, 1), 0.25);

    const report = analyzer.analyzeAndSave({
      projectName: 'billing-core',
      commitSha: '999ffff',
      branchName: 'main',
      files: {
        'src/types.ts': '// shared domain types\nexport interface Txn { id: string; }\n',
        'src/storage.ts': "import type { Txn } from './types.ts';\nexport class Repo { save(t: Txn) {} }\n",
        'src/service.ts':
          "import { Repo } from './storage.ts';\nexport function run(a: number) { if (a > 0 && a < 10) { return a; } return 0; }\n",
        'src/unused_helper.ts': 'export const DEAD_FLAG = true;\n',
      },
    });

    const summary = buildProjectHealthSummary(report);
    assert.deepEqual(summary.orphanModules, ['src/unused_helper.ts']);
    assert.equal(summary.topHotspots[0].filePath, 'src/service.ts');
    assert.ok(summary.commentDensityPct > 0);

    const markdown = formatMarkdownHealthReport(report);
    assert.match(markdown, /CodeGraph Report: billing-core \(999ffff\)/);
    assert.match(markdown, /## Orphan Modules/);
    assert.match(markdown, /src\/unused_helper\.ts/);
  });

  it('scans its own repository source directory and confirms zero circular dependencies', () => {
    const repoRoot = join(import.meta.dirname, '..');
    const files = collectWorkspaceSourceFiles(repoRoot);
    assert.ok(Object.keys(files).some((k) => k === 'src/graph.ts'));

    const selfReport = analyzer.analyzeAndSave({
      projectName: 'codegraph-self',
      commitSha: 'HEAD',
      branchName: 'main',
      files,
    });

    assert.equal(selfReport.cycles.length, 0);
    assert.ok(selfReport.run.totalLogicalLoc > 500);
  });
});
