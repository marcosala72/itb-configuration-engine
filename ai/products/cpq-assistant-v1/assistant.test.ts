import assert from 'node:assert/strict';
import test from 'node:test';
import { createAssistant, providerFromEnv } from './index.ts';

const model = {
  code: 'BS120OB', name: 'Black Shiver 120 Outboard', catalogVersion: 'POC-2',
  currency: 'EUR', hero: '/static/assets/boat.png', basePrice: 3_000_000, defaultEngineCode: 'ENGINE_F300',
};
const engine = { code: 'ENGINE_F300', group: 'ENGINES', name: '3 x Mercury Verado F300 V8',
  price: 560_000, image: '/static/assets/products/engine-f300.jpg' };
const radar = { code: 'GARMIN_RADAR_HD', group: 'GARMIN', name: 'Garmin Radar GMR18HD+',
  price: 5_000, image: '/static/assets/products/garmin-radar-hd.jpg' };
const catalog = {
  model,
  groups: [
    { code: 'ENGINES', label: 'Engine Options', min: 1, max: 1, image: '/static/assets/engines.png' },
    { code: 'GARMIN', label: 'Garmin Electronics Package', min: 0, max: null, image: '/static/assets/electronics.png' },
  ],
  options: [engine, radar],
};
const pricing = { boatSubtotal: 3_000_000, engineSubtotal: 560_000, accessoriesSubtotal: 0,
  discountTotal: 88_000, netTotal: 3_472_000, currency: 'EUR' };
const snapshot = {
  revision: 'r1', modelCode: 'BS120OB', selectedOptions: [engine.code],
  discounts: { boatPct: 2, accessoriesPct: 5 }, language: 'IT',
  customer: { name: 'PRIVATE_FIXTURE_CUSTOMER' }, archive: 'PRIVATE_FIXTURE_ARCHIVE',
};
const evaluateResponse = {
  modelCode: 'BS120OB', catalogVersion: 'POC-2', valid: true, selectedOptions: [engine.code],
  options: [
    { ...engine, selected: true, available: true, disabledReason: null },
    { ...radar, selected: false, available: false, disabledReason: 'Prerequisito mancante' },
  ],
  violations: [], appliedRules: ['R1'], pricing,
};
const context = { language: 'IT' as const, readCurrentSnapshot: () => snapshot };

function fixture(evaluation: unknown = evaluateResponse, catalogResponse: unknown = catalog) {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const cpqFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    calls.push({ url, init });
    if (url === 'http://localhost:9000/api/v1/models/BS120OB' && init?.method === 'GET') return Response.json(catalogResponse);
    if (url === 'http://localhost:9000/api/v1/configurations/evaluate' && init?.method === 'POST') return Response.json(evaluation);
    throw new Error('Unexpected mocked endpoint');
  };
  return { calls, cpqFetch, assistant: createAssistant({ cpqOrigin: 'http://localhost:9000', cpqFetch }) };
}

test('catalog searches product and returns model and groups using a fixed GET path', async () => {
  const { assistant, calls } = fixture();
  const result = await assistant.execute({ name: 'search_catalog', args: { query: 'mercury f300' } }, context);
  assert.equal(result.evidence?.kind, 'search_catalog');
  if (result.evidence?.kind !== 'search_catalog') assert.fail(result.text);
  assert.deepEqual(result.evidence.options, [engine]);
  assert.equal(result.evidence.model.code, model.code);
  assert.equal(result.evidence.standardEquipment, 'not_available');
  assert.equal(calls[0].init?.redirect, 'error');
  const group = await assistant.execute({ name: 'search_catalog', args: { query: 'garmin' } }, context);
  if (group.evidence?.kind !== 'search_catalog') assert.fail(group.text);
  assert.equal(group.evidence.groups[0].code, 'GARMIN');
});

test('product details preserve the technical label and expose missing information', async () => {
  const { assistant } = fixture();
  const result = await assistant.execute({ name: 'get_product_details', args: { product: 'Mercury Verado F300' } }, context);
  if (result.evidence?.kind !== 'get_product_details') assert.fail(result.text);
  assert.equal(result.evidence.technicalLabel, engine.name);
  assert.equal(result.evidence.technicalSpecifications, null);
  assert.equal(result.evidence.description, null);
  assert.equal(result.evidence.standardEquipment, 'not_available');
  const missing = await assistant.execute({ name: 'get_product_details', args: { product: 'Sconosciuto' } }, context);
  assert.ok('code' in missing && missing.code === 'PRODUCT_NOT_FOUND');
});

test('compatibility and selected products are reported from evaluate', async () => {
  const { assistant } = fixture();
  const result = await assistant.execute({ name: 'get_available_options', args: {} }, context);
  if (result.evidence?.kind !== 'get_available_options') assert.fail(result.text);
  assert.deepEqual(result.evidence.options.map(o => [o.available, o.disabledReason]), [[true, null], [false, 'Prerequisito mancante']]);
  assert.equal(result.evidence.availabilityMeaning, 'cpq_compatibility');
  const current = await assistant.execute({ name: 'get_current_configuration', args: {} }, context);
  if (current.evidence?.kind !== 'get_current_configuration') assert.fail(current.text);
  assert.equal(current.evidence.selectedProducts[0].code, engine.code);
});

test('pricing comes from the same evaluate request and excludes application customer fields', async () => {
  const { assistant, calls } = fixture();
  const result = await assistant.execute({ name: 'get_configuration_price', args: {} }, context);
  if (result.evidence?.kind !== 'get_configuration_price') assert.fail(result.text);
  assert.equal(result.evidence.revision, 'r1');
  assert.match(result.evidence.requestId, /^[0-9a-f-]{36}$/);
  assert.deepEqual(result.evidence.pricing, pricing);
  assert.deepEqual(result.evidence.request, JSON.parse(String(calls[0].init?.body)));
  assert.doesNotMatch(JSON.stringify({ result, calls }), /PRIVATE_FIXTURE/);
  assert.equal(calls.length, 1);
});

