import { describe, expect, test } from 'bun:test';
import {
  buildAccount,
  buildHeadline,
  buildOverview,
  groupByProvider,
  hasStaleClaudeCooldown,
  nextResetAt,
  planLabel,
  providerLabel,
  type QuotaLike,
} from '../src/features/overview/model';
import type { AuthFileItem } from '../src/types';

const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 11, 7, 12, 0, 0);

const codexFile = (name: string, extra: Partial<AuthFileItem> = {}): AuthFileItem => ({
  name,
  type: 'codex',
  email: `${name}@example.com`,
  authIndex: name,
  ...extra,
});

/** Codex quota with a 5-hour and a weekly window, values in percent USED. */
const codexQuota = (
  sessionUsed: number,
  weeklyUsed: number,
  { sessionResetIn = 2 * HOUR, weeklyResetIn = 48 * HOUR } = {}
): QuotaLike & Record<string, unknown> => ({
  status: 'success',
  planType: 'pro',
  windows: [
    {
      id: 'five-hour',
      label: '5h',
      usedPercent: sessionUsed,
      resetLabel: '',
      resetAtMs: NOW + sessionResetIn,
      periodHours: 5,
    },
    {
      id: 'weekly',
      label: 'Weekly',
      usedPercent: weeklyUsed,
      resetLabel: '',
      resetAtMs: NOW + weeklyResetIn,
      periodHours: 168,
    },
  ],
});

describe('nextResetAt', () => {
  test('keeps a future anchor', () => {
    expect(nextResetAt(NOW + HOUR, 5, NOW)).toBe(NOW + HOUR);
  });

  test('rolls a stale anchor forward by whole periods', () => {
    expect(nextResetAt(NOW - 6 * HOUR, 5, NOW)).toBe(NOW + 4 * HOUR);
  });

  test('returns null without an anchor', () => {
    expect(nextResetAt(null, 5, NOW)).toBeNull();
  });
});

