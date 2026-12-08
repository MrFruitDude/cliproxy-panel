/**
 * Overview: the account pool at a glance, built with ObsidianUI components.
 *
 * Answers one question first ("can my agents run right now?") and then shows, per
 * provider, how much of each account's session and weekly window is used, how far
 * ahead of an even pace it is, when it resets, and how its recent requests went.
 *
 * Data contracts it relies on, all upstream:
 * - authFilesApi.list for accounts, cooldown snapshots and recent request buckets;
 * - useQuotaBatchLoader + useQuotaStore for quota, shared with the Quota page cache;
 * - authFilesApi.resetCooldown, the one write this page makes itself: on request, and on its
 *   own when a fresh Anthropic read shows a Claude account CLIProxy still cools has room
 *   again (a reset made in the Claude app never reaches the proxy);
 * - the Quota page's banked-reset dialog, opened from a Claude row.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { LogIn, RefreshCw, RotateCcw, Snowflake, TriangleAlert } from 'lucide-react';
import { authFilesApi } from '@/services/api';
import { useHeaderRefresh } from '@/hooks/useHeaderRefresh';
import { useNow } from '@/hooks/useNow';
import { useAuthStore, useNotificationStore, useQuotaStore } from '@/stores';
import type { AuthFileItem, ClaudeQuotaState } from '@/types';
import { getQuotaCacheKey } from '@/utils/quota/identity';
import { RECENT_REQUEST_BLOCK_COUNT } from '@/utils/recentRequests';
import { classifyQuotaFiles } from '@/features/quota/logic';
import { useQuotaBatchLoader } from '@/features/quota/hooks/useQuotaBatchLoader';
import type { QuotaProviderType } from '@/features/quota/providers/types';
import { Badge } from '@/components/obsidian/badge';
import { Button } from '@/components/obsidian/button';
import { Skeleton } from '@/components/obsidian/skeleton';
import { SegmentMeter, type MeterTone } from '@/components/obsidian/segment-meter';
import { ActivityBars, type ActivitySlot } from '@/components/obsidian/activity-bars';
import { cn } from '@/lib/utils';
import {
  LOW_REMAINING_PERCENT,
  buildOverview,
  hasSpentWindow,
  hasStaleClaudeCooldown,
  type AccountState,
  type Headline,
  type OverviewAccount,
  type OverviewWindow,
  type ProviderGroup,
  type QuotaLike,
  type WindowKind,
} from './model';
import { useCountdown } from './useCountdown';
import { OverviewClaudeReset } from './OverviewClaudeReset';

/** Accounts list refresh: cheap, carries cooldowns and request buckets. */
const FILES_REFRESH_MS = 60_000;
/** Quota refresh: each one calls the providers' usage endpoints, so keep it unhurried. */
const QUOTA_REFRESH_MS = 5 * 60_000;
const SLOT_MINUTES = 10;

const QUOTA_KEYS: Record<QuotaProviderType, keyof ReturnType<typeof useQuotaStore.getState>> = {
  antigravity: 'antigravityQuota',
  claude: 'claudeQuota',
  codex: 'codexQuota',
  devin: 'devinQuota',
  kimi: 'kimiQuota',
  copilot: 'copilotQuota',
  meta: 'metaQuota',
  plugin: 'pluginQuota',
  xai: 'xaiQuota',
};

const toneFor = (remaining: number | null): MeterTone => {
  if (remaining === null) return 'none';
  if (remaining <= 0) return 'down';
  if (remaining < LOW_REMAINING_PERCENT) return 'down';
  if (remaining < 35) return 'degraded';
  return 'up';
};

const STATE_DOT: Record<AccountState, string> = {
  ready: 'bg-status-up',
  low: 'bg-status-degraded',
  out: 'bg-status-down',
  cooling: 'bg-status-degraded',
  signin: 'bg-status-down',
  error: 'bg-status-down',
  checking: 'bg-muted-foreground/50',
  untracked: 'bg-status-up/60',
  disabled: 'bg-muted-foreground/30',
};

const visibleNow = () => typeof document === 'undefined' || document.visibilityState !== 'hidden';

