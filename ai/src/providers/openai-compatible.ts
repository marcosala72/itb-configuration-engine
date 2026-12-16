import { ProviderError, asRecord } from '../types.ts';
import type { ChatOptions, CompatibleMetrics, Inference, Message, Provider, ProviderCapabilities, ToolCall, ToolDefinition } from '../types.ts';
import { quotaHeaders } from './cloud-budget.ts';
import type { CloudBudget } from './cloud-budget.ts';

type Profile = {
  provider: string;
  baseUrl: string;
  model: string;
  capabilities: ProviderCapabilities & { parallelToolCalling: boolean };
  setParallelToolCalls?: boolean;
  jsonSchema?: boolean;
  structuredOutputWithTools?: boolean;
  reasoning?: {
    effort?: 'none' | 'low' | 'medium' | 'high';
    include?: false;
    format?: 'hidden';
  };
};

function malformed(): never {
  throw new ProviderError('PROVIDER_PROTOCOL', 'Risposta o cronologia Chat Completions non valida.');
}

function wireMessages(messages: readonly Message[]) {
  const pending = new Set<string>();
  const result = messages.map(message => {
    if (message.role === 'tool') {
      if (!message.toolCallId || !pending.delete(message.toolCallId)) malformed();
      return { role: 'tool', content: message.content, tool_call_id: message.toolCallId };
    }
    if (pending.size) malformed();
    if (message.role === 'assistant' && message.calls?.length) {
      return {
        role: 'assistant',
        content: message.content || null,
        tool_calls: message.calls.map(call => {
          if (!call.id || pending.has(call.id)) malformed();
          pending.add(call.id);
          return { id: call.id, type: 'function', function: { name: call.name, arguments: JSON.stringify(call.args) } };
        }),
      };
    }
    return { role: message.role, content: message.content };
  });
  if (pending.size) malformed();
  return result;
}

function readCalls(value: unknown, parallel: boolean): ToolCall[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || (!parallel && value.length > 1)) malformed();
  const ids = new Set<string>();
  return value.map(item => {
    const call = asRecord(item);
    const fn = asRecord(call?.function);
    if (call?.type !== 'function' || typeof call.id !== 'string' || !call.id.trim() || ids.has(call.id) ||
        typeof fn?.name !== 'string' || !fn.name.trim() || typeof fn.arguments !== 'string') malformed();
    ids.add(call.id);
    let args: unknown;
    try {
      args = JSON.parse(fn.arguments);
    } catch {
      malformed();
    }
    return { id: call.id, name: fn.name, args };
  });
}

function numeric(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

function tokens(value: unknown): number | null {
  return Number.isSafeInteger(value) ? numeric(value) : null;
}

function millis(value: unknown): number | null {
  const seconds = numeric(value);
  return seconds !== null && Number.isFinite(seconds * 1000) ? seconds * 1000 : null;
}

function visibleContent(content: string): string {
  return content.replace(/<(think|reasoning|analysis)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, '')
    .replace(/^[\s\S]*?<\/(?:think|reasoning|analysis)\s*>/i, '').trim();
}

function responseFormat(format: NonNullable<ChatOptions['format']>, profile: Profile) {
  if (profile.capabilities.structuredOutput !== true || (format !== 'json' && !profile.jsonSchema)) {
    throw new ProviderError('UNSUPPORTED_STRUCTURED_OUTPUT', 'Il profilo non dichiara il formato di risposta richiesto.');
  }
  return format === 'json' ? { type: 'json_object' } : {
    type: 'json_schema', json_schema: { name: 'itb_response', schema: format, strict: false },
  };
}

const technicalCodes = new Set([
  'invalid_request_error', 'invalid_value', 'unsupported_value', 'unknown_parameter', 'missing_required_parameter',
  'invalid_type', 'tool_use_failed', 'invalid_arguments', 'tool_validation_failed', 'context_length_exceeded',
  'model_not_found', 'unsupported_parameter', 'invalid_request', 'bad_request',
]);
const parameterPath = /^(?:messages|tools|model|max_completion_tokens|response_format|reasoning_effort|reasoning_format|include_reasoning|parallel_tool_calls|tool_choice|stream)(?:\[\d{1,4}\]|\.(?:content|role|tool_calls|tool_call_id|function|name|arguments|parameters|type|schema|json_schema)){0,8}$/;

async function diagnostic(response: Response, secret: string) {
  let payload: Record<string, unknown> | null = null;
  const reader = response.body?.getReader();
  if (reader) {
    try {
      const buffer = new Uint8Array(8192);
      let length = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) {
          payload = asRecord(JSON.parse(new TextDecoder().decode(buffer.subarray(0, length))));
          break;
        }
        if (length + value.length > buffer.length) {
          void reader.cancel().catch(() => {});
          break;
        }
        buffer.set(value, length);
        length += value.length;
      }
    } catch {
      // The HTTP status still identifies the failure.
    } finally {
      reader.releaseLock();
    }
  }
  const data = asRecord(payload?.error);
  const allow = (value: unknown, check: (text: string) => boolean) =>
    typeof value === 'string' && !value.includes(secret) && check(value) ? value : undefined;
  const details = {
    code: allow(data?.code, value => technicalCodes.has(value)),
    type: allow(data?.type, value => technicalCodes.has(value)),
    parameter: allow(data?.param, value => parameterPath.test(value)),
    requestId: allow(response.headers.get('x-request-id') ?? response.headers.get('x-groq-request-id') ?? asRecord(payload?.x_groq)?.id,
      value => /^(?:req_|request_|chatcmpl-)[a-z0-9_-]{1,84}$/i.test(value) && !/(?:gsk_|sk-)/i.test(value)),
  };
  return Object.values(details).some(Boolean) ? details : undefined;
}