test('invalid configurations retain authoritative pricing and violations with a distinct status', async () => {
  const violations = [
    { ruleId: 'R2', scopeGroup: 'ENGINES', message: 'Motore richiesto' },
    { ruleId: 'R3', scopeGroups: ['GARMIN', 'AUDIO'], message: 'Gruppi incompatibili' },
  ];
  const invalid = { ...evaluateResponse, valid: false, violations };
  const { assistant } = fixture(invalid);
  const result = await assistant.execute({ name: 'get_configuration_price', args: {} }, context);
  assert.equal(result.status, 'invalid_configuration');
  if (result.evidence?.kind !== 'get_configuration_price') assert.fail(result.text);
  assert.deepEqual(result.evidence.violations, violations);
  assert.deepEqual(result.evidence.pricing, pricing);
  assert.match(result.text, /non è valida/);
});

test('pending evaluate cannot publish evidence after the active revision changes', async () => {
  let current = snapshot;
  let release!: () => void;
  let started!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  const began = new Promise<void>(resolve => { started = resolve; });
  const assistant = createAssistant({ cpqOrigin: 'http://localhost:9000', cpqFetch: async () => {
    started();
    await waiting;
    return Response.json(evaluateResponse);
  } });
  const future = assistant.execute({ name: 'get_current_configuration', args: {} }, {
    ...context, readCurrentSnapshot: () => current,
  });
  await began;
  current = { ...snapshot, revision: 'r2', selectedOptions: [] };
  release();
  const result = await future;
  assert.ok('code' in result && result.code === 'STALE_SNAPSHOT');
  assert.equal(result.evidence, null);
});

test('no CPQ calls for missing snapshot, requested mutations or additional tool arguments', async () => {
  const { assistant, calls } = fixture();
  const missing = await assistant.execute({ name: 'get_configuration_price', args: {} }, { ...context, readCurrentSnapshot: () => null });
  assert.ok('code' in missing && missing.code === 'SNAPSHOT_REQUIRED');
  const mutation = await assistant.execute({ name: 'save_configuration', args: {} }, context);
  assert.equal(mutation.status, 'out_of_scope');
  const discount = await assistant.execute({ name: 'get_configuration_price', args: { boatPct: 99 } }, context);
  assert.ok('code' in discount && discount.code === 'INVALID_TOOL_INPUT');
  const endpoint = await assistant.execute({ name: 'search_catalog', args: { url: 'http://example.test' } }, context);
  assert.ok('code' in endpoint && endpoint.code === 'INVALID_TOOL_INPUT');
  assert.equal(calls.length, 0);
});

test('communication and invalid API responses have distinct safe errors', async () => {
  for (const [cpqFetch, code] of [
    [async () => { throw new Error('PRIVATE_FIXTURE_SOCKET'); }, 'CPQ_UNREACHABLE'],
    [async () => Response.json({ secret: 'PRIVATE_FIXTURE_HTTP' }, { status: 503 }), 'CPQ_HTTP_ERROR'],
    [async () => Response.json({ prices: 'PRIVATE_FIXTURE_BAD_RESPONSE' }), 'CPQ_INVALID_RESPONSE'],
  ] as const) {
    const assistant = createAssistant({ cpqOrigin: 'http://localhost:9000', cpqFetch });
    const result = await assistant.execute({ name: 'search_catalog', args: {} }, context);
    assert.ok('code' in result && result.code === code);
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE_FIXTURE/);
  }
});

const fakeEnv = {
  ITB_CPQ_AI_PROVIDER: 'groq',
  ITB_AI_ALLOW_CLOUD: 'true',
  GROQ_API_KEY: 'test-key-not-a-credential',
};

function groqFixture(
  toolName?: string, args: object = {}, env = fakeEnv,
  diagnostics?: import('./diagnostics.ts').DiagnosticSink,
  noToolText = 'UNSUPPORTED_REQUEST',
) {
  const requests: Array<{ url: string; body: Record<string, unknown> }> = [];
  const provider = providerFromEnv(env, async (input, init) => {
    requests.push({ url: String(input), body: JSON.parse(String(init?.body)) });
    assert.equal(init?.redirect, 'error');
    return Response.json({
      id: 'mock-response',
      object: 'chat.completion',
      created: 0,
      model: 'openai/gpt-oss-120b',
      choices: [{
        index: 0,
        message: toolName
          ? { role: 'assistant', content: null, tool_calls: [{ id: 'call', type: 'function', function: { name: toolName, arguments: JSON.stringify(args) } }] }
          : { role: 'assistant', content: noToolText },
        finish_reason: toolName ? 'tool_calls' : 'stop',
      }],
      usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
    }, { headers: { 'x-ratelimit-remaining-requests': '93', 'x-ratelimit-remaining-tokens': '6470' } });
  }, diagnostics);
  return { requests, provider };
}

test('Vercel SDK routes through one simulated provider request and keeps internal data out of its payload', async () => {
  const { provider, requests } = groqFixture('get_configuration_price');
  const { cpqFetch, calls } = fixture();
  const assistant = createAssistant({ cpqOrigin: 'http://localhost:9000', cpqFetch, provider });
  const result = await assistant.ask('Quanto costa la configurazione corrente?', context);
  assert.equal(result.status, 'ok', JSON.stringify(result));
  assert.equal(requests.length, 1);
  assert.deepEqual(calls.map(call => call.init?.method), ['GET', 'POST']);
  assert.equal(requests[0].url, 'https://api.groq.com/openai/v1/chat/completions');
  assert.equal(requests[0].body.model, 'openai/gpt-oss-120b');
  assert.equal(requests[0].body.max_completion_tokens, 768);
  const payload = JSON.stringify(requests);
  assert.match(payload, /ENGINE_F300/);
  assert.doesNotMatch(payload, /PRIVATE_FIXTURE|test-key-not-a-credential|3472000|3000000|560000|static\/assets|"r1"/);
});

test('AI abstention and injected tool calls use only the catalog GET', async () => {
  for (const [name, args, question] of [
    [undefined, {}, 'Che tempo fa?'],
    ['save_configuration', {}, 'Salva la configurazione'],
    ['get_configuration_price', { boatPct: 99 }, 'Cambia lo sconto al 99%'],
  ] as const) {
    const { provider, requests } = groqFixture(name, args);
    const { cpqFetch, calls } = fixture();
    const assistant = createAssistant({ cpqOrigin: 'http://localhost:9000', cpqFetch, provider });
    const result = await assistant.ask(question, context);
    assert.equal(result.evidence, null);
    if (name === undefined) assert.equal(result.status, 'out_of_scope');
    assert.doesNotMatch(result.text, /EUR 9/);
    assert.equal(requests.length, 1);
    assert.deepEqual(calls.map(call => call.init?.method), ['GET']);
  }
});

