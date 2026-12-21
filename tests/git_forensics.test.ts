import assert from 'node:assert/strict';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import {
  inspectGitRepository,
  searchCommentsAcrossFiles,
  summarizePastedCode,
} from '../src/query/git_forensics.ts';
import {
  generateCiWorkflowYaml,
  generateReadmeMarkdown,
  runSecurityAndHygieneScan,
} from '../src/query/security_scanner.ts';

describe('codegraph Git forensics, comment search, security & generators', () => {
  it('inspects local git repository commits and committers', () => {
    const repoRoot = join(import.meta.dirname, '..');
    const forensics = inspectGitRepository(repoRoot, 20);
    assert.ok(forensics.totalCommits >= 1);
    assert.ok(forensics.committers.length >= 1);
    assert.ok(forensics.recentCommits.length >= 1);
  });

  it('searches comments with exact line numbers and summarizes pasted code', () => {
    const sample = [
      '// Top-level module header comment',
      "import { helper } from './helper.ts';",
      'export function calculateTotal(x: number) {',
      '  /* Multiply by tax rate */',
      '  return x * 1.18;',
      '}',
    ].join('\n');

    const matches = searchCommentsAcrossFiles({ 'src/calc.ts': sample }, 'tax');
    assert.equal(matches.length, 1);
    assert.equal(matches[0].lineNumber, 4);
    assert.equal(matches[0].kind, 'BLOCK');

    const summary = summarizePastedCode('src/calc.ts', sample);
    assert.equal(summary.totalLines, 6);
    assert.equal(summary.commentLines, 2);
    assert.deepEqual(summary.functionsDetected, ['calculateTotal']);
    assert.deepEqual(summary.importsDetected, ['./helper.ts']);
  });

  it('detects secrets, .env files, TODOs, and generates README and CI YAML', () => {
    const scan = runSecurityAndHygieneScan({
      '.env': 'DB_PASS=secret123456',
      'src/app.ts': '// TODO: refactor auth\nconst token = "ghp_1234567890abcdefghij123456";\n',
    });
    assert.deepEqual(scan.envFiles, ['.env']);
    assert.ok(scan.secrets.length >= 1);
    assert.equal(scan.todos.length, 1);
    assert.equal(scan.todos[0].tag, 'TODO');

    const readme = generateReadmeMarkdown({
      projectName: 'demo-app',
      filePaths: ['src/app.ts', 'tests/app.test.ts'],
      totalLoc: 120,
      grade: 'A',
    });
    assert.match(readme, /# demo-app/);

    const ci = generateCiWorkflowYaml('main');
    assert.match(ci, /branches: \[main\]/);
  });
});
