const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const base = 'ENGINE_F300';
const radar = 'GARMIN_RADAR_XHD';
const other = 'GARMIN_DISPLAY';
const options = [
  { code: base, group: 'ENGINES', name: 'Mercury F300' },
  { code: radar, group: 'GARMIN', name: 'Radar Garmin XHD' },
  { code: other, group: 'GARMIN', name: 'Display Garmin' },
];
const settle = () => new Promise(resolve => setImmediate(resolve));

class Element {
  constructor() {
    this.children = [];
    this.listeners = new Map();
    this.classes = new Set();
    this.classList = { toggle: (name, enabled) => enabled ? this.classes.add(name) : this.classes.delete(name) };
    this.dataset = {};
    this.value = '';
  }
  get firstElementChild() { return this.children[0]; }
  append(node) { node.parent = this; this.children.push(node); }
  remove() { this.parent.children.splice(this.parent.children.indexOf(this), 1); }
  focus() {}
  setAttribute() {}
  addEventListener(type, handler) {
    const listeners = this.listeners.get(type) ?? [];
    listeners.push(handler);
    this.listeners.set(type, listeners);
  }
  dispatchEvent(event) { void this.emit(event.type); }
  async emit(type) {
    for (const handler of this.listeners.get(type) ?? []) await handler({ preventDefault() {} });
  }
}

function evaluation(codes, valid = true) {
  return {
    valid, modelCode: 'BS120OB', catalogVersion: 'demo', selectedOptions: codes,
    options: options.map(option => ({ ...option, available: true, selected: codes.includes(option.code) })),
    pricing: { netTotal: 125, currency: 'EUR' }, violations: [],
  };
}

function fixture() {
  const elements = new Map();
  function element(id) {
    if (!elements.has(id)) elements.set(id, new Element());
    return elements.get(id);
  }
  function queue() {
    const entries = [];
    return {
      entries,
      fetch(payload) {
        return new Promise(resolve => entries.push({ payload, reply: body => resolve(Response.json(body)) }));
      },
    };
  }
  const ai = queue();
  const cpq = queue();
  const sandbox = vm.createContext({
    document: {
      getElementById: element, createElement: () => new Element(),
      querySelector: key => element(key.slice(1)),
    },
    window: new Element(), Event, AbortSignal,
    localStorage: { getItem: () => 'IT', setItem() {} },
    fetch: (url, init) => {
      const body = JSON.parse(init.body);
      if (url === '/api/v1/configurations/evaluate') return cpq.fetch(body);
      assert.equal(url, 'http://127.0.0.1:8001/assistant/chat');
      return ai.fetch(body);
    },
    catalogFixture: { model: { code: 'BS120OB', catalogVersion: 'demo' },
      groups: [{ code: 'ENGINES', max: 1 }, { code: 'GARMIN', max: null }], options },
    initialEvaluation: evaluation([base]),
    renderCount: 0,
  });
  const run = script => vm.runInContext(script, sandbox);
  const app = readFileSync(join(__dirname, 'app/static/app.js'), 'utf8');
  assert.match(app, /init\(\);\s*$/);
  run(app.replace(/init\(\);\s*$/, ''));
  run(`
    catalog = catalogFixture; selected = [initialEvaluation.selectedOptions[0]];
    result = initialEvaluation; guidedEvaluationReady = true;
    discounts = { boatPct: 5, accessoriesPct: 2 }; currentSavedCode = 'KEEP';
    render = () => renderCount++;
  `);
  element('guidedAiPanel').hidden = true;
  element('guidedAiPanel').dataset.endpoint = 'http://127.0.0.1:8001/assistant/chat';
  element('firstName').value = 'PRIVATE_FIXTURE';
  run(readFileSync(join(__dirname, 'app/static/guided-ai.js'), 'utf8'));
  const current = () => JSON.parse(run('JSON.stringify({ selected, result, discounts, currentSavedCode, renderCount })'));
  const ask = question => {
    element('guidedAiQuestion').value = question;
    return element('guidedAiForm').emit('submit');
  };
  const proposal = (request, changes = {}) => ({
    status: 'ok', text: 'Test',
    evidence: { kind: 'propose_configuration', revision: request.snapshot.revision, modelCode: 'BS120OB',
      catalogVersion: 'demo', originalSelections: request.snapshot.selectedOptions, candidateSelections: [base, radar],
      additions: [radar], removals: [], replacements: [], optionReferences: options,
      confirmable: true, valid: true, pricing: { netTotal: 125, currency: 'EUR' }, violations: [], issues: [], ...changes },
  });
  const lastMessage = () => element('guidedAiMessages').children.at(-1);
  function button(text) {
    const node = lastMessage().children.flatMap(child => [child, ...child.children]).find(child => child.textContent === text);
    assert.ok(node, 'Expected button ' + text);
    return node;
  }
  return { ai, cpq, run, current, ask, proposal, element, lastMessage, button };
}

