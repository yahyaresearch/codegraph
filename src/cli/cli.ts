import { mkdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { CodeGraphAnalyzer } from '../graph.ts';
import { formatMarkdownHealthReport } from '../metrics.ts';
import { MultiStageCompilerPipeline } from '../pipeline/compiler_pipeline.ts';
import { computeBlastRadius } from '../query/impact_analyzer.ts';
import { validateSarifLog } from '../rules/sarif_exporter.ts';
import { collectWorkspaceSourceFiles } from '../scanner.ts';
import { SnapshotStorage } from '../storage.ts';
import type { RuleEngineThresholds } from '../types.ts';
import { createObservatoryServer } from '../web/viewer_server.ts';

export interface CliIo { stdout: (text: string) => void; stderr: (text: string) => void; }
export interface ParsedCliArgs { command: string; positionals: string[]; flags: Record<string, string | boolean>; }

const DEFAULT_IO: CliIo = {
  stdout: (text: string) => process.stdout.write(`${text}\n`),
  stderr: (text: string) => process.stderr.write(`${text}\n`),
};

export function parseCliArgv(argv: string[]): ParsedCliArgs {
  const positionals: string[] = [];
  const flags: Record<string, string | boolean> = {};

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--') { positionals.push(...argv.slice(i + 1)); break; }
    if (token.startsWith('--')) {
      const eqIdx = token.indexOf('=');
      if (eqIdx !== -1) {
        flags[token.slice(2, eqIdx)] = token.slice(eqIdx + 1);
      } else {
        const key = token.slice(2);
        const next = argv[i + 1];
        if (next && !next.startsWith('-')) { flags[key] = next; i += 1; }
        else flags[key] = true;
      }
      continue;
    }
    if (token === '-h') { flags.help = true; continue; }
    positionals.push(token);
  }

  return { command: positionals[0] ?? 'help', positionals: positionals.slice(1), flags };
}

export function formatCliHelp(): string {
  return [
    'CodeGraph CLI — Multi-Stage Static Analyzer, SARIF Exporter & Observatory',
    '',
    'Usage: node src/cli/cli.ts <command> [options]',
    'Commands:',
    '  scan <dir>               Analyze workspace and persist snapshot',
    '  impact <dir> <file...>   Compute reverse-BFS blast radius',
    '  diff <runA> <runB>       Compare two persisted snapshots in SQLite',
    '  sarif <dir>              Generate SARIF v2.1.0 report for <dir>',
    '  serve                    Launch local Observatory web dashboard & API',
    '  help                     Show usage help',
    'Options: --db <path> --project <name> --commit <sha> --branch <name> --out <file> --port <port> --include-type-only --json',
  ].join('\n');
}

function openInitializedStorage(dbPath: string): SnapshotStorage {
  if (dbPath !== ':memory:') mkdirSync(dirname(resolve(dbPath)), { recursive: true });
  const storage = new SnapshotStorage(dbPath);
  storage.runMigrationsDir(resolve(import.meta.dirname, '..', '..', 'migrations'));
  return storage;
}

const strFlag = (flags: Record<string, string | boolean>, k: string, fb?: string) =>
  typeof flags[k] === 'string' ? (flags[k] as string) : fb;
const numFlag = (flags: Record<string, string | boolean>, k: string) =>
  typeof flags[k] === 'string' && Number.isFinite(Number(flags[k])) ? Number(flags[k]) : undefined;

