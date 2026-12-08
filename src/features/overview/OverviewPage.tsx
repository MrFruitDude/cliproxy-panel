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
import { ChevronRight, Download, FolderCog, RefreshCw, Snowflake } from 'lucide-react';
import { authFilesApi } from '@/services/api';
import { Sheet } from '@/components/ui/Sheet';
import { ToggleSwitch } from '@/components/ui/ToggleSwitch';
import { Button as UiButton } from '@/components/ui/Button';
import { PageHeader } from '@/components/ui/PageHeader';
import { getAuthFileIcon } from '@/features/authFiles/constants';
import { downloadAuthFiles } from '@/features/authFiles/downloadActions';
import { QuotaCard } from '@/features/quota/components/QuotaCard';
import { QUOTA_ADAPTERS, type QuotaCardState } from '@/features/quota/providers';
import { useQuotaActions } from '@/features/quota/hooks/useQuotaActions';
import { useThemeStore } from '@/stores';
import { useHeaderRefresh } from '@/hooks/useHeaderRefresh';
import { useNow } from '@/hooks/useNow';
import { useAuthStore, useNotificationStore, useQuotaStore } from '@/stores';
import type { AuthFileItem, ClaudeQuotaState } from '@/types';
import { getQuotaCacheKey } from '@/utils/quota/identity';
import { RECENT_REQUEST_BLOCK_COUNT } from '@/utils/recentRequests';
import { classifyQuotaFiles } from '@/features/quota/logic';
import { useQuotaBatchLoader } from '@/features/quota/hooks/useQuotaBatchLoader';
import type { QuotaProviderType } from '@/features/quota/providers/types';
import { Button } from '@/components/obsidian/button';
import { Skeleton } from '@/components/obsidian/skeleton';
import { ActivityBars, type ActivitySlot } from '@/components/obsidian/activity-bars';
import { cn } from '@/lib/utils';
import {
  buildOverview,
  hasSpentWindow,
  hasStaleClaudeCooldown,
  isUsable,
  type AccountState,
  type Headline,
  type OverviewAccount,
  type OverviewWindow,
  type ProviderGroup,
  type QuotaLike,
} from './model';
import { useCountdown } from './useCountdown';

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