test('Guided toggles its layout, hides technical codes and separates quota messages', async () => {
  const h = fixture();
  await h.element('guidedAiOpen').emit('click');
  assert.equal(h.element('guidedAiPanel').hidden, false);
  assert.ok(h.element('guidedWorkspace').classes.has('guided-ai-open'));
  await h.element('guidedAiClose').emit('click');
  assert.equal(h.element('guidedAiPanel').hidden, true);
  assert.ok(!h.element('guidedWorkspace').classes.has('guided-ai-open'));

  const first = h.ask('Quali radar avete?');
  h.ai.entries[0].reply({ text: 'Radar Garmin XHD (GARMIN_RADAR_XHD)', evidence: { kind: 'search_catalog', options: [options[1]] } });
  await first;
  assert.equal(h.lastMessage().children[0].textContent, 'Radar Garmin XHD');
  assert.match(h.lastMessage().className, /message-assistant/);
  const codes = ['PROVIDER_QUOTA_TEMPORARY', 'PROVIDER_QUOTA_DAILY'];
  for (const [index, code] of codes.entries()) {
    const next = h.ask('Qual è il totale?');
    h.ai.entries[index + 1].reply({ code, text: 'Provider error', evidence: null });
    await next;
    assert.match(h.lastMessage().children[0].textContent, index ? /giornaliera/ : /temporaneamente/);
  }
});

test('Guided confirms a structured proposal and the next turn carries only safe references', async () => {
  const h = fixture();
  const turn = h.ask('Aggiungi il radar XHD');
  const request = h.ai.entries[0];
  assert.deepEqual(Object.keys(request.payload.snapshot).sort(), ['discounts', 'language', 'modelCode', 'revision', 'selectedOptions']);
  request.reply(h.proposal(request.payload));
  await turn;
  const prices = h.lastMessage().children.find(child => child.className === 'guided-ai-prices');
  assert.deepEqual(prices.children.map(row => row.children[0].textContent), ['Totale corrente', 'Totale proposto', 'Variazione']);
  const apply = h.button('Applica').emit('click');
  assert.deepEqual(h.current().selected, [base]);
  assert.deepEqual(h.cpq.entries[0].payload.discounts, { boatPct: 5, accessoriesPct: 2 });
  h.cpq.entries[0].reply(evaluation([base, radar]));
  await apply;
  assert.deepEqual(h.current().selected, [base, radar]);
  assert.equal(h.current().currentSavedCode, 'KEEP');
  assert.equal(h.element('firstName').value, 'PRIVATE_FIXTURE');
  assert.equal(h.current().renderCount, 1);
  assert.equal(h.button('Applica').hidden, true);
  const next = h.ask('Quanto costa adesso?');
  const nextRequest = h.ai.entries[1];
  assert.deepEqual(nextRequest.payload.history, [{ state: 'applied', codes: [radar] }]);
  assert.deepEqual(nextRequest.payload.snapshot.selectedOptions, [base, radar]);
  assert.doesNotMatch(JSON.stringify(nextRequest.payload), /PRIVATE_FIXTURE|Aggiungi il radar/);
  nextRequest.reply({ text: 'Prezzo corrente', evidence: null });
  await next;
});

