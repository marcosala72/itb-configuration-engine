import assert from 'node:assert/strict';
import test from 'node:test';
import { createAssistant, providerFromEnv } from './index.ts';

const cpqOrigin = 'http://127.0.0.1:8000';
const model = {
  code: 'BS120OB', name: 'Black Shiver 120 Outboard', catalogVersion: 'POC-2',
  currency: 'EUR', hero: '', basePrice: 3_000_000, defaultEngineCode: 'OPTION_1',
};
const groups = [{ code: 'GARMIN', label: 'Garmin Electronics', min: 0, max: null, image: '' }];
const options = Array.from({ length: 60 }, (_, i) => ({
  code: 'OPTION_' + (i + 1), group: 'GARMIN',
  name: 'Garmin electronics component with option description ' + (i + 1), price: 100, image: '',
}));
const snapshot = {
  modelCode: 'BS120OB', revision: 'demo', language: 'IT',
  selectedOptions: ['OPTION_1'], discounts: { boatPct: 0, accessoriesPct: 0 },
};
const env = { ITB_CPQ_AI_PROVIDER: 'groq', ITB_AI_ALLOW_CLOUD: 'true', GROQ_API_KEY: 'test-key-not-a-credential' };

function fixture(
  quota: (request: number) => Record<string, string>,
  settings: NodeJS.ProcessEnv = env,
  clock?: Parameters<typeof providerFromEnv>[3],
) {
  const events: Array<Record<string, unknown>> = [];
  let sent = 0;
  let usage: number | undefined = 1754;
  const provider = providerFromEnv(settings, async () => Response.json({
    id: 'mock', model: 'openai/gpt-oss-120b', created: 0,
    choices: [{ index: 0, finish_reason: 'tool_calls', message: { role: 'assistant', content: null, tool_calls: [{
      id: 'call', type: 'function', function: { name: 'search_catalog', arguments: '{"query":"Garmin"}' },
    }] } }],
    ...(usage === undefined ? {} : { usage: { prompt_tokens: usage, completion_tokens: 163, total_tokens: usage + 163 } }),
  }, { headers: quota(++sent) }), event => { events.push(event); }, clock);
  const assistant = createAssistant({ cpqOrigin, provider, cpqFetch: async () => Response.json({ model, groups, options }) });
  return {
    ask: (question = 'Quali accessori Garmin avete?') => assistant.ask(question, { language: 'IT', readCurrentSnapshot: () => snapshot }),
    last: () => events.at(-1), sent: () => sent, setUsage: (value: number | undefined) => { usage = value; },
  };
}

test('Groq allows a follow-up that fits TPM using actual prompt usage from the same request shape', async () => {
  const fake = fixture(() => ({
    'x-ratelimit-limit-tokens': '8000', 'x-ratelimit-remaining-tokens': '6182',
    'x-ratelimit-reset-tokens': '13.635s', 'x-ratelimit-remaining-requests': '52',
  }));
  assert.equal((await fake.ask()).status, 'ok');
  assert.ok(Number(fake.last()?.estimatedTokens) > 8000);
  const next = await fake.ask('Elencami gli accessori Garmin.');
  assert.equal(next.status, 'ok', JSON.stringify(fake.last()));
  assert.equal(fake.sent(), 2);
  assert.ok(Number(fake.last()?.estimatedTokens) < 6182);
});

test('Groq blocks temporary and daily exhaustion until their matching reset', async () => {
  for (const window of ['token', 'request'] as const) {
    let time = 0;
    const fake = fixture(() => window === 'token' ? {
      'x-ratelimit-limit-tokens': '8000', 'x-ratelimit-remaining-tokens': '0', 'x-ratelimit-reset-tokens': '2s',
      'x-ratelimit-remaining-requests': '52',
    } : {
      'x-ratelimit-limit-tokens': '8000', 'x-ratelimit-remaining-tokens': '6182',
      'x-ratelimit-remaining-requests': '0', 'x-ratelimit-reset-requests': '5s',
    }, env, { now: () => time, wait: async () => assert.fail('Default max wait is zero') });
    assert.equal((await fake.ask()).status, 'ok');
    const blocked = await fake.ask();
    assert.ok('code' in blocked && blocked.code === (window === 'token' ? 'PROVIDER_QUOTA_TEMPORARY' : 'PROVIDER_QUOTA_DAILY'));
    assert.equal(fake.last()?.requestSent, false);
    assert.equal(fake.sent(), 1);
    time = window === 'token' ? 2000 : 5000;
    assert.equal((await fake.ask()).status, 'ok');
    assert.equal(fake.sent(), 2);
  }
});

test('Groq can wait for one reset within the configured maximum and keeps a conservative estimate without usage', async () => {
  let time = 0;
  let waits = 0;
  const fake = fixture(() => ({
    'x-ratelimit-limit-tokens': '8000', 'x-ratelimit-remaining-tokens': '0', 'x-ratelimit-reset-tokens': '250ms',
  }), { ...env, GROQ_MAX_RATE_WAIT_MS: '500' }, {
    now: () => time, wait: async ms => { waits++; time += ms; },
  });
  assert.equal((await fake.ask()).status, 'ok');
  assert.equal((await fake.ask()).status, 'ok');
  assert.equal(fake.last()?.waitMs, 250);
  assert.equal(waits, 1);

  const unmeasured = fixture(() => ({
    'x-ratelimit-limit-tokens': '8000', 'x-ratelimit-remaining-tokens': '6182', 'x-ratelimit-reset-tokens': '2s',
  }));
  unmeasured.setUsage(undefined);
  assert.equal((await unmeasured.ask()).status, 'ok');
  const blocked = await unmeasured.ask();
  assert.ok('code' in blocked && blocked.code === 'PROVIDER_REQUEST_TOO_LARGE_FOR_QUOTA');
  assert.equal(unmeasured.last()?.estimation, 'bytes');
  assert.equal(unmeasured.sent(), 1);
});