describe('buildAccount', () => {
  test('reads session and weekly windows with an even-pace reference', () => {
    const account = buildAccount(codexFile('a'), codexQuota(40, 10), NOW);
    expect(account.state).toBe('ready');
    expect(account.plan).toBe('Pro');
    const session = account.windows.find((window) => window.kind === 'session');
    const weekly = account.windows.find((window) => window.kind === 'weekly');
    expect(session?.remaining).toBe(60);
    expect(session?.resetAtMs).toBe(NOW + 2 * HOUR);
    // Two of five hours left: even spending would leave 40%.
    expect(session?.paceRemaining).toBeCloseTo(40, 5);
    expect(weekly?.remaining).toBe(90);
  });

  test('an idle window without a reset time still reads as used 0%', () => {
    const quota = codexQuota(0, 30);
    (quota.windows as { resetAtMs: number | null }[])[0].resetAtMs = null;
    const session = buildAccount(codexFile('a'), quota, NOW).windows.find(
      (window) => window.kind === 'session'
    );
    expect(session).toEqual({
      kind: 'session',
      remaining: 100,
      resetAtMs: null,
      periodHours: 5,
      paceRemaining: null,
    });
  });

  test('marks an account low under the threshold', () => {
    expect(buildAccount(codexFile('a'), codexQuota(90, 20), NOW).state).toBe('low');
  });

  test('marks an exhausted window as out, recovering when it resets', () => {
    const account = buildAccount(codexFile('a'), codexQuota(100, 30), NOW);
    expect(account.state).toBe('out');
    expect(account.recoversAtMs).toBe(NOW + 2 * HOUR);
  });

  test('waits for every exhausted window before recovering', () => {
    const account = buildAccount(codexFile('a'), codexQuota(100, 100), NOW);
    expect(account.recoversAtMs).toBe(NOW + 48 * HOUR);
  });

  test('disabled wins over everything else', () => {
    const account = buildAccount(codexFile('a', { disabled: true }), codexQuota(100, 100), NOW);
    expect(account.state).toBe('disabled');
  });

  test('a sign-in verdict asks for a sign-in', () => {
    const file = codexFile('a', { recovery: { requiresSignIn: true } });
    expect(buildAccount(file, codexQuota(0, 0), NOW).state).toBe('signin');
  });

  test('a credential-wide cooldown shows when it ends', () => {
    const file = codexFile('a', {
      cooldownSnapshot: {
        receivedAtMs: NOW - 60_000,
        records: [
          { scope: 'credential', reason: 'quota', retryAt: '', remainingSeconds: 600 },
          { scope: 'model', modelKey: 'x', reason: 'quota', retryAt: '', remainingSeconds: 9000 },
        ],
      },
    });
    const account = buildAccount(file, codexQuota(10, 10), NOW);
    expect(account.state).toBe('cooling');
    expect(account.recoversAtMs).toBe(NOW - 60_000 + 600_000);
  });

  test('an elapsed cooldown no longer blocks the account', () => {
    const file = codexFile('a', {
      cooldownSnapshot: {
        receivedAtMs: NOW - 20 * 60_000,
        records: [{ scope: 'credential', reason: 'quota', retryAt: '', remainingSeconds: 60 }],
      },
    });
    expect(buildAccount(file, codexQuota(10, 10), NOW).state).toBe('ready');
  });

  test('quota still loading reads as checking', () => {
    expect(buildAccount(codexFile('a'), { status: 'loading' }, NOW).state).toBe('checking');
    expect(buildAccount(codexFile('a'), undefined, NOW).state).toBe('checking');
  });

  test('a quota error surfaces its message', () => {
    const account = buildAccount(codexFile('a'), { status: 'error', error: 'HTTP 401' }, NOW);
    expect(account.state).toBe('error');
    expect(account.message).toBe('HTTP 401');
  });

  test('providers without quota support are untracked, not blocked', () => {
    const file: AuthFileItem = { name: 'g.json', type: 'gemini-cli', email: 'g@example.com' };
    const account = buildAccount(file, undefined, NOW);
    expect(account.state).toBe('untracked');
    expect(account.provider).toBe('gemini-cli');
  });
});

describe('grouping and headline', () => {
  test('orders providers and puts accounts needing attention first', () => {
    const accounts = [
      buildAccount(codexFile('ok'), codexQuota(10, 10), NOW),
      buildAccount(codexFile('spent'), codexQuota(100, 10), NOW),
      buildAccount({ name: 'c.json', type: 'claude', email: 'c@example.com' }, undefined, NOW),
    ];
    const groups = groupByProvider(accounts);
    expect(groups.map((group) => group.provider)).toEqual(['claude', 'codex']);
    expect(groups[1].accounts.map((account) => account.fileName)).toEqual(['spent', 'ok']);
    expect(groups[1].usable).toBe(1);
    expect(groups[1].enabled).toBe(2);
  });

  test('ready when every provider has room', () => {
    const { headline } = buildOverview(
      [codexFile('a'), codexFile('b')],
      () => codexQuota(20, 20),
      NOW
    );
    expect(headline).toEqual({ kind: 'ready', usable: 2, enabled: 2 });
  });

  test('partial names the blocked provider and its first recovery', () => {
    const files = [codexFile('a'), { name: 'g.json', type: 'gemini-cli' } as AuthFileItem];
    const { headline } = buildOverview(files, () => codexQuota(100, 20), NOW);
    expect(headline.kind).toBe('partial');
    if (headline.kind !== 'partial') return;
    expect(headline.blocked.map((group) => group.label)).toEqual(['Codex']);
    expect(headline.recoversAtMs).toBe(NOW + 2 * HOUR);
  });

  test('blocked when nothing can take a request', () => {
    const { headline } = buildOverview([codexFile('a')], () => codexQuota(100, 20), NOW);
    expect(headline).toEqual({ kind: 'blocked', recoversAtMs: NOW + 2 * HOUR });
  });

  test('checking until a first answer arrives, empty without accounts', () => {
    expect(buildOverview([codexFile('a')], () => undefined, NOW).headline).toEqual({
      kind: 'checking',
    });
    expect(buildHeadline([])).toEqual({ kind: 'empty' });
    expect(
      buildOverview([codexFile('a', { disabled: true })], () => undefined, NOW).headline
    ).toEqual({ kind: 'empty' });
  });
});

