/**
 * Overview model: turns the account list and the shared quota cache into one answer,
 * "can my agents run right now, and which account needs me?".
 *
 * Pure: no React, no stores, no SCSS, so bun:test can exercise it directly. Quota
 * windows come from the quota timeline model, which already reads every provider's
 * state shape, so this file never parses a provider payload itself.
 */

import { resolveQuotaProviderType } from '@/features/quota/logic';
import { buildTimelineLanes, type TimelineLane } from '@/features/quota/quotaTimelineModel';
import type { QuotaProviderType } from '@/features/quota/providers/types';
import { fileNeedsRecoverySignIn } from '@/features/authFiles/recoveryValue';
import type { AuthFileItem } from '@/types';
import { getQuotaCacheKey } from '@/utils/quota/identity';
import { resolveAuthProvider } from '@/utils/quota/validators';
import {
  normalizeRecentRequestAuthIndex,
  statusBarDataFromRecentRequests,
  type StatusBarData,
} from '@/utils/recentRequests';

export type WindowKind = 'session' | 'weekly';

export interface OverviewWindow {
  kind: WindowKind;
  /** Percent of the window left, 0..100. */
  remaining: number | null;
  /** When this window next resets, epoch ms. */
  resetAtMs: number | null;
  periodHours: number | null;
  /**
   * Percent that would be left right now if the window were spent evenly from its start.
   * Less remaining than this means the account is running ahead of pace.
   */
  paceRemaining: number | null;
}

export type AccountState =
  | 'ready'
  | 'low'
  | 'out'
  | 'cooling'
  | 'signin'
  | 'error'
  | 'checking'
  | 'untracked'
  | 'disabled';

export interface OverviewAccount {
  key: string;
  fileName: string;
  authIndex: string | null;
  /** Provider id used for grouping, such as "claude" or "gemini". */
  provider: string;
  quotaType: QuotaProviderType | null;
  label: string;
  plan: string | null;
  state: AccountState;
  windows: OverviewWindow[];
  /** When an exhausted or cooling account can take requests again, epoch ms. */
  recoversAtMs: number | null;
  message: string | null;
  activity: StatusBarData;
}

export interface ProviderGroup {
  provider: string;
  label: string;
  accounts: OverviewAccount[];
  /** Enabled accounts. */
  enabled: number;
  /** Enabled accounts that can take a request now. */
  usable: number;
  /** Earliest recovery among this provider's blocked accounts, when none is usable. */
  recoversAtMs: number | null;
}

export type Headline =
  | { kind: 'empty' }
  | { kind: 'checking' }
  | { kind: 'ready'; usable: number; enabled: number }
  | { kind: 'partial'; blocked: ProviderGroup[]; recoversAtMs: number | null }
  | { kind: 'blocked'; recoversAtMs: number | null };

/** Below this much of any window left, an account is shown as running low. */
export const LOW_REMAINING_PERCENT = 15;

const HOUR_MS = 3_600_000;
const SESSION_HOURS = 5;
const WEEK_HOURS = 24 * 7;

const PROVIDER_LABELS: Record<string, string> = {
  claude: 'Claude',
  codex: 'Codex',
  antigravity: 'Antigravity',
  gemini: 'Gemini',
  'gemini-cli': 'Gemini CLI',
  vertex: 'Vertex',
  kimi: 'Kimi',
  xai: 'xAI',
  devin: 'Devin',
  copilot: 'Copilot',
  'github-copilot': 'Copilot',
  meta: 'Meta',
  qwen: 'Qwen',
  iflow: 'iFlow',
  aistudio: 'AI Studio',
  opencode: 'OpenCode',
  'opencode-go': 'OpenCode Go',
};

/** Provider display order: the subscriptions T3 Code agents lean on come first. */
const PROVIDER_ORDER = ['claude', 'codex', 'antigravity', 'gemini', 'gemini-cli', 'kimi', 'xai'];

export const providerLabel = (provider: string): string =>
  PROVIDER_LABELS[provider] ??
  provider.replace(/[-_]+/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());

