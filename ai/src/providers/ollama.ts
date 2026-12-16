import { asRecord, ProviderError } from '../types.ts';
import type { ChatOptions, Message, Provider, ProviderCapabilities, ToolCall, ToolDefinition } from '../types.ts';

const origin = 'http://localhost:11434';
export const defaultModel = 'qwen3:4b-instruct';

function serialize(message: Message) {
  if (message.role === 'tool') {
    return { role: 'tool', content: message.content, tool_name: message.name };
  }
  if (message.role === 'assistant' && message.calls?.length) {
    return {
      role: 'assistant',
      content: message.content,
      tool_calls: message.calls.map(({ name, args }, index) => ({
        type: 'function',
        function: { index, name, arguments: args },
      })),
    };
  }
  return { role: message.role, content: message.content };
}

function readMetric(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

function textValue(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null;
}

function rate(tokens: number | null, duration: number | null): number | null {
  return tokens !== null && duration !== null && duration > 0 ? tokens * 1e9 / duration : null;
}

function cloudName(value: string): boolean {
  return /(?:^|[-:/_.])cloud(?:$|[-:/_.])/i.test(value);
}

function hasRemoteSource(value: Record<string, unknown> | null): boolean {
  if (!value) return false;
  const details = asRecord(value.details);
  return [value.remote_model, value.remote_host, value.remoteModel, value.remoteHost,
    details?.remote_model, details?.remote_host].some(Boolean) ||
    value.remote === true;
}

function localBlob(modelFile: unknown): boolean {
  const from = textValue(modelFile)?.match(/^\s*FROM[ \t]+(.+)$/im)?.[1].trim().replace(/^"|"$/g, '') ?? '';
  return /^(?:[a-z]:[\\/]|\/)/i.test(from) && !/^(?:\\\\|\/\/)/.test(from) &&
    /[\\/]sha256[:-][a-f0-9]{64}$/i.test(from);
}

export function ollama(model: string, request: typeof fetch = fetch) {
  model = model.trim();
  if (!model) throw new ProviderError('MODEL_NOT_FOUND', 'Specificare un modello Ollama.');
  if (cloudName(model)) throw new ProviderError('CLOUD_MODEL_FORBIDDEN', 'Sono ammessi solo modelli Ollama locali.');
  const capabilities: ProviderCapabilities = { nativeToolCalling: null, thinking: null, structuredOutput: true };
  const lookupName = model.lastIndexOf(':') > model.lastIndexOf('/') ? model : model + ':latest';
  let setupError: ProviderError | undefined;
  let setup: Promise<ModelInfo> | undefined;
  type ModelInfo = {
    name: string;
    family: string | null;
    parameterSize: string | null;
    quantization: string | null;
    declaredContextTokens: number | null;
    capabilities: ProviderCapabilities;
    warning?: string;
    error?: string;
  };

  async function json(path: string, signal: AbortSignal, body?: object): Promise<Record<string, unknown>> {
    const response = await request(origin + path, {
      method: body === undefined ? 'GET' : 'POST',
      redirect: 'error',
      signal,
      ...(body === undefined ? {} : {
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
    });
    if (!response.ok) {
      const detail = (await response.text()).slice(0, 500);
      const code = /does not support tools|tool calling.*not supported/i.test(detail) ? 'UNSUPPORTED_TOOL_CALLING'
        : /does not support thinking|thinking.*not supported/i.test(detail) ? 'UNSUPPORTED_THINKING'
        : /(?:unsupported|does not support).*(?:format|structured)/i.test(detail) ? 'UNSUPPORTED_STRUCTURED_OUTPUT'
        : 'PROVIDER_ERROR';
      throw new ProviderError(code, 'Ollama HTTP ' + response.status + ': ' + detail);
    }
    const result = asRecord(await response.json());
    if (!result) throw new ProviderError('PROVIDER_ERROR', 'Risposta Ollama non valida.');
    return result;
  }

  return {
    capabilities,
    get preflightError() { return setupError; },
    prepare(): Promise<ModelInfo> {
      setup ??= (async () => {
        let details: Record<string, unknown> | null = null;
        let context: number | null = null;
        let warning: string | undefined;
        try {
          const installed = await json('/api/tags', AbortSignal.timeout(5_000));
          const selected = (Array.isArray(installed.models) ? installed.models : []).map(asRecord)
            .find(item => item?.name === lookupName || item?.model === lookupName || item?.name === model);
          if (!selected) throw new ProviderError('MODEL_NOT_FOUND', 'Modello assente dall’elenco locale Ollama: ' + model);
          if (hasRemoteSource(selected)) throw new ProviderError('CLOUD_MODEL_FORBIDDEN', 'Il modello dichiara una sorgente remota.');
          details = asRecord(selected.details);

          const show = await json('/api/show', AbortSignal.timeout(5_000), { model });
          if (hasRemoteSource(show) || !localBlob(show.modelfile)) throw new ProviderError('CLOUD_MODEL_FORBIDDEN', 'Il modello non risolve a un artefatto locale.');
          details = asRecord(show.details) ?? details;
          const info = asRecord(show.model_info);
          const architecture = textValue(info?.['general.architecture']);
          context = architecture ? readMetric(info?.[architecture + '.context_length']) : null;
          if (Array.isArray(show.capabilities)) {
            capabilities.nativeToolCalling = show.capabilities.includes('tools');
            capabilities.thinking = show.capabilities.includes('thinking');
          } else {
            warning = 'Il runtime non dichiara le capacità del modello. Il tool calling resta un requisito e il suo supporto è ignoto.';
          }
        } catch (error) {
          setupError = error instanceof ProviderError ? error :
            new ProviderError('PROVIDER_ERROR', error instanceof Error ? error.message : String(error));
        }
        return {
          name: model,
          family: textValue(details?.family),
          parameterSize: textValue(details?.parameter_size),
          quantization: textValue(details?.quantization_level),
          declaredContextTokens: context,
          capabilities: { ...capabilities },
          warning,
          error: setupError?.message,
        };
      })();
      return setup;
    },
    async snapshot() {
      try {
        const response = await json('/api/ps', AbortSignal.timeout(5_000));
        const active = (Array.isArray(response.models) ? response.models : []).map(asRecord)
          .find(item => item?.name === lookupName || item?.model === lookupName || item?.name === model);
        if (!active) return null;
        return {
          contextTokens: readMetric(active.context_length),
          loadedModelBytes: readMetric(active.size),
          modelVramBytes: readMetric(active.size_vram),
          quantization: textValue(asRecord(active.details)?.quantization_level),
        };
      } catch {
        return null;
      }
    },
    async chat(messages: readonly Message[], tools: readonly ToolDefinition[], signal: AbortSignal, options: ChatOptions = {}) {
      // The CLI and benchmark prepare ahead of time; direct callers must also verify a local model.
      if (request === fetch || setup) await this.prepare();
      if (setupError) throw setupError;
      signal.throwIfAborted();
      if (tools.length && capabilities.nativeToolCalling === false) {
        throw new ProviderError('UNSUPPORTED_TOOL_CALLING', 'Il modello non dichiara tool calling nativo.');
      }
      if (options.thinking && capabilities.thinking === false) {
        throw new ProviderError('UNSUPPORTED_THINKING', 'Il modello non dichiara thinking.');
      }
      const body = await json('/api/chat', signal, {
        model,
        messages: messages.map(serialize),
        ...(tools.length ? { tools: tools.map(tool => ({ type: 'function', function: tool })) } : {}),
        stream: false,
        ...(capabilities.thinking === false ? {} : { think: options.thinking ?? false }),
        ...(options.format !== undefined ? { format: options.format } : {}),
        options: { temperature: 0 },
      });

      const message = asRecord(body.message);
      if (body.done !== true || message?.role !== 'assistant' || typeof message.content !== 'string') {
        throw new ProviderError('PROVIDER_ERROR', 'Risposta Ollama incompleta o non valida.');
      }
      const rawCalls = message.tool_calls === undefined ? [] : message.tool_calls;
      if (!Array.isArray(rawCalls)) throw new ProviderError('PROVIDER_ERROR', 'tool_calls non valido.');
      const calls: ToolCall[] = rawCalls.map(raw => {
        const fn = asRecord(asRecord(raw)?.function);
        if (!fn || typeof fn.name !== 'string' || !fn.name.trim()) {
          throw new ProviderError('PROVIDER_ERROR', 'Chiamata tool Ollama non valida.');
        }
        return { name: fn.name, args: fn.arguments ?? null };
      });
      const total = readMetric(body.total_duration);
      const prompt = readMetric(body.prompt_eval_duration);
      const generation = readMetric(body.eval_duration);
      const input = readMetric(body.prompt_eval_count);
      const output = readMetric(body.eval_count);
      return {
        message: { role: 'assistant' as const, content: message.content, calls },
        inputTokens: input,
        outputTokens: output,
        providerMs: total === null ? null : total / 1e6,
        runtime: {
          total_duration: total,
          load_duration: readMetric(body.load_duration),
          prompt_eval_duration: prompt,
          eval_duration: generation,
          prompt_eval_count: input,
          eval_count: output,
          done_reason: textValue(body.done_reason),
          promptTokensPerSecond: rate(input, prompt),
          generationTokensPerSecond: rate(output, generation),
        },
      };
    },
  } satisfies Provider & {
    prepare(): Promise<ModelInfo>;
    snapshot(): Promise<object | null>;
  };
}