test('Guided rejection never evaluates and a rejected proposal is not applied context', async () => {
  const h = fixture();
  const turn = h.ask('Aggiungi il radar');
  h.ai.entries[0].reply(h.proposal(h.ai.entries[0].payload));
  await turn;
  await h.button('Rifiuta').emit('click');
  assert.equal(h.cpq.entries.length, 0);
  assert.deepEqual(h.current().selected, [base]);
  const next = h.ask('Mostrami il prezzo');
  assert.deepEqual(h.ai.entries[1].payload.history, [{ state: 'rejected', codes: [radar] }]);
  h.ai.entries[1].reply({ text: 'Prezzo', evidence: null });
  await next;
});

test('Guided blocks invalid proposals and retains state when confirmation validation fails', async () => {
  const h = fixture();
  const invalid = h.ask('Prova il radar');
  h.ai.entries[0].reply(h.proposal(h.ai.entries[0].payload, {
    confirmable: false, valid: false, violations: [{ message: 'Incompatibile' }],
  }));
  await invalid;
  assert.equal(h.cpq.entries.length, 0);
  assert.equal(h.button('Applica').hidden, true);
  const turn = h.ask('Aggiungi il radar XHD');
  h.ai.entries[1].reply(h.proposal(h.ai.entries[1].payload));
  await turn;
  const apply = h.button('Applica').emit('click');
  h.cpq.entries[0].reply(evaluation([base, radar], false));
  await apply;
  assert.deepEqual(h.current().selected, [base]);
  assert.equal(h.current().renderCount, 0);
  assert.match(h.element('guidedAiStatus').textContent, /non ha confermato/);
});

test('Guided discards an AI response superseded by manual configuration changes', async () => {
  const h = fixture();
  const turn = h.ask('Aggiungi il radar');
  h.run(`toggle('${other}')`);
  h.cpq.entries[0].reply(evaluation([base, other]));
  await settle();
  h.ai.entries[0].reply(h.proposal(h.ai.entries[0].payload));
  await turn;
  assert.deepEqual(h.current().selected, [base, other]);
  assert.match(h.element('guidedAiStatus').textContent, /cambiata/);
  assert.equal(h.cpq.entries.length, 1);
});

test('Guided drops out-of-order CPQ evaluations, including a confirmed proposal superseded manually', async () => {
  const h = fixture();
  h.run(`toggle('${other}'); toggle('${radar}')`);
  h.cpq.entries[1].reply(evaluation([base, other, radar]));
  await settle();
  h.cpq.entries[0].reply(evaluation([base, other]));
  await settle();
  assert.deepEqual(h.current().result.selectedOptions, [base, other, radar]);
  assert.equal(h.current().renderCount, 1);

  const turn = h.ask('Lascia soltanto il radar con i motori');
  h.ai.entries[0].reply(h.proposal(h.ai.entries[0].payload));
  await turn;
  const apply = h.button('Applica').emit('click');
  h.run(`toggle('${radar}')`);
  h.cpq.entries[3].reply(evaluation([base, other]));
  await settle();
  h.cpq.entries[2].reply(evaluation([base, radar]));
  await apply;
  assert.deepEqual(h.current().selected, [base, other]);
  assert.deepEqual(h.current().result.selectedOptions, [base, other]);
  assert.match(h.element('guidedAiStatus').textContent, /cambiata/);
});

test('Guided refuses to send known customer data typed into chat', async () => {
  const h = fixture();
  await h.ask('Mostra qualcosa per PRIVATE_FIXTURE');
  assert.equal(h.ai.entries.length, 0);
  assert.equal(h.element('guidedAiMessages').children.length, 0);
  assert.match(h.element('guidedAiStatus').textContent, /dati personali o cliente/);
});

