# codegraph

Static import/dependency graph analyzer, Tarjan strongly-connected-components (SCC) circular dependency detector, cyclomatic complexity estimator, architectural boundary checker, and SQLite snapshot diffing engine.

## Running Tests

```bash
npm test
```

## Containerized Verification

```bash
docker build -t codegraph-test .
docker run --rm codegraph-test
```

