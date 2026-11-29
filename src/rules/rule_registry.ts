import type {
  CustomRuleRecord,
  DependencyEdge,
  EnhancedRuleViolation,
  ExtendedRuleSeverity,
  HalsteadMetrics,
  LayerBoundaryRule,
  ModuleNodeMetrics,
  RuleCategory,
  RuleEngineThresholds,
  SymbolDefinition,
} from '../types.ts';

export interface RuleEvaluationContext {
  modules: ModuleNodeMetrics[];
  edges: DependencyEdge[];
  cycles: string[][];
  symbols: SymbolDefinition[];
  halsteadByFile: HalsteadMetrics[];
  boundaryRules: LayerBoundaryRule[];
  files?: Record<string, string>;
}

export interface PluggableRule {
  ruleId: string;
  name: string;
  category: RuleCategory;
  defaultSeverity: ExtendedRuleSeverity;
  description: string;
  remediation: string;
  enabled: boolean;
  evaluate: (ctx: RuleEvaluationContext, thresholds: RuleEngineThresholds) => EnhancedRuleViolation[];
}

export const DEFAULT_RULE_THRESHOLDS: RuleEngineThresholds = {
  maxModuleLocWarn: 350,
  maxModuleLocError: 650,
  maxComplexityWarn: 25,
  maxComplexityError: 50,
  maxFanOutWarn: 10,
  maxFanOutError: 18,
  minMaintainabilityWarn: 45,
  minMaintainabilityError: 20,
  maxParamsWarn: 6,
  requireJsdocOnExports: true,
  flagOrphanModules: true,
};

function makeViolation(
  meta: Pick<PluggableRule, 'ruleId' | 'name' | 'category' | 'remediation'>,
  severity: ExtendedRuleSeverity,
  sourcePath: string,
  message: string,
  extra: Partial<Pick<EnhancedRuleViolation, 'targetPath' | 'lineNumber' | 'symbolName' | 'remediation'>> = {},
): EnhancedRuleViolation {
  return {
    ruleId: meta.ruleId,
    ruleName: meta.name,
    category: meta.category,
    severity,
    sourcePath,
    targetPath: extra.targetPath ?? null,
    lineNumber: extra.lineNumber ?? 1,
    columnNumber: 1,
    symbolName: extra.symbolName ?? null,
    message,
    remediation: extra.remediation ?? meta.remediation,
  };
}

function checkMaxThreshold(
  meta: Pick<PluggableRule, 'ruleId' | 'name' | 'category' | 'remediation'>,
  sourcePath: string,
  label: string,
  value: number,
  warnLimit: number,
  errorLimit: number,
): EnhancedRuleViolation | null {
  if (value > errorLimit) {
    return makeViolation(meta, 'ERROR', sourcePath, `${label} ${value} exceeds error limit ${errorLimit}`);
  }
  if (value > warnLimit) {
    return makeViolation(meta, 'WARN', sourcePath, `${label} ${value} exceeds warning limit ${warnLimit}`);
  }
  return null;
}

/**
 * Pluggable architectural and code-quality rule registry supporting built-in rules,
 * boundary policies, and persisted custom threshold/pattern rules.
 */
export class RuleRegistry {
  private readonly rules: Map<string, PluggableRule>;
  private thresholds: RuleEngineThresholds;

  constructor(thresholds: Partial<RuleEngineThresholds> = {}) {
    this.rules = new Map();
    this.thresholds = { ...DEFAULT_RULE_THRESHOLDS, ...thresholds };
    this.registerBuiltInRules();
  }

  public getThresholds(): RuleEngineThresholds {
    return { ...this.thresholds };
  }

  public updateThresholds(partial: Partial<RuleEngineThresholds>): void {
    this.thresholds = { ...this.thresholds, ...partial };
  }

  public registerRule(rule: PluggableRule): void {
    this.rules.set(rule.ruleId, rule);
  }

  public setRuleEnabled(ruleId: string, enabled: boolean): boolean {
    const existing = this.rules.get(ruleId);
    if (!existing) return false;
    existing.enabled = enabled;
    return true;
  }

  public listRules(): Array<Omit<PluggableRule, 'evaluate'>> {
    return [...this.rules.values()].map(({ evaluate: _fn, ...meta }) => meta);
  }