export function OverviewPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const connectionStatus = useAuthStore((state) => state.connectionStatus);
  const showNotification = useNotificationStore((state) => state.showNotification);
  const now = useNow();
  const format = useCountdown();

  const [files, setFiles] = useState<AuthFileItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [clearing, setClearing] = useState<string | null>(null);
  const [resetFor, setResetFor] = useState<string | null>(null);
  /** When this page first saw each cooldown; only quota read after that may clear it. */
  const coolingSeenAt = useRef(new Map<string, number>());
  /** One automatic clear per cooldown sighting, never a loop. */
  const autoSynced = useRef(new Set<string>());
  const listRequest = useRef(0);
  const lastQuotaLoad = useRef(0);

  const { loadQuota, batchLoading } = useQuotaBatchLoader();

  const loadFiles = useCallback(async () => {
    const requestId = ++listRequest.current;
    if (connectionStatus !== 'connected') {
      setFiles([]);
      setLoading(false);
      return [];
    }
    try {
      const data = await authFilesApi.list();
      if (requestId !== listRequest.current) return null;
      const next = data?.files ?? [];
      setFiles(next);
      setError('');
      return next;
    } catch (err: unknown) {
      if (requestId !== listRequest.current) return null;
      setError(err instanceof Error ? err.message : String(err));
      return null;
    } finally {
      if (requestId === listRequest.current) setLoading(false);
    }
  }, [connectionStatus]);

  const refreshQuota = useCallback(
    async (list: AuthFileItem[]) => {
      lastQuotaLoad.current = Date.now();
      await loadQuota(classifyQuotaFiles(list));
    },
    [loadQuota]
  );

  const refreshAll = useCallback(async () => {
    const list = await loadFiles();
    if (list) await refreshQuota(list);
  }, [loadFiles, refreshQuota]);

  useHeaderRefresh(refreshAll);

  // First load, then keep both lists fresh while the tab is in view.
  useEffect(() => {
    void refreshAll();
    const timer = window.setInterval(() => {
      if (!visibleNow()) return;
      void loadFiles().then((list) => {
        if (list && Date.now() - lastQuotaLoad.current >= QUOTA_REFRESH_MS) {
          void refreshQuota(list);
        }
      });
    }, FILES_REFRESH_MS);
    return () => {
      window.clearInterval(timer);
      listRequest.current += 1;
    };
  }, [refreshAll, loadFiles, refreshQuota]);

  const quotaState = useQuotaStore();
  const quotaFor = useCallback(
    (file: AuthFileItem, type: QuotaProviderType) =>
      (quotaState[QUOTA_KEYS[type]] as Record<string, QuotaLike> | undefined)?.[
        getQuotaCacheKey(file)
      ],
    [quotaState]
  );

  const overview = useMemo(() => buildOverview(files, quotaFor, now), [files, quotaFor, now]);

  const clearCooldown = useCallback(
    async (account: OverviewAccount) => {
      if (!account.authIndex) return;
      setClearing(account.key);
      try {
        await authFilesApi.resetCooldown(account.authIndex);
        showNotification(t('overview.cooldown_cleared', { name: account.label }), 'success');
        await loadFiles();
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        showNotification(t('overview.cooldown_failed', { name: account.label, message }), 'error');
      } finally {
        setClearing(null);
      }
    },
    [loadFiles, showNotification, t]
  );

  // A reset made outside the proxy (the Claude app, claude.ai) never reaches CLIProxy, so
  // it keeps refusing the account until the old reset time. When this page's own fresh
  // read shows room in every window, tell CLIProxy by clearing that cooldown.
  useEffect(() => {
    const seen = coolingSeenAt.current;
    const cooling = overview.groups
      .flatMap((group) => group.accounts)
      .filter((account) => account.state === 'cooling');
    const live = new Set(cooling.map((account) => account.key));
    for (const key of [...seen.keys()]) if (!live.has(key)) seen.delete(key);
    for (const account of cooling) {
      if (!seen.has(account.key)) seen.set(account.key, Date.now());
      const seenAt = seen.get(account.key) as number;
      const tag = `${account.key}@${seenAt}`;
      if (autoSynced.current.has(tag) || !account.authIndex) continue;
      const file = files.find((item) => item.name === account.fileName);
      const quota = file ? (quotaFor(file, 'claude') as ClaudeQuotaState | undefined) : undefined;
      const observedAtMs =
        quota?.status === 'success' && quota.observedAt ? Date.parse(quota.observedAt) : null;
      if (!hasStaleClaudeCooldown(account, observedAtMs, seenAt)) continue;
      autoSynced.current.add(tag);
      const authIndex = account.authIndex;
      void authFilesApi
        .resetCooldown(authIndex)
        .then(() => {
          showNotification(t('overview.cooldown_synced', { name: account.label }), 'success');
          return loadFiles();
        })
        .catch(() => {
          // Quiet: the agenthub re-check timer retries, and the row keeps its manual button.
        });
    }
  }, [overview, files, quotaFor, loadFiles, showNotification, t]);

  const resetFile = resetFor
    ? files.find((file) => getQuotaCacheKey(file) === resetFor)
    : undefined;
  const resetAccount = resetFor
    ? overview.groups.flatMap((group) => group.accounts).find((account) => account.key === resetFor)
    : undefined;
  const closeReset = useCallback(() => setResetFor(null), []);

  const busy = loading || batchLoading;

  return (
    <div
      data-obsidian
      className="mx-auto flex w-full max-w-[1180px] flex-col gap-10 px-1 pb-16 pt-2 font-sans text-foreground"
    >
      <HeadlineBlock
        headline={loading && files.length === 0 ? { kind: 'checking' } : overview.headline}
        now={now}
        format={format}
        busy={busy}
        onAddAccount={() => navigate('/oauth')}
        groups={overview.groups}
      />

      {error && (
        <div
          role="alert"
          className="flex items-center justify-between gap-4 rounded-lg border border-status-down/30 bg-status-down/10 px-4 py-3 text-[13px] text-status-down"
        >
          <span>{t('overview.load_failed', { message: error })}</span>
          <Button size="sm" variant="outline" onClick={() => void refreshAll()}>
            {t('overview.retry')}
          </Button>
        </div>
      )}

      {loading && files.length === 0 ? (
        <LoadingGroups />
      ) : (
        overview.groups.map((group) => (
          <ProviderSection
            key={group.provider}
            group={group}
            now={now}
            format={format}
            clearing={clearing}
            onClearCooldown={clearCooldown}
            onUseReset={(account) => setResetFor(account.key)}
            onSignIn={() => navigate('/oauth')}
            onDetails={() => navigate('/auth-files')}
          />
        ))
      )}

      {resetFile && resetAccount && (
        <OverviewClaudeReset
          key={resetAccount.key}
          file={resetFile}
          name={resetAccount.label}
          onClose={closeReset}
          onRefresh={() => void refreshAll()}
        />
      )}
    </div>
  );
}

