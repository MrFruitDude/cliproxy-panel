import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { authFilesApi } from '@/services/api';
import { Button } from '@/components/ui/Button';
import { useAuthStore, useQuotaStore, useThemeStore } from '@/stores';
import type { AuthFileItem } from '@/types';
import { getQuotaCacheKey } from '@/utils/quota/identity';
import { classifyQuotaFiles, type QuotaFileEntry } from '@/features/quota/logic';
import { QuotaTimeline } from '@/features/quota/components/QuotaTimeline';
import { useQuotaBatchLoader } from '@/features/quota/hooks/useQuotaBatchLoader';
import type { QuotaCardState } from '@/features/quota/providers';
import type { QuotaProviderType } from '@/features/quota/providers/types';
import styles from '../dashboard.module.scss';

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

const displayNameFor = (name: string) => name;

/**
 * The two-week quota timeline, moved here from the old Quota page. It reads the quota
 * cache the Accounts home fills; when nothing is cached it offers one load instead of
 * calling every provider on its own.
 */
export function QuotaWindowsSection() {
  const { t } = useTranslation();
  const connected = useAuthStore((state) => state.connectionStatus === 'connected');
  const resolvedTheme = useThemeStore((state) => state.resolvedTheme);
  const quotaState = useQuotaStore();
  const [files, setFiles] = useState<AuthFileItem[]>([]);
  const { loadQuota, batchLoading } = useQuotaBatchLoader();

  useEffect(() => {
    if (!connected) return;
    let cancelled = false;
    authFilesApi
      .list()
      .then((data) => {
        if (!cancelled) setFiles(data?.files ?? []);
      })
      .catch(() => {
        /* The section stays empty; the rest of Traffic is unaffected. */
      });
    return () => {
      cancelled = true;
    };
  }, [connected]);

  const entries = useMemo(() => classifyQuotaFiles(files), [files]);
  const quotaFor = useCallback(
    (entry: QuotaFileEntry) =>
      (quotaState[QUOTA_KEYS[entry.type]] as Record<string, QuotaCardState> | undefined)?.[
        getQuotaCacheKey(entry.file)
      ],
    [quotaState]
  );
  const loaded = entries.some((entry) => quotaFor(entry)?.status === 'success');

  if (entries.length === 0) return null;

  return (
    <section className={styles.section}>
      {/* The timeline brings its own heading; this row only appears to offer a first load. */}
      {!loaded && (
        <header className={styles.sectionHead}>
          <h2 className={styles.sectionTitle}>{t('dashboard.quota_windows_title')}</h2>
          <Button
            variant="secondary"
            size="sm"
            loading={batchLoading}
            disabled={!connected}
            onClick={() => void loadQuota(entries)}
          >
            {t('dashboard.quota_windows_load')}
          </Button>
        </header>
      )}
      <QuotaTimeline
        entries={entries}
        quotaFor={quotaFor}
        displayNameFor={displayNameFor}
        resolvedTheme={resolvedTheme}
      />
    </section>
  );
}
