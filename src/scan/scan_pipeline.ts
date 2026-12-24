import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import type { JobContext } from '../jobs/job_runner.ts';
import { walkWorkspaceFiles } from '../intake/file_walker.ts';
import { createIgnoreMatcher, isBinaryBuffer, isWithinFileSizeCap } from '../intake/ignore_rules.ts';
import { extractCommentsFromSource, type ExtractedComment } from './comment_extractor.ts';
import { classifyFileKind } from './file_classifier.ts';
import { detectLanguage } from './language_detect.ts';
import { scanFileForRisks, type RiskFinding } from './risk_scanner.ts';
import { scanFileForSecrets, type SecretFinding } from './secret_scanner.ts';
import { buildScanSummary, type ScannedFileSummary } from './summary_builder.ts';
import { runAnalysisPipeline } from '../analysis/analysis_pipeline.ts';
import { hasGitDirectory } from '../git/git_runner.ts';
import { collectGitHistory } from '../git/history_collector.ts';

export interface RunScanPipelineOptions {
  db: DatabaseSync;
  scanId: string;
  targetDir: string;
  extraIgnores?: string[];
  maxFiles?: number;
  maxFileBytes?: number;
  ctx: JobContext;
}

function loadAllowlist(db: DatabaseSync): Set<string> {
  try {
    const rows = db.prepare('SELECT fingerprint FROM secret_allowlist').all() as Array<{ fingerprint?: string }>;
    return new Set(rows.map((r) => String(r.fingerprint ?? '')).filter(Boolean));
  } catch {
    return new Set();
  }
}

function loadWorkspaceIgnores(db: DatabaseSync): string[] {
  try {
    const rows = db.prepare('SELECT pattern FROM ignore_rules WHERE enabled = 1').all() as Array<{ pattern?: string }>;
    return rows.map((r) => String(r.pattern ?? '')).filter(Boolean);
  } catch {
    return [];
  }
}

