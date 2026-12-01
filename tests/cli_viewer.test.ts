import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { promisify } from 'node:util';
import { parseCliArgv, runCli } from '../src/cli/cli.ts';
import { validateSarifLog } from '../src/rules/sarif_exporter.ts';
import { SnapshotStorage } from '../src/storage.ts';
import type { SarifLog } from '../src/types.ts';
import { seedObservatoryDatabase } from '../src/web/seed_demo.ts';
import { createObservatoryServer } from '../src/web/viewer_server.ts';

const execFileAsync = promisify(execFile);
const REPO_ROOT = resolve(import.meta.dirname, '..');
const CLI_PATH = join(REPO_ROOT, 'src', 'cli', 'cli.ts');

describe('CLI commands, database seeding, and live Observatory HTTP viewer E2E', () => {
  const tempDirs: string[] = [];

  function makeTempDir(): string {
    const dir = mkdtempSync(join(tmpdir(), 'codegraph-test-'));
    tempDirs.push(dir);
    return dir;
  }

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('parses CLI flags and runs scan, impact, diff, and sarif commands cleanly', async () => {
    const parsed = parseCliArgv(['scan', 'src', '--db=out.db', '--max-loc', '250', '--json']);
    assert.equal(parsed.command, 'scan');
    assert.deepEqual(parsed.positionals, ['src']);
    assert.equal(parsed.flags.db, 'out.db');
    assert.equal(parsed.flags['max-loc'], '250');
    assert.equal(parsed.flags.json, true);

    const tmp = makeTempDir();
    const dbPath = join(tmp, 'cli.sqlite');
    const sarifOut = join(tmp, 'report.sarif.json');

    const stdoutLines: string[] = [];
    const stderrLines: string[] = [];
    const io = {
      stdout: (t: string) => stdoutLines.push(t),
      stderr: (t: string) => stderrLines.push(t),
    };

    // 1. Scan self twice to test diff
    const scanCode1 = await runCli(
      ['scan', REPO_ROOT, '--db', dbPath, '--project', 'cg-cli', '--commit', 'c1', '--json'],
      io,
    );
    assert.equal(scanCode1, 0);
    const scanPayload1 = JSON.parse(stdoutLines.pop()!);
    assert.ok(scanPayload1.run.id);
    assert.equal(scanPayload1.cycles.length, 0);

    const scanCode2 = await runCli(
      ['scan', REPO_ROOT, '--db', dbPath, '--project', 'cg-cli', '--commit', 'c2', '--json'],
      io,
    );
    assert.equal(scanCode2, 0);
    const scanPayload2 = JSON.parse(stdoutLines.pop()!);

    // 2. Diff the two persisted runs
    const diffCode = await runCli(
      ['diff', scanPayload1.run.id, scanPayload2.run.id, '--db', dbPath, '--json'],
      io,
    );
    assert.equal(diffCode, 0);
    const diffPayload = JSON.parse(stdoutLines.pop()!);
    assert.equal(diffPayload.locDelta, 0);
    assert.equal(diffPayload.newCycles.length, 0);

    // 3. Impact command on src/types.ts
    const impactCode = await runCli(
      ['impact', REPO_ROOT, 'src/types.ts', '--include-type-only', '--json'],
      io,
    );
    assert.equal(impactCode, 0);
    const impactPayload = JSON.parse(stdoutLines.pop()!);
    assert.ok(impactPayload.allImpactedFiles.includes('src/graph.ts'));

    // 4. SARIF export to file
    const sarifCode = await runCli(['sarif', REPO_ROOT, '--out', sarifOut], io);
    assert.equal(sarifCode, 0);
    assert.ok(existsSync(sarifOut));
    const sarifJson = JSON.parse(readFileSync(sarifOut, 'utf8')) as SarifLog;
    assert.equal(validateSarifLog(sarifJson).valid, true);

    // 5. Unknown command returns exit code 1
    const badCode = await runCli(['unknown-cmd'], io);
    assert.equal(badCode, 1);
    assert.ok(stderrLines.length >= 1);
  });

  it('executes CLI as a real Node 24 subprocess', async () => {
    const { stdout } = await execFileAsync(process.execPath, [
      CLI_PATH,
      'scan',
      REPO_ROOT,
      '--json',
    ]);
    const data = JSON.parse(stdout);
    assert.equal(data.cycles.length, 0);
    assert.ok(data.run.totalFiles >= 10);
  });

  it('seeds observatory database idempotently with self-analysis and multi-commit demo runs', () => {
    const storage = new SnapshotStorage(':memory:');
    storage.runMigrationsDir(join(REPO_ROOT, 'migrations'));

    const first = seedObservatoryDatabase(storage, REPO_ROOT);
    assert.equal(first.seeded, true);
    assert.equal(first.reports.length, 4);

    const second = seedObservatoryDatabase(storage, REPO_ROOT);
    assert.equal(second.seeded, false);
    assert.equal(storage.listAllRuns(20).length, 4);

    const acmeRuns = storage.listRunsForProject('acme-commerce');
    assert.equal(acmeRuns.length, 3);
    assert.equal(acmeRuns[0].cycleCount, 0);
    assert.equal(acmeRuns[1].cycleCount, 1);
    assert.equal(acmeRuns[2].cycleCount, 0);

    storage.close();
  });

  it('serves REST API endpoints and static Observatory assets over HTTP', async () => {
    const server = createObservatoryServer({
      port: 0,
      host: '127.0.0.1',
      dbPath: ':memory:',
      repoRoot: REPO_ROOT,
      seedIfEmpty: true,
    });

    const { url } = await server.start();
    try {
      // 1. Health endpoint
      const healthRes = await fetch(`${url}/api/health`);
      assert.equal(healthRes.status, 200);
      const health = await healthRes.json();
      assert.equal(health.status, 'ok');
      assert.equal(health.runCount, 4);

      // 2. Runs list & detail
      const runsRes = await fetch(`${url}/api/runs`);
      assert.equal(runsRes.status, 200);
      const { runs } = await runsRes.json();
      assert.equal(runs.length, 4);

      const firstRunId = runs[0].id;
      const detailRes = await fetch(`${url}/api/runs/${firstRunId}`);
      assert.equal(detailRes.status, 200);
      const detail = await detailRes.json();
      assert.equal(detail.run.id, firstRunId);
      assert.ok(Array.isArray(detail.modules));
      assert.ok(Array.isArray(detail.halsteadByFile));
      assert.ok(Array.isArray(detail.buildOrder.buildWaves));

      // 3. SARIF endpoint
      const sarifRes = await fetch(`${url}/api/runs/${firstRunId}/sarif`);
      assert.equal(sarifRes.status, 200);
      const sarifDoc = (await sarifRes.json()) as SarifLog;
      assert.equal(validateSarifLog(sarifDoc).valid, true);

      // 4. Inline scan endpoint
      const inlineRes = await fetch(`${url}/api/scan/inline`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectName: 'inline-e2e',
          persist: true,
          files: {
            'src/a.ts': "import { b } from './b.ts';\nexport function a() { return b(); }\n",
            'src/b.ts': "import { a } from './a.ts';\nexport function b() { void a; return 1; }\n",
          },
        }),
      });
      assert.equal(inlineRes.status, 200);
      const inlineData = await inlineRes.json();
      assert.equal(inlineData.run.cycleCount, 1);
      assert.equal(inlineData.persisted, true);

      // 5. Impact endpoint
      const impactRes = await fetch(`${url}/api/impact`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          runId: inlineData.run.id,
          changedFiles: ['src/b.ts'],
        }),
      });
      assert.equal(impactRes.status, 200);
      const impactData = await impactRes.json();
      assert.deepEqual(impactData.impact.allImpactedFiles, ['src/a.ts']);

      // 6. Diff endpoint between two acme-commerce runs
      const acmeRunsRes = await fetch(`${url}/api/runs?project=acme-commerce`);
      const { runs: acmeRuns } = await acmeRunsRes.json();
      const diffRes = await fetch(`${url}/api/diff?base=${acmeRuns[0].id}&head=${acmeRuns[1].id}`);
      assert.equal(diffRes.status, 200);
      const diffData = await diffRes.json();
      assert.equal(diffData.diff.newCycles.length, 1);

      // 7. Rules GET & POST
      const rulesGetRes = await fetch(`${url}/api/rules`);
      assert.equal(rulesGetRes.status, 200);
      const rulesGetData = await rulesGetRes.json();
      assert.ok(rulesGetData.builtInRules.length >= 8);

      const rulesPostRes = await fetch(`${url}/api/rules`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ruleId: 'MAX_LOC_CUSTOM',
          name: 'Custom Max LOC',
          category: 'maintainability',
          severity: 'WARN',
          enabled: true,
          config: { maxLoc: 400 },
          description: 'Limit module size to 400 lines',
        }),
      });
      assert.equal(rulesPostRes.status, 200);
      const savedRule = await rulesPostRes.json();
      assert.equal(savedRule.rule.ruleId, 'MAX_LOC_CUSTOM');

      // 8. Static Observatory assets
      for (const assetPath of ['/', '/viewer.css', '/graph_svg.js', '/app.js']) {
        const assetRes = await fetch(`${url}${assetPath}`);
        assert.equal(assetRes.status, 200, `Expected 200 for ${assetPath}`);
        const text = await assetRes.text();
        assert.ok(text.length > 100);
      }

      // 9. Error responses
      const notFoundRes = await fetch(`${url}/api/runs/does-not-exist`);
      assert.equal(notFoundRes.status, 404);

      const badImpactRes = await fetch(`${url}/api/impact`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ changedFiles: [] }),
      });
      assert.equal(badImpactRes.status, 400);
    } finally {
      await server.stop();
    }
  });
});