/** The window with the least room, which is what a row summarises. */
const tightestWindow = (account: OverviewAccount): OverviewWindow | null =>
  account.windows
    .filter((window) => window.remaining !== null)
    .reduce<OverviewWindow | null>(
      (lowest, window) =>
        lowest === null || (window.remaining as number) < (lowest.remaining as number)
          ? window
          : lowest,
      null
    );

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
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [statusBusy, setStatusBusy] = useState(false);
  const resolvedTheme = useThemeStore((state) => state.resolvedTheme);
  const {
    resettingQuotaName,
    refreshQuota: refreshOneQuota,
    resetQuota,
  } = useQuotaActions(connectionStatus !== 'connected');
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

  const accounts = overview.groups.flatMap((group) => group.accounts);
  const selected = selectedKey
    ? accounts.find((account) => account.key === selectedKey)
    : undefined;
  const selectedFile = selected ? files.find((file) => file.name === selected.fileName) : undefined;
  const closeSheet = useCallback(() => setSelectedKey(null), []);

  const setEnabled = useCallback(
    async (file: AuthFileItem, enabled: boolean) => {
      setStatusBusy(true);
      try {
        const authIndex = String(file.authIndex ?? '').trim() || undefined;
        await authFilesApi.setStatus(file.name, !enabled, authIndex);
        showNotification(
          t(enabled ? 'auth_files.status_enabled_success' : 'auth_files.status_disabled_success', {
            name: file.name,
          }),
          'success'
        );
        await loadFiles();
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : '';
        showNotification(`${t('notification.update_failed')}: ${message}`, 'error');
      } finally {
        setStatusBusy(false);
      }
    },
    [loadFiles, showNotification, t]
  );

  const download = useCallback(
    async (file: AuthFileItem) => {
      try {
        await downloadAuthFiles([file.name]);
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : '';
        showNotification(`${t('notification.download_failed')}: ${message}`, 'error');
      }
    },
    [showNotification, t]
  );

  const busy = loading || batchLoading;
  const headline =
    loading && files.length === 0 ? ({ kind: 'checking' } as Headline) : overview.headline;

  return (
    <div data-obsidian className="flex w-full flex-col font-sans text-foreground">
      <div className="mx-auto flex w-full max-w-[760px] flex-col gap-9">
        <PageHeader
          title={t('nav.overview')}
          description={
            <StatusSentence
              headline={headline}
              usable={accounts.filter((account) => isUsable(account)).length}
              enabled={accounts.filter((account) => account.state !== 'disabled').length}
              now={now}
              format={format}
              busy={busy}
            />
          }
          actions={
            <>
              <UiButton variant="ghost" size="sm" onClick={() => navigate('/auth-files')}>
                {t('overview.manage_files')}
              </UiButton>
              <UiButton size="sm" onClick={() => navigate('/oauth')}>
                {t('overview.add_account')}
              </UiButton>
            </>
          }
        />

        {error && (
          <div
            role="alert"
            className="flex items-center justify-between gap-4 rounded-xl bg-card px-4 py-3 text-[13px] text-status-down shadow-ring"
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
              selectedKey={selectedKey}
              onOpen={(account) => setSelectedKey(account.key)}
            />
          ))
        )}
      </div>

      <Sheet
        open={Boolean(selected && selectedFile)}
        onClose={closeSheet}
        size="md"
        title={selected?.label}
        description={
          selected
            ? [providerName(selected, overview.groups), selected.plan].filter(Boolean).join(' · ')
            : undefined
        }
        viewKey={selectedKey ?? undefined}
        footer={
          selected && selectedFile ? (
            <div className="flex w-full items-center justify-between gap-3">
              <div className="flex items-center gap-1">
                <UiButton variant="ghost" size="sm" onClick={() => void download(selectedFile)}>
                  <Download size={15} aria-hidden />
                  {t('auth_files.download_button')}
                </UiButton>
                <UiButton
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    navigate(`/auth-files?search=${encodeURIComponent(selectedFile.name)}`)
                  }
                >
                  <FolderCog size={15} aria-hidden />
                  {t('overview.manage_file')}
                </UiButton>
              </div>
              <ToggleSwitch
                checked={!selectedFile.disabled}
                disabled={statusBusy}
                onChange={(value) => void setEnabled(selectedFile, value)}
                label={
                  <span className="text-[13px] font-medium text-[var(--text-secondary)]">
                    {t('overview.enabled')}
                  </span>
                }
                labelPosition="left"
              />
            </div>
          ) : undefined
        }
      >
        {selected && selectedFile && (
          <AccountDetail
            account={selected}
            file={selectedFile}
            now={now}
            format={format}
            clearing={clearing === selected.key}
            onClearCooldown={() => void clearCooldown(selected)}
            quota={
              selected.quotaType
                ? (quotaFor(selectedFile, selected.quotaType) as QuotaCardState | undefined)
                : undefined
            }
            resolvedTheme={resolvedTheme}
            resetting={resettingQuotaName === getQuotaCacheKey(selectedFile)}
            canRefresh={connectionStatus === 'connected' && !selectedFile.disabled}
            onRefresh={() =>
              selected.quotaType &&
              void refreshOneQuota(selectedFile, QUOTA_ADAPTERS[selected.quotaType])
            }
            onReset={() =>
              selected.quotaType && resetQuota(selectedFile, QUOTA_ADAPTERS[selected.quotaType])
            }
          />
        )}
      </Sheet>
    </div>
  );
}