export async function runScanPipeline(options: RunScanPipelineOptions): Promise<Record<string, unknown>> {
  const { db, scanId, targetDir, ctx } = options;
  const startedAt = new Date().toISOString();
  db.prepare(`UPDATE scans SET status = 'running', started_at = ? WHERE id = ?`).run(startedAt, scanId);

  const dbIgnores = loadWorkspaceIgnores(db);
  const matcher = createIgnoreMatcher([...dbIgnores, ...(options.extraIgnores ?? [])], targetDir);
  const allowlist = loadAllowlist(db);
  const maxFiles = options.maxFiles ?? 15_000;
  const maxFileBytes = options.maxFileBytes ?? 2 * 1024 * 1024;

  ctx.updateProgress({ stage: 'discovering', itemsDone: 0, itemsTotal: 0, message: 'Discovering workspace files...' });
  const entries = walkWorkspaceFiles(targetDir, {
    ignore: matcher,
    maxFiles,
    shouldCancel: () => ctx.isCancelled(),
    onDiscover: (count, currentPath) => {
      ctx.updateProgress({ stage: 'discovering', itemsDone: count, itemsTotal: 0, message: `Found ${count} files (${currentPath})` });
    },
  });

  const fileSummaries: Array<ScannedFileSummary & { sha256: string }> = [];
  const fileContents: Record<string, string> = {};
  const languagesByPath: Record<string, string> = {};
  const fileKindsByPath: Record<string, string> = {};
  const commentDensityByPath: Record<string, number> = {};
  const allComments: Array<ExtractedComment & { filePath: string; language: string }> = [];
  const allSecrets: SecretFinding[] = [];
  const allRisks: RiskFinding[] = [];
  let licenseText = '';
  let readmeText = '';

  const total = entries.length;
  db.prepare('UPDATE scans SET files_total = ? WHERE id = ?').run(total, scanId);

  for (let i = 0; i < total; i += 1) {
    if (ctx.isCancelled()) {
      db.prepare(`UPDATE scans SET status = 'cancelled', finished_at = ? WHERE id = ?`).run(new Date().toISOString(), scanId);
      throw new Error('Scan cancelled by user.');
    }

    const entry = entries[i];
    if (!isWithinFileSizeCap(entry.sizeBytes, maxFileBytes)) continue;

    let rawBuf: Buffer;
    try {
      rawBuf = readFileSync(entry.fullPath);
    } catch {
      continue;
    }

    const isBinary = isBinaryBuffer(rawBuf);
    const sha256 = createHash('sha256').update(rawBuf).digest('hex');
    const text = isBinary ? '' : rawBuf.toString('utf8');
    const firstLine = isBinary ? '' : text.split(/\r?\n/, 1)[0] ?? '';
    const lang = detectLanguage(entry.relPath, firstLine);
    const kind = classifyFileKind(entry.relPath, lang.id, isBinary, isBinary ? '' : text.slice(0, 400));

    let lines = 0;
    let blankLines = 0;
    let commentLines = 0;

    if (!isBinary) {
      const lowerName = entry.fileName.toLowerCase();
      if (!licenseText && (lowerName === 'license' || lowerName.startsWith('license.'))) {
        licenseText = text.slice(0, 4000);
      }
      if (!readmeText && lowerName.startsWith('readme.')) {
        readmeText = text.slice(0, 2000);
      }

      const commentStats = extractCommentsFromSource(text, lang);
      lines = commentStats.totalLines;
      blankLines = commentStats.blankLines;
      commentLines = commentStats.commentLines;
      fileContents[entry.relPath] = text;
      languagesByPath[entry.relPath] = lang.id;
      fileKindsByPath[entry.relPath] = kind;
      commentDensityByPath[entry.relPath] = commentStats.commentDensityPct;
      for (const c of commentStats.comments) {
        allComments.push({ ...c, filePath: entry.relPath, language: lang.id });
      }

      const secrets = scanFileForSecrets(entry.relPath, text, kind, allowlist);
      for (const s of secrets) allSecrets.push(s);

      const risks = scanFileForRisks(entry.relPath, text, lang.id, kind);
      for (const r of risks) allRisks.push(r);
    }

    fileSummaries.push({
      path: entry.relPath,
      language: lang.id,
      kind,
      size: entry.sizeBytes,
      lines,
      blankLines,
      commentLines,
      sha256,
      mtimeMs: entry.mtimeMs,
    });

    if (i === total - 1 || i % 10 === 0) {
      const pct = total > 0 ? Math.min(92, Math.round(((i + 1) / total) * 85) + 5) : 90;
      ctx.updateProgress({
        stage: 'reading',
        itemsDone: i + 1,
        itemsTotal: total,
        percent: pct,
        message: `Scanned ${i + 1} of ${total}: ${entry.relPath}`,
      });
    }
  }

  ctx.updateProgress({ stage: 'summarizing', itemsDone: total, itemsTotal: total, percent: 94, message: 'Summarizing metrics and persisting results...' });

  const summary = buildScanSummary({
    files: fileSummaries,
    comments: allComments,
    secrets: allSecrets,
    risks: allRisks,
    licenseText,
    readmeText,
  });

  db.exec('BEGIN IMMEDIATE;');
  try {
    const insFile = db.prepare(
      `INSERT INTO scan_files (scan_id, path, language, kind, size, lines, blank_lines, comment_lines, sha256, mtime_ms)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const f of fileSummaries) {
      insFile.run(scanId, f.path, f.language, f.kind, f.size, f.lines, f.blankLines, f.commentLines, f.sha256, f.mtimeMs);
    }

    const insComment = db.prepare(
      `INSERT INTO scan_comments (scan_id, file_path, language, line_start, line_end, kind, tag, priority, text, author_hint)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const c of allComments) {
      insComment.run(scanId, c.filePath, c.language, c.lineStart, c.lineEnd, c.kind, c.tag, c.priority, c.text, c.authorHint);
    }

    const insSecret = db.prepare(
      `INSERT INTO scan_secrets (scan_id, file_path, line, rule_id, rule_name, severity, masked_value, fingerprint, entropy, remediation, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open')`,
    );
    for (const s of allSecrets) {
      insSecret.run(scanId, s.filePath, s.line, s.ruleId, s.ruleName, s.severity, s.maskedValue, s.fingerprint, s.entropy, s.remediation);
    }

    const insRisk = db.prepare(
      `INSERT INTO scan_risks (scan_id, file_path, line, language, rule_id, severity, category, message, fix_hint, snippet)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const r of allRisks) {
      insRisk.run(scanId, r.filePath, r.line, r.language, r.ruleId, r.severity, r.category, r.message, r.fixHint, r.snippet);
    }

    const finishedAt = new Date().toISOString();
    db.prepare(
      `UPDATE scans SET status = 'completed', finished_at = ?, files_total = ?, files_scanned = ?,
         bytes_total = ?, total_lines = ?, comment_lines = ?, languages_json = ?, summary_json = ?
       WHERE id = ?`,
    ).run(
      finishedAt,
      total,
      fileSummaries.length,
      summary.totalBytes,
      summary.totalLines,
      summary.commentLines,
      JSON.stringify(summary.languages),
      JSON.stringify(summary),
      scanId,
    );

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    db.prepare(`UPDATE scans SET status = 'failed', finished_at = ?, error = ? WHERE id = ?`)
      .run(new Date().toISOString(), err instanceof Error ? err.message : String(err), scanId);
    throw err;
  }

  const commentedOutCount = allComments.filter((c) => c.kind === 'commented_code').length;
  const todoCount = allComments.filter((c) => c.tag !== 'none').length;
  const analysisResult = runAnalysisPipeline({
    db,
    scanId,
    targetDir,
    files: fileContents,
    languagesByPath,
    fileKindsByPath,
    commentDensityByPath,
    secrets: allSecrets,
    risks: allRisks,
    commentedOutCount,
    todoCount,
    testToSourceRatio: summary.testToSourceRatio,
    commentDensityPct: summary.commentDensityPct,
    ctx,
  });

  let gitResult: { collected: boolean; commitCount: number; authorCount: number; busFactor: number; momentum: string } | null = null;
  if (hasGitDirectory(targetDir)) {
    ctx.updateProgress({ stage: 'history', itemsDone: total, itemsTotal: total, percent: 96, message: 'Reading history...' });
    try {
      gitResult = await collectGitHistory({
        db,
        scanId,
        repoDir: targetDir,
        allowedRoot: targetDir,
        onProgress: (pct, message) => {
          ctx.updateProgress({ stage: 'history', percent: Math.min(99, Math.round(96 + pct * 0.03)), message });
        },
      });
    } catch {
      // Git history is best-effort; do not fail static analysis if git fails.
      gitResult = null;
    }
  }

  return {
    scanId,
    totalFiles: fileSummaries.length,
    totalLines: summary.totalLines,
    commentCount: allComments.length,
    secretCount: allSecrets.length,
    riskCount: allRisks.length,
    grade: analysisResult.projectGrade,
    score: analysisResult.projectScore,
    cycleCount: analysisResult.cycleCount,
    actionCount: analysisResult.actionCount,
    gitCollected: gitResult?.collected ?? false,
    gitCommits: gitResult?.commitCount ?? 0,
    busFactor: gitResult?.busFactor ?? 0,
  };
}