type Format = ReturnType<typeof useCountdown>;

function HeadlineBlock({
  headline,
  now,
  format,
  busy,
  onAddAccount,
  groups,
}: {
  headline: Headline;
  now: number;
  format: Format;
  busy: boolean;
  onAddAccount: () => void;
  groups: ProviderGroup[];
}) {
  const { t } = useTranslation();
  const until = (ms: number | null) => (ms === null ? null : format.countdown(ms - now));

  let title: string;
  let detail: string;
  let tone: 'up' | 'degraded' | 'down' | 'none';
  switch (headline.kind) {
    case 'empty':
      title = t('overview.title_empty');
      detail = t('overview.sub_empty');
      tone = 'none';
      break;
    case 'checking':
      title = t('overview.title_checking');
      detail = '';
      tone = 'none';
      break;
    case 'ready':
      title = t('overview.title_ready');
      detail = t('overview.sub_ready', { usable: headline.usable, enabled: headline.enabled });
      tone = 'up';
      break;
    case 'partial': {
      const time = until(headline.recoversAtMs);
      title = t('overview.title_partial', {
        providers: format.list(headline.blocked.map((group) => group.label)),
      });
      detail = time ? t('overview.sub_partial_time', { time }) : t('overview.sub_partial');
      tone = 'degraded';
      break;
    }
    case 'blocked': {
      const time = until(headline.recoversAtMs);
      title = t('overview.title_blocked');
      detail = time ? t('overview.sub_blocked_time', { time }) : t('overview.sub_blocked');
      tone = 'down';
      break;
    }
  }

  // The brand band is orange while agents can run (or nothing is known yet). When some or
  // all accounts are blocked it turns ink, so brand orange never stands in for a warning.
  const bandTone = tone === 'degraded' || tone === 'down' ? tone : 'brand';

  return (
    <header className="flex flex-col gap-5 pt-2">
      <div
        className="brand-band flex min-h-[188px] flex-col items-center justify-center gap-6 px-6 py-11 text-center"
        data-tone={bandTone}
      >
        <h1
          aria-live="polite"
          className="flex max-w-[22ch] items-center gap-3.5 text-balance text-[clamp(30px,4vw,48px)] font-medium leading-[1.02] tracking-[-0.025em]"
        >
          <span aria-hidden className="relative grid size-3 shrink-0 place-items-center">
            {(tone === 'down' || tone === 'degraded') && (
              <span
                className={cn(
                  'obsidian-ping absolute inset-0 rounded-full',
                  tone === 'down' ? 'bg-status-down' : 'bg-status-degraded'
                )}
              />
            )}
            <span
              className={cn(
                'size-2.5 rounded-full',
                tone === 'up' && 'bg-white',
                tone === 'degraded' && 'bg-status-degraded',
                tone === 'down' && 'bg-status-down',
                tone === 'none' && 'obsidian-pulse bg-white/70'
              )}
            />
          </span>
          {title}
        </h1>
        {headline.kind === 'empty' && (
          <button
            type="button"
            onClick={onAddAccount}
            className="h-11 rounded-full bg-white px-6 text-[15px] font-medium text-[#171717] outline-none transition-colors duration-200 hover:bg-[#fdf0e8] focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--band-bg)]"
          >
            {t('overview.add_account')}
          </button>
        )}
      </div>

      {(detail || (busy && headline.kind !== 'checking')) && (
        <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2 px-0.5">
          {detail ? (
            <p className="text-pretty text-[14px] leading-[21px] text-[var(--text-secondary)]">
              {detail}
            </p>
          ) : (
            <span />
          )}
          {busy && headline.kind !== 'checking' && (
            <span className="flex items-center gap-1.5 text-[12px] font-medium text-muted-foreground">
              <RefreshCw aria-hidden className="size-3.5 animate-spin motion-reduce:animate-none" />
              {t('overview.refreshing')}
            </span>
          )}
        </div>
      )}

      {groups.length > 0 && (
        <nav aria-label={t('overview.providers_label')} className="flex flex-wrap gap-2">
          {groups.map((group) => {
            const state =
              group.enabled === 0
                ? 'bg-muted-foreground/30'
                : group.usable === 0
                  ? 'bg-status-down'
                  : group.usable < group.enabled
                    ? 'bg-status-degraded'
                    : 'bg-status-up';
            return (
              <a
                key={group.provider}
                href={`#provider-${group.provider}`}
                onClick={(event) => {
                  event.preventDefault();
                  document
                    .getElementById(`provider-${group.provider}`)
                    ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }}
                className="inline-flex h-8 items-center gap-2 rounded-lg bg-card px-3 text-[13px] font-medium text-foreground shadow-ring outline-none transition-colors duration-200 hover:bg-[var(--bg-quinary)] focus-visible:ring-2 focus-visible:ring-foreground"
              >
                <span aria-hidden className={cn('size-1.5 rounded-full', state)} />
                {group.label}
                <span className="tabular-nums text-muted-foreground">
                  {group.usable}/{group.enabled}
                </span>
              </a>
            );
          })}
        </nav>
      )}
    </header>
  );
}

