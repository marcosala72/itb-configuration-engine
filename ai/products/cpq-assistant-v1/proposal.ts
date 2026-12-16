import { normalize } from './catalog-context.ts';
import type { Reference } from './catalog-context.ts';
import type { bindContext } from './context.ts';
import { AssistantError } from './cpq.ts';
import type { Catalog, CpqClient, Evaluation } from './cpq.ts';
import { z } from './sdk.ts';

export const proposalInput = z.strictObject({
  selectedOptions: z.array(z.string().regex(/^[A-Za-z0-9_-]+$/).max(100)).max(500),
});

type ProposalIssue = {
  code: 'UNKNOWN_SNAPSHOT_OPTION' | 'UNKNOWN_CANDIDATE_OPTION' | 'DUPLICATE_CANDIDATE_OPTION' |
    'CPQ_SELECTION_MISMATCH' | 'CPQ_CATALOG_CHANGED' | 'UNAVAILABLE_SELECTION' | 'NO_CHANGE';
  reference?: string;
};

export type ConfigurationProposal = {
  kind: 'propose_configuration';
  revision: string;
  modelCode: Catalog['model']['code'];
  catalogVersion: string;
  originalSelections: string[];
  candidateSelections: string[];
  additions: string[];
  removals: string[];
  replacements: Array<{ from: string; to: string }>;
  optionReferences: Reference[];
  valid: boolean | null;
  violations: Evaluation['violations'];
  pricing: Evaluation['pricing'] | null;
  requestId: string | null;
  issues: ProposalIssue[];
  requiresConfirmation: true;
  confirmable: boolean;
};

export async function proposeConfiguration(
  cpq: CpqClient, context: ReturnType<typeof bindContext>, args: unknown, question?: string,
): Promise<ConfigurationProposal> {
  const input = proposalInput.safeParse(args);
  if (!input.success) throw new AssistantError('INVALID_TOOL_INPUT');
  const revision = context.revision;
  const original = context.currentSelections;
  if (!revision || !original) throw new AssistantError('SNAPSHOT_REQUIRED');

  // Retain the existing safeguard for discount edits. It does not resolve option references.
  if (question && /\b(?:applica[a-z]*|imposta[a-z]*|cambia[a-z]*|modifica[a-z]*|apply|set|change)\b.{0,30}\b(?:scont[a-z]*|discount[a-z]*)\b/.test(normalize(question))) {
    throw new AssistantError('OUT_OF_SCOPE');
  }

  const catalog = await cpq.catalog();
  const options = new Map(catalog.options.map(option => [option.code, option]));
  const candidateSelections = input.data.selectedOptions;
  const originalCodes = new Set(original);
  const candidateCodes = new Set(candidateSelections);
  const added = [...candidateCodes].filter(code => !originalCodes.has(code));
  const removed = [...originalCodes].filter(code => !candidateCodes.has(code));

  // Preserve the frontend's separate replacements section for unambiguous single-choice swaps.
  const replacements: ConfigurationProposal['replacements'] = [];
  for (const group of catalog.groups) {
    if (group.max !== 1) continue;
    const before = [...originalCodes].filter(code => options.get(code)?.group === group.code);
    const after = [...candidateCodes].filter(code => options.get(code)?.group === group.code);
    if (before.length === 1 && after.length === 1 && before[0] !== after[0]) {
      replacements.push({ from: before[0], to: after[0] });
    }
  }

  const issues: ProposalIssue[] = [];
  for (const code of originalCodes) {
    if (!options.has(code)) issues.push({ code: 'UNKNOWN_SNAPSHOT_OPTION', reference: code });
  }
  for (const code of candidateCodes) {
    if (!options.has(code)) issues.push({ code: 'UNKNOWN_CANDIDATE_OPTION', reference: code });
  }
  if (candidateCodes.size !== candidateSelections.length) issues.push({ code: 'DUPLICATE_CANDIDATE_OPTION' });
  if (!added.length && !removed.length && !issues.length) issues.push({ code: 'NO_CHANGE' });

  const proposal: ConfigurationProposal = {
    kind: 'propose_configuration', revision, modelCode: catalog.model.code, catalogVersion: catalog.model.catalogVersion,
    originalSelections: original, candidateSelections,
    additions: added.filter(code => !replacements.some(change => change.to === code)),
    removals: removed.filter(code => !replacements.some(change => change.from === code)),
    replacements,
    optionReferences: catalog.options.filter(option => originalCodes.has(option.code) || candidateCodes.has(option.code))
      .map(({ code, name }) => ({ code, name })),
    valid: null, violations: [], pricing: null, requestId: null, issues, requiresConfirmation: true, confirmable: false,
  };
  if (issues.length) return proposal;

  const { evaluation, requestId } = await context.evaluate(cpq, candidateSelections);
  if (evaluation.catalogVersion !== catalog.model.catalogVersion) {
    issues.push({ code: 'CPQ_CATALOG_CHANGED' });
    return proposal;
  }
  const accepted = new Set(evaluation.selectedOptions);
  if (evaluation.selectedOptions.length !== candidateCodes.size || accepted.size !== candidateCodes.size ||
      [...candidateCodes].some(code => !accepted.has(code))) {
    issues.push({ code: 'CPQ_SELECTION_MISMATCH' });
    return proposal;
  }

  proposal.valid = evaluation.valid;
  proposal.violations = evaluation.violations;
  proposal.pricing = evaluation.pricing;
  proposal.requestId = requestId;
  const availableSelections = new Set(evaluation.options.filter(option => option.available).map(option => option.code));
  if (evaluation.valid && [...candidateCodes].some(code => !availableSelections.has(code))) {
    issues.push({ code: 'UNAVAILABLE_SELECTION' });
  }
  proposal.confirmable = proposal.valid && issues.length === 0;
  return proposal;
}
