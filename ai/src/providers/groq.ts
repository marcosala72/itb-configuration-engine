import { ProviderError } from '../types.ts';
import { cloudBudget } from './cloud-budget.ts';
import { openAICompatible } from './openai-compatible.ts';

export const defaultGroqModel = 'openai/gpt-oss-20b';

const profiles = {
  'openai/gpt-oss-20b': { reasoning: { effort: 'low', include: false }, jsonSchema: true, setParallelToolCalls: false },
  'openai/gpt-oss-120b': { reasoning: { effort: 'low', include: false }, jsonSchema: true, setParallelToolCalls: false },
  'qwen/qwen3.8-27b': { reasoning: { effort: 'none', format: 'hidden' }, jsonSchema: true, setParallelToolCalls: true },
} as const;

const settings = {
  requestsPerMinute: { name: 'GROQ_REQUESTS_PER_MINUTE', least: 1, most: 60_000, default: 6 },
  sessionRequests: { name: 'GROQ_SESSION_REQUESTS', least: 1, most: 1_000_000, default: 30 },
  sessionTokens: { name: 'GROQ_SESSION_TOKENS', least: 1, most: 1_000_000_000, default: 120_000 },
  maxResponseTokens: { name: 'GROQ_MAX_RESPONSE_TOKENS', least: 1, most: 131_072, default: 768 },
  maxRateWaitMs: { name: 'GROQ_MAX_RATE_WAIT_MS', least: 0, most: 60_000, default: 0 },
};

function readLimit(env: NodeJS.ProcessEnv, setting: typeof settings[keyof typeof settings]): number {
  const raw = env[setting.name];
  if (raw === undefined) return setting.default;
  const value = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(value) || value < setting.least || value > setting.most) {
    throw new ProviderError('PROVIDER_CONFIGURATION', 'Valore non valido per ' + setting.name + '.');
  }
  return value;
}

export function groqSession(env: NodeJS.ProcessEnv = process.env, request: typeof fetch = fetch) {
  if (env.ITB_AI_ALLOW_CLOUD !== 'true') {
    throw new ProviderError('PROVIDER_CLOUD_DISABLED', 'Groq richiede ITB_AI_ALLOW_CLOUD=true.');
  }
  const apiKey = env.GROQ_API_KEY?.trim();
  if (!apiKey || !/^[\x21-\x7e]+$/.test(apiKey)) {
    throw new ProviderError('PROVIDER_CONFIGURATION', 'GROQ_API_KEY mancante o non valida.');
  }
  const budget = cloudBudget({
    requestsPerMinute: readLimit(env, settings.requestsPerMinute),
    sessionRequests: readLimit(env, settings.sessionRequests),
    sessionTokens: readLimit(env, settings.sessionTokens),
    maxResponseTokens: readLimit(env, settings.maxResponseTokens),
    maxRateWaitMs: readLimit(env, settings.maxRateWaitMs),
  });
  const defaultModel = env.GROQ_MODEL?.trim() || defaultGroqModel;
  return {
    defaultModel,
    forModel(model: string) {
      if (!Object.hasOwn(profiles, model)) {
        throw new ProviderError('PROVIDER_CONFIGURATION',
          'Modello Groq senza profilo V0.3. Usare openai/gpt-oss-20b, openai/gpt-oss-120b o qwen/qwen3.8-27b.');
      }
      const selected = profiles[model as keyof typeof profiles];
      const profile = {
        provider: 'groq',
        baseUrl: 'https://api.groq.com/openai/v1',
        model,
        capabilities: { nativeToolCalling: true, thinking: true, structuredOutput: true, parallelToolCalling: false },
        ...selected,
      };
      const provider = openAICompatible(profile, apiKey, budget, request);
      return {
        ...provider,
        async prepare() {
          return {
            name: model,
            family: null,
            parameterSize: null,
            quantization: null,
            declaredContextTokens: null,
            capabilities: { ...profile.capabilities },
            reasoning: { ...profile.reasoning },
            jsonSchema: profile.jsonSchema,
            warning: undefined,
            error: undefined,
          };
        },
        async snapshot() { return null; },
      };
    },
    limits: { ...budget.limits },
    usage: budget.summary,
  };
}