function ProviderSection({
  group,
  now,
  format,
  clearing,
  onClearCooldown,
  onUseReset,
  onSignIn,
  onDetails,
}: {
  group: ProviderGroup;
  now: number;
  format: Format;
  clearing: string | null;
  onClearCooldown: (account: OverviewAccount) => void;
  onUseReset: (account: OverviewAccount) => void;
  onSignIn: () => void;
  onDetails: () => void;
}) {
  const { t } = useTranslation();
  const headingId = `provider-${group.provider}-heading`;
  const hasWindows = group.accounts.some((account) => account.windows.length > 0);

  return (
    <section id={`provider-${group.provider}`} aria-labelledby={headingId} className="scroll-mt-6">
      <div className="mb-3 flex items-baseline justify-between gap-4 px-0.5">
        <h2 id={headingId} className="text-[16px] font-medium leading-6 tracking-[-0.01em]">
          {group.label}
        </h2>
        <span className="text-[12px] font-medium tabular-nums text-muted-foreground">
          {t('overview.provider_ready', { usable: group.usable, enabled: group.enabled })}
        </span>
      </div>

      <div className="@container overflow-hidden rounded-xl bg-card shadow-ring">
        <div
          aria-hidden
          className={cn(
            'hidden gap-6 border-b border-border px-5 py-2.5 text-[12px] font-medium text-muted-foreground @[900px]:grid',
            hasWindows
              ? 'grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,0.9fr)_8.5rem]'
              : 'grid-cols-[minmax(0,1.5fr)_minmax(0,0.9fr)_8.5rem]'
          )}
        >
          <span>{t('overview.col_account')}</span>
          {hasWindows && <span>{t('overview.window_session')}</span>}
          {hasWindows && <span>{t('overview.window_weekly')}</span>}
          <span>{t('overview.col_requests')}</span>
          <span />
        </div>
        <ul className="flex flex-col">
          {group.accounts.map((account) => (
            <AccountRow
              key={account.key}
              account={account}
              showWindows={hasWindows}
              now={now}
              format={format}
              clearing={clearing === account.key}
              onClearCooldown={() => onClearCooldown(account)}
              onUseReset={() => onUseReset(account)}
              onSignIn={onSignIn}
              onDetails={onDetails}
            />
          ))}
        </ul>
      </div>
    </section>
  );
}

