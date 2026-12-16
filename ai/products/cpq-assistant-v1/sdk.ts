import { createRequire } from 'node:module';

const local = createRequire(import.meta.url);

export function loadSdkModule(name: 'ai' | 'ai/test' | '@ai-sdk/groq' | 'zod') {
  return local(name);
}

export const sdk: typeof import('ai') = loadSdkModule('ai');
export const z: typeof import('zod').z = loadSdkModule('zod').z;
