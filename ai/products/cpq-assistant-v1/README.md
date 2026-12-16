# ITB Assistente commerciale V1

Componente TypeScript lato server per il modello `BS120OB`. La demo locale della Guided è verificata con il CPQ a `cef83f5f6a44ec1c917dc80b0d4a1cb04e8987dc` e catalogo `POC-2`. Il contratto conserva il flag `provisional` per l’integrazione di demo.

## Prova locale

Da `ITB_AI_Lab\products\cpq-assistant-v1`, con Node.js 24, usare un CPQ locale già in esecuzione o eseguire i test riproducibili con risposte simulate.

```powershell
node --test assistant.test.ts
node cli.ts --help

$env:ITB_CPQ_ORIGIN = 'http://127.0.0.1:8000'
node cli.ts search_catalog
'{"product":"ENGINE_F300"}' | ForEach-Object { node cli.ts get_product_details $_ }
node cli.ts get_available_options '{}' snapshot.example.json
node cli.ts get_current_configuration '{}' snapshot.example.json
node cli.ts get_configuration_price '{}' snapshot.example.json
```

Per una ricerca con filtro in PowerShell, il passaggio dell’argomento JSON richiede PowerShell 7.3+ con il passaggio degli argomenti nativi attivo. Gli esempi di sola lettura funzionano anche senza provider AI. Lo snapshot di esempio è una selezione sintetica e non rappresenta una sessione Guided o Professional.

Le tre dipendenze SDK sono dichiarate con le stesse versioni dell’esperimento. Se i moduli non sono installati nel prodotto, il loader usa i moduli già installati in `experiments/vercel-ai-sdk/node_modules`. I test simulano anche il percorso SDK/Groq con un trasporto iniettato e non richiedono credenziali.

## Sessione interattiva

Da `ITB_AI_Lab\products\cpq-assistant-v1`, con il CPQ locale in esecuzione:

```powershell
$env:ITB_CPQ_ORIGIN = 'http://127.0.0.1:8000'
$env:ITB_CPQ_AI_PROVIDER = 'groq'
$env:ITB_AI_ALLOW_CLOUD = 'true'
$env:GROQ_MODEL = 'openai/gpt-oss-120b'
if (-not $env:GROQ_API_KEY) {
    $env:GROQ_API_KEY = [System.Net.NetworkCredential]::new('', (Read-Host 'Chiave API Groq' -AsSecureString)).Password
}
node .\cli.ts --interactive
```

La modalità interattiva usa `snapshot.example.json` dalla cartella del componente. Puoi chiedere «Quanto costa la configurazione corrente?» e uscire con `:quit`. Ogni domanda non vuota è inviata a Groq, senza cronologia. Inserisci solo domande prive di dati personali o riservati. Il comando avvia una sessione reale se il provider è abilitato.


Per il collaudo diagnostico, avvia `node .\cli.ts --interactive --diagnostics` con le stesse variabili. La CLI emette eventi JSON su stderr con numero di chiamate, strumento noto, struttura degli argomenti, validazione SDK, esito applicativo, codice di trasporto, status HTTP, quote e tempi. I valori testuali degli argomenti restano oscurati anche quando sembrano codici. Compaiono solo tipo, lunghezza e forma. Non vengono inclusi testo della domanda, risposte grezze, chiavi o ragionamenti. I codici `PROVIDER_HTTP_*` derivano dallo status HTTP. Il corpo di errore remoto rimane escluso. `requestSent` indica che il trasporto HTTP è stato invocato, anche quando manca una risposta. `responseQuota` viene dalla risposta corrente; `budget.lastQuota` indica l'ultimo insieme di header osservato nella sessione.

### Sessione locale con Ollama

Da `ITB_AI_Lab\products\cpq-assistant-v1`, con il CPQ locale e Ollama in esecuzione e il modello già installato:

```powershell
$env:ITB_CPQ_ORIGIN = 'http://127.0.0.1:8000'
$env:ITB_CPQ_AI_PROVIDER = 'ollama'
$env:ITB_AI_ALLOW_CLOUD = 'false'
$env:OLLAMA_MODEL = 'qwen3:8b'
$env:OLLAMA_INFERENCE_TIMEOUT_MS = '90000'
node .\cli.ts --interactive --diagnostics
```