function AccountRow({
  account,
  showWindows,
  now,
  format,
  clearing,
  onClearCooldown,
  onUseReset,
  onSignIn,
  onDetails,
}: {
  account: OverviewAccount;
  showWindows: boolean;
  now: number;
  format: Format;
  clearing: boolean;
  onClearCooldown: () => void;
  onUseReset: () => void;
  onSignIn: () => void;
  onDetails: () => void;
}) {
  const { t } = useTranslation();
  const windowOf = (kind: WindowKind) => account.windows.find((window) => window.kind === kind);
  const dimmed = account.state === 'disabled';

  return (
    <li
      className={cn(
        'grid grid-cols-1 gap-x-6 gap-y-4 border-t border-border px-5 py-4 first:border-t-0',
        '@[640px]:grid-cols-2',
        showWindows
          ? '@[900px]:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,0.9fr)_8.5rem]'
          : '@[900px]:grid-cols-[minmax(0,1.5fr)_minmax(0,0.9fr)_8.5rem]',
        '@[900px]:items-center',
        dimmed && 'opacity-55'
      )}
    >
      <div className="flex min-w-0 items-start gap-3 @[640px]:col-span-2 @[900px]:col-span-1">
        <span
          aria-hidden
          className={cn(
            'mt-[7px] size-2 shrink-0 rounded-full',
            STATE_DOT[account.state],
            account.state === 'checking' && 'obsidian-pulse'
          )}
        />
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <span
              className="min-w-0 truncate text-[14px] font-medium tracking-[-0.01em]"
              title={account.label}
            >
              {account.label}
            </span>
            {account.plan && (
              <Badge
                variant="outline"
                className="h-5 border-border px-1.5 text-[11px] text-muted-foreground"
              >
                {account.plan}
              </Badge>
            )}
          </div>
          <StateLine account={account} now={now} format={format} />
        </div>
      </div>

      {showWindows && (
        <>
          <WindowCell kind="session" window={windowOf('session')} now={now} format={format} />
          <WindowCell kind="weekly" window={windowOf('weekly')} now={now} format={format} />
        </>
      )}

      <RequestsCell account={account} format={format} />

      <div className="flex items-center justify-start gap-1 @[640px]:col-span-2 @[900px]:col-span-1 @[900px]:justify-end">
        {account.state === 'cooling' && account.authIndex && !hasSpentWindow(account) && (
          <Button size="sm" variant="ghost" onClick={onClearCooldown} disabled={clearing}>
            <Snowflake />
            {t('overview.action_clear_cooldown')}
          </Button>
        )}
        {account.quotaType === 'claude' &&
          account.authIndex &&
          (account.state === 'out' || (account.state === 'cooling' && hasSpentWindow(account))) && (
            <Button size="sm" variant="ghost" onClick={onUseReset}>
              <RotateCcw />
              {t('overview.action_use_reset')}
            </Button>
          )}
        {account.state === 'signin' && (
          <Button size="sm" variant="outline" onClick={onSignIn}>
            <LogIn />
            {t('overview.action_sign_in')}
          </Button>
        )}
        {account.state === 'error' && (
          <Button size="sm" variant="ghost" onClick={onDetails}>
            <TriangleAlert />
            {t('overview.action_details')}
          </Button>
        )}
      </div>
    </li>
  );
}

function StateLine({
  account,
  now,
  format,
}: {
  account: OverviewAccount;
  now: number;
  format: Format;
}) {
  const { t } = useTranslation();
  const time = account.recoversAtMs !== null ? format.countdown(account.recoversAtMs - now) : null;
  const text = (() => {
    switch (account.state) {
      case 'out':
        return time ? t('overview.state_out_until', { time }) : t('overview.state_out');
      case 'cooling':
        return time ? t('overview.state_cooling_until', { time }) : t('overview.state_cooling');
      default:
        return t(`overview.state_${account.state}`);
    }
  })();
  const urgent = ['out', 'signin', 'error'].includes(account.state);
  const warn = ['low', 'cooling'].includes(account.state);

  return (
    <span
      className={cn(
        'text-[12.5px] leading-4',
        urgent ? 'text-status-down' : warn ? 'text-status-degraded-text' : 'text-muted-foreground'
      )}
      title={account.message ?? undefined}
    >
      {text}
      {account.message && account.state === 'error' ? (
        <span className="text-muted-foreground"> · {truncate(account.message, 64)}</span>
      ) : null}
    </span>
  );
}

