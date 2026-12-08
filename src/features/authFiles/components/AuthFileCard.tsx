import { useId, useState, type CSSProperties } from 'react';
import { ProviderArtwork } from '@/components/common/ProviderArtwork';
import { getAuthFileRefreshKey } from '@/features/authFiles/manualRefresh';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/Button';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { SelectionCheckbox } from '@/components/ui/SelectionCheckbox';
import { ToggleSwitch } from '@/components/ui/ToggleSwitch';
import {
  IconChevronDown,
  IconDownload,
  IconInfo,
  IconModelCluster,
  IconRefreshCw,
  IconSettings,
  IconTrash2,
} from '@/components/ui/icons';
import { ProviderStatusBar } from '@/components/providers/ProviderStatusBar';
import type { AuthFileItem } from '@/types';
import { statusBarDataFromRecentRequests } from '@/utils/recentRequests';
import { formatDateTimeValue, formatFileSize } from '@/utils/format';
import {
  describeAuthFileStatusMessage,
  formatModified,
  getAuthFileIcon,
  getAuthFileStatusMessage,
  getThemeSurfaceIconBackground,
  hasAuthFileStatusWarning,
  getTypeLabel,
  isThemeSurfaceIconProvider,
  isRuntimeOnlyAuthFile,
  normalizeProviderKey,
  supportsAuthFileManualRefresh,
  type AuthFileQuotaFilter,
  type ResolvedTheme,
} from '@/features/authFiles/constants';
import { deriveAuthFileIdentity } from '@/features/authFiles/identity';
import { resolveAuthFileQuotaType } from '@/features/authFiles/logic';
import type { AuthFileStatusBarData } from '@/features/authFiles/hooks/useAuthFilesStatusBarCache';
import { AuthFileQuotaSection } from '@/features/authFiles/components/AuthFileQuotaSection';
import { InfoTip } from '@/components/ui/Tooltip';
import { needsRecoverySignIn, recoverySignInLabel } from '../recoveryValue';
import { AuthFileCooldownSection } from './AuthFileCooldownSection';
import { cooldownReasonKey, summarizeCooldowns } from '../cooldowns';
import { useNow } from '@/hooks/useNow';
import { getSiwcBindingStatus, supportsSiwcBinding } from '@/features/oauth/siwcBinding';
import { SiwcStatusBadge } from '@/features/oauth/components/SiwcStatusBadge';
import styles from './AuthFileCard.module.scss';

export type AuthFileCardProps = {
  file: AuthFileItem;
  compact: boolean;
  selected: boolean;
  resolvedTheme: ResolvedTheme;
  disableControls: boolean;
  deleting: string | null;
  statusUpdating: Record<string, boolean>;
  manualRefreshing: Record<string, boolean>;
  cooldownResetting: Record<string, boolean>;
  quotaFilterType: AuthFileQuotaFilter;
  statusBarCache: Map<string, AuthFileStatusBarData>;
  /** One-time entrance delay; null/undefined disables entrance motion. */
  entranceDelayMs?: number | null;
  onRecovery?: (file: AuthFileItem) => void;
  onShowModels: (file: AuthFileItem) => void;
  onDownload: (name: string) => void;
  onManualRefresh: (file: AuthFileItem) => void;
  onCooldownReset: (file: AuthFileItem) => void;
  onOpenPrefixProxyEditor: (file: AuthFileItem) => void;
  onDelete: (name: string) => void;
  onToggleStatus: (file: AuthFileItem, enabled: boolean) => void;
  onToggleSelect: (name: string) => void;
};

