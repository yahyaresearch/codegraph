import { createHash } from 'node:crypto';
import type {
  EnhancedRuleViolation,
  ExtendedRuleSeverity,
  RuleViolation,
  SarifLog,
  SarifReportingDescriptor,
  SarifResult,
  SnapshotReport,
} from '../types.ts';

export const SARIF_SCHEMA_URL =
  'https://raw.githubusercontent.com/oasis-tcs/sarif-spec/main/Schemata/sarif-schema-2.1.0.json';

function mapSeverityToSarifLevel(severity: ExtendedRuleSeverity): 'error' | 'warning' | 'note' {
  if (severity === 'ERROR') return 'error';
  if (severity === 'WARN') return 'warning';
  return 'note';
}

function buildPartialFingerprint(v: EnhancedRuleViolation): string {
  const raw = `${v.ruleId}|${v.sourcePath}|${v.targetPath ?? ''}|${v.lineNumber}|${v.symbolName ?? ''}`;
  return createHash('sha256').update(raw).digest('hex').slice(0, 24);
}

/**
 * Converts basic `RuleViolation[]` records (from `CodeGraphAnalyzer`) into enriched violations
 * so callers with either basic or enhanced violations can emit valid SARIF v2.1.0 reports.
 */
export function normalizeToEnhancedViolations(
  violations: Array<RuleViolation | EnhancedRuleViolation>,
): EnhancedRuleViolation[] {
  return violations.map((v) => {
    if ('ruleName' in v && 'lineNumber' in v) {
      return v;
    }
    return {
      ruleId: v.ruleId,
      ruleName: v.ruleId,
      category: v.ruleId === 'COMPLEXITY_THRESHOLD' ? 'complexity' : 'architecture',
      severity: v.severity,
      sourcePath: v.sourcePath,
      targetPath: v.targetPath,
      lineNumber: 1,
      columnNumber: 1,
      symbolName: null,
      message: v.message,
      remediation: 'Inspect the referenced dependency or complexity hotspot and refactor.',
    };
  });
}

export interface SarifBuildOptions {
  toolVersion?: string;
  includeInfo?: boolean;
  averageMaintainabilityIndex?: number;
}

/**
 * Exports CodeGraph findings as a standard SARIF v2.1.0 JSON log compatible with
 * GitHub Code Scanning and IDE SARIF viewers.
 */
