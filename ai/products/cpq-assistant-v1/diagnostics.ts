import { proposalInput } from './proposal.ts';

export type DiagnosticSink = (event: Readonly<Record<string, unknown>>) => void;

export function elapsedMs(start: number) {
  return Math.round(performance.now() - start);
}

const proposalFields = new Set(['selectedOptions']);

export function describeProposalValidation(input: unknown, sdkError: unknown) {
  const cause = sdkError instanceof Error ? sdkError.cause : undefined;
  if (cause instanceof Error && cause.name === 'AI_JSONParseError') return [{ path: '', code: 'invalid_json' }];

  const result = proposalInput.safeParse(input, { reportInput: true });
  if (result.success) return [{ path: '', code: 'sdk_rejected' }];
  return result.error.issues.slice(0, 12).map(issue => {
    const path = issue.path.map(part => '/' + (typeof part === 'number' ||
      typeof part === 'string' && proposalFields.has(part) ? part : '<redacted>')).join('');
    if (issue.code === 'invalid_type') {
      return {
        path, code: issue.input === undefined ? 'required' : 'invalid_type', expected: issue.expected,
        received: issue.input === null ? 'null' : Array.isArray(issue.input) ? 'array' : typeof issue.input,
      };
    }
    // Zod messages and unknown property names may include raw model output.
    return { path, code: issue.code };
  });
}

const fields = ['query', 'product', 'groupCode', 'selectedOptions'] as const;

export function describeToolArguments(input: unknown) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    return { type: input === null ? 'null' : Array.isArray(input) ? 'array' : typeof input };
  }
  const args = input as Record<string, unknown>;
  const knownFields = Object.fromEntries(fields.filter(field => Object.hasOwn(args, field)).map(field => {
    const value = args[field];
    // Even identifier fields can contain customer data or secrets supplied by the model.
    return [field, typeof value === 'string'
      ? { type: 'string', characters: value.length, format: /^[A-Za-z0-9_-]+$/.test(value) ? 'identifier' : 'text', redacted: true }
      : Array.isArray(value) ? { type: 'array', count: value.length }
      : { type: value === null ? 'null' : typeof value }];
  }));
  return { fields: knownFields, unexpectedFieldCount: Object.keys(args).length - Object.keys(knownFields).length };
}
