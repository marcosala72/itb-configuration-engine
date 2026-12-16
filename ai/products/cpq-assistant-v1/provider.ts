import type { LanguageModel } from 'ai';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { catalogIndexMarker } from './catalog-context.ts';
import { cloudBudget, quotaHeaders } from '../../src/providers/cloud-budget.ts';
import { groqSession } from '../../src/providers/groq.ts';
import { ProviderError } from '../../src/types.ts';
import { AssistantError } from './cpq.ts';
import { elapsedMs } from './diagnostics.ts';
import type { DiagnosticSink } from './diagnostics.ts';
import { createOllamaProvider } from './ollama-provider.ts';
import { loadSdkModule } from './sdk.ts';

export type AssistantProvider = {
  model: LanguageModel;
  maxOutputTokens: number;
  inferenceTimeoutMs?: number;
};

const BASE_URL = 'https://api.groq.com/openai/v1';
const DEFAULT_MODEL = 'openai/gpt-oss-120b';
const measuredMargin = 256;

export function providerFromEnv(
  env: NodeJS.ProcessEnv,
  request: typeof fetch = fetch,
  diagnostics?: DiagnosticSink,
  clock?: Parameters<typeof cloudBudget>[1],
): AssistantProvider | undefined {
  const name = env.ITB_CPQ_AI_PROVIDER ?? 'off';
  if (name === 'off') return undefined;
  if (name === 'ollama') return createOllamaProvider(env, request, diagnostics);
  if (name !== 'groq') throw new AssistantError('PROVIDER_CONFIGURATION');

  // Reuse the Lab's opt-in, key validation, bounds and model profiles.
  const session = groqSession(env);
  const model = env.GROQ_MODEL?.trim() || DEFAULT_MODEL;
  session.forModel(model);
  const { limits } = session;
  const budget = cloudBudget(limits, clock);
  const now = clock?.now ?? (() => performance.now());
  let observedAt = 0;
  let measured: { fingerprint: string; inputTokens: number } | undefined;
  let inFlight = false;
  const key = env.GROQ_API_KEY!.trim();
  const encodedKey = JSON.stringify(key).slice(1, -1);

  const guarded: typeof fetch = async (input, init) => {
    const start = performance.now();
    let phase = 'request_validation';
    let code: string | null = null;
    let sentAt: number | null = null;
    let httpMs: number | null = null;
    let httpStatus: number | null = null;
    let responseQuota: ReturnType<typeof quotaHeaders> = null;
    let estimatedTokens: number | null = null;
    let byteEstimate: number | null = null;
    let estimation: 'bytes' | 'measured' = 'bytes';
    let applicationCode: string | null = null;
    let holdsSlot = false;
    let waitMs = 0;
    let usage: { inputTokens: number | null; outputTokens: number | null; totalTokens: number | null } | null = null;
    try {
      const url = input instanceof Request ? input.url : String(input);
      if (url !== BASE_URL + '/chat/completions' || init?.method !== 'POST' || typeof init.body !== 'string') {
        throw new ProviderError('PROVIDER_ENDPOINT_BLOCKED', 'Endpoint Groq non consentito.');
      }
      const payload = JSON.parse(init.body);
      if (payload.model !== model || payload.stream === true) {
        throw new ProviderError('PROVIDER_REQUEST_BLOCKED', 'Richiesta Groq non consentita.');
      }
      delete payload.max_tokens;
      payload.max_completion_tokens = limits.maxResponseTokens;
      if (model.startsWith('openai/gpt-oss-')) {
        payload.include_reasoning = false;
        payload.reasoning_effort = 'low';
      }
      const body = JSON.stringify(payload);
      if (body.includes(encodedKey)) throw new ProviderError('PROVIDER_SECRET_IN_CONTENT', 'Chiave nel contenuto.');
      const timeout = AbortSignal.timeout(15_000);
      const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
      phase = 'quota';
      if (inFlight) throw new ProviderError('PROVIDER_LOCAL_BUSY', 'Una richiesta Groq è già in corso.');
      inFlight = holdsSlot = true;
      byteEstimate = Buffer.byteLength(body) + 64 + limits.maxResponseTokens;
      estimatedTokens = byteEstimate;
      // Hash the stable wire payload, including tools, system instructions and the catalog.
      // Charge all current variable text by bytes on top of a measured whole-input count.
      const lastMessage = Array.isArray(payload.messages) ? payload.messages.at(-1) : undefined;
      const marker = lastMessage?.role === 'user' && typeof lastMessage.content === 'string'
        ? lastMessage.content.lastIndexOf(catalogIndexMarker) : -1;
      const fingerprint = marker > 0 ? createHash('sha256').update(JSON.stringify({
        ...payload, messages: [...payload.messages.slice(0, -1), { ...lastMessage, content: lastMessage.content.slice(marker) }],
      })).digest('hex') : undefined;
      if (fingerprint && measured?.fingerprint === fingerprint) {
        const adjusted = measured.inputTokens + Buffer.byteLength(lastMessage.content.slice(0, marker)) +
          measuredMargin + limits.maxResponseTokens;
        if (adjusted < byteEstimate) {
          estimatedTokens = adjusted;
          estimation = 'measured';
        }
      }
      const reserve = await budget.reserve(model, estimatedTokens, signal, ms => { waitMs = Math.round(ms); });
      signal.throwIfAborted();
      phase = 'http';
      sentAt = performance.now();
      const response = await request(url, { ...init, body, signal, redirect: 'error' });
      httpMs = elapsedMs(sentAt);
      httpStatus = response.status;
      responseQuota = quotaHeaders(response.headers);
      budget.observe(model, responseQuota, response.status);
      if (responseQuota) observedAt = now();
      if (!response.ok) {
        code = 'PROVIDER_HTTP_' + response.status;
        if (response.body) void response.body.cancel().catch(() => {});
        if (response.status === 429 && responseQuota?.requestsRemaining === 0) {
          applicationCode = 'PROVIDER_QUOTA_DAILY';
          throw new AssistantError(applicationCode);
        }
        if (response.status === 429 && responseQuota?.tokensRemaining === 0) {
          applicationCode = 'PROVIDER_QUOTA_SESSION_STOPPED';
          throw new AssistantError(applicationCode);
        }
        return Response.json({ error: { message: code } }, { status: response.status });
      }

      phase = 'response';
      const raw = await response.text();
      if (raw.includes(encodedKey)) throw new ProviderError('PROVIDER_SECRET_IN_CONTENT', 'Chiave nella risposta.');
      const payloadUsage = JSON.parse(raw).usage;
      const usageCount = (value: unknown) => Number.isSafeInteger(value) && Number(value) >= 0 ? Number(value) : null;
      const inputTokens = usageCount(payloadUsage?.prompt_tokens);
      const outputTokens = usageCount(payloadUsage?.completion_tokens);
      const total = usageCount(payloadUsage?.total_tokens);
      const sum = inputTokens === null || outputTokens === null ? null : inputTokens + outputTokens;
      const totalTokens = total === null ? sum : Math.max(total, sum ?? 0);
      reserve.reconcile(totalTokens);
      usage = { inputTokens, outputTokens, totalTokens };
      if (fingerprint && inputTokens !== null) {
        measured = { fingerprint, inputTokens: Math.max(inputTokens, measured?.fingerprint === fingerprint ? measured.inputTokens : 0) };
      } else measured = undefined;
      return new Response(raw, { headers: response.headers, status: response.status });
    } catch (error) {
      code ??= error instanceof ProviderError ? error.code
        : error instanceof Error && error.name === 'TimeoutError' ? 'PROVIDER_TIMEOUT'
        : error instanceof Error && error.name === 'AbortError' ? 'PROVIDER_ABORTED'
        : phase === 'http' ? 'PROVIDER_NETWORK' : phase === 'response' ? 'PROVIDER_INVALID_RESPONSE'
        : 'PROVIDER_TRANSPORT_ERROR';
      const quota = budget.summary().lastQuota;
      const elapsed = now() - observedAt;
      if (code === 'PROVIDER_REMOTE_QUOTA' || code === 'PROVIDER_HTTP_429') {
        if (quota?.requestsRemaining === 0 && (quota.requestResetMs === null || elapsed < quota.requestResetMs)) {
          applicationCode = 'PROVIDER_QUOTA_DAILY';
        } else if (code === 'PROVIDER_HTTP_429' && quota?.tokensRemaining === 0) {
          applicationCode = 'PROVIDER_QUOTA_SESSION_STOPPED';
        } else if (code === 'PROVIDER_REMOTE_QUOTA') {
          applicationCode = quota?.tokenLimit != null && estimatedTokens != null && estimatedTokens > quota.tokenLimit
            ? 'PROVIDER_REQUEST_TOO_LARGE_FOR_QUOTA' : 'PROVIDER_QUOTA_TEMPORARY';
        }
      } else if (code === 'PROVIDER_LOCAL_RATE') applicationCode = 'PROVIDER_QUOTA_TEMPORARY';
      else if (code === 'PROVIDER_LOCAL_BUSY') applicationCode = code;
      if (applicationCode) throw new AssistantError(applicationCode);
      throw error;
    } finally {
      if (holdsSlot) inFlight = false;
      diagnostics?.({
        event: 'provider', phase, code, requestSent: sentAt !== null, httpStatus, httpMs,
        elapsedMs: elapsedMs(start), waitMs, estimatedTokens, byteEstimate, estimation, applicationCode, usage, limits, responseQuota,
        budget: budget.summary(),
      });
    }
  };

  const { createGroq }: typeof import('@ai-sdk/groq') = loadSdkModule('@ai-sdk/groq');
  return {
    model: createGroq({ baseURL: BASE_URL, apiKey: key, fetch: guarded })(model),
    maxOutputTokens: limits.maxResponseTokens,
  };
}