/** Executes a CodeGraph CLI command and returns a POSIX exit code (`0` on success). */
export async function runCli(argv: string[], io: CliIo = DEFAULT_IO): Promise<number> {
  const parsed = parseCliArgv(argv);
  if (parsed.flags.help || parsed.command === 'help') { io.stdout(formatCliHelp()); return 0; }
  const jsonOutput = parsed.flags.json === true;

  try {
    if (parsed.command === 'scan') {
      const targetDir = resolve(parsed.positionals[0] ?? '.');
      const dbPath = strFlag(parsed.flags, 'db', ':memory:')!;
      const thresholds: Partial<RuleEngineThresholds> = {};
      const maxLoc = numFlag(parsed.flags, 'max-loc');
      const maxComp = numFlag(parsed.flags, 'max-complexity');
      if (maxLoc !== undefined) thresholds.maxModuleLocWarn = maxLoc;
      if (maxComp !== undefined) thresholds.maxComplexityWarn = maxComp;

      const storage = openInitializedStorage(dbPath);
      try {
        const result = new MultiStageCompilerPipeline(storage).execute({
          projectName: strFlag(parsed.flags, 'project', basename(targetDir))!,
          commitSha: strFlag(parsed.flags, 'commit', 'HEAD')!,
          branchName: strFlag(parsed.flags, 'branch', 'main')!,
          files: collectWorkspaceSourceFiles(targetDir),
          thresholds,
          persist: true,
        });

        if (jsonOutput) {
          io.stdout(JSON.stringify({
            run: result.snapshot.run,
            averageMaintainabilityIndex: result.averageMaintainabilityIndex,
            cycles: result.snapshot.cycles,
            violations: result.enhancedViolations,
            symbolCount: result.symbols.length,
            duplicationPct: result.duplicates.duplicationPct,
            buildWaves: result.buildOrder.buildWaves.length,
            stages: result.stages,
          }, null, 2));
        } else {
          io.stdout(formatMarkdownHealthReport(result.snapshot));
          io.stdout(`\nRun ID: ${result.snapshot.run.id} | Symbols: ${result.symbols.length} | Avg MI: ${result.averageMaintainabilityIndex}`);
        }
        return 0;
      } finally {
        storage.close();
      }
    }

    if (parsed.command === 'impact') {
      const targetDir = resolve(parsed.positionals[0] ?? '.');
      const changedFiles = parsed.positionals.slice(1);
      if (changedFiles.length === 0) { io.stderr('Error: `impact` requires `<dir> <file...>`'); return 1; }

      const includeTypeOnly = parsed.flags['include-type-only'] === true;
      const exec = new MultiStageCompilerPipeline(null).execute({
        projectName: basename(targetDir), commitSha: 'HEAD', branchName: 'main',
        files: collectWorkspaceSourceFiles(targetDir), persist: false,
      });
      const impact = computeBlastRadius({ modules: exec.snapshot.modules, edges: exec.snapshot.edges, changedFiles, includeTypeOnly });

      if (jsonOutput) {
        io.stdout(JSON.stringify(impact, null, 2));
      } else {
        io.stdout(`Impact: ${impact.seedFiles.join(', ')} -> Direct=${impact.directImpacted.length}, Transitive=${impact.transitiveImpacted.length}, Tests=${impact.impactedTests.length}`);
        for (const n of [...impact.directImpacted, ...impact.transitiveImpacted]) {
          io.stdout(`  [depth=${n.depth}][${n.viaEdgeKind}] ${n.filePath} (${n.shortestPath.join(' -> ')})`);
        }
      }
      return 0;
    }

    if (parsed.command === 'diff') {
      const [runA, runB] = parsed.positionals;
      if (!runA || !runB) { io.stderr('Error: `diff` requires `<runA> <runB>`'); return 1; }
      const storage = openInitializedStorage(strFlag(parsed.flags, 'db', '.codegraph.db')!);
      try {
        const diff = new CodeGraphAnalyzer(storage).diffSnapshots(runA, runB);
        io.stdout(jsonOutput ? JSON.stringify(diff, null, 2) : `Diff ${diff.baseRunId} -> ${diff.headRunId} | LOC=${diff.locDelta} | CC=${diff.complexityDelta} | +Cycles=${diff.newCycles.length}`);
        return 0;
      } finally {
        storage.close();
      }
    }

    if (parsed.command === 'sarif') {
      const targetDir = resolve(parsed.positionals[0] ?? '.');
      const outPath = strFlag(parsed.flags, 'out');
      const result = new MultiStageCompilerPipeline(null).execute({
        projectName: strFlag(parsed.flags, 'project', basename(targetDir))!,
        commitSha: strFlag(parsed.flags, 'commit', 'HEAD')!,
        branchName: strFlag(parsed.flags, 'branch', 'main')!,
        files: collectWorkspaceSourceFiles(targetDir),
        persist: false,
        includeInfoInSarif: parsed.flags['no-info'] !== true,
      });

      const validation = validateSarifLog(result.sarif);
      const jsonText = JSON.stringify(result.sarif, null, 2);
      if (outPath) {
        const absOut = resolve(outPath);
        mkdirSync(dirname(absOut), { recursive: true });
        writeFileSync(absOut, jsonText, 'utf8');
        io.stdout(`SARIF v2.1.0 written to ${absOut} (${validation.resultCount} results)`);
      } else {
        io.stdout(jsonText);
      }
      return validation.valid ? 0 : 1;
    }

    if (parsed.command === 'serve') {
      const server = createObservatoryServer({
        port: numFlag(parsed.flags, 'port') ?? 4173,
        host: strFlag(parsed.flags, 'host', '127.0.0.1')!,
        dbPath: strFlag(parsed.flags, 'db', ':memory:')!,
        seedIfEmpty: parsed.flags['no-seed'] !== true,
      });
      const info = await server.start();
      io.stdout(`CodeGraph Observatory listening on ${info.url}`);
      return 0;
    }

    io.stderr(`Unknown command '${parsed.command}'. Run with --help for usage.`);
    return 1;
  } catch (err) {
    io.stderr(`Error: ${err instanceof Error ? err.message : String(err)}`);
    return 1;
  }
}

const isMainModule =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isMainModule) {
  runCli(process.argv.slice(2)).then((code) => { if (code !== 0) process.exitCode = code; });
}