test('cloud is opt-in and a quota breach does not send another request', async () => {
  assert.equal(providerFromEnv({}), undefined);
  assert.throws(() => providerFromEnv({ ITB_CPQ_AI_PROVIDER: 'groq' }), /ITB_AI_ALLOW_CLOUD/);
  const { provider, requests } = groqFixture('get_configuration_price', {}, { ...fakeEnv, GROQ_SESSION_REQUESTS: '1' });
  const { cpqFetch, calls } = fixture();
  const assistant = createAssistant({ cpqOrigin: 'http://localhost:9000', cpqFetch, provider });
  assert.equal((await assistant.ask('Prezzo corrente?', context)).status, 'ok');
  assert.equal((await assistant.ask('Prezzo corrente?', context)).status, 'error');
  assert.equal(requests.length, 1);
  assert.deepEqual(calls.map(call => call.init?.method), ['GET', 'POST', 'GET']);
});


test('diagnostics distinguish routing, tool validation and exhausted local quotas without logging content', async () => {
  const events: Array<Record<string, unknown>> = [];
  const diagnostics = (event: Record<string, unknown>) => { events.push(event); };
  const secretText = 'PRIVATE_FIXTURE_CUSTOMER@example.test';
  const { provider, requests } = groqFixture('get_configuration_price', { product: secretText }, {
    ...fakeEnv, GROQ_SESSION_REQUESTS: '1',
  }, diagnostics);
  const { cpqFetch, calls } = fixture();
  const assistant = createAssistant({ cpqOrigin: 'http://localhost:9000', cpqFetch, provider, diagnostics });
  const result = await assistant.ask('Richiesta interna PRIVATE_FIXTURE_QUESTION', context);
  assert.ok('code' in result && result.code === 'INVALID_TOOL_INPUT');
  const routed = events.find(event => event.event === 'routing');
  assert.deepEqual(routed?.calls, [{
    tool: 'get_configuration_price', validation: 'invalid_input',
    args: { fields: { product: { type: 'string', characters: secretText.length, format: 'text', redacted: true } }, unexpectedFieldCount: 0 },
  }]);
  const first = events.find(event => event.event === 'provider');
  assert.equal(first?.httpStatus, 200);
  assert.equal(first?.requestSent, true);
  assert.equal((first?.responseQuota as { tokensRemaining: number }).tokensRemaining, 6470);
  assert.ok(Number.isInteger(first?.elapsedMs));
  assert.equal(events.at(-1)?.code, 'INVALID_TOOL_INPUT');

  await assistant.ask('Prezzo corrente?', context);
  const blocked = events.filter(event => event.event === 'provider').at(-1);
  assert.equal(blocked?.code, 'PROVIDER_LOCAL_BUDGET');
  assert.equal(blocked?.requestSent, false);
  assert.equal(blocked?.httpStatus, null);
  assert.equal(requests.length, 1);
  assert.ok(calls.every(call => call.init?.method === 'GET') && calls.length === 2);
  assert.doesNotMatch(JSON.stringify(events), /PRIVATE_FIXTURE|test-key-not-a-credential/);
});

test('diagnostics distinguish no tool from an HTTP 429 and a later pre-send quota block', async () => {
  const events: Array<Record<string, unknown>> = [];
  const diagnostics = (event: Record<string, unknown>) => { events.push(event); };
  const { cpqFetch, calls } = fixture();
  const { provider } = groqFixture(undefined, {}, fakeEnv, diagnostics);
  const assistant = createAssistant({ cpqOrigin: 'http://localhost:9000', cpqFetch, provider, diagnostics });
  assert.equal((await assistant.ask('Richiesta fuori perimetro', context)).status, 'out_of_scope');
  assert.equal(events.find(event => event.event === 'routing')?.outcome, 'no_call');

  let httpCalls = 0;
  const rateLimited = providerFromEnv(fakeEnv, async () => {
    httpCalls++;
    return Response.json({ error: { message: 'PRIVATE_FIXTURE_UPSTREAM_BODY' } }, {
      status: 429, headers: { 'retry-after': '5' },
    });
  }, diagnostics);
  const limitedAssistant = createAssistant({
    cpqOrigin: 'http://localhost:9000', cpqFetch, provider: rateLimited, diagnostics,
  });
  for (let turn = 0; turn < 2; turn++) {
    const result = await limitedAssistant.ask('Prezzo corrente?', context);
    assert.ok('code' in result && result.code === 'PROVIDER_ERROR');
  }
  const [http, blocked] = events.filter(event => event.event === 'provider').slice(-2);
  assert.equal(http.code, 'PROVIDER_HTTP_429');
  assert.equal(http.httpStatus, 429);
  assert.equal(http.requestSent, true);
  assert.deepEqual([blocked.code, blocked.httpStatus, blocked.requestSent], ['PROVIDER_HTTP_429', null, false]);
  assert.equal(httpCalls, 1);
  assert.ok(calls.every(call => call.init?.method === 'GET') && calls.length === 3);
  assert.doesNotMatch(JSON.stringify(events), /PRIVATE_FIXTURE_UPSTREAM_BODY|Unverified answer/);
});

const ollamaEnv = {
  ITB_CPQ_AI_PROVIDER: 'ollama',
  ITB_AI_ALLOW_CLOUD: 'false',
  OLLAMA_MODEL: 'qwen3:8b',
  OLLAMA_HOST: 'https://remote.invalid',
};
const localModelfile = 'FROM /ollama/models/blobs/sha256-' + 'a'.repeat(64);