Il ramo Ollama usa l'adapter OpenAI-compatible `3.0.106` già installato nell'esperimento SDK. Il trasporto contatta esclusivamente `127.0.0.1:11434` e rifiuta i redirect. Il preflight alla prima domanda verifica la presenza del modello, la sorgente locale e le capacità dichiarate. Le prove simulate coprono il protocollo, mentre il funzionamento con la versione e il template di Ollama locali va verificato nell'ambiente di collaudo. `OLLAMA_INFERENCE_TIMEOUT_MS` è il timeout SDK dello step e accetta da 1 a 300.000 ms. Il predefinito è 90.000 ms e il limite totale SDK è lo step più 1.000 ms. Il limite complessivo della singola chiamata SDK include il preflight alla prima domanda. I limiti Groq restano 15.000 ms per step e 16.000 ms complessivi, con il timeout HTTP di 15.000 ms.

Per provare una proposta in linguaggio naturale usa «Sostituisci i motori attuali con i Mercury V400» o «Configura i Mercury Racing 500 con il joystick compatibile». La sessione continua sempre dallo snapshot di partenza. Per simulare una rimozione puoi passare un file snapshot con l'accessorio già selezionato tramite `node .\cli.ts --interactive --diagnostics .\snapshot.json`.

## Demo Guided locale

Nel worktree del CPQ avvia il backend esistente con l'interprete già installato nella checkout originale. La directory di lavoro determina quale codice CPQ viene servito.

```powershell
Set-Location 'C:\Users\Salam\.codex\worktrees\ai-guided\ITB_Configuration_Engine'
$python = 'C:\Users\Salam\OneDrive - OTS S.p.a\Progetti\Salesforce\ITB\ITBAI\ITB_Configuration_Engine\.venv\Scripts\python.exe'
& $python -B -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

In un secondo terminale, con Ollama locale già in esecuzione e il modello già presente:

```powershell
Set-Location 'C:\Users\Salam\OneDrive - OTS S.p.a\Progetti\Salesforce\ITB\ITBAI\ITB_AI_Lab\products\cpq-assistant-v1'
$env:ITB_CPQ_ORIGIN = 'http://127.0.0.1:8000'
$env:ITB_GUIDED_ORIGIN = 'http://127.0.0.1:8000'
$env:ITB_ASSISTANT_PORT = '8001'
$env:ITB_CPQ_AI_PROVIDER = 'ollama'
$env:ITB_AI_ALLOW_CLOUD = 'false'
$env:OLLAMA_MODEL = 'qwen3:8b'
$env:OLLAMA_INFERENCE_TIMEOUT_MS = '90000'
$env:ITB_ASSISTANT_DIAGNOSTICS = 'true'
node .\server.ts
```

Apri `http://127.0.0.1:8000/` e scegli Guided. `localhost` costituisce un'origine diversa da `127.0.0.1` per il controllo CORS. Se cambi la porta del servizio, imposta anche l'endpoint del pannello nel suo attributo `data-endpoint` in `index.html`. I test si avviano con `npm test` nella cartella assistente e `node --test guided-ai.test.cjs` nel worktree CPQ.

### Endpoint della demo

`POST /assistant/chat` accetta JSON con `question`, `snapshot` e `history` facoltativa. Lo snapshot richiede `modelCode`, `selectedOptions`, `discounts`, `language` e `revision`. La cronologia ammette fino a sei voci con `state` (`discussed`, `pending`, `applied`, `rejected`, `obsolete`) e fino a 16 `codes` di catalogo ciascuna. I codici storici sono verificati sul catalogo prima di raggiungere il modello. Il testo dei turni precedenti rimane nella scheda e i riferimenti non prevalgono sullo snapshot corrente.

La risposta HTTP 200 è l'`AssistantResult` esistente. Gli errori HTTP restituiscono `{ code }`. Il binding è limitato a loopback. Il server accetta una sola origine Guided, limita il corpo a 32 KiB e le domande a 1.000 caratteri. Il timeout predefinito è 110 s e la concorrenza è due richieste, configurabili con `ITB_ASSISTANT_TIMEOUT_MS` e `ITB_ASSISTANT_CONCURRENCY`. Il provider rimane disattivato finché non viene selezionato esplicitamente. Per la diagnostica su stderr imposta `ITB_ASSISTANT_DIAGNOSTICS=true`. Gli eventi HTTP, provider e routing sono correlati da un ID di richiesta senza stampare testo o payload.

## Contratto per l’integrazione web

