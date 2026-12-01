import { MultiStageCompilerPipeline } from '../pipeline/compiler_pipeline.ts';
import { collectWorkspaceSourceFiles } from '../scanner.ts';
import type { SnapshotStorage } from '../storage.ts';
import type { LayerBoundaryRule, PipelineExecutionReport } from '../types.ts';

const SAMPLE_BOUNDARY_RULES: LayerBoundaryRule[] = [
  {
    ruleId: 'NO_STORAGE_TO_DOMAIN', fromLayer: 'storage', forbiddenTargetLayer: 'domain',
    severity: 'ERROR', rationale: 'Storage adapters must remain decoupled from domain business logic',
  },
  {
    ruleId: 'NO_DOMAIN_TO_API', fromLayer: 'domain', forbiddenTargetLayer: 'api',
    severity: 'ERROR', rationale: 'Domain services must not depend on HTTP API transport handlers',
  },
];

function buildAcmeCommit1Files(): Record<string, string> {
  return {
    'src/types.ts': '/** Core commerce order entity. */\nexport interface OrderLine { sku: string; qty: number; unitCents: number; }\nexport interface CheckoutSummary { orderId: string; totalCents: number; discounted: boolean; }\n',
    'src/storage.ts': "import type { CheckoutSummary } from './types.ts';\n/** Persists checkout records. */\nexport class OrderRepository {\n  private readonly records: CheckoutSummary[] = [];\n  public save(summary: CheckoutSummary): void { this.records.push(summary); }\n  public listAll(): CheckoutSummary[] { return [...this.records]; }\n}\n",
    'src/pricing.ts': "import type { OrderLine } from './types.ts';\n/** Computes order subtotal. */\nexport function calculateOrderTotal(lines: OrderLine[], vipTier: boolean): number {\n  let sum = 0;\n  for (const line of lines) {\n    if (line.qty > 0 && line.unitCents >= 0) sum += line.qty * line.unitCents;\n  }\n  return vipTier && sum > 5000 ? Math.round(sum * 0.9) : sum;\n}\n",
    'src/checkout.ts': "import { calculateOrderTotal } from './pricing.ts';\nimport { OrderRepository } from './storage.ts';\nimport type { CheckoutSummary, OrderLine } from './types.ts';\n/** Executes checkout. */\nexport function processCheckout(repo: OrderRepository, orderId: string, lines: OrderLine[], vip: boolean): CheckoutSummary {\n  const totalCents = calculateOrderTotal(lines, vip);\n  const summary: CheckoutSummary = { orderId, totalCents, discounted: vip && totalCents > 0 };\n  repo.save(summary);\n  return summary;\n}\n",
    'src/api/orders.ts': "import { processCheckout } from '../checkout.ts';\nimport { OrderRepository } from '../storage.ts';\nimport type { OrderLine } from '../types.ts';\nexport function handleCreateOrder(orderId: string, lines: OrderLine[], vip: boolean) {\n  return processCheckout(new OrderRepository(), orderId, lines, vip);\n}\n",
    'tests/checkout.test.ts': "import { handleCreateOrder } from '../src/api/orders.ts';\nexport function runSmoke() { return handleCreateOrder('ord-1', [{ sku: 'A1', qty: 2, unitCents: 3000 }], true); }\n",
  };
}