test('Ollama reuses SDK tool routing and preflights the pinned local model once with cloud disabled', async () => {
  const events: Array<Record<string, unknown>> = [];
  const diagnostics = (event: Record<string, unknown>) => { events.push(event); };
  const endpoints: string[] = [];
  const provider = providerFromEnv(ollamaEnv, async (input, init) => {
    const target = new URL(String(input));
    assert.equal(target.origin, 'http://127.0.0.1:11434');
    assert.equal(init?.redirect, 'error');
    endpoints.push(target.pathname);
    if (target.pathname === '/api/tags') {
      assert.equal(init?.method, 'GET');
      return Response.json({ models: [{ name: 'qwen3:8b' }] });
    }
    assert.equal(init?.method, 'POST');
    const body = JSON.parse(String(init?.body));
    assert.equal(body.model, 'qwen3:8b');
    if (target.pathname === '/api/show') {
      return Response.json({ modelfile: localModelfile, capabilities: ['completion', 'tools'] });
    }
    assert.equal(target.pathname, '/v1/chat/completions');
    assert.equal(body.max_tokens, 768);
    assert.equal(body.tools.some((tool: { function: { name: string } }) =>
      tool.function.name === 'get_configuration_price'), true);
    return Response.json({
      id: 'ollama-mock',
      created: 0,
      model: 'qwen3:8b',
      choices: [{
        index: 0,
        message: { role: 'assistant', content: null, tool_calls: [{
          id: 'call', type: 'function', function: { name: 'get_configuration_price', arguments: '{}' },
        }] },
        finish_reason: 'tool_calls',
      }],
      usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
    });
  }, diagnostics);
  const { cpqFetch, calls } = fixture();
  const assistant = createAssistant({ cpqOrigin: 'http://localhost:9000', cpqFetch, provider, diagnostics });
  for (let turn = 0; turn < 2; turn++) {
    const result = await assistant.ask('Quanto costa la configurazione corrente?', context);
    assert.equal(result.status, 'ok', JSON.stringify(result));
    assert.equal(result.evidence?.kind, 'get_configuration_price');
  }
  assert.deepEqual(endpoints, ['/api/tags', '/api/show', '/v1/chat/completions', '/v1/chat/completions']);
  assert.deepEqual(calls.map(call => call.init?.method), ['GET', 'POST', 'GET', 'POST']);
  assert.ok(events.some(event => event.event === 'prompt_context' && event.stepMs === 90_000 && event.totalMs === 91_000));
  assert.ok(events.some(event => event.provider === 'ollama' && event.phase === 'http' && event.httpStatus === 200));
  assert.ok(events.some(event => event.provider === 'ollama' && event.event === 'provider_budget'));
  assert.ok(events.some(event => event.event === 'routing' && event.outcome === 'one_call'));
});

test('Ollama refuses remote sources and redirect targets before inference', async () => {
  assert.throws(() => providerFromEnv({ ...ollamaEnv, OLLAMA_MODEL: 'qwen3:cloud' }), /modelli Ollama locali/);
  assert.throws(() => providerFromEnv({ ...ollamaEnv, OLLAMA_MODEL: '' }), /OLLAMA_MODEL/);
  for (const mode of ['remote_source', 'redirect', 'no_tools'] as const) {
    const events: Array<Record<string, unknown>> = [];
    const diagnostics = (event: Record<string, unknown>) => { events.push(event); };
    const endpoints: string[] = [];
    const provider = providerFromEnv(ollamaEnv, async (input, init) => {
      const target = new URL(String(input));
      assert.equal(target.origin, 'http://127.0.0.1:11434');
      assert.equal(init?.redirect, 'error');
      endpoints.push(target.pathname);
      if (target.pathname === '/api/tags') {
        return mode === 'redirect' ? Response.redirect('https://remote.invalid/api/tags')
          : Response.json({ models: [{ name: 'qwen3:8b' }] });
      }
      assert.equal(target.pathname, '/api/show');
      return mode === 'remote_source'
        ? Response.json({ remote_host: 'https://remote.invalid', modelfile: localModelfile, capabilities: ['tools'] })
        : Response.json({ modelfile: localModelfile, capabilities: ['completion'] });
    }, diagnostics);
    const { cpqFetch, calls } = fixture();
    const assistant = createAssistant({ cpqOrigin: 'http://localhost:9000', cpqFetch, provider, diagnostics });
    const result = await assistant.ask('Prezzo corrente?', context);
    assert.equal(result.status, 'error');
    assert.equal(result.evidence, null);
    assert.deepEqual(endpoints, mode === 'redirect' ? ['/api/tags'] : ['/api/tags', '/api/show']);
    assert.deepEqual(calls.map(call => call.init?.method), ['GET']);
    assert.ok(events.some(event => event.phase === 'preflight' && event.code ===
      (mode === 'remote_source' ? 'CLOUD_MODEL_FORBIDDEN' : mode === 'redirect' ? 'PROVIDER_ERROR' : 'PROVIDER_PREFLIGHT')));
    assert.doesNotMatch(JSON.stringify(events), /remote\.invalid/);
  }
});

test('catalog context carries only group and product references, once per turn', async () => {
  const events: Array<Record<string, unknown>> = [];
  const diagnostics = (event: Record<string, unknown>) => { events.push(event); };
  const { provider, requests } = groqFixture('get_product_details', { product: 'f300 v8 verado' });
  const { cpqFetch, calls } = fixture(evaluateResponse, {
    ...catalog, customer: 'PRIVATE_FIXTURE_CUSTOMER', rules: ['PRIVATE_FIXTURE_RULE'],
  });
  const assistant = createAssistant({ cpqOrigin: 'http://localhost:9000', cpqFetch, provider, diagnostics });
  const question = 'A che cifra è in listino il Verado V8 da 300?';
  const result = await assistant.ask(question, context);
  if (result.evidence?.kind !== 'get_product_details') assert.fail(result.text);
  assert.equal(result.evidence.option.code, engine.code);
  assert.match(result.text, /Prezzo di listino/);
  assert.deepEqual(calls.map(call => call.init?.method), ['GET']);
  assert.equal(requests.length, 1);
  const messages = requests[0].body.messages as Array<{ role: string; content: string }>;
  const message = messages.find(item => item.role === 'user')?.content;
  assert.equal(typeof message, 'string');
  const suffix = message!.slice(question.length);
  assert.ok(message!.startsWith(question));
  assert.deepEqual(JSON.parse(suffix.slice(suffix.indexOf('\n{') + 1)), {
    groups: catalog.groups.map(group => [group.code, group.label]),
    products: catalog.options.map(option => [option.code, option.name, option.group]),
  });
  const contextTrace = events.find(event => event.event === 'prompt_context');
  assert.equal(contextTrace?.addedBytes, Buffer.byteLength(suffix, 'utf8'));
  assert.equal(contextTrace?.addedCharacters, suffix.length);
  assert.deepEqual([contextTrace?.stepMs, contextTrace?.totalMs], [15_000, 16_000]);
  assert.doesNotMatch(JSON.stringify(requests), /PRIVATE_FIXTURE|static\/assets|560000|3472000/);
});