describe('labels', () => {
  test('provider and plan labels read naturally', () => {
    expect(providerLabel('codex')).toBe('Codex');
    expect(providerLabel('some-new_thing')).toBe('Some New Thing');
    expect(planLabel('max_20x')).toBe('Max 20x');
    expect(planLabel('plan_max20')).toBe('Max 20x');
    expect(planLabel('plan_team')).toBe('Team');
    expect(planLabel('')).toBeNull();
    expect(planLabel(undefined)).toBeNull();
  });
});

describe('hasStaleClaudeCooldown', () => {
  const cooling = {
    receivedAtMs: NOW,
    records: [{ scope: 'credential', reason: 'quota', retryAt: '', remainingSeconds: 6 * 3600 }],
  };
  const claudeFile = (extra: Partial<AuthFileItem> = {}): AuthFileItem => ({
    name: 'claude-a.json',
    type: 'claude',
    email: 'a@example.com',
    authIndex: 'a',
    cooldownSnapshot: cooling,
    ...extra,
  });
  const claudeQuota = (sessionUsed: number, weeklyUsed: number) => ({
    status: 'success',
    windows: [
      {
        id: 'five-hour',
        label: '5h',
        usedPercent: sessionUsed,
        resetLabel: '',
        resetAtMs: NOW + HOUR,
        periodHours: 5,
      },
      {
        id: 'seven-day',
        label: '7d',
        usedPercent: weeklyUsed,
        resetLabel: '',
        resetAtMs: NOW + 48 * HOUR,
        periodHours: 168,
      },
    ],
  });
  const SEEN = NOW - 60_000;

  test('a fresh read with room in every window marks the cooldown stale', () => {
    const account = buildAccount(claudeFile(), claudeQuota(0, 20), NOW);
    expect(account.state).toBe('cooling');
    expect(hasStaleClaudeCooldown(account, NOW, SEEN)).toBe(true);
  });

  test('a spent window, or 99.5% used, keeps the cooldown', () => {
    expect(
      hasStaleClaudeCooldown(buildAccount(claudeFile(), claudeQuota(0, 100), NOW), NOW, SEEN)
    ).toBe(false);
    expect(
      hasStaleClaudeCooldown(buildAccount(claudeFile(), claudeQuota(99.6, 0), NOW), NOW, SEEN)
    ).toBe(false);
  });

  test('a read from before the cooldown was first seen can never clear it', () => {
    const account = buildAccount(claudeFile(), claudeQuota(0, 0), NOW);
    expect(hasStaleClaudeCooldown(account, SEEN - 1, SEEN)).toBe(false);
    expect(hasStaleClaudeCooldown(account, null, SEEN)).toBe(false);
  });

  test('only Claude accounts that are cooling and have an auth index qualify', () => {
    const notCooling = buildAccount(
      claudeFile({ cooldownSnapshot: undefined }),
      claudeQuota(0, 0),
      NOW
    );
    expect(hasStaleClaudeCooldown(notCooling, NOW, SEEN)).toBe(false);
    const noIndex = buildAccount(claudeFile({ authIndex: undefined }), claudeQuota(0, 0), NOW);
    expect(hasStaleClaudeCooldown(noIndex, NOW, SEEN)).toBe(false);
    const codex = buildAccount(
      codexFile('c', { cooldownSnapshot: cooling }),
      codexQuota(0, 0),
      NOW
    );
    expect(codex.state).toBe('cooling');
    expect(hasStaleClaudeCooldown(codex, NOW, SEEN)).toBe(false);
  });
});