export function buildSarifReport(
  snapshot: SnapshotReport,
  violations: Array<RuleViolation | EnhancedRuleViolation>,
  options: SarifBuildOptions = {},
): SarifLog {
  const includeInfo = options.includeInfo ?? true;
  const toolVersion = options.toolVersion ?? '0.2.0';
  const normalized = normalizeToEnhancedViolations(violations).filter(
    (v) => includeInfo || v.severity !== 'INFO',
  );

  const ruleDescriptorMap = new Map<string, SarifReportingDescriptor>();
  const ruleIndexMap = new Map<string, number>();

  for (const v of normalized) {
    if (!ruleDescriptorMap.has(v.ruleId)) {
      const idx = ruleDescriptorMap.size;
      ruleIndexMap.set(v.ruleId, idx);
      ruleDescriptorMap.set(v.ruleId, {
        id: v.ruleId,
        name: v.ruleName,
        shortDescription: { text: v.ruleName },
        fullDescription: { text: v.message },
        help: {
          text: v.remediation,
          markdown: `**${v.ruleName}** (\`${v.ruleId}\`)\n\n${v.remediation}`,
        },
        defaultConfiguration: {
          level: mapSeverityToSarifLevel(v.severity),
        },
        properties: {
          category: v.category,
          tags: ['codegraph', v.category, 'static-analysis'],
        },
      });
    }
  }

  const results: SarifResult[] = normalized.map((v) => {
    const result: SarifResult = {
      ruleId: v.ruleId,
      ruleIndex: ruleIndexMap.get(v.ruleId) ?? 0,
      level: mapSeverityToSarifLevel(v.severity),
      message: { text: v.message },
      locations: [
        {
          physicalLocation: {
            artifactLocation: {
              uri: v.sourcePath.replace(/\\/g, '/'),
              uriBaseId: '%SRCROOT%',
            },
            region: {
              startLine: Math.max(1, v.lineNumber),
              startColumn: Math.max(1, v.columnNumber),
            },
          },
        },
      ],
      partialFingerprints: {
        primaryLocationLineHash: buildPartialFingerprint(v),
      },
    };

    if (v.targetPath) {
      result.relatedLocations = [
        {
          id: 1,
          physicalLocation: {
            artifactLocation: {
              uri: v.targetPath.replace(/\\/g, '/'),
              uriBaseId: '%SRCROOT%',
            },
            region: {
              startLine: 1,
              startColumn: 1,
            },
          },
          message: { text: `Target module referenced by ${v.ruleId}` },
        },
      ];
    }

    return result;
  });

  return {
    $schema: SARIF_SCHEMA_URL,
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: 'CodeGraph',
            semanticVersion: toolVersion,
            informationUri: 'https://github.com/codegraph/codegraph',
            rules: [...ruleDescriptorMap.values()],
          },
        },
        invocations: [
          {
            executionSuccessful: true,
            endTimeUtc: snapshot.run.createdAt,
          },
        ],
        results,
        properties: {
          runId: snapshot.run.id,
          projectName: snapshot.run.projectName,
          commitSha: snapshot.run.commitSha,
          branchName: snapshot.run.branchName,
          totalFiles: snapshot.run.totalFiles,
          totalLogicalLoc: snapshot.run.totalLogicalLoc,
          cycleCount: snapshot.run.cycleCount,
          averageMaintainabilityIndex: options.averageMaintainabilityIndex ?? null,
        },
      },
    ],
  };
}

export interface SarifValidationSummary {
  valid: boolean;
  errors: string[];
  resultCount: number;
  errorCount: number;
  warningCount: number;
  noteCount: number;
}

/**
 * Validates key structural invariants of a SARIF v2.1.0 log and summarizes finding counts.
 */
export function validateSarifLog(sarif: SarifLog): SarifValidationSummary {
  const errors: string[] = [];
  if (sarif.version !== '2.1.0') {
    errors.push(`Expected SARIF version '2.1.0', got '${String(sarif.version)}'`);
  }
  if (!Array.isArray(sarif.runs) || sarif.runs.length === 0) {
    errors.push('SARIF document must contain at least one run');
    return { valid: false, errors, resultCount: 0, errorCount: 0, warningCount: 0, noteCount: 0 };
  }

  const run = sarif.runs[0];
  if (!run.tool?.driver?.name) {
    errors.push('SARIF run.tool.driver.name is required');
  }
  if (!Array.isArray(run.tool?.driver?.rules)) {
    errors.push('SARIF run.tool.driver.rules must be an array');
  }
  if (!Array.isArray(run.results)) {
    errors.push('SARIF run.results must be an array');
  }

  let errorCount = 0;
  let warningCount = 0;
  let noteCount = 0;
  const knownRules = new Set((run.tool?.driver?.rules ?? []).map((r) => r.id));

  for (let i = 0; i < (run.results ?? []).length; i += 1) {
    const res = run.results[i];
    if (!knownRules.has(res.ruleId)) {
      errors.push(`Result[${i}] references unknown ruleId '${res.ruleId}'`);
    }
    if (!res.locations || res.locations.length === 0 || !res.locations[0].physicalLocation?.artifactLocation?.uri) {
      errors.push(`Result[${i}] is missing physicalLocation.artifactLocation.uri`);
    }
    if (res.level === 'error') errorCount += 1;
    else if (res.level === 'warning') warningCount += 1;
    else noteCount += 1;
  }

  return {
    valid: errors.length === 0,
    errors,
    resultCount: (run.results ?? []).length,
    errorCount,
    warningCount,
    noteCount,
  };
}