/** "max_20x" → "Max 20x", "pro" → "Pro". Unknown shapes pass through readable. */
export const planLabel = (plan: unknown): string | null => {
  if (typeof plan !== 'string') return null;
  const trimmed = plan
    .trim()
    .replace(/^plan[\s_-]*/i, '')
    // "max20" / "max_20" read as the 20x Max plan.
    .replace(/^(max)[\s_-]*(\d+)x?$/i, '$1 $2x');
  if (!trimmed) return null;
  return trimmed
    .replace(/[_-]+/g, ' ')
    .replace(/\b([a-z])/g, (letter) => letter.toUpperCase())
    .replace(/(\d+)X\b/g, '$1x');
};

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** Next reset at or after `nowMs`, rolling a stale anchor forward by whole periods. */
export function nextResetAt(
  anchorMs: number | null,
  periodHours: number | null,
  nowMs: number
): number | null {
  if (anchorMs === null || !Number.isFinite(anchorMs)) return null;
  if (anchorMs >= nowMs || !periodHours || periodHours <= 0) return anchorMs;
  const periodMs = periodHours * HOUR_MS;
  return anchorMs + Math.ceil((nowMs - anchorMs) / periodMs) * periodMs;
}

export function toOverviewWindow(
  kind: WindowKind,
  lane: TimelineLane | undefined,
  nowMs: number
): OverviewWindow | null {
  if (!lane || lane.anchorMs === null) return null;
  const resetAtMs = nextResetAt(lane.anchorMs, lane.periodHours, nowMs);
  let paceRemaining: number | null = null;
  if (resetAtMs !== null && lane.periodHours && lane.periodHours > 0) {
    const periodMs = lane.periodHours * HOUR_MS;
    paceRemaining = clamp(((resetAtMs - nowMs) / periodMs) * 100, 0, 100);
  }
  return {
    kind,
    remaining: lane.remaining === null ? null : clamp(lane.remaining, 0, 100),
    resetAtMs,
    periodHours: lane.periodHours,
    paceRemaining,
  };
}

/** The tightest lane wins: an account is only as free as its most-used pool. */
const tightest = (lanes: TimelineLane[]): TimelineLane | undefined =>
  lanes.reduce<TimelineLane | undefined>((best, lane) => {
    if (lane.anchorMs === null) return best;
    if (!best) return lane;
    return (lane.remaining ?? 101) < (best.remaining ?? 101) ? lane : best;
  }, undefined);

export function quotaWindows(
  input: { name: string; provider: QuotaProviderType; quota: { status?: string } | undefined },
  nowMs: number
): OverviewWindow[] {
  const base = { name: input.name, displayName: input.name, provider: input.provider };
  const sessionLanes = buildTimelineLanes({
    ...base,
    quota: input.quota,
    maxPeriodHours: SESSION_HOURS,
  }).filter((lane) => lane.periodHours === SESSION_HOURS);
  const weeklyLanes = buildTimelineLanes({
    ...base,
    quota: input.quota,
    maxPeriodHours: WEEK_HOURS,
  }).filter((lane) => (lane.periodHours ?? 0) > SESSION_HOURS);

  return [
    toOverviewWindow('session', tightest(sessionLanes), nowMs) ??
      idleWindow('session', input.provider, input.quota),
    toOverviewWindow('weekly', tightest(weeklyLanes), nowMs) ??
      idleWindow('weekly', input.provider, input.quota),
  ].filter((window): window is OverviewWindow => window !== null);
}

/**
 * Claude and Codex report a window with no reset time while it is idle (nothing used
 * since the last reset). The timeline skips those, but the overview should still say
 * "0% used" rather than "not reported".
 */
function idleWindow(
  kind: WindowKind,
  provider: QuotaProviderType,
  quota: { status?: string } | undefined
): OverviewWindow | null {
  if (provider !== 'claude' && provider !== 'codex') return null;
  const windows =
    (quota as { windows?: { id?: string; usedPercent?: number | null; periodHours?: number | null }[] })
      ?.windows ?? [];
  const wanted =
    kind === 'session'
      ? ['five-hour', 'five_hour']
      : provider === 'codex'
        ? ['weekly']
        : ['seven-day', 'seven_day'];
  const match = windows.find(
    (window) => wanted.includes(window.id ?? '') && typeof window.usedPercent === 'number'
  );
  if (!match) return null;
  return {
    kind,
    remaining: clamp(100 - (match.usedPercent as number), 0, 100),
    resetAtMs: null,
    periodHours: match.periodHours ?? null,
    paceRemaining: null,
  };
}