const providerName = (account: OverviewAccount, groups: ProviderGroup[]) =>
  groups.find((group) => group.provider === account.provider)?.label ?? account.provider;

type Format = ReturnType<typeof useCountdown>;

/** The one sentence at the top: can agents run, and when does the next account come back. */
function StatusSentence({
  headline,
  usable,
  enabled,
  now,
  format,
  busy,
}: {
  headline: Headline;
  usable: number;
  enabled: number;
  now: number;
  format: Format;
  busy: boolean;
}) {
  const { t } = useTranslation();
  const until = (ms: number | null) => (ms === null ? null : format.countdown(ms - now));
  let lead = '';
  let rest = '';
  switch (headline.kind) {
    case 'empty':
      lead = t('overview.title_empty');
      rest = t('overview.sub_empty');
      break;
    case 'checking':
      lead = t('overview.title_checking');
      break;
    case 'ready':
      lead = t('overview.lede_ready', { usable, enabled });
      break;
    case 'partial': {
      const time = until(headline.recoversAtMs);
      lead = t('overview.lede_ready', { usable, enabled });
      rest = time
        ? t('overview.lede_back', {
            providers: format.list(headline.blocked.map((group) => group.label)),
            time,
          })
        : '';
      break;
    }
    case 'blocked': {
      const time = until(headline.recoversAtMs);
      lead = t('overview.title_blocked');
      rest = time ? t('overview.sub_blocked_time', { time }) : '';
      break;
    }
  }
  return (
    <span aria-live="polite" className="inline-flex flex-wrap items-center gap-x-1.5">
      <span className="font-medium text-foreground">{lead}</span>
      {rest && <span>{rest}</span>}
      {busy && headline.kind !== 'checking' && (
        <RefreshCw
          aria-label={t('overview.refreshing')}
          className="size-3.5 animate-spin text-muted-foreground motion-reduce:animate-none"
        />
      )}
    </span>
  );
}

function ProviderSection({
  group,
  now,
  format,
  selectedKey,
  onOpen,
}: {
  group: ProviderGroup;
  now: number;
  format: Format;
  selectedKey: string | null;
  onOpen: (account: OverviewAccount) => void;
}) {
  const { t } = useTranslation();
  const headingId = `provider-${group.provider}-heading`;
  return (
    <section id={`provider-${group.provider}`} aria-labelledby={headingId}>
      <div className="mb-2 flex items-baseline justify-between gap-4 px-1 text-[13px] font-medium text-muted-foreground">
        <h2 id={headingId} className="text-[13px] font-medium">
          {group.label}
        </h2>
        <span className="tabular-nums">
          {t('overview.provider_ready', { usable: group.usable, enabled: group.enabled })}
        </span>
      </div>
      <ul className="overflow-hidden rounded-xl bg-card shadow-ring">
        {group.accounts.map((account) => (
          <AccountRow
            key={account.key}
            account={account}
            now={now}
            format={format}
            selected={selectedKey === account.key}
            onOpen={() => onOpen(account)}
          />
        ))}
      </ul>
    </section>
  );
}