Il server crea un’istanza di `createAssistant({ cpqOrigin, provider })`. L’origine proviene dalla configurazione server. Il client CPQ autorizza esclusivamente il GET del modello e il POST di valutazione e rifiuta i redirect. Il POST passa solo modello, codici selezionati e percentuali correnti. Compatibilità, violazioni e prezzi arrivano dal CPQ.

```ts
import { createAssistant, providerFromEnv } from './index.ts';

const assistant = createAssistant({
  cpqOrigin: process.env.ITB_CPQ_ORIGIN ?? 'http://127.0.0.1:8000',
  provider: providerFromEnv(process.env),
});

const context = {
  language: 'IT' as const,
  readCurrentSnapshot: () => store.readAssistantSnapshot(),
};

const response = await assistant.execute({
  name: 'get_configuration_price',
  args: {},
}, context);
```

`store` è fornito dall’applicazione ospitante. Deve restituire la configurazione attiva della sessione con `modelCode`, `selectedOptions`, `discounts`, `language` e `revision`. Ogni variazione dello snapshot richiede una nuova revisione. Quando la configurazione non è disponibile, il callback restituisce `null`. Il componente confronta lo stato prima e dopo le operazioni asincrone. La UI deve controllare anche la revisione ricevuta al momento di mostrare le evidenze, perché lo stato può cambiare dopo la risposta. Il callback deve leggere lo stato corrente e deve essere legato alla sessione corretta dal server.

`execute` è l’accesso diretto con una chiamata strutturata. `ask(publicQuestion, context)` accetta una **domanda destinata al provider e approvata dall’host**. Il futuro handler web deve estrarre la sola domanda destinata al provider ed escludere dati personali, archivio, bozze Admin e altri contenuti interni prima di chiamare `ask`. Il modulo separa il contesto applicativo dalla richiesta SDK e non fa redazione automatica di testo libero. La revisione e lo snapshot restano lato applicativo. L’SDK seleziona un solo strumento in una singola inferenza. Prima della scelta il componente legge il catalogo CPQ e aggiunge al prompt un indice di codici, etichette dei gruppi, nomi dei prodotti e appartenenze. Il GET è condiviso con lo strumento nello stesso turno. La diagnostica `prompt_context` mostra caratteri e byte UTF-8 aggiunti, senza riportare il contenuto. Con POC-2, 11 gruppi e 47 opzioni, il suffisso aggiunge 3.416 caratteri e byte. Il valore esclude le modifiche alle istruzioni e agli schemi degli strumenti e non è un conteggio di token. Il componente valida ed esegue la chiamata sul server e compone la risposta dalle evidenze.

| Strumento | Argomenti | Evidenza |
| --- | --- | --- |
| `search_catalog` | `{ query?: string }` | Modello, gruppi e opzioni da catalogo |
| `get_available_options` | `{ groupCode?: string }` | Stato di compatibilità CPQ e motivazioni. Il filtro accetta il codice o il nome del gruppo. |
| `get_product_details` | `{ product: string }` | Voce di catalogo per codice o nome univoco |
| `get_standard_equipment` | `{}` | Stato della documentazione autorevole della dotazione di serie |
| `get_current_configuration` | `{}` | Selezioni valutate, vincoli e sconti inviati |
| `get_configuration_price` | `{}` | Subtotali, sconto aggregato e netto restituiti dal CPQ |
| `propose_configuration` | `{ selectedOptions: string[] }` | Candidata a partire dallo snapshot, differenze, problemi ed esito CPQ |

La UI usa `evidence` per dati e importi e `text` come messaggio per l’utente. Ogni valutazione include `revision`, `requestId`, la richiesta effettivamente inviata, le selezioni riconosciute dal CPQ e `catalogVersion`. Gli esiti sono `ok`, `invalid_configuration`, `missing_information`, `ambiguous_reference`, `incomplete_proposal`, `not_understood`, `out_of_scope` oppure `error`. `ambiguous_reference` restituisce candidati con codice e nome, senza evidenza commerciale. `out_of_scope` in modalità AI richiede un segnale esplicito di richiesta non supportata. Un’assenza di tool call senza quel segnale produce `not_understood`. Un prezzo associato a `invalid_configuration` è il calcolo restituito dal CPQ per quella selezione invalida. Con `STALE_SNAPSHOT` il componente non restituisce evidenze. Una nuova richiesta deve usare lo stato aggiornato.