function credentialCooldownUntil(file: AuthFileItem): number | null {
  const snapshot = file.cooldownSnapshot;
  if (!snapshot?.records) return null;
  let until: number | null = null;
  for (const record of snapshot.records) {
    if (record.scope !== 'credential' || !(record.remainingSeconds > 0)) continue;
    const end = snapshot.receivedAtMs + record.remainingSeconds * 1000;
    until = until === null ? end : Math.max(until, end);
  }
  return until;
}

export interface QuotaLike {
  status?: string;
  error?: string;
  planType?: string | null;
}

export function buildAccount(
  file: AuthFileItem,
  quota: QuotaLike | undefined,
  nowMs: number
): OverviewAccount {
  const quotaType = resolveQuotaProviderType(file);
  const provider = (resolveAuthProvider(file) || quotaType || 'other').toLowerCase();
  const key = getQuotaCacheKey(file);
  const label =
    (typeof file.email === 'string' && file.email.trim()) ||
    (typeof file.label === 'string' && file.label.trim()) ||
    file.name;
  const activity = statusBarDataFromRecentRequests(
    file.recent_requests ?? file.recentRequests ?? []
  );
  const windows =
    quotaType && quota?.status === 'success'
      ? quotaWindows({ name: key, provider: quotaType, quota }, nowMs)
      : [];
  const account: OverviewAccount = {
    key,
    fileName: file.name,
    authIndex: normalizeRecentRequestAuthIndex(file.authIndex),
    provider,
    quotaType,
    label,
    plan: planLabel(quota?.planType),
    state: 'ready',
    windows,
    recoversAtMs: null,
    message: null,
    activity,
  };

  if (file.disabled) return { ...account, state: 'disabled' };
  if (fileNeedsRecoverySignIn(file)) return { ...account, state: 'signin' };

  const coolingUntil = credentialCooldownUntil(file);
  if (coolingUntil !== null && coolingUntil > nowMs) {
    return { ...account, state: 'cooling', recoversAtMs: coolingUntil };
  }

  if (file.unavailable === true || file.status === 'error') {
    const message = typeof file.statusMessage === 'string' ? file.statusMessage : null;
    return { ...account, state: 'error', message };
  }

  if (!quotaType) return { ...account, state: 'untracked' };
  if (!quota || quota.status === 'idle' || quota.status === 'loading') {
    return { ...account, state: 'checking' };
  }
  if (quota.status === 'error') {
    return { ...account, state: 'error', message: quota.error ?? null };
  }

  const measured = windows.filter((window) => window.remaining !== null);
  if (measured.length === 0) return { ...account, state: 'untracked' };

  const spent = measured.filter((window) => (window.remaining as number) <= 0);
  if (spent.length > 0) {
    // Every spent window has to roll over before the account takes requests again.
    const resets = spent.map((window) => window.resetAtMs);
    const recoversAtMs = resets.every((value): value is number => value !== null)
      ? Math.max(...resets)
      : null;
    return { ...account, state: 'out', recoversAtMs };
  }

  const lowest = Math.min(...measured.map((window) => window.remaining as number));
  return { ...account, state: lowest < LOW_REMAINING_PERCENT ? 'low' : 'ready' };
}

/** Same bar as the agenthub cooldown re-check: 99.5% used still counts as spent. */
export const STALE_COOLDOWN_MIN_REMAINING = 0.5;

/**
 * True when CLIProxy still holds a cooldown for a Claude account that Anthropic, read
 * fresh by this page, says has room in every window. That happens after a reset made
 * outside the proxy (the Claude app, claude.ai): nothing tells CLIProxy, so it keeps
 * refusing the account until the old reset time. `observedAtMs` must come from a quota
 * read that started at or after `freshSinceMs`, so a cached read from before the
 * cooldown began can never clear it.
 */