function buildAcmeCommit2Files(): Record<string, string> {
  return {
    ...buildAcmeCommit1Files(),
    'src/storage.ts': "import { calculateOrderTotal } from './pricing.ts';\nimport type { CheckoutSummary } from './types.ts';\nexport class OrderRepository {\n  private readonly records: CheckoutSummary[] = [];\n  public save(summary: CheckoutSummary): void { if (summary.totalCents < 0) throw new Error('Negative'); this.records.push(summary); }\n  public previewDefault(): number { return calculateOrderTotal([{ sku: 'DEF', qty: 1, unitCents: 1000 }], false); }\n}\n",
    'src/pricing.ts': "import { OrderRepository } from './storage.ts';\nimport type { OrderLine } from './types.ts';\nexport function calculateOrderTotal(lines: OrderLine[], vipTier: boolean): number {\n  let sum = 0;\n  for (const line of lines) {\n    if (line.qty <= 0) continue;\n    if (line.unitCents < 0) continue;\n    if (line.sku.length === 0) continue;\n    sum += line.qty * line.unitCents;\n  }\n  if (vipTier && sum > 5000) return Math.round(sum * 0.9);\n  if (sum === 0) { const fallback = new OrderRepository(); void fallback; }\n  return sum;\n}\n",
    'src/api/orders.ts': "import { processCheckout } from '../checkout.ts';\nimport { OrderRepository } from '../storage.ts';\nimport type { OrderLine } from '../types.ts';\nexport function validateOrderLines(lines: OrderLine[]): number {\n  let sum = 0;\n  for (const line of lines) {\n    if (line.qty <= 0) continue;\n    if (line.unitCents < 0) continue;\n    if (line.sku.length === 0) continue;\n    sum += line.qty * line.unitCents;\n  }\n  return sum;\n}\nexport function handleCreateOrder(orderId: string, lines: OrderLine[], vip: boolean) {\n  if (validateOrderLines(lines) === 0) throw new Error('Empty');\n  return processCheckout(new OrderRepository(), orderId, lines, vip);\n}\n",
  };
}

function buildAcmeCommit3Files(): Record<string, string> {
  return {
    ...buildAcmeCommit1Files(),
    'src/promo_rules.ts': "import type { OrderLine } from './types.ts';\n/** Evaluates promo eligibility. */\nexport function isPromoEligible(lines: OrderLine[], vipTier: boolean): boolean { return vipTier && lines.some((l) => l.qty >= 2); }\n",
    'src/pricing.ts': "import { isPromoEligible } from './promo_rules.ts';\nimport type { OrderLine } from './types.ts';\n/** Computes order subtotal cleanly. */\nexport function calculateOrderTotal(lines: OrderLine[], vipTier: boolean): number {\n  const valid = lines.filter((l) => l.qty > 0 && l.unitCents >= 0 && l.sku.length > 0);\n  const sum = valid.reduce((acc, l) => acc + l.qty * l.unitCents, 0);\n  return isPromoEligible(valid, vipTier) && sum > 5000 ? Math.round(sum * 0.9) : sum;\n}\n",
  };
}

export interface SeedResult { seeded: boolean; reports: PipelineExecutionReport[]; }

/** Seeds Observatory SQLite DB with real self-analysis + 3-commit sample progression when empty. */
export function seedObservatoryDatabase(storage: SnapshotStorage, repoRoot: string): SeedResult {
  if (storage.listAllRuns(1).length > 0) return { seeded: false, reports: [] };

  if (storage.hasTable('custom_rules') && storage.listCustomRules().length === 0) {
    storage.upsertCustomRule({
      ruleId: 'NO_CONSOLE_LOG_IN_DOMAIN',
      name: 'No Console Debug Logs in Domain',
      category: 'security',
      severity: 'INFO',
      enabled: false,
      config: { forbiddenPattern: 'console\\.log\\(', remediation: 'Use structured logger in domain code.' },
      description: 'Flags leftover console.log statements in non-CLI modules.',
    });
  }

  const pipeline = new MultiStageCompilerPipeline(storage);
  const reports: PipelineExecutionReport[] = [
    pipeline.execute({
      projectName: 'codegraph-self', commitSha: 'HEAD', branchName: 'main',
      files: collectWorkspaceSourceFiles(repoRoot), createdAtIso: new Date().toISOString(),
    }),
    pipeline.execute({
      projectName: 'acme-commerce', commitSha: 'a10c901', branchName: 'main',
      files: buildAcmeCommit1Files(), boundaryRules: SAMPLE_BOUNDARY_RULES, createdAtIso: '2026-11-26T09:15:00.000Z',
    }),
    pipeline.execute({
      projectName: 'acme-commerce', commitSha: 'b42f118', branchName: 'feat/promo-cycle',
      files: buildAcmeCommit2Files(), boundaryRules: SAMPLE_BOUNDARY_RULES, createdAtIso: '2026-11-27T14:40:00.000Z',
    }),
    pipeline.execute({
      projectName: 'acme-commerce', commitSha: 'c89e402', branchName: 'fix/decouple-pricing',
      files: buildAcmeCommit3Files(), boundaryRules: SAMPLE_BOUNDARY_RULES, createdAtIso: '2026-11-28T17:20:00.000Z',
    }),
  ];

  return { seeded: true, reports };
}
