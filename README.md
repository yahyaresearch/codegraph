# CodeGraph Observatory

Zero-dependency Node.js 24 native TypeScript **multi-stage static compiler pipeline, architectural rule engine, SARIF v2.1.0 reporter, CLI, and interactive Local Observatory Web Viewer**.

## Architecture

CodeGraph executes a deterministic 6-stage pipeline with zero external runtime dependencies (`node_modules` free):

1. **Lexical & Structural Parsing** (`src/parser.ts`, `src/scanner.ts`): Extracts static ESM, `import type`, re-export, and dynamic `import()`/`require()` dependencies while stripping strings/comments for accurate McCabe cyclomatic complexity and logical LOC.
2. **Symbol & Call Extraction** (`src/pipeline/symbol_extractor.ts`): Extracts exported classes, interfaces, type aliases, functions, arrow exports, class/interface methods, parameter arity, JSDoc coverage, and cross-file call-site references.
3. **Graph, Tarjan SCC & Kahn Build Order** (`src/graph.ts`, `src/query/impact_analyzer.ts`): Detects runtime strongly connected cycles (ignoring `TYPE_ONLY` edges), computes Kahn topological build waves, and calculates Reverse-BFS transitive blast radius.
4. **Halstead, Maintainability Index & Duplicates** (`src/pipeline/halstead_metrics.ts`, `src/query/duplicate_detector.ts`): Computes Halstead volume/difficulty/effort, normalized Maintainability Index (`[0..100]`, grades `A`–`F`), and rolling token-shingle duplicate blocks.
5. **Pluggable Rule Engine & SARIF v2.1.0** (`src/rules/rule_registry.ts`, `src/rules/sarif_exporter.ts`): Evaluates God-module LOC, complexity budgets, excessive fan-out, Maintainability Index, JSDoc exports, parameter arity, layer boundaries, and custom persisted rules; exports GitHub Code Scanning compatible SARIF v2.1.0.
6. **SQLite & Supabase Persistence** (`src/storage.ts`, `migrations/`, `supabase/migrations/`): Persists runs, modules, edges, cycles, violations, symbols, call references, Halstead metrics, SARIF exports, and custom rules.

## CLI Usage

```bash
# Run full test suite
npm test

# Scan current repository
node src/cli/cli.ts scan . --json

# Compute blast radius for a changed file
node src/cli/cli.ts impact . src/types.ts --include-type-only

# Generate SARIF v2.1.0 report
node src/cli/cli.ts sarif . --out codegraph.sarif.json

# Diff two persisted snapshot runs
node src/cli/cli.ts diff <baseRunId> <headRunId> --db .codegraph.db

# Launch Local Observatory Web UI + REST API
node src/cli/cli.ts serve --port 4173
```

## Observatory REST API

- `GET /api/health` — Service health and snapshot count
- `GET /api/runs` — List persisted analysis snapshots (`?project=...`)
- `GET /api/runs/:id` — Full snapshot payload (modules, edges, cycles, violations, symbols, Halstead, build waves)
- `GET /api/runs/:id/sarif` — SARIF v2.1.0 report (`application/sarif+json`)
- `POST /api/scan/inline` — Analyze virtual file maps or live workspace
- `POST /api/impact` — Reverse-BFS blast radius + topological build order
- `GET /api/diff?base=<runA>&head=<runB>` — Snapshot regression diff
- `GET /api/rules` & `POST /api/rules` — Inspect and upsert custom rule policies

## Electron Desktop Wrapper

`electron/main.cjs` and `electron/preload.cjs` launch the local Observatory HTTP server and open it inside a sandboxed `BrowserWindow` (`contextIsolation: true`, `nodeIntegration: false`).

## Containerized Verification

```bash
docker build -t codegraph-test .
docker run --rm codegraph-test
```
