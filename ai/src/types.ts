export type ToolCall = { name: string; args: unknown; id?: string };
export type Message =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string; calls?: ToolCall[] }
  | { role: 'tool'; name: string; content: string; toolCallId?: string };

export type ToolDefinition = {
  name: string;
  description: string;
  parameters: {
    type: 'object';
    properties: Record<string, object>;
    required: string[];
    additionalProperties: false;
  };
};

export type OllamaMetrics = {
  total_duration: number | null;
  load_duration: number | null;
  prompt_eval_duration: number | null;
  eval_duration: number | null;
  prompt_eval_count: number | null;
  eval_count: number | null;
  done_reason: string | null;
  promptTokensPerSecond: number | null;
  generationTokensPerSecond: number | null;
};

export type ProviderCapabilities = {
  nativeToolCalling: boolean | null;
  thinking: boolean | null;
  structuredOutput: boolean | null;
  parallelToolCalling?: boolean;
};

export type ChatOptions = {
  thinking?: boolean | string;
  format?: 'json' | Record<string, unknown>;
};

export type QuotaHeaders = {
  retryAfterMs: number | null;
  requestLimit: number | null;
  requestsRemaining: number | null;
  requestResetMs: number | null;
  tokenLimit: number | null;
  tokensRemaining: number | null;
  tokenResetMs: number | null;
};

export type CompatibleMetrics = {
  provider: string;
  model: string;
  finishReason: string | null;
  cachedTokens: number | null;
  reasoningTokens: number | null;
  totalTokens: number | null;
  estimatedTokens: number | null;
  queueMs: number | null;
  transportMs: number | null;
  rateLimitWaitMs: number;
  requestSent: boolean;
  httpStatus: number | null;
  quota: QuotaHeaders | null;
  errorDetails?: { code?: string; type?: string; parameter?: string; requestId?: string };
};

export class ProviderError extends Error {
  code: string;
  compatible?: CompatibleMetrics;
  constructor(code: string, message: string, compatible?: CompatibleMetrics) {
    super(message);
    this.code = code;
    this.compatible = compatible;
  }
}

export type Inference = {
  message: Extract<Message, { role: 'assistant' }>;
  inputTokens: number | null;
  outputTokens: number | null;
  providerMs: number | null;
  runtime?: OllamaMetrics;
  compatible?: CompatibleMetrics;
};

export interface Provider {
  readonly capabilities?: ProviderCapabilities;
  readonly preflightError?: ProviderError;
  chat(messages: readonly Message[], tools: readonly ToolDefinition[], signal: AbortSignal, options?: ChatOptions): Promise<Inference>;
}

export function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}
