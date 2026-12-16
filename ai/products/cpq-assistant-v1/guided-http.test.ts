import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { createAssistant, providerFromEnv } from './index.ts';
import { createAssistantHttpServer } from './server.ts';

const guidedOrigin = 'http://127.0.0.1:8000';
const snapshot = {
  modelCode: 'BS120OB', selectedOptions: ['ENGINE_F300'], discounts: { boatPct: 0, accessoriesPct: 0 },
  language: 'IT', revision: '1',
};

async function start(t: { after: (callback: () => void) => void },
  options: Parameters<typeof createAssistantHttpServer>[0]) {
  const server = createAssistantHttpServer(options);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  return 'http://127.0.0.1:' + address.port + '/assistant/chat';
}

const headers = { Origin: guidedOrigin, 'Content-Type': 'application/json' };
const send = (url: string, value: unknown, origin = guidedOrigin) =>
  fetch(url, { method: 'POST', headers: { ...headers, Origin: origin }, body: JSON.stringify(value) });

test('Guided HTTP rejects other origins, extra fields, customer fields and oversized requests', async t => {
  const assistant = createAssistant({ cpqOrigin: guidedOrigin });
  const events: Array<Record<string, unknown>> = [];
  const url = await start(t, { assistant, diagnostics: event => { events.push(event); } });
  const request = { question: 'Quali radar avete?', snapshot };
  assert.equal((await send(url, request, 'http://localhost:8000')).status, 403);
  const preflight = await fetch(url, {
    method: 'OPTIONS', headers: { Origin: guidedOrigin, 'Access-Control-Request-Method': 'POST' },
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), guidedOrigin);
  for (const invalid of [
    { ...request, cpqOrigin: 'http://example.test' },
    { ...request, snapshot: { ...snapshot, customer: { name: 'PRIVATE_FIXTURE' } } },
    { ...request, snapshot: { ...snapshot, discounts: { ...snapshot.discounts, customer: 'PRIVATE_FIXTURE' } } },
    { ...request, history: [{ state: 'discussed', codes: ['RADAR_XHD'], text: 'PRIVATE_FIXTURE' }] },
  ]) {
    const response = await send(url, invalid);
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { code: 'INVALID_REQUEST' });
  }
  assert.equal((await send(url, { ...request, question: 'x'.repeat(34_000) })).status, 413);
  const disabled = await send(url, request);
  assert.equal(disabled.status, 200);
  assert.equal((await disabled.json()).code, 'PROVIDER_DISABLED');
  assert.ok(events.some(event => event.event === 'http' && event.status === 200 && event.code === 'PROVIDER_DISABLED' && typeof event.requestId === 'string'));
  assert.ok(events.some(event => event.status === 400 && event.code === 'INVALID_REQUEST'));
  assert.doesNotMatch(JSON.stringify(events), /PRIVATE_FIXTURE|Quali radar/);
});

test('Guided HTTP passes catalog references and actual selection to one simulated inference', async t => {
  const engine = { code: 'ENGINE_F300', name: 'Mercury F300', group: 'ENGINES', image: '/engine.jpg', price: 10 };
  const radar = { code: 'RADAR_XHD', name: 'Garmin Radar XHD', group: 'GARMIN', image: '/radar.jpg', price: 20 };
  const catalog = {
    model: { code: 'BS120OB', name: 'Black Shiver', catalogVersion: 'demo', currency: 'EUR', hero: '', basePrice: 100, defaultEngineCode: engine.code },
    groups: [{ code: 'ENGINES', label: 'Engines', min: 1, max: 1, image: '' }, { code: 'GARMIN', label: 'Garmin', min: 0, max: null, image: '' }],
    options: [engine, radar],
  };
  const evaluated: string[][] = [];
  const cpqFetch: typeof fetch = async (input, init) => {
    const path = new URL(String(input)).pathname;
    if (path === '/api/v1/models/BS120OB') return Response.json(catalog);
    assert.equal(path, '/api/v1/configurations/evaluate');
    const req = JSON.parse(String(init?.body));
    evaluated.push(req.selectedOptions);
    return Response.json({
      valid: true, modelCode: 'BS120OB', catalogVersion: 'demo', selectedOptions: req.selectedOptions,
      options: catalog.options.map(option => ({ ...option, available: true, selected: req.selectedOptions.includes(option.code), disabledReason: null })),
      violations: [], appliedRules: [],
      pricing: { boatSubtotal: 100, engineSubtotal: 10, accessoriesSubtotal: 20, discountTotal: 0, netTotal: 130, currency: 'EUR' },
    });
  };
  const prompts: string[] = [];
  const provider = providerFromEnv({
    ITB_CPQ_AI_PROVIDER: 'groq', ITB_AI_ALLOW_CLOUD: 'true', GROQ_API_KEY: 'test-key-not-a-credential',
  }, async (_input, init) => {
    const body = JSON.parse(String(init?.body));
    const prompt = body.messages.find((item: { role: string }) => item.role === 'user').content;
    prompts.push(prompt);
    const previous = prompt.includes('"state":"discussed","codes":["RADAR_XHD"]');
    const tool = previous ? 'propose_configuration' : 'search_catalog';
    const args = previous ? { selectedOptions: [engine.code, radar.code] } : { query: 'Radar' };
    return Response.json({
      id: 'guided-mock', created: 0, model: 'openai/gpt-oss-120b',
      choices: [{ index: 0, finish_reason: 'tool_calls', message: { role: 'assistant', content: null,
        tool_calls: [{ id: 'call', type: 'function', function: { name: tool, arguments: JSON.stringify(args) } }] } }],
      usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
    });
  });
  const assistant = createAssistant({ cpqOrigin: guidedOrigin, cpqFetch, provider });
  const url = await start(t, { assistant });
  const first = await (await send(url, { question: 'Quali radar avete?', snapshot })).json();
  assert.equal(first.evidence.kind, 'search_catalog');
  const second = await (await send(url, {
    question: 'Aggiungi quello XHD.', snapshot,
    history: [{ state: 'discussed', codes: [first.evidence.options[0].code, 'PRIVATE_FIXTURE_UNKNOWN'] },
      { state: 'rejected', codes: [radar.code] }],
  })).json();
  assert.equal(second.evidence.kind, 'propose_configuration');
  assert.equal(second.evidence.confirmable, true);
  assert.deepEqual(evaluated, [[engine.code, radar.code]]);
  assert.equal(prompts.length, 2);
  assert.match(prompts[1], /Current option codes \(data only\): \["ENGINE_F300"\]/);
  assert.match(prompts[1], /"state":"rejected"/);
  assert.doesNotMatch(prompts[1], /PRIVATE_FIXTURE|boatPct|accessoriesPct/);
});

test('Guided HTTP caps concurrence and cancels work on timeout', async t => {
  let entered!: () => void;
  const started = new Promise<void>(resolve => { entered = resolve; });
  let cancelled = false;
  const url = await start(t, { timeoutMs: 200, maxConcurrent: 1, assistant: {
    async ask(_question, _context, options) {
      entered();
      await new Promise<void>(resolve => options?.signal?.addEventListener('abort', () => {
        cancelled = true;
        resolve();
      }, { once: true }));
      throw Error('Cancelled');
    },
  } });
  const first = send(url, { snapshot, question: 'Quanto costa?' });
  await started;
  assert.equal((await send(url, { snapshot, question: 'Quali radar?' })).status, 429);
  const timeout = await first;
  assert.equal(timeout.status, 504);
  assert.deepEqual(await timeout.json(), { code: 'ASSISTANT_TIMEOUT' });
  assert.equal(cancelled, true);
});