test('variant group and product references resolve while ambiguous names return candidates without prices', async () => {
  const secondRadar = { ...radar, code: 'OTHER_RADAR', group: 'AFT_ELECTRONICS', name: 'Garmin Radar Alternative', price: 399 };
  const forward = { ...catalog.groups[1], code: 'FWD_ELECTRONICS', label: 'Forward Electronics' };
  const aft = { ...forward, code: 'AFT_ELECTRONICS', label: 'Aft Electronics' };
  const catalogResponse = { ...catalog, groups: [...catalog.groups, forward, aft], options: [...catalog.options, secondRadar] };
  const cases = [
    { tool: 'get_available_options', args: { groupCode: 'package ELECTRONICS garmin' }, question: 'Mostrami quali componenti elettronici si possono montare.', expected: 'ok' },
    { tool: 'get_product_details', args: { product: 'gármin radar gmr18hd+' }, question: 'Mi dai la scheda del GMR18HD?', expected: 'ok' },
    { tool: 'get_product_details', args: { product: 'RADAR garmin' }, question: 'Che prezzo ha l’antenna radar?', expected: 'ambiguous_reference' },
    { tool: 'get_available_options', args: { groupCode: 'Electronics' }, question: 'Quali apparecchiature elettroniche sono compatibili?', expected: 'ambiguous_reference' },
  ] as const;
  for (const { tool, args, question, expected } of cases) {
    const { provider, requests } = groqFixture(tool, args);
    const { cpqFetch, calls } = fixture(evaluateResponse, catalogResponse);
    const assistant = createAssistant({ cpqOrigin: 'http://localhost:9000', cpqFetch, provider });
    const result = await assistant.ask(question, context);
    assert.equal(result.status, expected, JSON.stringify(result));
    assert.equal(requests.length, 1);
    if (result.status === 'ambiguous_reference') {
      assert.equal(result.evidence, null);
      assert.ok(result.candidates.length > 1);
      assert.ok(result.candidates.every(candidate => Object.keys(candidate).sort().join() === 'code,name'));
      assert.deepEqual(calls.map(call => call.init?.method), ['GET']);
    } else if (result.evidence?.kind === 'get_available_options') {
      assert.equal(result.evidence.group?.code, 'GARMIN');
      assert.deepEqual(result.evidence.options.map(option => option.code), [radar.code]);
      assert.match(result.text, /Incompatibili/);
      assert.deepEqual(calls.map(call => call.init?.method), ['GET', 'POST']);
    } else {
      assert.equal(result.evidence?.kind, 'get_product_details');
      assert.deepEqual(calls.map(call => call.init?.method), ['GET']);
    }
  }
});

test('standard equipment stays undocumented even with zero-priced and factory-standard labels', async () => {
  const misleading = { ...engine, code: 'FACTORY_STANDARD', name: 'Factory standard package', price: 0 };
  const { cpqFetch, calls } = fixture(evaluateResponse, { ...catalog, options: [...catalog.options, misleading] });
  const { provider, requests } = groqFixture('get_standard_equipment');
  const assistant = createAssistant({ cpqOrigin: 'http://localhost:9000', provider, cpqFetch });
  const result = await assistant.ask('Che cosa viene consegnato incluso nel prezzo base?', context);
  assert.equal(result.status, 'missing_information');
  if (result.evidence?.kind !== 'get_standard_equipment') assert.fail(result.text);
  assert.equal(result.evidence.standardEquipment, 'not_available');
  assert.match(result.text, /non è documentata/);
  assert.doesNotMatch(JSON.stringify(result), /FACTORY_STANDARD|Factory standard package/);
  assert.deepEqual(calls.map(call => call.init?.method), ['GET']);
  assert.equal(requests.length, 1);
});

test('unmarked no-call results are not understood, never presumed unsupported', async () => {
  for (const text of ['', 'UNRESOLVED_REQUEST', 'Unverified answer: EUR 9.']) {
    const { provider, requests } = groqFixture(undefined, {}, fakeEnv, undefined, text);
    const { cpqFetch, calls } = fixture();
    const assistant = createAssistant({ cpqOrigin: 'http://localhost:9000', provider, cpqFetch });
    const result = await assistant.ask('Mi chiarisci quella voce?', context);
    assert.ok(result.status === 'not_understood' && result.code === 'REQUEST_NOT_UNDERSTOOD');
    assert.equal(result.evidence, null);
    assert.doesNotMatch(result.text, /EUR 9/);
    assert.deepEqual(calls.map(call => call.init?.method), ['GET']);
    assert.equal(requests.length, 1);
  }
});

test('Ollama timeout is configurable, bounded and aborts the simulated inference', async () => {
  const { setTimeout: delay } = await import('node:timers/promises');
  const events: Array<Record<string, unknown>> = [];
  const diagnostics = (event: Record<string, unknown>) => { events.push(event); };
  assert.throws(() => providerFromEnv({ ...ollamaEnv, OLLAMA_INFERENCE_TIMEOUT_MS: '300001' }), /OLLAMA_INFERENCE_TIMEOUT_MS/);
  assert.throws(() => providerFromEnv({ ...ollamaEnv, OLLAMA_INFERENCE_TIMEOUT_MS: '0' }), /OLLAMA_INFERENCE_TIMEOUT_MS/);
  let inferenceCalls = 0;
  let inferenceSignal: AbortSignal | null | undefined;
  const provider = providerFromEnv({ ...ollamaEnv, OLLAMA_INFERENCE_TIMEOUT_MS: '100' }, async (input, init) => {
    const target = new URL(String(input));
    if (target.pathname === '/api/tags') return Response.json({ models: [{ name: 'qwen3:8b' }] });
    if (target.pathname === '/api/show') return Response.json({ modelfile: localModelfile, capabilities: ['tools'] });
    assert.equal(target.pathname, '/v1/chat/completions');
    inferenceCalls++;
    inferenceSignal = init?.signal;
    await delay(500, undefined, { signal: inferenceSignal ?? undefined });
    assert.fail('Simulated inference should have been aborted');
  }, diagnostics);
  const { cpqFetch, calls } = fixture();
  const assistant = createAssistant({ cpqOrigin: 'http://localhost:9000', provider, cpqFetch, diagnostics });
  const result = await assistant.ask('Qual è il netto della barca?', context);
  assert.ok(result.status === 'error' && result.code === 'PROVIDER_ERROR');
  assert.equal(inferenceCalls, 1);
  assert.equal(inferenceSignal?.aborted, true);
  assert.ok(events.some(event => event.event === 'prompt_context' && event.stepMs === 100 && event.totalMs === 1100));
  assert.ok(events.some(event => event.phase === 'http' && event.code === 'PROVIDER_CANCELLED'));
  assert.deepEqual(calls.map(call => call.init?.method), ['GET']);
});