  /**
   * Registers or updates a declarative custom rule loaded from persistence or API input.
   */
  public applyCustomRuleRecord(record: CustomRuleRecord): void {
    const pattern = typeof record.config.forbiddenPattern === 'string' ? record.config.forbiddenPattern : null;
    const maxLoc = typeof record.config.maxLoc === 'number' ? record.config.maxLoc : null;
    const remediation =
      typeof record.config.remediation === 'string'
        ? record.config.remediation
        : 'Refactor code to satisfy the configured custom policy.';
    const meta = { ruleId: record.ruleId, name: record.name, category: record.category, remediation };

    this.registerRule({
      ...meta,
      defaultSeverity: record.severity,
      description: record.description,
      enabled: record.enabled,
      evaluate: (ctx) => {
        const out: EnhancedRuleViolation[] = [];
        if (pattern && ctx.files) {
          let regex: RegExp | null = null;
          try {
            regex = new RegExp(pattern, 'gm');
          } catch {
            regex = null;
          }
          if (regex) {
            for (const [filePath, source] of Object.entries(ctx.files)) {
              const lines = source.split(/\r?\n/);
              for (let i = 0; i < lines.length; i += 1) {
                regex.lastIndex = 0;
                if (regex.test(lines[i])) {
                  out.push(
                    makeViolation(
                      meta,
                      record.severity,
                      filePath.replace(/\\/g, '/'),
                      `${record.description} (matched custom rule ${record.ruleId})`,
                      { lineNumber: i + 1 },
                    ),
                  );
                }
              }
            }
          }
        }
        if (maxLoc !== null) {
          for (const mod of ctx.modules) {
            if (mod.logicalLoc > maxLoc) {
              out.push(
                makeViolation(
                  meta,
                  record.severity,
                  mod.filePath,
                  `Logical LOC ${mod.logicalLoc} exceeds custom rule limit ${maxLoc}`,
                ),
              );
            }
          }
        }
        return out;
      },
    });
  }

  public evaluateAll(ctx: RuleEvaluationContext): EnhancedRuleViolation[] {
    const violations: EnhancedRuleViolation[] = [];
    for (const rule of this.rules.values()) {
      if (rule.enabled) {
        violations.push(...rule.evaluate(ctx, this.thresholds));
      }
    }

    const rank: Record<ExtendedRuleSeverity, number> = { ERROR: 0, WARN: 1, INFO: 2 };
    return violations.sort((a, b) => {
      if (rank[a.severity] !== rank[b.severity]) return rank[a.severity] - rank[b.severity];
      return (
        a.sourcePath.localeCompare(b.sourcePath) ||
        a.lineNumber - b.lineNumber ||
        a.ruleId.localeCompare(b.ruleId)
      );
    });
  }

