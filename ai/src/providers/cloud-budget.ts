import { setTimeout as sleep } from 'node:timers/promises';
import { ProviderError } from '../types.ts';
import type { QuotaHeaders } from '../types.ts';

export type CloudLimits = {
  requestsPerMinute: number;
  sessionRequests: number;
  sessionTokens: number;
  maxResponseTokens: number;
  maxRateWaitMs: number;
};

function delayMs(raw: string | null, retryAfter = false): number | null {
  if (raw === null) return null;
  if (/^\d+(?:\.\d+)?$/.test(raw)) {
    const ms = Number(raw) * 1000;
    return Number.isFinite(ms) ? ms : null;
  }
  if (retryAfter) {
    const date = Date.parse(raw);
    return Number.isFinite(date) ? Math.max(0, date - Date.now()) : null;
  }
  const parts = [...raw.matchAll(/(\d+(?:\.\d+)?)(ms|s|m|h|d)/g)];
  if (parts.map(part => part[0]).join('') !== raw || parts.length === 0) return null;
  const unit: Record<string, number> = { ms: 1, s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };
  const ms = parts.reduce((total, [, value, suffix]) => total + Number(value) * unit[suffix], 0);
  return Number.isFinite(ms) ? ms : null;
}

function count(raw: string | null): number | null {
  if (raw === null || !/^\d+$/.test(raw)) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) ? value : null;
}

export function quotaHeaders(headers: Headers): QuotaHeaders | null {
  const values = {
    retryAfterMs: delayMs(headers.get('retry-after'), true),
    requestLimit: count(headers.get('x-ratelimit-limit-requests')),
    requestsRemaining: count(headers.get('x-ratelimit-remaining-requests')),
    requestResetMs: delayMs(headers.get('x-ratelimit-reset-requests')),
    tokenLimit: count(headers.get('x-ratelimit-limit-tokens')),
    tokensRemaining: count(headers.get('x-ratelimit-remaining-tokens')),
    tokenResetMs: delayMs(headers.get('x-ratelimit-reset-tokens')),
  };
  return Object.values(values).some(value => value !== null) ? values : null;
}

type BudgetClock = {
  now: () => number;
  wait: (ms: number, signal: AbortSignal) => Promise<void>;
};

const clock: BudgetClock = {
  now: () => performance.now(),
  wait: (ms, signal) => sleep(ms, undefined, { signal }),
};

export function cloudBudget(limits: CloudLimits, time: BudgetClock = clock) {
  const window = 60_000;
  let requests = 0;
  let chargedTokens = 0;
  let stoppedCode: string | undefined;
  let recent: number[] = [];
  let lastQuota: QuotaHeaders | null = null;
  const quotas = new Map<string, { seenAt: number; values: QuotaHeaders }>();

  function observe(model: string, quota: QuotaHeaders | null, status: number) {
    if (quota) {
      lastQuota = quota;
      quotas.set(model, { seenAt: time.now(), values: quota });
    }
    if (status === 429) stoppedCode = 'PROVIDER_HTTP_429';
  }

  return {
    limits: { ...limits },
    observe,
    quotaFor: (model: string) => quotas.get(model)?.values ?? null,
    summary: () => ({ requests, chargedTokens, lastQuota, stoppedCode: stoppedCode ?? null }),
    async reserve(model: string, estimate: number, signal: AbortSignal, onWait: (ms: number) => void) {
      const fail = (code: string, message: string): never => {
        throw new ProviderError(code, message);
      };
      const remoteTpmWait = (now: number) => {
        signal.throwIfAborted();
        if (stoppedCode) fail(stoppedCode, 'Sessione cloud interrotta da un precedente HTTP 429.');
        if (requests >= limits.sessionRequests) {
          fail('PROVIDER_LOCAL_BUDGET', 'Budget locale richieste/sessione esaurito (' + requests + '/' + limits.sessionRequests + ').');
        }
        if (chargedTokens + estimate > limits.sessionTokens) {
          fail('PROVIDER_LOCAL_BUDGET', 'Budget locale token/sessione insufficiente: stima ' + estimate +
            ', residuo ' + Math.max(0, limits.sessionTokens - chargedTokens) + '.');
        }
        const quota = quotas.get(model);
        if (!quota) return { ms: 0, message: '' };
        const { values, seenAt } = quota;
        const elapsed = now - seenAt;
        if (values.requestsRemaining === 0 && (values.requestResetMs === null || elapsed < values.requestResetMs)) {
          fail('PROVIDER_REMOTE_QUOTA', 'Quota remota RPD Groq esaurita: 0 richieste giornaliere residue.');
        }
        if (values.tokenLimit !== null && estimate > values.tokenLimit) {
          fail('PROVIDER_REMOTE_QUOTA', 'Quota remota TPM Groq: stima ' + estimate +
            ' superiore al limite della finestra (' + values.tokenLimit + ' token).');
        }
        if (values.tokensRemaining !== null && values.tokensRemaining < estimate &&
            (values.tokenResetMs === null || elapsed < values.tokenResetMs)) {
          const message = 'Quota remota TPM Groq insufficiente: stima ' + estimate + ', residuo ' + values.tokensRemaining + ' token.';
          if (values.tokenResetMs === null) return fail('PROVIDER_REMOTE_QUOTA', message + ' Reset non disponibile.');
          return { ms: Math.ceil(values.tokenResetMs - elapsed), message };
        }
        return { ms: 0, message: '' };
      };
      const started = time.now();
      let waited = false;
      try {
        for (;;) {
          const now = time.now();
          const remote = remoteTpmWait(now);
          recent = recent.filter(start => now - start < window);
          const local = recent.length < limits.requestsPerMinute ? 0 : Math.ceil(recent[0] + window - now);
          const wait = Math.max(remote.ms, local);
          if (wait === 0) break;
          if (wait > limits.maxRateWaitMs - Math.ceil(now - started)) {
            const detail = ' Attesa necessaria ' + wait + ' ms. Limite GROQ_MAX_RATE_WAIT_MS=' + limits.maxRateWaitMs + '.';
            if (remote.ms >= local) fail('PROVIDER_REMOTE_QUOTA', remote.message + detail);
            fail('PROVIDER_LOCAL_RATE', 'Limite RPM locale raggiunto (' + limits.requestsPerMinute + ' richieste/minuto).' + detail);
          }
          waited = true;
          await time.wait(wait, signal);
        }
      } finally {
        if (waited) onWait(time.now() - started);
      }
      recent.push(time.now());
      requests++;
      chargedTokens += estimate;
      return {
        reconcile(actual: number | null) {
          // A missing usage value leaves the reservation charged to the session.
          if (actual !== null) chargedTokens += actual - estimate;
        },
      };
    },
  };
}

export type CloudBudget = ReturnType<typeof cloudBudget>;