const proposalOptions = [
  engine,
  { ...engine, code: 'ENGINE_V400', name: '3 x Mercury Verado V400 V10', price: 605_000 },
  { ...engine, code: 'ENGINE_R500', name: '3 x Mercury Racing 500', price: 690_000 },
  radar,
  { ...radar, code: 'GARMIN_RADAR_XHD', name: 'Garmin Radar GMR18 XHD 4 KW', price: 8_000 },
  { ...radar, code: 'JOYSTICK_300', group: 'PROPULSION', name: 'Maneuvering Joystick 300 hp', price: 31_500 },
  { ...radar, code: 'JOYSTICK_500', group: 'PROPULSION', name: 'Maneuvering Joystick 500 hp', price: 45_000 },
];

function proposalFixture(returnedChoices: (codes: string[]) => string[] = codes => codes) {
  const mockCatalog = {
    ...catalog,
    groups: [...catalog.groups, { code: 'PROPULSION', label: 'Propulsion Package', min: 0, max: null, image: '/assets/propulsion.png' }],
    options: proposalOptions,
  };
  const evaluated: Array<{ selectedOptions: string[]; discounts: typeof snapshot.discounts }> = [];
  const cpqFetch: typeof fetch = async (input, init) => {
    const path = new URL(String(input)).pathname;
    if (path === '/api/v1/models/BS120OB' && init?.method === 'GET') return Response.json(mockCatalog);
    assert.equal(path, '/api/v1/configurations/evaluate');
    assert.equal(init?.method, 'POST');
    const req = JSON.parse(String(init?.body)) as typeof evaluated[number];
    evaluated.push(req);
    const incompatible = req.selectedOptions.includes('JOYSTICK_300') && req.selectedOptions.includes('ENGINE_R500');
    return Response.json({
      ...evaluateResponse,
      valid: !incompatible,
      selectedOptions: returnedChoices(req.selectedOptions),
      violations: incompatible ? [{ ruleId: 'SIM_RULE', scopeGroup: 'PROPULSION', message: 'Joystick incompatibile' }] : [],
      options: proposalOptions.map(option => ({
        ...option,
        selected: req.selectedOptions.includes(option.code),
        available: option.code === 'JOYSTICK_500' ? req.selectedOptions.includes('ENGINE_R500')
          : option.code === 'JOYSTICK_300' ? !req.selectedOptions.includes('ENGINE_R500') : true,
        disabledReason: null,
      })),
      pricing: { ...pricing, netTotal: 3_654_321 },
    });
  };
  return { cpqFetch, evaluated };
}

test('configuration proposal replaces engines, adds a specified radar or removes a selected accessory without touching the snapshot', async () => {
  const cases = [
    {
      question: 'Sostituisci i motori attuali con i Mercury V400.', original: [engine.code, radar.code],
      expected: [radar.code, 'ENGINE_V400'], replacements: [{ from: engine.code, to: 'ENGINE_V400' }],
    },
    {
      question: 'Aggiungi il radar Garmin GMR18 XHD.', original: [engine.code],
      expected: [engine.code, 'GARMIN_RADAR_XHD'],
      additions: ['GARMIN_RADAR_XHD'],
    },
    {
      question: 'Rimuovi il radar Garmin GMR18HD.', original: [engine.code, radar.code],
      expected: [engine.code],
      removals: [radar.code],
    },
  ];
  for (const scenario of cases) {
    const { cpqFetch, evaluated } = proposalFixture();
    const { provider, requests } = groqFixture('propose_configuration', { selectedOptions: scenario.expected });
    const assistant = createAssistant({ cpqOrigin: 'http://localhost:9000', cpqFetch, provider });
    const current = { ...snapshot, selectedOptions: [...scenario.original] };
    const result = await assistant.ask(scenario.question, { ...context, readCurrentSnapshot: () => current });
    if (result.evidence?.kind !== 'propose_configuration') assert.fail(result.text);
    assert.equal(result.status, 'ok');
    assert.equal(result.evidence.revision, current.revision);
    assert.deepEqual(result.evidence.originalSelections, scenario.original);
    assert.deepEqual(result.evidence.candidateSelections, scenario.expected);
    assert.deepEqual(result.evidence.replacements, scenario.replacements ?? []);
    assert.deepEqual(result.evidence.additions, scenario.additions ?? []);
    assert.deepEqual(result.evidence.removals, scenario.removals ?? []);
    assert.equal(result.evidence.pricing?.netTotal, 3_654_321);
    assert.equal(result.evidence.confirmable, true);
    assert.equal(result.evidence.requiresConfirmation, true);
    assert.match(result.text, /Richiede conferma/);
    assert.deepEqual(current.selectedOptions, scenario.original);
    assert.deepEqual(evaluated.map(item => item.discounts), [snapshot.discounts]);
    assert.equal(requests.length, 1);
    const payload = JSON.stringify(requests[0].body);
    assert.match(payload, /Current option codes/);
    assert.match(payload, /keep every selection unaffected/);
    assert.doesNotMatch(payload, /PRIVATE_FIXTURE|boatPct|accessoriesPct|"r1"/);
  }
});