function AccountRow({
  account,
  now,
  format,
  selected,
  onOpen,
}: {
  account: OverviewAccount;
  now: number;
  format: Format;
  selected: boolean;
  onOpen: () => void;
}) {
  const { t } = useTranslation();
  const resolvedTheme = useThemeStore((state) => state.resolvedTheme);
  const icon = getAuthFileIcon(account.quotaType ?? account.provider, resolvedTheme);
  const window = tightestWindow(account);
  const used = window ? Math.round(100 - (window.remaining as number)) : null;
  const full = used !== null && window !== null && (window.remaining as number) <= 0;

  return (
    <li className="border-t border-border first:border-t-0">
      <button
        type="button"
        onClick={onOpen}
        aria-haspopup="dialog"
        className={cn(
          'grid w-full grid-cols-[28px_minmax(0,1fr)_auto_14px] items-center gap-3.5 px-[18px] py-3.5 text-left outline-none transition-colors duration-200',
          'hover:bg-[var(--bg-quinary)] focus-visible:bg-[var(--bg-quinary)] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-foreground/20',
          selected && 'bg-[var(--bg-quinary)]',
          account.state === 'disabled' && 'opacity-55'
        )}
      >
        <span className="grid size-7 place-items-center rounded-md bg-[var(--bg-tertiary)]">
          {icon ? <img src={icon} alt="" className="size-4" /> : null}
        </span>
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="truncate text-[14px] font-medium" title={account.label}>
            {account.label}
          </span>
          <span className="flex min-w-0 items-center gap-1.5">
            <span
              aria-hidden
              className={cn('size-1.5 shrink-0 rounded-full', STATE_DOT[account.state])}
            />
            <StateLine account={account} now={now} format={format} />
          </span>
        </span>
        <span className="hidden w-[140px] flex-col gap-1.5 text-right text-[12px] text-muted-foreground sm:flex">
          {window && used !== null ? (
            <>
              <span className="tabular-nums">
                {t(`overview.window_${window.kind}`)} {used}%
              </span>
              <span className="block h-1 overflow-hidden rounded-full bg-[var(--bg-hover)]">
                <span
                  className={cn(
                    'block h-full rounded-full',
                    full ? 'bg-status-down' : 'bg-foreground'
                  )}
                  style={{ width: `${Math.max(used, 0)}%` }}
                />
              </span>
            </>
          ) : null}
        </span>
        <ChevronRight aria-hidden className="size-4 text-muted-foreground/60" />
      </button>
    </li>
  );
}

/** Everything about one account: status, limits and resets (the Quota card), requests. */
function AccountDetail({
  account,
  file,
  now,
  format,
  clearing,
  onClearCooldown,
  quota,
  resolvedTheme,
  resetting,
  canRefresh,
  onRefresh,
  onReset,
}: {
  account: OverviewAccount;
  file: AuthFileItem;
  now: number;
  format: Format;
  clearing: boolean;
  onClearCooldown: () => void;
  quota: QuotaCardState | undefined;
  resolvedTheme: ReturnType<typeof useThemeStore.getState>['resolvedTheme'];
  resetting: boolean;
  canRefresh: boolean;
  onRefresh: () => void;
  onReset: () => void;
}) {
  const { t } = useTranslation();
  const canClear = account.state === 'cooling' && account.authIndex && !hasSpentWindow(account);
  return (
    <div data-obsidian className="flex flex-col gap-7 font-sans text-foreground">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] bg-[var(--bg-quinary)] px-4 py-3">
        <span className="flex items-center gap-2 text-[14px]">
          <span aria-hidden className={cn('size-2 rounded-full', STATE_DOT[account.state])} />
          <StateLine account={account} now={now} format={format} />
        </span>
        {canClear && (
          <Button size="sm" variant="ghost" onClick={onClearCooldown} disabled={clearing}>
            <Snowflake />
            {t('overview.action_clear_cooldown')}
          </Button>
        )}
      </div>

      {account.quotaType && (
        <section className="flex flex-col gap-3">
          <h3 className="text-[13px] font-medium text-muted-foreground">{t('overview.limits')}</h3>
          <QuotaCard
            entry={{ type: account.quotaType, file }}
            quota={quota}
            resolvedTheme={resolvedTheme}
            canRefresh={canRefresh}
            resetting={resetting}
            entranceDelayMs={null}
            bare
            onRefresh={onRefresh}
            onReset={onReset}
          />
        </section>
      )}

      <section className="flex flex-col gap-3">
        <h3 className="text-[13px] font-medium text-muted-foreground">
          {t('overview.col_requests')}
        </h3>
        <RequestsCell account={account} format={format} />
      </section>
    </div>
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
        <span className="text-muted-foreground">{t('overview.requests_total')}</span>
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
