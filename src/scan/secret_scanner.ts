import { createHash } from 'node:crypto';
import type { FileKind } from './file_classifier.ts';
import { SECRET_RULES, type SecretSeverity } from './secret_rules.ts';

export interface SecretFinding {
  filePath: string;
  line: number;
  ruleId: string;
  ruleName: string;
  severity: SecretSeverity;
  maskedValue: string;
  fingerprint: string;
  entropy: number;
  remediation: string;
}

const PLACEHOLDER_RE = /(example|sample|placeholder|your[_-]?|change[_-]?me|replace[_-]?me|dummy|mock|fake|test[_-]?key|xxxx+|\*{3,}|<[^>]+>|\$\{[^}]+\})/i;

export function shannonEntropy(input: string): number {
  if (!input || input.length === 0) return 0;
  const counts = new Map<string, number>();
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    counts.set(ch, (counts.get(ch) ?? 0) + 1);
  }
  let entropy = 0;
  const len = input.length;
  for (const count of counts.values()) {
    const p = count / len;
    entropy -= p * Math.log2(p);
  }
  return Number(entropy.toFixed(2));
}

export function maskSecretValue(raw: string): string {
  const clean = raw.trim();
  if (clean.length <= 6) return '****';
  if (clean.length <= 12) return `${clean.slice(0, 2)}****${clean.slice(-2)}`;
  return `${clean.slice(0, 4)}****${clean.slice(-2)}`;
}

export function fingerprintSecret(ruleId: string, filePath: string, rawValue: string): string {
  return createHash('sha256')
    .update(`${ruleId}|${filePath}|${rawValue}`, 'utf8')
    .digest('hex')
    .slice(0, 32);
}

function downgradeSeverity(sev: SecretSeverity): SecretSeverity {
  if (sev === 'critical') return 'medium';
  if (sev === 'high') return 'low';
  return 'low';
}

function isPlaceholder(val: string): boolean {
  if (PLACEHOLDER_RE.test(val)) return true;
  if (/^(.)\1{5,}$/.test(val)) return true;
  return false;
}

export function scanFileForSecrets(
  filePath: string,
  content: string,
  fileKind: FileKind,
  allowlist: ReadonlySet<string> = new Set(),
): SecretFinding[] {
  if (fileKind === 'binary' || fileKind === 'vendor') return [];

  const isEnvFile = /(^|\/)\.env(\.|$)/i.test(filePath) && !/\.env\.example$/i.test(filePath);
  const isTestOrDocs = fileKind === 'test' || fileKind === 'docs';
  const lines = content.split(/\r?\n/);
  const findings: SecretFinding[] = [];
  const seen = new Set<string>();

  for (let i = 0; i < lines.length; i += 1) {
    const lineText = lines[i];
    if (lineText.length > 2000 || lineText.trim().length < 8) continue;

    for (const rule of SECRET_RULES) {
      if (rule.id === 'env-secret-line' && !isEnvFile) continue;

      const hasKeyword = rule.keywords.some((kw) => lineText.toLowerCase().includes(kw.toLowerCase()));
      if (!hasKeyword) continue;

      rule.regex.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = rule.regex.exec(lineText)) !== null) {
        const candidate = match[1] ?? match[0];
        if (!candidate || isPlaceholder(candidate)) continue;

        const entropy = shannonEntropy(candidate);
        if (rule.entropyThreshold > 0 && entropy < rule.entropyThreshold) continue;

        const fp = fingerprintSecret(rule.id, filePath, candidate);
        if (allowlist.has(fp) || seen.has(fp)) continue;
        seen.add(fp);

        findings.push({
          filePath,
          line: i + 1,
          ruleId: rule.id,
          ruleName: rule.name,
          severity: isTestOrDocs ? downgradeSeverity(rule.severity) : rule.severity,
          maskedValue: maskSecretValue(candidate),
          fingerprint: fp,
          entropy,
          remediation: rule.remediation,
        });
      }
    }
  }

  return findings;
}