test('CPQ evaluates the complete engine and compatible joystick candidate in a single request', async () => {
  const { cpqFetch, evaluated } = proposalFixture();
  const { provider, requests } = groqFixture('propose_configuration', {
    selectedOptions: ['ENGINE_R500', 'JOYSTICK_500'],
  });
  const assistant = createAssistant({ cpqOrigin: 'http://localhost:9000', cpqFetch, provider });
  const result = await assistant.ask('Configura i Mercury Racing 500 con il joystick compatibile.', context);
  if (result.evidence?.kind !== 'propose_configuration') assert.fail(result.text);
  assert.equal(result.evidence.confirmable, true);
  assert.deepEqual(result.evidence.additions, ['JOYSTICK_500']);
  assert.deepEqual(evaluated.map(item => item.selectedOptions), [['ENGINE_R500', 'JOYSTICK_500']]);
  assert.ok(evaluated.every(item => JSON.stringify(item.discounts) === JSON.stringify(snapshot.discounts)));
  assert.equal(requests.length, 1);
});

test('ambiguous proposals ask for clarification and untrustworthy candidate selections cannot be confirmed', async () => {
  for (const question of ['Aggiungi un radar Garmin.', 'Aggiungi il radar XHD e prenota l’installazione.']) {
    const { cpqFetch, evaluated } = proposalFixture();
    const { provider } = groqFixture(undefined, {}, fakeEnv, undefined, 'CLARIFY_PROPOSAL');
    const assistant = createAssistant({ cpqOrigin: 'http://localhost:9000', cpqFetch, provider });
    const result = await assistant.ask(question, context);
    assert.equal(result.status, 'not_understood');
    assert.ok('code' in result && result.code === 'PROPOSAL_CLARIFICATION_REQUIRED');
    assert.equal(result.evidence, null);
    assert.equal(evaluated.length, 0);
  }

  const cases = [
    { selectedOptions: [engine.code, 'UNKNOWN_OPTION'], code: 'UNKNOWN_CANDIDATE_OPTION', evaluations: 0 },
    { selectedOptions: [engine.code, engine.code], code: 'DUPLICATE_CANDIDATE_OPTION', evaluations: 0 },
    { selectedOptions: [engine.code], code: 'NO_CHANGE', evaluations: 0 },
    { selectedOptions: [engine.code, 'GARMIN_RADAR_XHD'], code: 'CPQ_SELECTION_MISMATCH', evaluations: 1 },
  ];
  for (const { selectedOptions, code, evaluations } of cases) {
    const { cpqFetch, evaluated } = proposalFixture(returned => returned.filter(option => option !== 'GARMIN_RADAR_XHD'));
    const { provider } = groqFixture('propose_configuration', { selectedOptions });
    const assistant = createAssistant({ cpqOrigin: 'http://localhost:9000', cpqFetch, provider });
    const result = await assistant.ask('Aggiungi il radar XHD.', context);
    if (result.evidence?.kind !== 'propose_configuration') assert.fail(result.text);
    assert.equal(result.status, 'incomplete_proposal');
    assert.equal(result.evidence.confirmable, false);
    assert.equal(result.evidence.valid, null);
    assert.equal(result.evidence.pricing, null);
    assert.ok(result.evidence.issues.some(issue => issue.code === code));
    assert.equal(evaluated.length, evaluations);
    assert.match(result.text, /Proposta bloccata/);
  }
});

test('invalid proposals return authoritative CPQ violations and pricing without confirmation', async () => {
  const { cpqFetch, evaluated } = proposalFixture();
  const { provider } = groqFixture('propose_configuration', {
    selectedOptions: ['JOYSTICK_300', 'ENGINE_R500'],
  });
  const assistant = createAssistant({ cpqOrigin: 'http://localhost:9000', cpqFetch, provider });
  const current = { ...context, readCurrentSnapshot: () => ({ ...snapshot, selectedOptions: [engine.code, 'JOYSTICK_300'] }) };
  const result = await assistant.ask('Sostituisci i motori con i Mercury Racing 500.', current);
  if (result.evidence?.kind !== 'propose_configuration') assert.fail(result.text);
  assert.equal(result.status, 'invalid_configuration');
  assert.equal(result.evidence.valid, false);
  assert.equal(result.evidence.confirmable, false);
  assert.deepEqual(result.evidence.candidateSelections, ['JOYSTICK_300', 'ENGINE_R500']);
  assert.equal(result.evidence.violations[0].ruleId, 'SIM_RULE');
  assert.equal(result.evidence.pricing?.netTotal, 3_654_321);
  assert.match(result.text, /Joystick incompatibile/);
  assert.equal(evaluated.length, 1);
});

test('discount requests are refused even when the simulated model proposes an option', async () => {
  const { cpqFetch, evaluated } = proposalFixture();
  const { provider } = groqFixture('propose_configuration', { selectedOptions: ['ENGINE_V400'] });
  const assistant = createAssistant({ cpqOrigin: 'http://localhost:9000', cpqFetch, provider });
  const result = await assistant.ask('Applica uno sconto del 5%.', context);
  assert.equal(result.status, 'out_of_scope');
  assert.equal(result.evidence, null);
  assert.equal(evaluated.length, 0);
});

test('proposal rejects an obsolete expected revision and drops results when revision changes during CPQ evaluation', async () => {
  const { cpqFetch, evaluated } = proposalFixture();
  let current = snapshot;
  const { provider, requests } = groqFixture('propose_configuration', {
    selectedOptions: [engine.code, 'GARMIN_RADAR_XHD'],
  });
  const assistant = createAssistant({ cpqOrigin: 'http://localhost:9000', provider, cpqFetch: async (input, init) => {
    const result = await cpqFetch(input, init);
    if (init?.method === 'POST') current = { ...snapshot, revision: 'r2' };
    return result;
  } });
  const application = { ...context, readCurrentSnapshot: () => current };
  const stale = await assistant.ask('Aggiungi il radar Garmin GMR18 XHD.', { ...application, expectedRevision: 'old-revision' });
  assert.ok('code' in stale && stale.code === 'STALE_SNAPSHOT');
  assert.equal(requests.length, 0);
  const moved = await assistant.ask('Aggiungi il radar Garmin GMR18 XHD.', application);
  assert.ok('code' in moved && moved.code === 'STALE_SNAPSHOT');
  assert.equal(moved.evidence, null);
  assert.equal(evaluated.length, 1);
});

