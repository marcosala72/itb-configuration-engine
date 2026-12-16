import type { Reference } from './catalog-context.ts';
import type { Evidence } from './tools.ts';

type Language = 'IT' | 'EN';
const select = (language: Language, italian: string, english: string) => language === 'IT' ? italian : english;

const errors: Record<string, [string, string]> = {
  OUT_OF_SCOPE: ['Questa richiesta non è supportata. Posso consultare il CPQ o valutare una proposta senza applicarla.', 'This request is unsupported. I can read CPQ or evaluate a proposal without applying it.'],
  REQUEST_NOT_UNDERSTOOD: ['Non ho individuato la consultazione richiesta. Puoi indicare il prodotto, il gruppo o il dato che cerchi?', 'I could not identify the right lookup. Can you specify the product, group, or information you need?'],
  PROPOSAL_CLARIFICATION_REQUIRED: ['Per preparare la proposta, specifica il modello o l’opzione esatta e quali selezioni vuoi cambiare.', 'To prepare a proposal, specify the exact model or option and which selections you want to change.'],
  INVALID_TOOL_INPUT: ['I parametri della consultazione non sono validi.', 'The lookup arguments are invalid.'],
  INVALID_QUESTION: ['La domanda è vuota o troppo lunga.', 'The question is empty or too long.'],
  SNAPSHOT_REQUIRED: ['La configurazione corrente non è disponibile.', 'The current configuration is unavailable.'],
  INVALID_SNAPSHOT: ['Lo snapshot della configurazione non è valido.', 'The configuration snapshot is invalid.'],
  STALE_SNAPSHOT: ['La configurazione è cambiata durante la richiesta.', 'The configuration changed during the request.'],
  PRODUCT_NOT_FOUND: ['Prodotto non trovato nel catalogo.', 'Product not found in the catalog.'],
  PRODUCT_AMBIGUOUS: ['Il nome corrisponde a più prodotti. Specifica il codice esatto.', 'The name matches several products. Specify the exact product code.'],
  GROUP_NOT_FOUND: ['Gruppo non trovato nel catalogo.', 'Group not found in the catalog.'],
  GROUP_AMBIGUOUS: ['Il riferimento corrisponde a più gruppi. Specifica il codice esatto.', 'The reference matches several groups. Specify the exact group code.'],
  CPQ_UNREACHABLE: ['Il collegamento al CPQ non è riuscito.', 'Could not connect to CPQ.'],
  CPQ_HTTP_ERROR: ['Il CPQ ha restituito un errore HTTP.', 'CPQ returned an HTTP error.'],
  CPQ_INVALID_RESPONSE: ['La risposta ricevuta dal CPQ non è valida.', 'The CPQ response is invalid.'],
  PROVIDER_QUOTA_TEMPORARY: ['Quota temporaneamente esaurita. Attendi il reset prima di riprovare.', 'Temporary quota exhausted. Wait for the reset before trying again.'],
  PROVIDER_QUOTA_DAILY: ['Quota giornaliera Groq esaurita.', 'Daily Groq quota exhausted.'],
  PROVIDER_QUOTA_SESSION_STOPPED: ['Groq ha fermato la sessione per quota. Attendi il reset e riavvia l’assistente.', 'Groq stopped the session on quota. Wait for the reset and restart the assistant.'],
  PROVIDER_REQUEST_TOO_LARGE_FOR_QUOTA: ['La richiesta supera la quota token stimata per finestra.', 'The request exceeds the estimated token budget per window.'],
  PROVIDER_LOCAL_BUSY: ['Una richiesta Groq è già in corso. Riprova quando termina.', 'A Groq request is already in progress. Try again when it finishes.'],
  PROVIDER_DISABLED: ['Il provider AI è disattivato.', 'The AI provider is disabled.'],
  PROVIDER_ERROR: ['Il provider AI non ha completato la richiesta.', 'The AI provider did not complete the request.'],
};