Le risposte commerciali sono generate localmente dai dati CPQ. I nomi delle opzioni possono contenere elementi tecnici, mentre le schede e le descrizioni estese sono indisponibili. Il catalogo non identifica la dotazione inclusa nel prezzo base e la compatibilità descrive l’esito delle regole CPQ.

### Contratto della proposta

`evidence.kind === 'propose_configuration'` identifica una `ConfigurationProposal`. La proposta espone:

- `revision`, `modelCode` e `catalogVersion` identificano gli input applicativi.
- `originalSelections`, `candidateSelections`, `additions`, `removals` e `replacements` riportano codici. Ogni sostituzione è `{ from, to }` e compare solo in `replacements`. `optionReferences` associa i codici ai nomi di catalogo.
- `valid`, `violations`, `pricing` e `requestId` provengono dalla valutazione finale o dalla relativa correlazione. Senza risposta finale utilizzabile, `valid`, `pricing` e `requestId` sono null.
- `issues` riporta i motivi di blocco della candidata, fra cui codici mancanti nel catalogo o duplicati, cambi di catalogo e selezioni non confermate dal CPQ.
- `requiresConfirmation` vale sempre true. La UI può offrire la conferma solo quando `confirmable` è true **e** la revisione è ancora quella corrente. Può passare anche `expectedRevision` nell’`ApplicationContext` per respingere una richiesta partita da una revisione già superata. Una proposta stantia restituisce `STALE_SNAPSHOT` senza evidenze.

Il tool accetta esclusivamente `selectedOptions`, la lista completa dei codici candidati, comprese le selezioni invariate. Il modello riceve l'indice del catalogo e i codici correnti, senza revisione o percentuali di sconto. L'applicazione calcola le differenze e mostra separatamente una sostituzione quando cambia l'unica selezione dello stesso gruppo a scelta singola. Gli sconti della richiesta CPQ restano quelli dello snapshot. La diagnostica espone i percorsi degli input rifiutati senza registrare i valori.

La proposta usa una sola inferenza e una sola valutazione CPQ della candidata. Il CPQ resta la fonte autorevole per compatibilità e pricing. Per una richiesta ambigua o incompleta il modello deve chiedere chiarimenti. L'applicazione restituisce `not_understood` con codice `PROPOSAL_CLARIFICATION_REQUIRED` e senza evidenze. L'host fa rivedere all'utente tutte le differenze prima della conferma perché l'interpretazione semantica compete al modello. La CLI e l'interfaccia server non espongono un comando di applicazione.

## Provider

Il provider predefinito è `off`. La futura demo richiede `ITB_CPQ_AI_PROVIDER=groq`, `ITB_AI_ALLOW_CLOUD=true` e `GROQ_API_KEY` lato server. Il modello predefinito è `openai/gpt-oss-120b`. `GROQ_MODEL` consente di scegliere un altro modello tra i profili già supportati dal Lab.

Il trasporto riusa `groqSession`, `cloudBudget` e `quotaHeaders` per autorizzazione, profili, quote locali e quote dichiarate dal provider. Applica anche timeout e limiti di generazione, senza retry automatici, fallback o telemetria SDK. La prima richiesta o una forma del prompt diversa usa il limite conservativo in byte. Dopo un successo con usage, la stima per la stessa parte stabile usa i token di input misurati, l’intera parte variabile in byte e un margine, più la riserva di output. La cache conserva soltanto hash e contatori. Le quote in memoria valgono per l’istanza del provider, da riutilizzare lato server. Un HTTP 429 mantiene il blocco di sessione del Lab. Un futuro ambiente con più processi richiederà di definire come coordinare le quote fra istanze.

| Variabile | Default |
| --- | ---: |
| `GROQ_REQUESTS_PER_MINUTE` | 6 |
| `GROQ_SESSION_REQUESTS` | 30 |
| `GROQ_SESSION_TOKENS` | 120000 |
| `GROQ_MAX_RESPONSE_TOKENS` | 768 |
| `GROQ_MAX_RATE_WAIT_MS` | 0 |

## Verifiche ancora aperte

Confermare il contratto sul commit CPQ di riferimento quando diventa disponibile. Il collegamento live locale va provato con il CPQ in esecuzione. Il frontend deve fornire lo snapshot coerente e aggiornato, gestire le revisioni e rappresentare gli stati strutturati. La futura abilitazione della demo cloud dipende dal trattamento del testo libero nel relativo handler e dalla verifica della qualità di selezione degli strumenti con il modello reale.
