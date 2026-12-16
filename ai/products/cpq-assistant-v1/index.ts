import { plan } from './ai.ts';
import { bindContext } from './context.ts';
import type { ApplicationContext, ConversationHistory } from './context.ts';
import { elapsedMs } from './diagnostics.ts';
import type { DiagnosticSink } from './diagnostics.ts';
import { AssistantError, BASELINE, createCpqClient } from './cpq.ts';
import type { CpqClient } from './cpq.ts';
import type { Reference } from './catalog-context.ts';
import type { AssistantProvider } from './provider.ts';
import { errorText, evidenceText } from './render.ts';
import { AmbiguousReferenceError, executeTool } from './tools.ts';
import type { Evidence, ToolCall } from './tools.ts';

export { providerFromEnv } from './provider.ts';
export type { ApplicationContext, Snapshot } from './context.ts';
export type { AssistantProvider } from './provider.ts';
export type { Evidence, ToolCall, ToolName } from './tools.ts';
export type { ConfigurationProposal } from './proposal.ts';

const contract = { cpqBaseline: BASELINE, provisional: true } as const;

export type AssistantResult =
  | { status: 'ok' | 'invalid_configuration' | 'missing_information' | 'incomplete_proposal'; text: string; evidence: Evidence; contract: typeof contract }
  | { status: 'error' | 'out_of_scope' | 'not_understood'; code: string; text: string; evidence: null; contract: typeof contract }
  | { status: 'ambiguous_reference'; code: string; text: string; evidence: null; candidates: Reference[]; contract: typeof contract };

export function createAssistant({
  cpqOrigin, cpqFetch, provider, diagnostics,
}: {
  cpqOrigin: string;
  cpqFetch?: typeof fetch;
  provider?: AssistantProvider;
  diagnostics?: DiagnosticSink;
}) {
  const cpq = createCpqClient(cpqOrigin, cpqFetch);

  async function run(
    application: ApplicationContext,
    getCall: (cpq: CpqClient, context: ReturnType<typeof bindContext>) => ToolCall | Promise<ToolCall>,
    trace?: DiagnosticSink,
    publicQuestion?: string,
    signal?: AbortSignal,
  ): Promise<AssistantResult> {
    let language = application.language;
    let stage = 'context';
    const start = performance.now();
    try {
      const context = bindContext(application);
      language = context.language;
      const client = signal ? createCpqClient(cpqOrigin, cpqFetch, signal) : cpq;
      let catalog: ReturnType<CpqClient['catalog']> | undefined;
      const turnCpq = { ...client, catalog: () => catalog ??= client.catalog() };
      stage = 'routing';
      const call = await getCall(turnCpq, context);
      stage = 'context';
      context.assertCurrent();
      stage = 'tool';
      const evidence = await executeTool(turnCpq, context, call, publicQuestion);
      stage = 'context';
      context.assertCurrent();
      const status = 'valid' in evidence && evidence.valid === false ? 'invalid_configuration'
        : evidence.kind === 'get_standard_equipment' ? 'missing_information'
        : evidence.kind === 'propose_configuration' && !evidence.confirmable ? 'incomplete_proposal' : 'ok';
      trace?.({ event: 'result', stage: 'tool', status, code: null, elapsedMs: elapsedMs(start) });
      return { status, text: evidenceText(evidence, language), evidence, contract };
    } catch (error) {
      const code = error instanceof AssistantError ? error.code : 'PROVIDER_ERROR';
      const status = code === 'OUT_OF_SCOPE' ? 'out_of_scope'
        : code === 'REQUEST_NOT_UNDERSTOOD' || code === 'PROPOSAL_CLARIFICATION_REQUIRED' ? 'not_understood' : 'error';
      if (error instanceof AmbiguousReferenceError) {
        trace?.({ event: 'result', stage, code, status: 'ambiguous_reference', elapsedMs: elapsedMs(start) });
        return {
          status: 'ambiguous_reference', code, text: errorText(code, language, error.candidates),
          evidence: null, candidates: error.candidates, contract,
        };
      }
      trace?.({ event: 'result', stage, code, status, elapsedMs: elapsedMs(start) });
      return { status, code, text: errorText(code, language), evidence: null, contract };
    }
  }

  return {
    execute(call: ToolCall, context: ApplicationContext) {
      return run(context, () => call);
    },
    ask(publicQuestion: string, context: ApplicationContext, options?: { history?: ConversationHistory; signal?: AbortSignal }) {
      return run(context, (turnCpq, bound) => {
        if (!provider) throw new AssistantError('PROVIDER_DISABLED');
        return plan(provider, publicQuestion, turnCpq.catalog, bound.currentSelections, diagnostics, options?.history, options?.signal);
      }, diagnostics, publicQuestion, options?.signal);
    },
  };
}