export function AuthFileCard(props: AuthFileCardProps) {
  const { t, i18n } = useTranslation();
  const {
    file,
    compact,
    selected,
    resolvedTheme,
    disableControls,
    deleting,
    statusUpdating,
    manualRefreshing,
    cooldownResetting,
    quotaFilterType,
    statusBarCache,
    entranceDelayMs,
    onShowModels,
    onDownload,
    onManualRefresh,
    onCooldownReset,
    onOpenPrefixProxyEditor,
    onDelete,
    onToggleStatus,
    onToggleSelect,
  } = props;

  const isRuntimeOnly = isRuntimeOnlyAuthFile(file);
  const providerKey = normalizeProviderKey(String(file.type ?? file.provider ?? 'unknown'));
  const isAistudio = providerKey === 'aistudio';
  const showModelsButton = !isRuntimeOnly || isAistudio;
  const showManualRefreshButton = !isRuntimeOnly && supportsAuthFileManualRefresh(providerKey);
  const isManualRefreshing = manualRefreshing[getAuthFileRefreshKey(file)] === true;
  const typeLabel = getTypeLabel(t, providerKey);
  const typeIcon = getAuthFileIcon(providerKey, resolvedTheme);

  const quotaType = resolveAuthFileQuotaType(file, quotaFilterType);
  const showQuotaLayout = Boolean(quotaType) && !isRuntimeOnly && !compact;

  const successCount = file.successCount ?? 0;
  const failureCount = file.failureCount ?? 0;
  const authIndexKey = typeof file.authIndex === 'string' ? file.authIndex : null;
  const isCooldownResetting = Boolean(authIndexKey && cooldownResetting[authIndexKey]);
  const statusData =
    (authIndexKey && statusBarCache.get(authIndexKey)) ||
    statusBarDataFromRecentRequests(file.recentRequests ?? []);

  const rawStatusMessage = getAuthFileStatusMessage(file);
  const hasStatusWarning = hasAuthFileStatusWarning(file);
  // Only the backend's sign-in verdict earns a prompt. Its technical reason (the status
  // message) moves into the prompt's tip instead of a second warning above it.
  const needsSignIn = needsRecoverySignIn(file.recovery);
  const signInLabel = needsSignIn ? recoverySignInLabel(t, file.recovery) : '';
  const showStatusWarning = Boolean(rawStatusMessage && hasStatusWarning && !needsSignIn);

  const priorityValue = Number.isSafeInteger(file.priority) ? file.priority : undefined;
  const weightValue = Number.isSafeInteger(file.weight) ? file.weight : undefined;
  const noteValue = typeof file.note === 'string' ? file.note.trim() : '';
  // Lead with account identity and use the file name as secondary text.
  const identity = deriveAuthFileIdentity(file);
  const siwcExpires = file.siwcExpiresAt
    ? formatDateTimeValue(file.siwcExpiresAt, i18n.language)
    : '';

  // Capture the entrance delay once so subsequent updates do not interrupt it.
  const [mountEntranceDelayMs] = useState<number | null>(entranceDelayMs ?? null);
  const cardClasses = [
    styles.card,
    compact ? styles.cardCompact : '',
    selected ? styles.cardSelected : '',
    file.disabled === true ? styles.cardDisabled : '',
    mountEntranceDelayMs != null ? styles.cardEnter : '',
  ]
    .filter(Boolean)
    .join(' ');
  const cardStyle =
    mountEntranceDelayMs != null
      ? ({ '--card-delay': `${mountEntranceDelayMs}ms` } as CSSProperties)
      : undefined;

  // One line that says what state the account is in; the details hold the rest.
  const now = useNow();
  const [expanded, setExpanded] = useState(false);
  const detailsId = useId();
  const cooldown = file.cooldownSnapshot ? summarizeCooldowns(file.cooldownSnapshot, now) : null;
  const describedStatus = describeAuthFileStatusMessage(rawStatusMessage);
  const statusText = describedStatus.code
    ? t(cooldownReasonKey(describedStatus.code))
    : describedStatus.text;
  const shortTime = (seconds: number) =>
    seconds >= 3600
      ? t('auth_files.cooldown_hours', { count: Math.round(seconds / 3600) })
      : seconds >= 60
        ? t('auth_files.cooldown_minutes', { count: Math.round(seconds / 60) })
        : t('auth_files.cooldown_seconds', { count: seconds });
  const summary: { text: string; tone: 'ok' | 'muted' | 'warn' | 'bad' } = file.disabled
    ? { text: t('auth_files.row_disabled'), tone: 'muted' }
    : needsSignIn
      ? { text: signInLabel, tone: 'bad' }
      : cooldown && cooldown.earliestSeconds > 0
        ? {
            text: t('auth_files.row_cooling', { time: shortTime(cooldown.earliestSeconds) }),
            tone: 'warn',
          }
        : showStatusWarning
          ? { text: statusText, tone: 'bad' }
          : { text: t('auth_files.row_ready'), tone: 'ok' };
  const total = successCount + failureCount;

  return (
    <article className={cardClasses} style={cardStyle}>
      <div className={styles.row}>
        {!isRuntimeOnly ? (
          <SelectionCheckbox
            checked={selected}
            onChange={() => onToggleSelect(file.name)}
            className={styles.selection}
            ariaLabel={t('auth_files.card_select', { name: file.name })}
            title={t('auth_files.card_select', { name: file.name })}
          />
        ) : (
          <span />
        )}
        <button
          type="button"
          className={styles.rowMain}
          aria-expanded={expanded}
          aria-controls={detailsId}
          onClick={() => setExpanded((value) => !value)}
        >
          <span
            className={styles.rowIcon}
            aria-hidden="true"
            style={
              isThemeSurfaceIconProvider(providerKey)
                ? { background: getThemeSurfaceIconBackground(resolvedTheme) }
                : undefined
            }
          >
            <ProviderArtwork provider={providerKey} src={typeIcon} className={styles.providerIcon}>
              <span className={styles.providerIconFallback}>
                {typeLabel.slice(0, 1).toUpperCase()}
              </span>
            </ProviderArtwork>
          </span>
          <span className={styles.rowText}>
            <span
              className={`${styles.rowName} ${identity.kind === 'fileName' ? styles.accountMono : ''}`}
              title={identity.primary}
            >
              {identity.primary}
            </span>
            <span
              className={styles.rowStatus}
              data-tone={summary.tone}
              title={rawStatusMessage || undefined}
            >
              <span className={styles.rowDot} aria-hidden="true" />
              <span className={styles.rowStatusText}>{summary.text}</span>
              <span className={styles.rowProvider}>· {typeLabel}</span>
            </span>
          </span>
          <span className={styles.rowRequests} title={t('auth_files.card_requests')}>
            {total > 0
              ? failureCount > 0
                ? t('auth_files.row_requests_failed', {
                    total: total.toLocaleString(i18n.language),
                    failed: failureCount.toLocaleString(i18n.language),
                  })
                : t('auth_files.row_requests', { total: total.toLocaleString(i18n.language) })
              : ''}
          </span>
          <IconChevronDown
            size={16}
            className={`${styles.rowChevron} ${expanded ? styles.rowChevronOpen : ''}`}
            aria-hidden="true"
          />
        </button>
        {!isRuntimeOnly ? (
          <ToggleSwitch
            ariaLabel={t('auth_files.card_toggle', { name: file.name })}
            checked={!file.disabled}
            disabled={
              disableControls ||
              statusUpdating[getAuthFileRefreshKey(file)] === true ||
              isManualRefreshing
            }
            onChange={(value) => onToggleStatus(file, value)}
          />
        ) : (
          <span className={styles.runtimeLabel}>{t('auth_files.type_virtual')}</span>
        )}
      </div>

      {expanded && (
        <div className={styles.details} id={detailsId}>
          <div className={styles.top}>
            {identity.secondary && (
              <p className={styles.fileName} title={identity.fullName}>
                {identity.secondary}
              </p>
            )}

            <div className={styles.metaRow}>
              <span title={t('auth_files.file_size')}>
                {file.size ? formatFileSize(file.size) : '-'}
              </span>
              <span className={styles.metaDivider} aria-hidden="true">
                ·
              </span>
              <span title={t('auth_files.file_modified')}>{formatModified(file)}</span>
              {priorityValue !== undefined && (
                <>
                  <span className={styles.metaDivider} aria-hidden="true">
                    ·
                  </span>
                  <span className={styles.metaPriority} title={t('auth_files.priority_hint')}>
                    <span className={styles.metaMetricLabel}>
                      {t('auth_files.priority_display')}
                    </span>
                    <span>{priorityValue}</span>
                  </span>
                </>
              )}
              {weightValue !== undefined && (
                <>
                  <span className={styles.metaDivider} aria-hidden="true">
                    ·
                  </span>
                  <span className={styles.metaWeight} title={t('auth_files.weight_tooltip')}>
                    <span className={styles.metaMetricLabel}>{t('auth_files.weight_display')}</span>
                    <span>{weightValue}</span>
                  </span>
                </>
              )}
            </div>
          </div>

          {supportsSiwcBinding(file) && (
            <div className={styles.siwcRow}>
              <SiwcStatusBadge status={getSiwcBindingStatus(file)} />
              {siwcExpires && (
                <span className={styles.siwcExpires} title={file.siwcExpiresAt}>
                  {t('siwc.expires', { date: siwcExpires })}
                </span>
              )}
            </div>
          )}

          {!compact && noteValue && (
            <p className={styles.note} title={noteValue}>
              {noteValue}
            </p>
          )}

          {showStatusWarning && (
            <div className={styles.warning} title={rawStatusMessage}>
              <IconInfo className={styles.warningIcon} size={14} />
              <span>{statusText}</span>
            </div>
          )}

          {needsSignIn && (
            <div className={styles.signIn}>
              <span className={styles.signInStatus}>
                <span className={styles.signInDot} aria-hidden="true" />
                {signInLabel}
              </span>
              {rawStatusMessage && <InfoTip content={rawStatusMessage} label={signInLabel} />}
              <button
                type="button"
                className={styles.signInAction}
                disabled={disableControls || !props.onRecovery}
                onClick={() => props.onRecovery?.(file)}
                aria-haspopup="dialog"
              >
                {t('recovery.sign_in')}
              </button>
            </div>
          )}

          <AuthFileCooldownSection
            snapshot={file.cooldownSnapshot}
            resetting={isCooldownResetting}
            resetDisabled={
              disableControls ||
              statusUpdating[getAuthFileRefreshKey(file)] === true ||
              isManualRefreshing
            }
            onReset={authIndexKey ? () => onCooldownReset(file) : undefined}
          />

          <div className={styles.health}>
            <div className={styles.healthHead}>
              <span className={styles.healthLabel}>{t('auth_files.card_requests')}</span>
              <span className={styles.healthCounts}>
                <span
                  className={`${styles.countOk} ${successCount > 0 ? styles.countLive : ''}`}
                  title={t('stats.success')}
                >
                  {t('stats.success')} {successCount}
                </span>
                <span
                  className={`${styles.countFail} ${failureCount > 0 ? styles.countLive : ''}`}
                  title={t('stats.failure')}
                >
                  {t('stats.failure')} {failureCount}
                </span>
              </span>
            </div>
            <ProviderStatusBar statusData={statusData} styles={styles} />
          </div>

          {showQuotaLayout && quotaType && (
            <AuthFileQuotaSection
              file={file}
              quotaType={quotaType}
              disableControls={disableControls}
            />
          )}

          <footer className={styles.actions}>
            <div className={styles.utilityActions}>
              {showModelsButton && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => onShowModels(file)}
                  className={styles.iconButton}
                  title={t('auth_files.models_button')}
                  aria-label={t('auth_files.models_button')}
                  disabled={disableControls}
                >
                  <IconModelCluster size={15} />
                </Button>
              )}
              {!isRuntimeOnly && (
                <>
                  {showManualRefreshButton && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => onManualRefresh(file)}
                      className={styles.iconButton}
                      title={t('auth_files.manual_refresh_button')}
                      aria-label={t('auth_files.manual_refresh_button')}
                      disabled={
                        disableControls ||
                        file.disabled ||
                        statusUpdating[getAuthFileRefreshKey(file)] === true ||
                        isManualRefreshing
                      }
                    >
                      {isManualRefreshing ? (
                        <LoadingSpinner size={14} />
                      ) : (
                        <IconRefreshCw size={15} />
                      )}
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => onDownload(file.name)}
                    className={styles.iconButton}
                    title={t('auth_files.download_button')}
                    aria-label={t('auth_files.download_button')}
                    disabled={disableControls}
                  >
                    <IconDownload size={15} />
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => onOpenPrefixProxyEditor(file)}
                    className={styles.iconButton}
                    title={t('auth_files.prefix_proxy_button')}
                    aria-label={t('auth_files.prefix_proxy_button')}
                    disabled={disableControls || isManualRefreshing}
                  >
                    <IconSettings size={15} />
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => onDelete(file.name)}
                    className={`${styles.iconButton} ${styles.iconButtonDanger}`}
                    title={t('auth_files.delete_button')}
                    aria-label={t('auth_files.delete_button')}
                    disabled={disableControls || deleting === file.name || isManualRefreshing}
                  >
                    {deleting === file.name ? (
                      <LoadingSpinner size={14} />
                    ) : (
                      <IconTrash2 size={15} />
                    )}
                  </Button>
                </>
              )}
            </div>
          </footer>
        </div>
      )}
    </article>
  );
}
