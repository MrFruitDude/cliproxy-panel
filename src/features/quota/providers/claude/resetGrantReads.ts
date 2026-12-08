import { apiClient } from '@/services/api/client';
import {
  parseAnthropicResetGrantStatus,
  readClaudeResetGrants,
  type AnthropicResetGrantStatus,
} from '@/services/api/claudeResetGrants';

export const RESET_GRANT_READ_DELAY_MS = 2000;
/** How long a grant block that arrived with the quota read can stand in for a card read. */
export const PRIMED_RESET_GRANT_MAX_AGE_MS = 60_000;

/** One delayed attempt per effect activation, never an automatic retry. */
export function scheduleResetGrantRead(start: () => void, current: () => boolean) {
  const timeout = setTimeout(() => {
    if (current()) start();
  }, RESET_GRANT_READ_DELAY_MS);
  return () => clearTimeout(timeout);
}

type Primed = { status: AnthropicResetGrantStatus; at: number; revision: number };

/**
 * The Claude quota read asks for the same usage document with the grant block included.
 * Keeping that block lets the card skip a second call to Anthropic's usage endpoint, which
 * rate-limits quickly. Display only: spending still performs its own fresh preflight reads.
 */
export function createResetGrantPrimer(
  deps = { revision: () => apiClient.getConnectionRevision(), now: () => Date.now() }
) {
  const primed = new Map<string, Primed>();
  return {
    prime(authIndex: string, block: unknown) {
      const status = parseAnthropicResetGrantStatus(block);
      if (!status) return;
      primed.set(authIndex, { status, at: deps.now(), revision: deps.revision() });
    },
    take(authIndex: string): AnthropicResetGrantStatus | null {
      const entry = primed.get(authIndex);
      if (!entry) return null;
      primed.delete(authIndex);
      if (entry.revision !== deps.revision()) return null;
      if (deps.now() - entry.at > PRIMED_RESET_GRANT_MAX_AGE_MS) return null;
      return entry.status;
    },
  };
}

export const resetGrantPrimer = createResetGrantPrimer();

/** Only card reads are shared. Spending still performs its own fresh preflight reads. */
export function createResetGrantReader(
  deps: {
    revision: () => number;
    read: typeof readClaudeResetGrants;
    primed?: (authIndex: string) => AnthropicResetGrantStatus | null;
  } = {
    revision: () => apiClient.getConnectionRevision(),
    read: readClaudeResetGrants,
    primed: (authIndex) => resetGrantPrimer.take(authIndex),
  }
) {
  let session = deps.revision();
  const inFlight = new Map<string, ReturnType<typeof readClaudeResetGrants>>();
  return (authIndex: string) => {
    const revision = deps.revision();
    if (revision !== session) {
      session = revision;
      inFlight.clear();
    }
    const existing = inFlight.get(authIndex);
    if (existing) return existing;
    const primed = deps.primed?.(authIndex);
    if (primed) return Promise.resolve(primed);
    const request = deps
      .read(authIndex)
      .then((result) => {
        if (deps.revision() !== revision) throw new Error('session');
        return result;
      })
      .finally(() => {
        if (inFlight.get(authIndex) === request) inFlight.delete(authIndex);
      });
    inFlight.set(authIndex, request);
    return request;
  };
}

export const readResetGrantsForCard = createResetGrantReader();
