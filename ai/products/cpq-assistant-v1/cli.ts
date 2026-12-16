import { readFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import type { Readable, Writable } from 'node:stream';
import { createAssistant, providerFromEnv } from './index.ts';
import type { ApplicationContext } from './index.ts';

export async function runInteractive(
  assistant: Pick<ReturnType<typeof createAssistant>, 'ask'>,
  context: ApplicationContext,
  input: Readable = process.stdin,
  output: Writable = process.stdout,
) {
  const terminal = 'isTTY' in output && output.isTTY === true;
  const lines = createInterface({ input, output, terminal, prompt: '> ' });
  output.write('Assistente CPQ. Digita :quit per uscire. Invia solo domande senza dati personali o riservati.\n');
  try {
    if (terminal) lines.prompt();
    for await (const line of lines) {
      const question = line.trim();
      if (question === ':quit') break;
      if (question) {
        const result = await assistant.ask(question, context);
        output.write(result.text + '\n');
      }
      if (terminal) lines.prompt();
    }
  } finally {
    lines.close();
  }
}

async function main() {
  const [tool, rawArgs = '{}', snapshotFile] = process.argv.slice(2);
  if (!tool || tool === '--help') {
    console.log('node cli.ts <tool> [JSON args] [snapshot.json]');
    console.log('node cli.ts --interactive [--diagnostics] [snapshot.json]');
    console.log('Tools: search_catalog, get_product_details, get_available_options, get_current_configuration, get_configuration_price, get_standard_equipment, propose_configuration');
    return;
  }
  const cpqOrigin = process.env.ITB_CPQ_ORIGIN ?? 'http://127.0.0.1:8000';
  if (tool === '--interactive') {
    const diagnostics = rawArgs === '--diagnostics'
      ? (event: Readonly<Record<string, unknown>>) => console.error(JSON.stringify(event))
      : undefined;
    const provider = providerFromEnv(process.env, undefined, diagnostics);
    if (!provider) {
      console.error('Provider AI disattivato. Per la sessione Groq imposta ITB_CPQ_AI_PROVIDER=groq e ITB_AI_ALLOW_CLOUD=true.');
      process.exitCode = 1;
      return;
    }
    const customSnapshot = rawArgs === '--diagnostics' ? snapshotFile : rawArgs === '{}' ? undefined : rawArgs;
    const source = customSnapshot ?? new URL('./snapshot.example.json', import.meta.url);
    const snapshot = JSON.parse(await readFile(source, 'utf8'));
    const assistant = createAssistant({ cpqOrigin, provider, diagnostics });
    await runInteractive(assistant, { readCurrentSnapshot: () => snapshot, language: 'IT' });
    return;
  }

  const assistant = createAssistant({ cpqOrigin });
  const snapshot = snapshotFile ? JSON.parse(await readFile(snapshotFile, 'utf8')) : null;
  const result = await assistant.execute({ name: tool, args: JSON.parse(rawArgs) }, {
    readCurrentSnapshot: () => snapshot,
    language: 'IT',
  });
  console.log(JSON.stringify(result, null, 2));
  if (result.status !== 'ok') process.exitCode = 1;
}

if (import.meta.main) {
  main().catch(() => {
    if (process.argv[2] === '--interactive' && process.env.ITB_CPQ_AI_PROVIDER === 'ollama') {
      console.error('Avvio Ollama non riuscito. Verifica OLLAMA_MODEL, OLLAMA_INFERENCE_TIMEOUT_MS, ITB_CPQ_ORIGIN e snapshot.example.json.');
      process.exitCode = 1;
      return;
    }
    console.error(process.argv[2] === '--interactive'
      ? 'Avvio non riuscito. Verifica ITB_CPQ_AI_PROVIDER, ITB_AI_ALLOW_CLOUD, GROQ_API_KEY, ITB_CPQ_ORIGIN e snapshot.example.json.'
      : 'Argomenti, snapshot o origine CPQ non validi. Usa node cli.ts --help.');
    process.exitCode = 1;
  });
}
