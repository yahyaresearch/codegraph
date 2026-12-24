import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { classifyCommitSubjectQuality, type ParsedCommit } from './log_parser.ts';

export interface GitHealthCheckItem {
  id: string;
  label: string;
  status: 'pass' | 'warn' | 'fail';
  detail: string;
}

function hasFileMatching(repoDir: string, candidates: string[]): boolean {
  for (const name of candidates) {
    if (existsSync(join(repoDir, name))) return true;
  }
  return false;
}

function hasCiConfig(repoDir: string): string | null {
  const ghWorkflows = join(repoDir, '.github', 'workflows');
  if (existsSync(ghWorkflows)) {
    try {
      const files = readdirSync(ghWorkflows).filter((f) => f.endsWith('.yml') || f.endsWith('.yaml'));
      if (files.length > 0) return `.github/workflows (${files.length} file(s))`;
    } catch {
      return '.github/workflows';
    }
  }
  for (const file of ['.gitlab-ci.yml', '.circleci/config.yml', 'Jenkinsfile', 'azure-pipelines.yml', '.travis.yml', 'bitbucket-pipelines.yml']) {
    if (existsSync(join(repoDir, file))) return file;
  }
  return null;
}

function hasTestsFolder(repoDir: string): boolean {
  for (const dir of ['test', 'tests', '__tests__', 'spec', 'src/__tests__', 'e2e']) {
    if (existsSync(join(repoDir, dir))) return true;
  }
  return false;
}

export function evaluateGitHealth(params: {
  repoDir: string;
  commits: ParsedCommit[];
  tags: Array<{ name: string; taggedAt: string }>;
  lastCommitAt: string | null;
  nowMs?: number;
}): GitHealthCheckItem[] {
  const { repoDir, commits, tags, lastCommitAt } = params;
  const nowMs = params.nowMs ?? Date.now();
  const checks: GitHealthCheckItem[] = [];

  // Recent activity
  if (lastCommitAt) {
    const daysAgo = Math.max(0, Math.round((nowMs - Date.parse(lastCommitAt)) / 86_400_000));
    checks.push({
      id: 'recent_commits',
      label: 'Recent commits',
      status: daysAgo <= 90 ? 'pass' : daysAgo <= 180 ? 'warn' : 'fail',
      detail: daysAgo === 0 ? 'Committed today.' : `Latest commit was ${daysAgo} day(s) ago.`,
    });
  } else {
    checks.push({ id: 'recent_commits', label: 'Recent commits', status: 'fail', detail: 'No commit history found.' });
  }

  // Tags / releases
  checks.push({
    id: 'has_tags',
    label: 'Release tags',
    status: tags.length > 0 ? 'pass' : 'warn',
    detail: tags.length > 0 ? `${tags.length} tag(s) found (latest: ${tags[0].name}).` : 'No Git tags found for releases.',
  });

  // LICENSE
  const hasLicense = hasFileMatching(repoDir, ['LICENSE', 'LICENSE.md', 'LICENSE.txt', 'COPYING']);
  checks.push({
    id: 'has_license',
    label: 'LICENSE file',
    status: hasLicense ? 'pass' : 'warn',
    detail: hasLicense ? 'LICENSE file present at repository root.' : 'No LICENSE file found at root.',
  });

  // README
  const hasReadme = hasFileMatching(repoDir, ['README.md', 'README.rst', 'README.txt', 'README']);
  checks.push({
    id: 'has_readme',
    label: 'README file',
    status: hasReadme ? 'pass' : 'fail',
    detail: hasReadme ? 'README documentation found at root.' : 'No README found at repository root.',
  });

  // CI configuration
  const ci = hasCiConfig(repoDir);
  checks.push({
    id: 'has_ci',
    label: 'CI pipeline config',
    status: ci ? 'pass' : 'warn',
    detail: ci ? `Detected ${ci}.` : 'No CI workflow folder or config detected.',
  });

  // Tests folder
  const hasTests = hasTestsFolder(repoDir);
  checks.push({
    id: 'has_tests',
    label: 'Tests folder',
    status: hasTests ? 'pass' : 'warn',
    detail: hasTests ? 'Dedicated tests directory detected.' : 'No standard tests directory found at root.',
  });

  // Governance docs
  const hasContrib = hasFileMatching(repoDir, ['CONTRIBUTING.md', 'CONTRIBUTING.rst', '.github/CONTRIBUTING.md']);
  const hasCoc = hasFileMatching(repoDir, ['CODE_OF_CONDUCT.md', '.github/CODE_OF_CONDUCT.md']);
  checks.push({
    id: 'governance_docs',
    label: 'CONTRIBUTING & CODE_OF_CONDUCT',
    status: hasContrib && hasCoc ? 'pass' : hasContrib || hasCoc ? 'warn' : 'warn',
    detail: hasContrib && hasCoc
      ? 'Both CONTRIBUTING and CODE_OF_CONDUCT found.'
      : hasContrib
        ? 'CONTRIBUTING found; CODE_OF_CONDUCT missing.'
        : hasCoc
          ? 'CODE_OF_CONDUCT found; CONTRIBUTING missing.'
          : 'Neither CONTRIBUTING nor CODE_OF_CONDUCT found.',
  });

  // Commit message quality
  if (commits.length > 0) {
    let shortCount = 0;
    let wipCount = 0;
    let convCount = 0;
    for (const c of commits) {
      const q = classifyCommitSubjectQuality(c.subject);
      if (q.isShort) shortCount += 1;
      if (q.isWip) wipCount += 1;
      if (q.isConventional) convCount += 1;
    }
    const shortPct = Math.round((shortCount / commits.length) * 100);
    checks.push({
      id: 'commit_quality',
      label: 'Commit message quality',
      status: shortPct > 25 || wipCount > 10 ? 'warn' : 'pass',
      detail: `${shortCount} very short, ${wipCount} WIP/temp, ${convCount} conventional out of ${commits.length} commits.`,
    });
  }

  // Binary files in history
  let binaryTouches = 0;
  for (const c of commits) {
    for (const f of c.files) {
      if (f.isBinary) binaryTouches += 1;
    }
  }
  checks.push({
    id: 'binary_history',
    label: 'Binary files in history',
    status: binaryTouches > 25 ? 'warn' : 'pass',
    detail: binaryTouches === 0 ? 'No binary file modifications in inspected history.' : `${binaryTouches} binary file change(s) recorded in history.`,
  });

  return checks;
}