  private registerBuiltInRules(): void {
    const builtIns: PluggableRule[] = [
      {
        ruleId: 'GOD_MODULE_LOC',
        name: 'God Module Size Limit',
        category: 'maintainability',
        defaultSeverity: 'WARN',
        description: 'Flags overly large modules whose logical LOC indicates mixed responsibilities.',
        remediation: 'Decompose the module into focused single-responsibility files.',
        enabled: true,
        evaluate: (ctx, t) =>
          ctx.modules
            .map((m) =>
              checkMaxThreshold(
                {
                  ruleId: 'GOD_MODULE_LOC',
                  name: 'God Module Size Limit',
                  category: 'maintainability',
                  remediation: 'Decompose the module into focused single-responsibility files.',
                },
                m.filePath,
                'Logical LOC',
                m.logicalLoc,
                t.maxModuleLocWarn,
                t.maxModuleLocError,
              ),
            )
            .filter((v): v is EnhancedRuleViolation => v !== null),
      },
      {
        ruleId: 'HIGH_CYCLOMATIC_COMPLEXITY',
        name: 'Cyclomatic Complexity Budget',
        category: 'complexity',
        defaultSeverity: 'WARN',
        description: 'Flags modules with dense branching logic that increases defect and review risk.',
        remediation: 'Use early returns, lookup tables, or helper functions to flatten branches.',
        enabled: true,
        evaluate: (ctx, t) =>
          ctx.modules
            .map((m) =>
              checkMaxThreshold(
                {
                  ruleId: 'HIGH_CYCLOMATIC_COMPLEXITY',
                  name: 'Cyclomatic Complexity Budget',
                  category: 'complexity',
                  remediation: 'Use early returns, lookup tables, or helper functions to flatten branches.',
                },
                m.filePath,
                'Cyclomatic complexity',
                m.cyclomaticComplexity,
                t.maxComplexityWarn,
                t.maxComplexityError,
              ),
            )
            .filter((v): v is EnhancedRuleViolation => v !== null),
      },
      {
        ruleId: 'EXCESSIVE_FAN_OUT',
        name: 'Excessive Efferent Coupling (Fan-Out)',
        category: 'architecture',
        defaultSeverity: 'WARN',
        description: 'Flags modules importing too many internal dependencies.',
        remediation: 'Introduce facade interfaces or invert dependencies across domain boundaries.',
        enabled: true,
        evaluate: (ctx, t) =>
          ctx.modules
            .filter((m) => m.layerTag !== 'tests')
            .map((m) =>
              checkMaxThreshold(
                {
                  ruleId: 'EXCESSIVE_FAN_OUT',
                  name: 'Excessive Efferent Coupling (Fan-Out)',
                  category: 'architecture',
                  remediation: 'Introduce facade interfaces or invert dependencies across domain boundaries.',
                },
                m.filePath,
                'Fan-out',
                m.fanOut,
                t.maxFanOutWarn,
                t.maxFanOutError,
              ),
            )
            .filter((v): v is EnhancedRuleViolation => v !== null),
      },
      {
        ruleId: 'LOW_MAINTAINABILITY_INDEX',
        name: 'Low Halstead Maintainability Index',
        category: 'maintainability',
        defaultSeverity: 'WARN',
        description: 'Flags modules whose Halstead volume, LOC, and complexity reduce Maintainability Index.',
        remediation: 'Reduce operator density, shorten long functions, and simplify expressions.',
        enabled: true,
        evaluate: (ctx, t) => {
          const meta = {
            ruleId: 'LOW_MAINTAINABILITY_INDEX',
            name: 'Low Halstead Maintainability Index',
            category: 'maintainability' as const,
            remediation: 'Extract sub-routines to reduce Halstead volume and complexity.',
          };
          const out: EnhancedRuleViolation[] = [];
          for (const h of ctx.halsteadByFile) {
            if (h.maintainabilityIndex < t.minMaintainabilityError) {
              out.push(
                makeViolation(
                  meta,
                  'ERROR',
                  h.filePath,
                  `Maintainability Index ${h.maintainabilityIndex} (grade ${h.grade}) is below ${t.minMaintainabilityError}`,
                ),
              );
            } else if (h.maintainabilityIndex < t.minMaintainabilityWarn) {
              out.push(
                makeViolation(
                  meta,
                  'WARN',
                  h.filePath,
                  `Maintainability Index ${h.maintainabilityIndex} (grade ${h.grade}) is below ${t.minMaintainabilityWarn}`,
                ),
              );
            }
          }
          return out;
        },
      },
      {
        ruleId: 'MISSING_JSDOC_EXPORT',
        name: 'Exported Symbol Missing JSDoc',
        category: 'documentation',
        defaultSeverity: 'INFO',
        description: 'Checks that exported classes, interfaces, and functions include JSDoc documentation.',
        remediation: 'Add a concise /** ... */ JSDoc comment describing the symbol contract.',
        enabled: true,
        evaluate: (ctx, t) => {
          if (!t.requireJsdocOnExports) return [];
          const meta = {
            ruleId: 'MISSING_JSDOC_EXPORT',
            name: 'Exported Symbol Missing JSDoc',
            category: 'documentation' as const,
            remediation: 'Add a concise /** ... */ JSDoc comment describing the symbol contract.',
          };
          return ctx.symbols
            .filter(
              (s) =>
                s.isExported &&
                !s.hasJsdoc &&
                (s.symbolKind === 'class' || s.symbolKind === 'function' || s.symbolKind === 'interface') &&
                !s.filePath.includes('tests/') &&
                !s.filePath.endsWith('.test.ts'),
            )
            .map((s) =>
              makeViolation(
                meta,
                'INFO',
                s.filePath,
                `Exported ${s.symbolKind} '${s.symbolName}' is missing a JSDoc comment`,
                { lineNumber: s.lineNumber, symbolName: s.symbolName },
              ),
            );
        },
      },
      {
        ruleId: 'EXCESSIVE_PARAMETERS',
        name: 'Function Parameter Arity Limit',
        category: 'complexity',
        defaultSeverity: 'WARN',
        description: 'Flags functions or methods taking more parameters than the configured threshold.',
        remediation: 'Group related parameters into a typed options object.',
        enabled: true,
        evaluate: (ctx, t) => {
          const meta = {
            ruleId: 'EXCESSIVE_PARAMETERS',
            name: 'Function Parameter Arity Limit',
            category: 'complexity' as const,
            remediation: 'Consolidate positional parameters into an explicit options interface.',
          };
          return ctx.symbols
            .filter((s) => (s.symbolKind === 'function' || s.symbolKind === 'method') && s.paramCount > t.maxParamsWarn)
            .map((s) => {
              const label = s.parentSymbol ? `${s.parentSymbol}.${s.symbolName}` : s.symbolName;
              return makeViolation(
                meta,
                'WARN',
                s.filePath,
                `'${label}' accepts ${s.paramCount} parameters (limit ${t.maxParamsWarn})`,
                { lineNumber: s.lineNumber, symbolName: label },
              );
            });
        },
      },
      {
        ruleId: 'LAYER_BOUNDARY_POLICY',
        name: 'Architectural Layer Boundary Policy',
        category: 'architecture',
        defaultSeverity: 'ERROR',
        description: 'Enforces forbidden directional dependencies between architectural layers.',
        remediation: 'Invert the dependency via shared types/interfaces or move shared logic down-layer.',
        enabled: true,
        evaluate: (ctx) => {
          if (ctx.boundaryRules.length === 0) return [];
          const layerByFile = new Map(ctx.modules.map((m) => [m.filePath, m.layerTag]));
          const out: EnhancedRuleViolation[] = [];
          for (const edge of ctx.edges) {
            const fromLayer = layerByFile.get(edge.sourcePath) ?? 'domain';
            const toLayer = layerByFile.get(edge.targetPath) ?? 'domain';
            for (const rule of ctx.boundaryRules) {
              if (rule.fromLayer === fromLayer && rule.forbiddenTargetLayer === toLayer) {
                out.push(
                  makeViolation(
                    {
                      ruleId: rule.ruleId,
                      name: 'Architectural Layer Boundary Policy',
                      category: 'architecture',
                      remediation: `Remove import from '${edge.targetPath}' or extract shared contracts to 'types'.`,
                    },
                    rule.severity,
                    edge.sourcePath,
                    `${rule.rationale} (${fromLayer} -> ${toLayer})`,
                    { targetPath: edge.targetPath },
                  ),
                );
              }
            }
          }
          return out;
        },
      },
      {
        ruleId: 'NO_CIRCULAR_DEPENDENCY',
        name: 'No Runtime Circular Dependencies',
        category: 'architecture',
        defaultSeverity: 'ERROR',
        description: 'Detects strongly connected runtime dependency cycles using Tarjan SCC.',
        remediation: 'Break the cycle by extracting shared interfaces or using `import type`.',
        enabled: true,
        evaluate: (ctx) => {
          const meta = {
            ruleId: 'NO_CIRCULAR_DEPENDENCY',
            name: 'No Runtime Circular Dependencies',
            category: 'architecture' as const,
            remediation: 'Break one runtime import edge in the cycle or convert type-only references to `import type`.',
          };
          return ctx.cycles.map((cycle) =>
            makeViolation(
              meta,
              'ERROR',
              cycle[0],
              `Circular dependency detected: ${cycle.join(' -> ')}`,
              { targetPath: cycle[cycle.length - 1] },
            ),
          );
        },
      },
      {
        ruleId: 'ORPHAN_MODULE',
        name: 'Unreferenced Orphan Module',
        category: 'maintainability',
        defaultSeverity: 'INFO',
        description: 'Identifies non-test modules with zero incoming and zero outgoing internal dependencies.',
        remediation: 'Verify whether this module is an intentional CLI/entry point or dead code to archive.',
        enabled: true,
        evaluate: (ctx, t) => {
          if (!t.flagOrphanModules) return [];
          const meta = {
            ruleId: 'ORPHAN_MODULE',
            name: 'Unreferenced Orphan Module',
            category: 'maintainability' as const,
            remediation: 'Connect this module into the dependency graph or remove unused dead code.',
          };
          return ctx.modules
            .filter((m) => m.fanIn === 0 && m.fanOut === 0 && m.layerTag !== 'tests')
            .map((m) =>
              makeViolation(meta, 'INFO', m.filePath, `Module '${m.filePath}' has fanIn=0 and fanOut=0`),
            );
        },
      },
    ];

    for (const rule of builtIns) {
      this.registerRule(rule);
    }
  }
}
