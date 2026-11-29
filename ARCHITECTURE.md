# Architecture Overview

## Static Parsing & Complexity Stripping
`src/parser.ts` strips block/line comments and string/template literals prior to counting McCabe branch points so prose inside comments never skews complexity scores.

## Cycle Detection & Historical Snapshots
- `src/graph.ts` builds a directed module graph and runs Tarjan's SCC algorithm over runtime imports (`STATIC` and `DYNAMIC`), excluding `TYPE_ONLY` edges that carry zero runtime initialization cycle risk.
- Each run is persisted to SQLite (`analysis_runs`, `module_nodes`, `dependency_edges`, `detected_cycles`, `rule_violations`) so commits can be diffed for regressions.