const truncate = (value: string, max: number) =>
  value.length > max ? `${value.slice(0, max - 1)}…` : value;

function WindowCell({
  kind,
  window,
  now,
  format,
}: {
  kind: WindowKind;
  window: OverviewWindow | undefined;
  now: number;
  format: Format;
}) {
  const { t } = useTranslation();
  const name = t(`overview.window_${kind}`);

  if (!window || window.remaining === null) {
    return (
      <div className="flex flex-col gap-2">
        <div className="flex items-baseline justify-between gap-2 text-[12.5px]">
          <span className="text-muted-foreground @[900px]:hidden">{name}</span>
          <span className="text-muted-foreground/70">{t('overview.no_window')}</span>
        </div>
        <SegmentMeter used={null} tone="none" label={name} valueText={t('overview.no_window')} />
      </div>
    );
  }

  const used = Math.round(100 - window.remaining);
  const paceUsed = window.paceRemaining === null ? null : 100 - window.paceRemaining;
  const reset = window.resetAtMs !== null ? format.countdown(window.resetAtMs - now) : null;
  const valueText = reset
    ? t('overview.meter_value', { used, time: reset })
    : t('overview.meter_value_no_reset', { used });

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-2 text-[12.5px]">
        <span className="flex items-baseline gap-1.5">
          <span className="text-muted-foreground @[900px]:hidden">{name}</span>
          <span className="font-medium tabular-nums text-foreground">
            {t('overview.used_percent', { value: used })}
          </span>
        </span>
        {reset && (
          <span className="tabular-nums text-muted-foreground">
            {t('overview.resets_in', { time: reset })}
          </span>
        )}
      </div>
      <SegmentMeter
        used={used}
        paceUsed={paceUsed}
        tone={toneFor(window.remaining)}
        label={name}
        valueText={valueText}
      />
    </div>
  );
}

function RequestsCell({ account, format }: { account: OverviewAccount; format: Format }) {
  const { t } = useTranslation();
  const { blocks, blockDetails, totalSuccess, totalFailure } = account.activity;
  const slots: ActivitySlot[] = blocks.map((block, index) => {
    const detail = blockDetails[index];
    const start = format.clock(detail.startTime);
    const end = format.clock(detail.endTime);
    return {
      level:
        block === 'success'
          ? 'up'
          : block === 'mixed'
            ? 'degraded'
            : block === 'failure'
              ? 'down'
              : 'none',
      description:
        block === 'idle'
          ? t('overview.activity_slot_idle', { start, end })
          : t('overview.activity_slot', {
              start,
              end,
              success: detail.success,
              failed: detail.failure,
            }),
    };
  });

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-2 text-[12.5px]">
        <span className="text-muted-foreground @[900px]:hidden">{t('overview.col_requests')}</span>
        <span className="tabular-nums text-muted-foreground">
          <span className="text-foreground">{format.number(totalSuccess)}</span>
          {totalFailure > 0 && (
            <span className="text-status-down"> / {format.number(totalFailure)}</span>
          )}
        </span>
      </div>
      <ActivityBars
        slots={slots}
        height={14}
        label={t('overview.activity_label', {
          time: format.countdown(RECENT_REQUEST_BLOCK_COUNT * SLOT_MINUTES * 60_000),
        })}
      />
    </div>
  );
}

function LoadingGroups() {
  return (
    <div className="flex flex-col gap-10" aria-hidden>
      {[3, 2].map((rows, group) => (
        <div key={group} className="flex flex-col gap-3">
          <Skeleton className="h-5 w-28" />
          <div className="overflow-hidden rounded-xl bg-card shadow-ring">
            {Array.from({ length: rows }, (_, index) => (
              <div
                key={index}
                className="flex items-center gap-6 border-t border-border px-5 py-5 first:border-t-0"
              >
                <Skeleton className="h-4 w-56" />
                <Skeleton className="h-2 flex-1" />
                <Skeleton className="h-2 flex-1" />
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