export function openAICompatible(profile: Profile, apiKey: string, budget: CloudBudget, request: typeof fetch = fetch): Provider {
  const url = new URL(profile.baseUrl);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw new ProviderError('PROVIDER_CONFIGURATION', 'Il profilo Chat Completions richiede una base URL HTTPS attendibile.');
  }
  url.pathname = url.pathname.replace(/\/+$/, '') + '/chat/completions';
  if (!/^[\x21-\x7e]+$/.test(apiKey)) throw new ProviderError('PROVIDER_CONFIGURATION', 'Credenziale Chat Completions mancante o non valida.');
  const secretJSON = JSON.stringify(apiKey).slice(1, -1);

  return {
    capabilities: { ...profile.capabilities },
    async chat(messages, tools: readonly ToolDefinition[], signal, options = {}): Promise<Inference> {
      const metrics: CompatibleMetrics = {
        provider: profile.provider, model: profile.model, finishReason: null, cachedTokens: null,
        reasoningTokens: null, totalTokens: null, estimatedTokens: null, queueMs: null, transportMs: null,
        rateLimitWaitMs: 0, requestSent: false, httpStatus: null, quota: null,
      };
      let requestStarted: number | undefined;
      try {
        signal.throwIfAborted();
        if (tools.length && profile.capabilities.nativeToolCalling !== true) {
          throw new ProviderError('UNSUPPORTED_TOOL_CALLING', 'Il profilo non dichiara il tool calling nativo.');
        }
        if (options.thinking !== undefined) {
          throw new ProviderError('UNSUPPORTED_THINKING', 'La configurazione del ragionamento è definita dal profilo Chat Completions.');
        }
        if (tools.length && options.format !== undefined && !profile.structuredOutputWithTools) {
          throw new ProviderError('UNSUPPORTED_STRUCTURED_OUTPUT', 'Il profilo non combina formati strutturati e tool.');
        }
        const body = JSON.stringify({
          model: profile.model,
          messages: wireMessages(messages),
          stream: false,
          ...(tools.length ? {
            tools: tools.map(tool => ({ type: 'function', function: tool })),
            ...(profile.setParallelToolCalls ? { parallel_tool_calls: profile.capabilities.parallelToolCalling } : {}),
          } : {}),
          max_completion_tokens: budget.limits.maxResponseTokens,
          ...(profile.reasoning?.effort === undefined ? {} : { reasoning_effort: profile.reasoning.effort }),
          ...(profile.reasoning?.include === undefined ? {} : { include_reasoning: profile.reasoning.include }),
          ...(profile.reasoning?.format === undefined ? {} : { reasoning_format: profile.reasoning.format }),
          ...(options.format === undefined ? {} : { response_format: responseFormat(options.format, profile) }),
        });
        if (body.includes(secretJSON)) throw new ProviderError('PROVIDER_SECRET_IN_CONTENT', 'Credenziale rilevata nel contenuto della richiesta.');
        const bytes = Buffer.byteLength(body, 'utf8');
        metrics.estimatedTokens = bytes + 64 + budget.limits.maxResponseTokens;
        const reservation = await budget.reserve(profile.model, metrics.estimatedTokens,
          signal, waitMs => { metrics.rateLimitWaitMs = waitMs; });
        signal.throwIfAborted();
        requestStarted = performance.now();
        metrics.requestSent = true;
        const response = await request(url.toString(), {
          method: 'POST', redirect: 'error', signal,
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiKey },
          body,
        });
        metrics.httpStatus = response.status;
        metrics.quota = quotaHeaders(response.headers);
        budget.observe(profile.model, metrics.quota, response.status);
        if (!response.ok) {
          if (response.status === 400) metrics.errorDetails = await diagnostic(response, apiKey);
          else if (response.body) void response.body.cancel().catch(() => {});
          throw new ProviderError('PROVIDER_HTTP_' + response.status, 'Chat Completions HTTP ' + response.status + '.');
        }

        let raw: unknown;
        try {
          raw = await response.json();
        } catch {
          signal.throwIfAborted();
          malformed();
        }
        const bodyValue = asRecord(raw);
        const usage = asRecord(bodyValue?.usage);
        const inputTokens = tokens(usage?.prompt_tokens);
        const outputTokens = tokens(usage?.completion_tokens);
        metrics.totalTokens = tokens(usage?.total_tokens);
        metrics.cachedTokens = tokens(asRecord(usage?.prompt_tokens_details)?.cached_tokens);
        metrics.reasoningTokens = tokens(asRecord(usage?.completion_tokens_details)?.reasoning_tokens);
        metrics.queueMs = millis(usage?.queue_time);
        const summed = inputTokens !== null && outputTokens !== null && Number.isSafeInteger(inputTokens + outputTokens)
          ? inputTokens + outputTokens : null;
        const actual = metrics.totalTokens === null ? summed : Math.max(metrics.totalTokens, summed ?? 0);
        reservation.reconcile(actual);

        if (!Array.isArray(bodyValue?.choices) || bodyValue.choices.length !== 1) malformed();
        const choice = asRecord(bodyValue.choices[0]);
        const assistant = asRecord(choice?.message);
        if (assistant?.role !== 'assistant' || (assistant.content != null && typeof assistant.content !== 'string')) malformed();
        const calls = readCalls(assistant.tool_calls, profile.capabilities.parallelToolCalling);
        const content = visibleContent(typeof assistant.content === 'string' ? assistant.content : '');
        if (!content && !calls.length) malformed();
        metrics.finishReason = typeof choice?.finish_reason === 'string' && /^[a-z0-9_]{1,40}$/i.test(choice.finish_reason)
          ? choice.finish_reason : null;
        if ((metrics.finishReason === 'tool_calls' && !calls.length) ||
            (calls.length && ['length', 'content_filter'].includes(metrics.finishReason ?? ''))) malformed();
        const message = { role: 'assistant' as const, content, calls };
        if (JSON.stringify({ message, finishReason: metrics.finishReason }).includes(secretJSON)) {
          metrics.finishReason = null;
          throw new ProviderError('PROVIDER_SECRET_IN_CONTENT', 'Credenziale rilevata nel contenuto della risposta.');
        }
        metrics.transportMs = performance.now() - requestStarted;
        return { message, inputTokens, outputTokens, providerMs: millis(usage?.total_time), compatible: metrics };
      } catch (error) {
        if (requestStarted !== undefined) metrics.transportMs = performance.now() - requestStarted;
        if (!metrics.requestSent && metrics.estimatedTokens !== null) metrics.quota = budget.quotaFor(profile.model);
        if (error instanceof ProviderError) throw new ProviderError(error.code, error.message, metrics);
        if (signal.aborted) throw new ProviderError('PROVIDER_CANCELLED', 'Richiesta Chat Completions annullata.', metrics);
        throw new ProviderError('PROVIDER_NETWORK', 'Connessione Chat Completions non riuscita.', metrics);
      }
    },
  };
}
