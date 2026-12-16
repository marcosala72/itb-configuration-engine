import { createGroq } from '@ai-sdk/groq';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { cloudBudget, quotaHeaders } from '../../src/providers/cloud-budget.ts';
import { groqSession } from '../../src/providers/groq.ts';
import { ollama } from '../../src/providers/ollama.ts';
import { asRecord, ProviderError } from '../../src/types.ts';

export type ProviderName = 'ollama' | 'groq';

export function providerSetup(kind: ProviderName, model: string, env: NodeJS.ProcessEnv, request: typeof fetch = fetch) {
  const events: Array<{ durationMs: number | null; waitMs: number; status: number | null; sent: boolean;
    inputTokens: number | null; outputTokens: number | null; error?: string }> = [];
  let ready = false;
  const groq = kind === 'groq' ? groqSession(env, (input, init) => guarded(input, init)) : undefined;
  const key = groq ? env.GROQ_API_KEY!.trim() : undefined;
  const limits = groq?.limits ?? {
    sessionRequests: 180, requestsPerMinute: 60, sessionTokens: 350_000, maxResponseTokens: 768, maxRateWaitMs: 0,
  };
  const budget = cloudBudget(limits);
  const local = 'http://localhost:11434';
  const chat = kind === 'groq' ? 'https://api.groq.com/openai/v1/chat/completions' : local + '/v1/chat/completions';
  const native = local + '/api/chat';
  const usageNumber = (value: unknown) => Number.isSafeInteger(value) && (value as number) >= 0 ? value as number : null;
  const reject = (code: string) => new ProviderError(code, 'Trasporto sperimentale: ' + code + '.');

  async function guarded(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const url = input instanceof Request ? input.url : String(input);
    if (kind === 'ollama' && (url === local + '/api/tags' || url === local + '/api/show')) {
      const expected = url.endsWith('/tags') ? 'GET' : 'POST';
      if (init?.method !== expected) throw reject('PROVIDER_ENDPOINT_BLOCKED');
      return request(url, { ...init, redirect: 'error' });
    }
    const isNative = kind === 'ollama' && url === native;
    if (!ready || (url !== chat && !isNative) || init?.method !== 'POST' || typeof init.body !== 'string') {
      throw reject('PROVIDER_ENDPOINT_BLOCKED');
    }
    const parsed = asRecord(JSON.parse(init.body));
    if (!parsed || parsed.model !== model || parsed.stream === true) throw reject('PROVIDER_REQUEST_BLOCKED');
    const signal = init.signal ?? AbortSignal.timeout(60_000);
    const cap = limits.maxResponseTokens;
    // A common transport cap for native V0.5 and SDK calls.
    if (isNative) parsed.options = { ...asRecord(parsed.options), num_predict: cap };
    else if (kind === 'ollama') {
      delete parsed.max_completion_tokens;
      parsed.max_tokens = cap;
    } else {
      delete parsed.max_tokens;
      parsed.max_completion_tokens = cap;
      if (model.startsWith('openai/gpt-oss-')) parsed.include_reasoning = false;
    }
    const body = JSON.stringify(parsed);
    if (key && body.includes(JSON.stringify(key).slice(1, -1))) throw reject('PROVIDER_SECRET_IN_CONTENT');
    const event: typeof events[number] = { durationMs: null, waitMs: 0, status: null, sent: false, inputTokens: null, outputTokens: null };
    events.push(event);
    let started: number | undefined;
    try {
      const reservation = await budget.reserve(model, Buffer.byteLength(body) + 64 + cap, signal, ms => { event.waitMs = ms; });
      signal.throwIfAborted();
      started = performance.now();
      event.sent = true;
      const response = await request(url, { ...init, body, signal, redirect: 'error' });
      event.status = response.status;
      budget.observe(model, kind === 'groq' ? quotaHeaders(response.headers) : null, response.status);
      if (!response.ok) {
        event.error = 'PROVIDER_HTTP_' + response.status;
        if (response.body) void response.body.cancel().catch(() => {});
        return Response.json({ error: { message: event.error } }, { status: response.status });
      }
      const payload = asRecord(await response.clone().json().catch(() => null));
      const usage = asRecord(payload?.usage);
      event.inputTokens = usageNumber(isNative ? payload?.prompt_eval_count : usage?.prompt_tokens);
      event.outputTokens = usageNumber(isNative ? payload?.eval_count : usage?.completion_tokens);
      const sum = event.inputTokens !== null && event.outputTokens !== null ? event.inputTokens + event.outputTokens : null;
      const reported = usageNumber(usage?.total_tokens);
      reservation.reconcile(reported === null ? sum : Math.max(reported, sum ?? 0));
      if (key && payload && JSON.stringify(payload).includes(JSON.stringify(key).slice(1, -1))) {
        if (response.body) void response.body.cancel().catch(() => {});
        throw reject('PROVIDER_SECRET_IN_CONTENT');
      }
      return response;
    } catch (error) {
      event.error = error instanceof ProviderError ? error.code : signal.aborted ? 'PROVIDER_CANCELLED' : 'PROVIDER_NETWORK';
      throw reject(event.error);
    } finally {
      if (started !== undefined) event.durationMs = performance.now() - started;
    }
  }

  const baseline = groq ? groq.forModel(model) : ollama(model, guarded);
  const sdk = groq
    ? createGroq({ baseURL: 'https://api.groq.com/openai/v1', apiKey: key, fetch: guarded })(model)
    : createOpenAICompatible({ name: 'ollama', baseURL: local + '/v1', fetch: guarded }).chatModel(model);
  const providerOptions = groq
    ? { groq: model.startsWith('openai/gpt-oss-') ? { reasoningEffort: 'low' } : { reasoningEffort: 'none', reasoningFormat: 'hidden' } }
    : { ollama: { reasoningEffort: model.startsWith('gpt-oss') ? 'low' : 'none' } };
  return {
    baseline, sdk, providerOptions, events, limits,
    budget: budget.summary,
    async prepare() {
      const preflight = await baseline.prepare();
      if (preflight.error || preflight.capabilities.nativeToolCalling === false) throw reject('PROVIDER_PREFLIGHT');
      ready = true;
    },
  };
}

export type ProviderSetup = ReturnType<typeof providerSetup>;