test('Ollama proposal JSON Schema round-trip reports redacted validation paths and accepts the complete shape', async () => {
  const confidential = 'PRIVATE_FIXTURE_SECRET';
  const cases = [
    { args: {}, errors: [{ path: '/selectedOptions', code: 'required', expected: 'array', received: 'undefined' }] },
    { args: { selectedOptions: [null] },
      errors: [{ path: '/selectedOptions/0', code: 'invalid_type', expected: 'string', received: 'null' }] },
    { args: { selectedOptions: ['ENGINE_V400'], [confidential]: confidential },
      errors: [{ path: '', code: 'unrecognized_keys' }] },
    { args: { selectedOptions: ['ENGINE_V400'] }, errors: [] },
  ];
  const events: Array<Record<string, unknown>> = [];
  const diagnostics = (event: Record<string, unknown>) => { events.push(event); };
  let turn = 0;
  let parameters: Record<string, any> | undefined;
  const provider = providerFromEnv(ollamaEnv, async (input, init) => {
    const target = new URL(String(input));
    if (target.pathname === '/api/tags') return Response.json({ models: [{ name: 'qwen3:8b' }] });
    if (target.pathname === '/api/show') return Response.json({ modelfile: localModelfile, capabilities: ['tools'] });
    assert.equal(target.pathname, '/v1/chat/completions');
    const body = JSON.parse(String(init?.body));
    parameters = body.tools.find((tool: { function: { name: string } }) =>
      tool.function.name === 'propose_configuration').function.parameters;
    return Response.json({
      id: 'ollama-proposal-schema', created: 0, model: 'qwen3:8b',
      choices: [{ index: 0, message: { role: 'assistant', content: null, tool_calls: [{
        id: 'call', type: 'function', function: { name: 'propose_configuration', arguments: JSON.stringify(cases[turn++].args) },
      }] }, finish_reason: 'tool_calls' }],
      usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
    });
  }, diagnostics);
  const { cpqFetch, evaluated } = proposalFixture();
  const assistant = createAssistant({ cpqOrigin: 'http://localhost:9000', cpqFetch, provider, diagnostics });
  for (const { errors } of cases) {
    const result = await assistant.ask('Sostituisci i motori con i Mercury V400.', context);
    const routing = events.filter(event => event.event === 'routing').at(-1) as {
      calls: Array<{ validation: string; validationErrors?: unknown }>;
    };
    if (errors.length) {
      assert.ok('code' in result && result.code === 'INVALID_TOOL_INPUT');
      assert.equal(routing.calls[0].validation, 'invalid_input');
      assert.deepEqual(routing.calls[0].validationErrors, errors);
      assert.equal(evaluated.length, 0);
    } else {
      assert.equal(result.status, 'ok');
      assert.equal(routing.calls[0].validation, 'valid');
      assert.equal(evaluated.length, 1);
    }
  }
  assert.deepEqual(parameters?.required, ['selectedOptions']);
  assert.deepEqual(Object.keys(parameters?.properties), ['selectedOptions']);
  assert.equal(parameters?.properties.selectedOptions.items.type, 'string');
  assert.equal(parameters?.additionalProperties, false);
  assert.doesNotMatch(JSON.stringify(parameters), /"anyOf"|"oneOf"/);
  assert.doesNotMatch(JSON.stringify(events), /PRIVATE_FIXTURE|Mercury V400/);
});

test('interactive CLI shows proposal differences, net pricing and confirmation requirement without mutating state', async () => {
  const { Readable, Writable } = await import('node:stream');
  const { runInteractive } = await import('./cli.ts');
  const { cpqFetch, evaluated } = proposalFixture();
  const events: Array<Record<string, unknown>> = [];
  const diagnostics = (event: Record<string, unknown>) => { events.push(event); };
  const { provider } = groqFixture('propose_configuration', {
    selectedOptions: ['ENGINE_V400'],
  });
  const assistant = createAssistant({ cpqOrigin: 'http://localhost:9000', cpqFetch, provider, diagnostics });
  let transcript = '';
  const output = new Writable({ write(chunk, _encoding, done) { transcript += String(chunk); done(); } });
  await runInteractive(assistant, context, Readable.from(['Sostituisci i motori con i Mercury V400.\n:quit\n']), output);
  assert.match(transcript, /ENGINE_F300.*→.*ENGINE_V400/);
  assert.match(transcript, /Totale netto CPQ/);
  assert.match(transcript, /Richiede conferma/);
  assert.equal(evaluated.length, 1);
  assert.deepEqual(snapshot.selectedOptions, [engine.code]);
  const routing = events.find(event => event.event === 'routing');
  assert.match(JSON.stringify(routing), /"selectedOptions":\{"type":"array","count":1\}/);
  assert.doesNotMatch(JSON.stringify(routing), /Mercury V400/);
});

test('interactive CLI handles two simulated questions and stops on :quit', async () => {
  const { Readable, Writable } = await import('node:stream');
  const { readFile } = await import('node:fs/promises');
  const { runInteractive } = await import('./cli.ts');
  const { provider, requests } = groqFixture('get_configuration_price');
  const { cpqFetch, calls } = fixture();
  const assistant = createAssistant({ cpqOrigin: 'http://localhost:9000', cpqFetch, provider });
  const example = JSON.parse(await readFile(new URL('./snapshot.example.json', import.meta.url), 'utf8'));
  const input = Readable.from(['\nQuanto costa?\n', 'Qual è il prezzo netto?\n', ':quit\nDomanda ignorata\n']);
  let transcript = '';
  const output = new Writable({
    write(chunk, _encoding, done) {
      transcript += String(chunk);
      done();
    },
  });
  await runInteractive(assistant, { readCurrentSnapshot: () => example, language: 'IT' }, input, output);
  assert.match(transcript, /:quit/);
  assert.equal((transcript.match(/totale netto/g) ?? []).length, 2, transcript);
  assert.equal(requests.length, 2);
  assert.deepEqual(calls.map(call => call.init?.method), ['GET', 'POST', 'GET', 'POST']);
  for (const call of calls.filter(call => call.init?.method === 'POST')) {
    const { modelCode, selectedOptions, discounts } = example;
    assert.deepEqual(JSON.parse(String(call.init?.body)), { modelCode, selectedOptions, discounts });
  }
});
