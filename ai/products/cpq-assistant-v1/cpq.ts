import { z } from './sdk.ts';

export const MODEL = 'BS120OB';
export const BASELINE = 'cef83f5';

export class AssistantError extends Error {
  code: string;

  constructor(code: string) {
    super(code);
    this.code = code;
  }
}

const code = z.string().regex(/^[A-Za-z0-9_-]+$/).max(100);
const money = z.number();
export const discountsSchema = z.object({
  boatPct: z.number().min(0).max(100),
  accessoriesPct: z.number().min(0).max(100),
});
const modelSchema = z.object({
  code: z.literal(MODEL),
  name: z.string(),
  catalogVersion: z.string(),
  currency: z.literal('EUR'),
  hero: z.string(),
  basePrice: money,
  defaultEngineCode: code,
});
const groupSchema = z.object({
  code, label: z.string(), min: z.int(), max: z.int().nullable(), image: z.string(),
});
const optionSchema = z.object({
  code, group: code, name: z.string(), price: money, image: z.string(), discountable: z.boolean().optional(),
});
const catalogSchema = z.object({
  model: modelSchema, groups: z.array(groupSchema), options: z.array(optionSchema),
});
const violation = z.object({ ruleId: z.string(), message: z.string() });
const pricing = z.object({
  boatSubtotal: money, engineSubtotal: money, accessoriesSubtotal: money,
  discountTotal: money, netTotal: money, currency: z.literal('EUR'),
});
const evaluationSchema = z.object({
  modelCode: z.literal(MODEL),
  catalogVersion: z.string(),
  valid: z.boolean(),
  selectedOptions: z.array(code),
  options: z.array(optionSchema.extend({
    available: z.boolean(), selected: z.boolean(), disabledReason: z.string().nullable(),
  })),
  violations: z.array(z.union([
    violation.extend({ scopeGroup: code.nullable() }),
    violation.extend({ scopeGroups: z.array(code).nullable() }),
  ])),
  appliedRules: z.array(z.string()),
  pricing,
});

export type Catalog = ReturnType<typeof catalogSchema.parse>;
export type Evaluation = ReturnType<typeof evaluationSchema.parse>;
export type EvaluateRequest = {
  modelCode: typeof MODEL;
  selectedOptions: string[];
  discounts: ReturnType<typeof discountsSchema.parse>;
};

export function createCpqClient(origin: string, request: typeof fetch = fetch, signal?: AbortSignal) {
  const base = new URL(origin);
  if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password ||
      base.pathname !== '/' || base.search || base.hash) {
    throw new AssistantError('CPQ_CONFIGURATION');
  }

  async function json(path: string, init?: RequestInit): Promise<unknown> {
    let response: Response;
    try {
      const timeout = AbortSignal.timeout(5_000);
      response = await request(new URL(path, base.origin), {
        ...init, redirect: 'error', signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
      });
    } catch {
      throw new AssistantError('CPQ_UNREACHABLE');
    }
    if (!response.ok) throw new AssistantError('CPQ_HTTP_ERROR');
    try {
      return await response.json();
    } catch {
      throw new AssistantError('CPQ_INVALID_RESPONSE');
    }
  }

  return {
    async catalog(): Promise<Catalog> {
      const result = catalogSchema.safeParse(await json('/api/v1/models/BS120OB', { method: 'GET' }));
      if (!result.success) throw new AssistantError('CPQ_INVALID_RESPONSE');
      return result.data;
    },
    async evaluate(input: EvaluateRequest): Promise<Evaluation> {
      const { modelCode, selectedOptions, discounts } = input;
      const result = evaluationSchema.safeParse(await json('/api/v1/configurations/evaluate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          modelCode, selectedOptions, discounts: { boatPct: discounts.boatPct, accessoriesPct: discounts.accessoriesPct },
        }),
      }));
      if (!result.success || result.data.valid !== (result.data.violations.length === 0)) {
        throw new AssistantError('CPQ_INVALID_RESPONSE');
      }
      return result.data;
    },
  };
}

export type CpqClient = ReturnType<typeof createCpqClient>;