function section(title: string, items: Reference[], language: Language) {
  if (!items.length) return '';
  const shown = items.slice(0, 8).map(item => `- ${item.name} (${item.code})`);
  if (items.length > shown.length) {
    const more = items.length - shown.length;
    shown.push(select(language, `- Altri risultati: ${more}`, `- More results: ${more}`));
  }
  return [title, ...shown].join('\n');
}

export function errorText(code: string, language: Language, candidates: Reference[] = []) {
  const [it, en] = errors[code] ?? errors.PROVIDER_ERROR;
  const list = section(select(language, 'Corrispondenze', 'Matches'), candidates, language);
  return [select(language, it, en), list].filter(Boolean).join('\n\n');
}

export function evidenceText(evidence: Evidence, language: Language) {
  const say = (it: string, en: string) => select(language, it, en);
  const invalid = 'valid' in evidence && evidence.valid === false
    ? say('La configurazione non è valida secondo il CPQ. ', 'The configuration is invalid according to CPQ. ')
    : '';
  const currency = new Intl.NumberFormat(language === 'IT' ? 'it-IT' : 'en-GB', {
    style: 'currency', currency: 'EUR',
  });

  switch (evidence.kind) {
    case 'search_catalog': {
      if (!evidence.options.length) {
        return say('Non ho trovato prodotti corrispondenti nel catalogo.', 'I found no matching products in the catalog.');
      }
      const money = new Intl.NumberFormat(language === 'IT' ? 'it-IT' : 'en-GB', {
        style: 'currency', currency: evidence.model.currency,
      });
      const products = evidence.options.slice(0, 8).map(option =>
        `- ${option.name} — ${money.format(option.price)}`);
      if (evidence.options.length > products.length) {
        products.push(say(`Altri prodotti: ${evidence.options.length - products.length}.`,
          `More products: ${evidence.options.length - products.length}.`));
      }
      return [say('Ecco le opzioni a catalogo, con i relativi prezzi di listino:',
        'Here are the catalog options and their list prices:'), products.join('\n'),
        say('Vuoi approfondire una di queste opzioni?', 'Would you like to explore one of these options?')].join('\n\n');
    }
    case 'get_product_details': {
      const price = currency.format(evidence.option.price);
      return [
        say(`Prodotto: ${evidence.technicalLabel} (${evidence.option.code})`,
          `Product: ${evidence.technicalLabel} (${evidence.option.code})`),
        evidence.group ? say(`Gruppo: ${evidence.group.label}`, `Group: ${evidence.group.label}`) : '',
        say(`Prezzo di listino: ${price}`, `List price: ${price}`),
        say('Informazioni mancanti\n- Specifiche tecniche aggiuntive\n- Descrizione estesa\n- Inclusione nella dotazione di serie',
          'Missing information\n- Additional technical specifications\n- Extended description\n- Inclusion as standard equipment'),
      ].filter(Boolean).join('\n\n');
    }
    case 'get_standard_equipment':
      return say(`La dotazione di serie di ${evidence.modelName} non è documentata nel catalogo CPQ.`,
        `The CPQ catalog does not document the standard equipment for ${evidence.modelName}.`);
    case 'get_available_options': {
      const available = evidence.options.filter(option => option.available);
      const unavailable = evidence.options.filter(option => !option.available);
      return [
        invalid.trim(),
        evidence.group ? say(`Gruppo: ${evidence.group.label}`, `Group: ${evidence.group.label}`) : '',
        say(`Opzioni compatibili secondo il CPQ: ${available.length} su ${evidence.options.length}.`,
          `Compatible options according to CPQ: ${available.length} of ${evidence.options.length}.`),
        section(say('Compatibili', 'Compatible'), available, language),
        section(say('Incompatibili', 'Incompatible'), unavailable, language),
        say('Informazioni mancanti\n- Disponibilità di magazzino.', 'Missing information\n- Stock availability.'),
      ].filter(Boolean).join('\n\n');
    }
    case 'get_current_configuration': {
      const names = evidence.selectedProducts.map(option => option.name).join(', ');
      return invalid + (names ? say(`Selezioni correnti: ${names}.`, `Current selections: ${names}.`)
        : say('La configurazione è senza selezioni.', 'The configuration has no selections.'));
    }
    case 'propose_configuration': {
      const byCode = new Map(evidence.optionReferences.map(item => [item.code, item.name]));
      const label = (code: string) => byCode.has(code) ? `${byCode.get(code)} (${code})` : code;
      const list = (codes: string[]) => codes.length ? codes.map(label).join(', ') : '—';
      const reasons = {
        UNKNOWN_SNAPSHOT_OPTION: say('Opzione corrente assente dal catalogo', 'Current option is missing from the catalog'),
        UNKNOWN_CANDIDATE_OPTION: say('Opzione proposta assente dal catalogo', 'Proposed option is missing from the catalog'),
        DUPLICATE_CANDIDATE_OPTION: say('La proposta contiene codici duplicati', 'The proposal contains duplicate codes'),
        CPQ_SELECTION_MISMATCH: say('Il CPQ ha restituito una selezione diversa dalla candidata', 'CPQ returned a different selection'),
        CPQ_CATALOG_CHANGED: say('Il catalogo è cambiato durante la valutazione', 'The catalog changed during evaluation'),
        UNAVAILABLE_SELECTION: say('Il CPQ indica almeno una selezione indisponibile', 'CPQ reports at least one unavailable selection'),
        NO_CHANGE: say('Nessuna variazione da proporre', 'There is no change to propose'),
      };
      return [
        say(`Proposta sulla revisione ${evidence.revision}`, `Proposal for revision ${evidence.revision}`),
        say(`Originale: ${list(evidence.originalSelections)}\nCandidata: ${list(evidence.candidateSelections)}`,
          `Original: ${list(evidence.originalSelections)}\nCandidate: ${list(evidence.candidateSelections)}`),
        say(`Aggiunte: ${list(evidence.additions)}\nRimozioni: ${list(evidence.removals)}`,
          `Additions: ${list(evidence.additions)}\nRemovals: ${list(evidence.removals)}`),
        evidence.replacements.length
          ? [say('Sostituzioni', 'Replacements'), ...evidence.replacements.map(item => `- ${label(item.from)} → ${label(item.to)}`)].join('\n') : '',
        evidence.valid === null ? say('Candidata senza valutazione CPQ finale.', 'No final CPQ evaluation for the candidate.')
          : evidence.valid ? say('Configurazione valida secondo il CPQ.', 'Configuration valid according to CPQ.') : invalid.trim(),
        evidence.violations.map(item => '- ' + item.message).join('\n'),
        evidence.pricing ? say(`Totale netto CPQ: ${currency.format(evidence.pricing.netTotal)}`,
          `CPQ net total: ${currency.format(evidence.pricing.netTotal)}`) : '',
        evidence.issues.map(issue => {
          const note = issue.reference ? ' — ' + issue.reference : '';
          return '- ' + reasons[issue.code] + note;
        }).join('\n'),
        evidence.confirmable ? say('Richiede conferma. Nessuna modifica applicata.', 'Confirmation required. No changes were applied.')
          : say('Proposta bloccata. Nessuna modifica applicata.', 'Proposal blocked. No changes were applied.'),
      ].filter(Boolean).join('\n\n');
    }
    case 'get_configuration_price': {
      const net = currency.format(evidence.pricing.netTotal);
      const discount = currency.format(evidence.pricing.discountTotal);
      return invalid + say(
        `Il totale netto della tua configurazione è ${net}.${evidence.pricing.discountTotal ? ` Sconto complessivo: ${discount}.` : ''}`,
        `CPQ reports a net total of ${net}, with a total discount of ${discount}.`,
      );
    }
  }
}
