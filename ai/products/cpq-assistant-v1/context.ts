import { randomUUID } from 'node:crypto';
import { AssistantError, discountsSchema, MODEL } from './cpq.ts';
import type { CpqClient } from './cpq.ts';
import { z } from './sdk.ts';

export const snapshotSchema = z.strictObject({
  revision: z.string().min(1).max(128),
  modelCode: z.literal(MODEL),
  selectedOptions: z.array(z.string().regex(/^[A-Za-z0-9_-]+$/).max(100)).max(500),
  discounts: discountsSchema.strict(),
  language: z.enum(['IT', 'EN']),
});

export type Snapshot = ReturnType<typeof snapshotSchema.parse>;

export const historySchema = z.array(z.strictObject({
  state: z.enum(['discussed', 'pending', 'applied', 'rejected', 'obsolete']),
  codes: z.array(z.string().regex(/^[A-Za-z0-9_-]+$/).max(100)).min(1).max(16),
})).max(6);
export type ConversationHistory = ReturnType<typeof historySchema.parse>;
export type ApplicationContext = {
  language: 'IT' | 'EN';
  expectedRevision?: string;
  readCurrentSnapshot(): unknown;
};

export function bindContext(context: ApplicationContext) {
  function read() {
    const raw = context.readCurrentSnapshot();
    if (raw === undefined || raw === null) return null;
    // Internal callers may carry extra local fields. Only the snapshot projection enters the assistant.
    const parsed = snapshotSchema.strip().extend({ discounts: discountsSchema }).safeParse(raw);
    if (!parsed.success) throw new AssistantError('INVALID_SNAPSHOT');
    return parsed.data;
  }

  const snapshot = read();
  if (context.expectedRevision !== undefined && snapshot?.revision !== context.expectedRevision) {
    throw new AssistantError('STALE_SNAPSHOT');
  }

  function assertCurrent() {
    if (JSON.stringify(read()) !== JSON.stringify(snapshot)) throw new AssistantError('STALE_SNAPSHOT');
  }

  return {
    language: snapshot?.language ?? context.language,
    assertCurrent,
    currentSelections: snapshot ? [...snapshot.selectedOptions] : null,
    revision: snapshot?.revision ?? null,
    async evaluate(cpq: CpqClient, candidate?: readonly string[]) {
      if (!snapshot) throw new AssistantError('SNAPSHOT_REQUIRED');
      assertCurrent();
      const requestId = randomUUID();
      const request = {
        modelCode: snapshot.modelCode,
        selectedOptions: candidate ? [...candidate] : snapshot.selectedOptions,
        discounts: snapshot.discounts,
      };
      const evaluation = await cpq.evaluate(request);
      assertCurrent();
      return { revision: snapshot.revision, requestId, request, evaluation };
    },
  };
}
