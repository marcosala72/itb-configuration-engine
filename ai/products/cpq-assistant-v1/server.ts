import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { historySchema, snapshotSchema } from './context.ts';
import type { DiagnosticSink } from './diagnostics.ts';
import { elapsedMs } from './diagnostics.ts';
import { createAssistant, providerFromEnv } from './index.ts';
import { z } from './sdk.ts';

const bodyLimit = 32 * 1024;
const diagnosticRequest = new AsyncLocalStorage<string>();
const requestSchema = z.strictObject({
  question: z.string().trim().min(1).max(1000),
  snapshot: snapshotSchema,
  history: historySchema.optional(),
});

type Assistant = Pick<ReturnType<typeof createAssistant>, 'ask'>;

function reply(response: ServerResponse, status: number, payload?: object) {
  if (response.destroyed || response.writableEnded) return;
  if (payload) response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.setHeader('Cache-Control', 'no-store');
  response.writeHead(status);
  response.end(payload ? JSON.stringify(payload) : undefined);
}

function readBody(request: IncomingMessage): Promise<Buffer | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    request.on('error', reject);
    request.on('aborted', () => reject(new Error('Request aborted')));
    request.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > bodyLimit) {
        chunks.length = 0;
        resolve(null);
      } else chunks.push(chunk);
    });
    request.on('end', () => resolve(size > bodyLimit ? null : Buffer.concat(chunks)));
  });
}

export function createAssistantHttpServer({
  assistant, guidedOrigin = 'http://127.0.0.1:8000', timeoutMs = 110_000, maxConcurrent = 2, diagnostics,
}: { assistant: Assistant; guidedOrigin?: string; timeoutMs?: number; maxConcurrent?: number; diagnostics?: DiagnosticSink }) {
  if (new URL(guidedOrigin).origin !== guidedOrigin || !/^https?:\/\//.test(guidedOrigin)) {
    throw new Error('ITB_GUIDED_ORIGIN must be an exact HTTP origin.');
  }
  let active = 0;
  return createServer({ headersTimeout: 5_000, requestTimeout: 10_000 }, async (request, response) => {
    const requestId = randomUUID();
    const started = performance.now();
    let resultCode: string | null = null;
    const fail = (status: number, code: string) => {
      resultCode = code;
      reply(response, status, { code });
    };
    response.once('finish', () => diagnostics?.({
      event: 'http', requestId, status: response.statusCode, code: resultCode, elapsedMs: elapsedMs(started),
    }));
    response.setHeader('Vary', 'Origin');
    if (request.headers.origin !== guidedOrigin) return fail(403, 'ORIGIN_NOT_ALLOWED');
    response.setHeader('Access-Control-Allow-Origin', guidedOrigin);
    if (request.url !== '/assistant/chat') return fail(404, 'NOT_FOUND');
    if (request.method === 'OPTIONS') {
      if (request.headers['access-control-request-method'] !== 'POST') return fail(405, 'METHOD_NOT_ALLOWED');
      response.setHeader('Access-Control-Allow-Methods', 'POST');
      response.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      return reply(response, 204);
    }
    if (request.method !== 'POST') return fail(405, 'METHOD_NOT_ALLOWED');
    if (request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
      return fail(415, 'UNSUPPORTED_MEDIA_TYPE');
    }
    if (Number(request.headers['content-length']) > bodyLimit) return fail(413, 'REQUEST_TOO_LARGE');
    if (active >= maxConcurrent) return fail(429, 'ASSISTANT_BUSY');

    active++;
    const abort = new AbortController();
    const timer = setTimeout(() => {
      fail(504, 'ASSISTANT_TIMEOUT');
      abort.abort();
    }, timeoutMs);
    response.once('close', () => abort.abort());
    try {
      const body = await readBody(request);
      if (abort.signal.aborted) return;
      if (!body) return fail(413, 'REQUEST_TOO_LARGE');
      let json: unknown;
      try {
        json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body));
      } catch {
        return fail(400, 'INVALID_REQUEST');
      }
      const parsed = requestSchema.safeParse(json);
      if (!parsed.success) return fail(400, 'INVALID_REQUEST');
      const { question, snapshot, history } = parsed.data;
      const result = await diagnosticRequest.run(requestId, () => assistant.ask(question, {
        language: snapshot.language,
        expectedRevision: snapshot.revision,
        readCurrentSnapshot: () => snapshot,
      }, { history, signal: abort.signal }));
      if (!abort.signal.aborted) {
        resultCode = 'code' in result ? result.code : null;
        reply(response, 200, result);
      }
    } catch {
      fail(500, 'ASSISTANT_HTTP_ERROR');
    } finally {
      clearTimeout(timer);
      active--;
    }
  });
}

function integerSetting(raw: string | undefined, fallback: number, max: number) {
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isInteger(value) || value < 1 || value > max) {
    throw new Error('Invalid numeric HTTP server setting.');
  }
  return value;
}

if (import.meta.main) {
  try {
    const env = process.env;
    const port = integerSetting(env.ITB_ASSISTANT_PORT, 8001, 65535);
    const diagnostics: DiagnosticSink | undefined = env.ITB_ASSISTANT_DIAGNOSTICS === 'true'
      ? event => console.error(JSON.stringify({ requestId: diagnosticRequest.getStore(), ...event })) : undefined;
    const assistant = createAssistant({
      cpqOrigin: env.ITB_CPQ_ORIGIN ?? 'http://127.0.0.1:8000',
      provider: providerFromEnv(env, undefined, diagnostics), diagnostics,
    });
    const server = createAssistantHttpServer({
      assistant, guidedOrigin: env.ITB_GUIDED_ORIGIN,
      timeoutMs: integerSetting(env.ITB_ASSISTANT_TIMEOUT_MS, 110_000, 310_000),
      maxConcurrent: integerSetting(env.ITB_ASSISTANT_CONCURRENCY, 2, 20), diagnostics,
    });
    server.on('error', () => {
      console.error('Impossibile avviare il servizio AI locale. Verifica che la porta sia libera.');
      process.exitCode = 1;
    });
    server.listen(port, '127.0.0.1', () => console.log('Assistente locale su http://127.0.0.1:' + port));
  } catch {
    console.error('Configurazione del servizio AI non valida.');
    process.exitCode = 1;
  }
}
