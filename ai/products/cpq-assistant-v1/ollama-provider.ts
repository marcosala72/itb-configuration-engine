import { createRequire } from 'node:module';
import { ProviderError } from '../../src/types.ts';
import { elapsedMs } from './diagnostics.ts';
import type { DiagnosticSink } from './diagnostics.ts';
import type { AssistantProvider } from './provider.ts';
import { sdk } from './sdk.ts';

const LAB_ORIGIN = 'http://localhost:11434';
const LOOPBACK_ORIGIN = 'http://127.0.0.1:11434';
const endpoints = {
  '/api/tags': 'GET',
  '/api/show': 'POST',
  '/v1/chat/completions': 'POST',
} as const;

export function createOllamaProvider(
  env: NodeJS.ProcessEnv, request: typeof fetch, diagnostics?: DiagnosticSink,
): AssistantProvider {
  const rawTimeout = env.OLLAMA_INFERENCE_TIMEOUT_MS ?? '90000';
  const inferenceTimeoutMs = Number(rawTimeout);
  if (!/^\d+$/.test(rawTimeout) || !Number.isSafeInteger(inferenceTimeoutMs) ||
      inferenceTimeoutMs < 1 || inferenceTimeoutMs > 300_000) {
    throw new ProviderError('PROVIDER_CONFIGURATION', 'OLLAMA_INFERENCE_TIMEOUT_MS deve essere compreso tra 1 e 300000.');
  }
  const model = env.OLLAMA_MODEL?.trim();
  if (!model) throw new ProviderError('MODEL_NOT_FOUND', 'Impostare OLLAMA_MODEL.');

  // Resolve the adapter from the experiment only when Ollama is selected.
  const require = createRequire(import.meta.url);
  const { providerSetup }: typeof import('./transport.ts') =
    require('./transport.ts');

  const transport: typeof fetch = async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    const path = (Object.keys(endpoints) as Array<keyof typeof endpoints>)
      .find(endpoint => url === LAB_ORIGIN + endpoint && init?.method === endpoints[endpoint]);
    if (!path) throw new ProviderError('PROVIDER_ENDPOINT_BLOCKED', 'Endpoint Ollama non consentito.');

    const start = performance.now();
    const phase = path === '/v1/chat/completions' ? 'http' : 'preflight_http';
    let httpStatus: number | null = null;
    let code: string | null = null;
    try {
      const response = await request(LOOPBACK_ORIGIN + path, { ...init, redirect: 'error' });
      httpStatus = response.status;
      if (!response.ok) code = 'PROVIDER_HTTP_' + response.status;
      return response;
    } catch (error) {
      code = init?.signal?.aborted ? 'PROVIDER_CANCELLED' : 'PROVIDER_NETWORK';
      throw error;
    } finally {
      diagnostics?.({
        event: 'provider', provider: 'ollama', phase, code, httpStatus, requestSent: true, elapsedMs: elapsedMs(start),
      });
    }
  };

  const setup = providerSetup('ollama', model, env, transport);
  let readiness: Promise<void> | undefined;
  let activeGenerations = 0;

  return {
    model: sdk.wrapLanguageModel({
      model: setup.sdk,
      middleware: {
        specificationVersion: 'v4',
        transformParams: async ({ params }) => ({
          ...params, providerOptions: { ...params.providerOptions, ...setup.providerOptions },
        }),
        async wrapGenerate({ doGenerate }) {
          const preflightStart = performance.now();
          readiness ??= setup.prepare().catch(error => {
            const preflight = 'preflightError' in setup.baseline ? setup.baseline.preflightError : undefined;
            diagnostics?.({
              event: 'provider', provider: 'ollama', phase: 'preflight', elapsedMs: elapsedMs(preflightStart),
              code: preflight instanceof ProviderError ? preflight.code : 'PROVIDER_PREFLIGHT',
            });
            throw error;
          });
          await readiness;

          activeGenerations++;
          const start = performance.now();
          let code: string | null = null;
          try {
            return await doGenerate();
          } catch (error) {
            code = error instanceof ProviderError ? error.code : 'PROVIDER_SDK_ERROR';
            throw error;
          } finally {
            // The product streams diagnostics. It does not keep the experiment's event history.
            if (--activeGenerations === 0) setup.events.length = 0;
            diagnostics?.({
              event: 'provider_budget', provider: 'ollama', code, elapsedMs: elapsedMs(start),
              budget: setup.budget(), limits: setup.limits,
            });
          }
        },
      },
    }),
    maxOutputTokens: setup.limits.maxResponseTokens,
    inferenceTimeoutMs,
  };
}