export function hasStaleClaudeCooldown(
  account: OverviewAccount,
  observedAtMs: number | null,
  freshSinceMs: number
): boolean {
  if (account.quotaType !== 'claude' || account.state !== 'cooling' || !account.authIndex) {
    return false;
  }
  if (observedAtMs === null || !Number.isFinite(observedAtMs) || observedAtMs < freshSinceMs) {
    return false;
  }
  const measured = account.windows.filter((window) => window.remaining !== null);
  return (
    measured.length > 0 &&
    measured.every((window) => (window.remaining as number) >= STALE_COOLDOWN_MIN_REMAINING)
  );
}

/** True when some quota window is fully used, so clearing a cooldown cannot help. */
export const hasSpentWindow = (account: OverviewAccount) =>
  account.windows.some((window) => window.remaining !== null && window.remaining <= 0);

const USABLE: ReadonlySet<AccountState> = new Set(['ready', 'low', 'untracked']);
export const isUsable = (account: OverviewAccount) => USABLE.has(account.state);

/** Accounts that need a decision come first; disabled ones sink to the bottom. */
const STATE_ORDER: Record<AccountState, number> = {
  signin: 0,
  error: 1,
  out: 2,
  cooling: 3,
  low: 4,
  ready: 5,
  untracked: 6,
  checking: 7,
  disabled: 8,
};

export function groupByProvider(accounts: OverviewAccount[]): ProviderGroup[] {
  const groups = new Map<string, OverviewAccount[]>();
  for (const account of accounts) {
    const list = groups.get(account.provider) ?? [];
    list.push(account);
    groups.set(account.provider, list);
  }

  const rank = (provider: string) => {
    const index = PROVIDER_ORDER.indexOf(provider);
    return index === -1 ? PROVIDER_ORDER.length : index;
  };

  return Array.from(groups.entries())
    .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
    .map(([provider, list]) => {
      const sorted = [...list].sort(
        (a, b) => STATE_ORDER[a.state] - STATE_ORDER[b.state] || a.label.localeCompare(b.label)
      );
      const enabled = sorted.filter((account) => account.state !== 'disabled');
      const usable = enabled.filter(isUsable).length;
      const recoveries = enabled
        .map((account) => account.recoversAtMs)
        .filter((value): value is number => value !== null);
      return {
        provider,
        label: providerLabel(provider),
        accounts: sorted,
        enabled: enabled.length,
        usable,
        recoversAtMs: usable === 0 && recoveries.length > 0 ? Math.min(...recoveries) : null,
      };
    });
}

export function buildHeadline(groups: ProviderGroup[]): Headline {
  const active = groups.filter((group) => group.enabled > 0);
  if (active.length === 0) return { kind: 'empty' };

  const enabledAccounts = active.flatMap((group) =>
    group.accounts.filter((account) => account.state !== 'disabled')
  );
  const settled = enabledAccounts.filter((account) => account.state !== 'checking');
  if (settled.length === 0) return { kind: 'checking' };

  // A provider still loading is not "blocked" yet.
  const blocked = active.filter(
    (group) =>
      group.usable === 0 &&
      group.accounts.every((account) => account.state !== 'checking')
  );
  const usable = enabledAccounts.filter(isUsable).length;

  if (blocked.length === 0) {
    return { kind: 'ready', usable, enabled: enabledAccounts.length };
  }

  const recoveries = blocked
    .map((group) => group.recoversAtMs)
    .filter((value): value is number => value !== null);
  const recoversAtMs = recoveries.length > 0 ? Math.min(...recoveries) : null;

  if (blocked.length === active.length) return { kind: 'blocked', recoversAtMs };
  return { kind: 'partial', blocked, recoversAtMs };
}

export function buildOverview(
  files: AuthFileItem[],
  quotaFor: (file: AuthFileItem, type: QuotaProviderType) => QuotaLike | undefined,
  nowMs: number
) {
  const accounts = files.map((file) => {
    const type = resolveQuotaProviderType(file);
    return buildAccount(file, type ? quotaFor(file, type) : undefined, nowMs);
  });
  const groups = groupByProvider(accounts);
  return { accounts, groups, headline: buildHeadline(groups) };
}
