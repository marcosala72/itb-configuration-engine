(() => {
  const byId = id => document.getElementById(id);
  const panel = byId('guidedAiPanel');
  const workspace = byId('guidedWorkspace');
  const openButton = byId('guidedAiOpen');
  const closeButton = byId('guidedAiClose');
  const form = byId('guidedAiForm');
  const questionInput = byId('guidedAiQuestion');
  const send = byId('guidedAiSend');
  const messages = byId('guidedAiMessages');
  const status = byId('guidedAiStatus');
  const history = [];
  const cards = [];
  let asking = false;
  let applying = false;
  let notice = '';

  const words = {
    IT: {
      title: 'Assistente AI', close: 'Chiudi', question: 'Domanda', send: 'Invia',
      privacy: 'Non inserire dati personali o cliente.', pending: 'In attesa di conferma', applied: 'Applicata',
      rejected: 'Rifiutata', obsolete: 'Superata', blocked: 'Non applicabile', apply: 'Applica', reject: 'Rifiuta',
      additions: 'Aggiunte', removals: 'Rimozioni', replacements: 'Sostituzioni', candidate: 'Configurazione proposta',
      valid: 'Configurazione valida secondo il CPQ', invalid: 'Configurazione non valida', unevaluated: 'Valutazione finale non disponibile',
      current: 'Totale corrente', proposed: 'Totale proposto', delta: 'Variazione',
      quotaWait: 'Quota Groq temporaneamente esaurita. Attendi il reset prima di riprovare.',
      quotaDaily: 'Quota giornaliera Groq esaurita.', quotaStopped: 'Sessione Groq bloccata. Dopo il reset, riavvia l’assistente.',
      net: 'Totale netto CPQ', violations: 'Violazioni CPQ', issues: 'Motivi del blocco', waiting: 'Elaborazione…', applying: 'Verifica della configurazione…',
      stale: 'La configurazione è cambiata. Ripeti la richiesta.', unavailable: 'Attendi una valutazione CPQ aggiornata.',
      error: 'Errore dell’assistente o del CPQ. Riprova.', invalidApply: 'Il CPQ non ha confermato la proposta. Nessuna modifica applicata.',
      personal: 'Rimuovi dalla domanda i dati personali o cliente.', you: 'Tu',
    },
    EN: {
      title: 'AI assistant', close: 'Close', question: 'Question', send: 'Send',
      privacy: 'Do not enter customer or personal data.', pending: 'Awaiting confirmation', applied: 'Applied',
      rejected: 'Rejected', obsolete: 'Outdated', blocked: 'Cannot apply', apply: 'Apply', reject: 'Reject',
      additions: 'Additions', removals: 'Removals', replacements: 'Replacements', candidate: 'Proposed configuration',
      valid: 'Configuration valid according to CPQ', invalid: 'Invalid configuration', unevaluated: 'Final evaluation unavailable',
      current: 'Current total', proposed: 'Proposed total', delta: 'Difference',
      quotaWait: 'Temporary Groq quota exhausted. Wait for the reset before trying again.',
      quotaDaily: 'Daily Groq quota exhausted.', quotaStopped: 'Groq session stopped. Restart the assistant after the reset.',
      net: 'CPQ net total', violations: 'CPQ violations', issues: 'Blocking issues', waiting: 'Working…', applying: 'Checking the configuration…',
      stale: 'The configuration changed. Submit the request again.', unavailable: 'Wait for a current CPQ evaluation.',
      error: 'Assistant or CPQ error. Try again.', invalidApply: 'CPQ did not confirm the proposal. No changes were applied.',
      personal: 'Remove personal or customer data from the question.', you: 'You',
    },
  };
  const labels = () => words[uiLanguage] ?? words.EN;

  function append(parent, tag, text) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    parent.append(node);
    return node;
  }

  function addMessage(text, user = false) {
    while (messages.children.length >= 24) {
      const oldest = messages.firstElementChild;
      const index = cards.findIndex(card => card.node === oldest);
      if (index >= 0) cards.splice(index, 1);
      oldest.remove();
    }
    const node = append(messages, 'article');
    node.className = 'guided-ai-message guided-ai-message-' + (user ? 'user' : 'assistant');
    if (user) append(node, 'strong', labels().you);
    if (text) append(node, 'p', text);
    messages.scrollTop = messages.scrollHeight;
    return node;
  }

  function remember(state, codes, revision) {
    const safeCodes = [...new Set(codes)].filter(code => catalog?.options.some(option => option.code === code)).slice(0, 16);
    const turn = { state, codes: safeCodes, revision };
    if (safeCodes.length) {
      history.push(turn);
      if (history.length > 6) history.shift();
    }
    return turn;
  }

  function references(evidence, candidates = []) {
    if (!evidence) return candidates.map(option => option.code);
    if (evidence.kind === 'propose_configuration') {
      return [...evidence.additions, ...evidence.replacements.map(change => change.to), ...evidence.removals];
    }
    if (evidence.kind === 'get_product_details') return [evidence.option.code];
    return (evidence.options ?? evidence.selectedProducts ?? []).map(option => option.code);
  }

  function refresh() {
    const t = labels();
    const snapshot = readGuidedAiSnapshot();
    openButton.textContent = t.title;
    closeButton.textContent = t.close;
    byId('guidedAiTitle').textContent = t.title;
    byId('guidedAiLabel').textContent = t.question;
    byId('guidedAiPrivacy').textContent = t.privacy;
    send.textContent = t.send;
    send.disabled = asking || applying || !snapshot;
    status.textContent = (applying ? t.applying : asking ? t.waiting : t[notice]) ?? '';
    status.setAttribute('aria-busy', String(asking || applying));
    for (const turn of history) {
      if (turn.state === 'pending' && snapshot && !applying && snapshot.revision !== turn.revision) turn.state = 'obsolete';
    }
    for (const card of cards) {
      if (card.state === 'pending' && snapshot && !card.applying && snapshot.revision !== card.proposal.revision) {
        card.state = card.turn.state = 'obsolete';
      }
      card.badge.textContent = t[card.state];
      card.apply.textContent = t.apply;
      card.reject.textContent = t.reject;
      card.actions.hidden = card.state !== 'pending';
      card.apply.hidden = card.reject.hidden = card.actions.hidden;
      card.apply.disabled = !snapshot || asking || applying;
      card.reject.disabled = card.state !== 'pending' || card.applying;
    }
  }

  function proposalCard(proposal, current) {
    const t = labels();
    const node = addMessage();
    const names = new Map(proposal.optionReferences.map(option => [option.code, option.name]));
    const name = code => names.get(code) ?? (uiLanguage === 'IT' ? 'Opzione sconosciuta' : 'Unknown option');
    function list(title, entries) {
      if (!entries.length) return;
      append(node, 'strong', title);
      const items = append(node, 'ul');
      for (const item of entries) append(items, 'li', item);
    }
    append(node, 'h3', t.candidate);
    list(t.additions, proposal.additions.map(name));
    list(t.removals, proposal.removals.map(name));
    list(t.replacements, proposal.replacements.map(change => name(change.from) + ' → ' + name(change.to)));
    append(node, 'p', proposal.valid === true ? t.valid : proposal.valid === false ? t.invalid : t.unevaluated);
    list(t.violations, proposal.violations.map(item => item.message));
    if (proposal.issues.length) append(node, 'p', t.issues + ' · ' + t.blocked);
    const proposed = proposal.pricing;
    if (proposed && Number.isFinite(proposed.netTotal)) {
      const locale = uiLanguage === 'IT' ? 'it-IT' : 'en-GB';
      const currency = { style: 'currency', currency: proposed.currency };
      const format = new Intl.NumberFormat(locale, currency);
      const prices = append(node, 'dl');
      prices.className = 'guided-ai-prices';
      function price(label, value) {
        const row = append(prices, 'div');
        append(row, 'dt', label);
        append(row, 'dd', value);
      }
      const comparable = current?.catalogVersion === proposal.catalogVersion &&
        current.pricing?.currency === proposed.currency && Number.isFinite(current.pricing.netTotal);
      if (comparable) price(t.current, format.format(current.pricing.netTotal));
      price(t.proposed, format.format(proposed.netTotal));
      if (comparable) {
        const delta = Math.round(proposed.netTotal * 100) - Math.round(current.pricing.netTotal * 100);
        price(t.delta, new Intl.NumberFormat(locale, { ...currency, signDisplay: 'exceptZero' }).format(delta / 100));
      }
    }
    const turn = remember(proposal.confirmable ? 'pending' : 'discussed', references(proposal), proposal.revision);
    const badge = append(node, 'strong');
    const actions = append(node, 'div');
    actions.className = 'guided-ai-actions';
    const apply = append(actions, 'button', t.apply);
    const reject = append(actions, 'button', t.reject);
    apply.className = 'guided-ai-primary';
    reject.className = 'guided-ai-secondary';
    apply.type = reject.type = 'button';
    apply.hidden = reject.hidden = !proposal.confirmable;
    const card = { node, proposal, badge, actions, apply, reject, turn, state: proposal.confirmable ? 'pending' : 'blocked', applying: false };
    cards.push(card);
    messages.scrollTop = messages.scrollHeight;

    apply.addEventListener('click', async () => {
      if (card.state !== 'pending' || applying || asking) return;
      applying = card.applying = true;
      notice = '';
      refresh();
      try {
        await applyGuidedAiProposal(proposal);
        card.state = turn.state = 'applied';
      } catch (error) {
        if (error.message === 'STALE_SNAPSHOT' || readGuidedAiSnapshot()?.revision !== proposal.revision) {
          card.state = turn.state = 'obsolete';
          notice = 'stale';
        } else if (error.message === 'INVALID_PROPOSAL') {
          card.state = 'blocked';
          turn.state = 'obsolete';
          notice = 'invalidApply';
        } else notice = 'error';
      } finally {
        applying = card.applying = false;
        refresh();
      }
    });
    reject.addEventListener('click', () => {
      if (card.state !== 'pending' || card.applying) return;
      card.state = turn.state = 'rejected';
      refresh();
    });
  }

  function containsCustomerData(question) {
    const normalized = value => value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    const text = ' ' + normalized(question) + ' ';
    return /[\w.%+-]+@[\w.-]+\.[a-z]{2,}/i.test(question) ||
      ['firstName', 'lastName', 'company', 'configurationName'].some(id => {
        const value = normalized(byId(id)?.value ?? '');
        return value.length >= 2 && text.includes(' ' + value + ' ');
      });
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (asking || applying) return;
    const question = questionInput.value.trim();
    const snapshot = readGuidedAiSnapshot();
    if (!question) return;
    if (!snapshot || containsCustomerData(question)) {
      notice = snapshot ? 'personal' : 'unavailable';
      refresh();
      return;
    }
    const currentPrice = result?.valid ? { catalogVersion: result.catalogVersion, pricing: { ...result.pricing } } : null;
    asking = true;
    notice = '';
    questionInput.value = '';
    addMessage(question, true);
    refresh();
    try {
      const response = await fetch(panel.dataset.endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, redirect: 'error', credentials: 'omit',
        body: JSON.stringify({ question, snapshot, history: history.map(({ state, codes }) => ({ state, codes })) }),
        signal: AbortSignal.timeout(115_000),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.code ?? 'ASSISTANT_HTTP_ERROR');
      if (readGuidedAiSnapshot()?.revision !== snapshot.revision) {
        notice = 'stale';
        return;
      }
      const evidence = body.evidence;
      function displayResponse() {
        const t = labels();
        if (body.code === 'PROVIDER_QUOTA_TEMPORARY') return t.quotaWait;
        if (body.code === 'PROVIDER_QUOTA_DAILY') return t.quotaDaily;
        if (body.code === 'PROVIDER_QUOTA_SESSION_STOPPED') return t.quotaStopped;
        // Presentation only. Evidence and history retain all codes.
        const codes = new Set((catalog?.options ?? []).map(option => option.code));
        return body.text?.replace(/\s*\(([\w-]+)\)/g, (match, code) => codes.has(code) ? '' : match) ?? t.error;
      }
      if (evidence?.kind === 'propose_configuration' && evidence.revision === snapshot.revision) {
        proposalCard(evidence, currentPrice);
      } else {
        addMessage(displayResponse());
        remember('discussed', references(evidence, body.candidates ?? []));
      }
    } catch {
      notice = readGuidedAiSnapshot()?.revision === snapshot.revision ? 'error' : 'stale';
    } finally {
      asking = false;
      refresh();
    }
  });

  function show(visible) {
    panel.hidden = !visible;
    workspace.classList.toggle('guided-ai-open', visible);
    openButton.setAttribute('aria-expanded', String(visible));
    (visible ? questionInput : openButton).focus();
    refresh();
  }

  questionInput.addEventListener('keydown', event => {
    if (
      event.key === 'Enter' &&
      !event.shiftKey &&
      !event.isComposing
    ) {
      event.preventDefault();
      if (!send.disabled) form.requestSubmit();
    }
  });
  openButton.addEventListener('click', () => show(panel.hidden));
  closeButton.addEventListener('click', () => show(false));
  panel.addEventListener('keydown', event => { if (event.key === 'Escape') show(false); });
  window.addEventListener('guided-configuration-change', refresh);
  refresh();
})();

