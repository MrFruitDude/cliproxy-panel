import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { PageHeader } from '@/components/ui/PageHeader';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { ToggleSwitch } from '@/components/ui/ToggleSwitch';
import { InfoTip, Tooltip } from '@/components/ui/Tooltip';
import {
  IconGithub,
  IconBookOpen,
  IconExternalLink,
  IconCode,
  IconDownload,
  IconRefreshCw,
  IconSlidersHorizontal,
} from '@/components/ui/icons';
import {
  useAuthStore,
  useConfigStore,
  useNotificationStore,
  useModelsStore,
  useThemeStore,
} from '@/stores';
import { apiClient, configApi, modelsApi, versionApi } from '@/services/api';
import { useApiKeyForModels } from '@/hooks/useApiKeysForModels';
import { formatDateTimeValue } from '@/utils/format';
import { compareVersions } from '@/utils/compareVersions';
import { classifyModels } from '@/utils/models';
import { STORAGE_KEY_AUTH } from '@/utils/constants';
import iconGemini from '@/assets/icons/gemini.svg';
import iconClaude from '@/assets/icons/claude.svg';
import iconMeta from '@/assets/icons/meta.svg';
import iconCopilot from '@/assets/icons/copilot.svg';
import iconDevinLight from '@/assets/icons/devin.svg';
import iconDevinDark from '@/assets/icons/devin-dark.svg';
import iconOpenaiLight from '@/assets/icons/openai-light.svg';
import iconOpenaiDark from '@/assets/icons/openai-dark.svg';
import iconQwen from '@/assets/icons/qwen.svg';
import iconKimiLight from '@/assets/icons/kimi-light.svg';
import iconKimiDark from '@/assets/icons/kimi-dark.svg';
import iconGlm from '@/assets/icons/glm.svg';
import iconGrok from '@/assets/icons/grok.svg';
import iconGrokDark from '@/assets/icons/grok-dark.svg';
import iconDeepseek from '@/assets/icons/deepseek.svg';
import iconMinimax from '@/assets/icons/minimax.svg';
import iconXiaomi from '@/assets/icons/xiaomi.svg';
import iconStepfun from '@/assets/icons/stepfun.svg';
import iconStepfunDark from '@/assets/icons/stepfun-dark.svg';
import styles from './SystemPage.module.scss';

const MODEL_CATEGORY_ICONS: Record<string, string | { light: string; dark: string }> = {
  devin: { light: iconDevinLight, dark: iconDevinDark },
  gpt: { light: iconOpenaiLight, dark: iconOpenaiDark },
  claude: iconClaude,
  meta: iconMeta,
  copilot: iconCopilot,
  gemini: iconGemini,
  qwen: iconQwen,
  kimi: { light: iconKimiDark, dark: iconKimiLight },
  glm: iconGlm,
  grok: { light: iconGrok, dark: iconGrokDark },
  deepseek: iconDeepseek,
  minimax: iconMinimax,
  xiaomi: iconXiaomi,
  stepfun: { light: iconStepfun, dark: iconStepfunDark },
};

export function SystemPage() {
  const { t, i18n } = useTranslation();
  const { showNotification, showConfirmation } = useNotificationStore();
  const resolvedTheme = useThemeStore((state) => state.resolvedTheme);
  const auth = useAuthStore();
  const config = useConfigStore((state) => state.config);
  const fetchConfig = useConfigStore((state) => state.fetchConfig);
  const updateConfigValue = useConfigStore((state) => state.updateConfigValue);

  const models = useModelsStore((state) => state.models);
  const modelsStoreLoading = useModelsStore((state) => state.loading);
  const fetchModelsFromStore = useModelsStore((state) => state.fetchModels);

  const [modelStatus, setModelStatus] = useState<{
    type: 'warning' | 'error';
    message: string;
  }>();
  const [modelsRequestLoading, setModelsRequestLoading] = useState(false);
  const [syncingModelCatalog, setSyncingModelCatalog] = useState(false);
  const modelsLoading = modelsStoreLoading || modelsRequestLoading;
  const [requestLogModalOpen, setRequestLogModalOpen] = useState(false);
  const [requestLogDraft, setRequestLogDraft] = useState(false);
  const [requestLogTouched, setRequestLogTouched] = useState(false);
  const [requestLogSaving, setRequestLogSaving] = useState(false);
  const [checkingVersion, setCheckingVersion] = useState(false);

  const versionTapCount = useRef(0);
  const modelsRequestId = useRef(0);
  const catalogRequestId = useRef(0);
  const versionTapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const otherLabel = useMemo(
    () => (i18n.language?.toLowerCase().startsWith('zh') ? '其他' : 'Other'),
    [i18n.language]
  );
  const groupedModels = useMemo(() => classifyModels(models, { otherLabel }), [models, otherLabel]);
  const requestLogEnabled = config?.requestLog ?? false;
  const requestLogDirty = requestLogDraft !== requestLogEnabled;
  const canEditRequestLog = auth.connectionStatus === 'connected' && Boolean(config);

  const appVersion = __APP_VERSION__ || t('system_info.version_unknown');
  const apiVersion = auth.serverVersion || t('system_info.version_unknown');
  const buildTime =
    formatDateTimeValue(auth.serverBuildDate, i18n.language) || t('system_info.version_unknown');

  const getIconForCategory = (categoryId: string): string | null => {
    const iconEntry = MODEL_CATEGORY_ICONS[categoryId];
    if (!iconEntry) return null;
    if (typeof iconEntry === 'string') return iconEntry;
    return resolvedTheme === 'dark' ? iconEntry.dark : iconEntry.light;
  };

  const resolveApiKey = useApiKeyForModels();

  const fetchModels = async ({
    forceRefresh = false,
    notify = false,
  }: { forceRefresh?: boolean; notify?: boolean } = {}) => {
    const requestId = ++modelsRequestId.current;
    const revision = apiClient.getConnectionRevision();
    const isCurrent = () =>
      requestId === modelsRequestId.current && revision === apiClient.getConnectionRevision();
    if (auth.connectionStatus !== 'connected') {
      setModelStatus({
        type: 'warning',
        message: t('notification.connection_required'),
      });
      return;
    }

    if (!auth.apiBase) {
      showNotification(t('notification.connection_required'), 'warning');
      return;
    }

    setModelStatus(undefined);
    setModelsRequestLoading(true);
    try {
      const list = await fetchModelsFromStore(auth.apiBase, resolveApiKey, forceRefresh);
      if (!isCurrent()) return;
      if (notify) {
        showNotification(
          t('system_info.models_refresh_success', { count: list.length }),
          'success'
        );
      }
    } catch (err: unknown) {
      if (!isCurrent()) return;
      const message = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
      const suffix = message ? `: ${message}` : '';
      const text = `${t('system_info.models_error')}${suffix}`;
      setModelStatus({ type: 'error', message: text });
      if (notify) showNotification(text, 'error');
    } finally {
      if (isCurrent()) setModelsRequestLoading(false);
    }
  };

  const handleCatalogRefresh = async () => {
    if (syncingModelCatalog || modelsLoading || auth.connectionStatus !== 'connected') return;
    const requestId = ++catalogRequestId.current;
    const revision = apiClient.getConnectionRevision();
    const isCurrent = () =>
      requestId === catalogRequestId.current && revision === apiClient.getConnectionRevision();
    setSyncingModelCatalog(true);
    try {
      await modelsApi.refreshCatalog(isCurrent);
      if (!isCurrent()) return;
      await fetchModels({ forceRefresh: true });
      if (!isCurrent()) return;
      showNotification(t('system_info.models_catalog_refresh_success'), 'success');
    } catch (error: unknown) {
      if (!isCurrent()) return;
      const message = error instanceof Error ? error.message : '';
      showNotification(
        `${t('system_info.models_catalog_refresh_failed')}${message ? `: ${message}` : ''}`,
        'error'
      );
    } finally {
      if (isCurrent()) setSyncingModelCatalog(false);
    }
  };

  const handleClearLoginStorage = () => {
    showConfirmation({
      title: t('system_info.clear_login_title', { defaultValue: 'Clear Login Storage' }),
      message: t('system_info.clear_login_confirm'),
      variant: 'danger',
      confirmText: t('common.confirm'),
      onConfirm: () => {
        auth.logout();
        if (typeof localStorage === 'undefined') return;
        const keysToRemove = [STORAGE_KEY_AUTH, 'isLoggedIn', 'apiBase', 'apiUrl', 'managementKey'];
        keysToRemove.forEach((key) => localStorage.removeItem(key));
        showNotification(t('notification.login_storage_cleared'), 'success');
      },
    });
  };

  const openRequestLogModal = useCallback(() => {
    setRequestLogTouched(false);
    setRequestLogDraft(requestLogEnabled);
    setRequestLogModalOpen(true);
  }, [requestLogEnabled]);

  const handleInfoVersionTap = useCallback(() => {
    versionTapCount.current += 1;
    if (versionTapTimer.current) {
      clearTimeout(versionTapTimer.current);
    }

    if (versionTapCount.current >= 7) {
      versionTapCount.current = 0;
      versionTapTimer.current = null;
      openRequestLogModal();
      return;
    }

    versionTapTimer.current = setTimeout(() => {
      versionTapCount.current = 0;
      versionTapTimer.current = null;
    }, 1500);
  }, [openRequestLogModal]);

  const handleRequestLogClose = useCallback(() => {
    setRequestLogModalOpen(false);
    setRequestLogTouched(false);
  }, []);

  const handleRequestLogSave = async () => {
    if (!canEditRequestLog) return;
    if (!requestLogDirty) {
      setRequestLogModalOpen(false);
      return;
    }

    const revision = apiClient.getConnectionRevision();
    setRequestLogSaving(true);

    try {
      await configApi.updateRequestLog(requestLogDraft);
      if (revision !== apiClient.getConnectionRevision()) return;
      updateConfigValue('request-log', requestLogDraft);
      showNotification(t('notification.request_log_updated'), 'success');
      setRequestLogModalOpen(false);
    } catch (error: unknown) {
      if (revision !== apiClient.getConnectionRevision()) return;
      const message =
        error instanceof Error ? error.message : typeof error === 'string' ? error : '';
      showNotification(
        `${t('notification.update_failed')}${message ? `: ${message}` : ''}`,
        'error'
      );
    } finally {
      setRequestLogSaving(false);
    }
  };

  const handleVersionCheck = useCallback(async () => {
    setCheckingVersion(true);
    try {
      const data = await versionApi.checkLatest();
      const latestRaw = data?.['latest-version'] ?? data?.latest_version ?? data?.latest ?? '';
      const latest = typeof latestRaw === 'string' ? latestRaw : String(latestRaw ?? '');
      const comparison = compareVersions(latest, auth.serverVersion);

      if (!latest) {
        showNotification(t('system_info.version_check_error'), 'error');
        return;
      }

      if (comparison === null) {
        showNotification(t('system_info.version_current_missing'), 'warning');
        return;
      }

      if (comparison > 0) {
        showNotification(t('system_info.version_update_available', { version: latest }), 'info');
      } else {
        showNotification(t('system_info.version_is_latest'), 'success');
      }
    } catch (error: unknown) {
      const message =
        error instanceof Error ? error.message : typeof error === 'string' ? error : '';
      const suffix = message ? `: ${message}` : '';
      showNotification(`${t('system_info.version_check_error')}${suffix}`, 'error');
    } finally {
      setCheckingVersion(false);
    }
  }, [auth.serverVersion, showNotification, t]);

  useEffect(() => {
    fetchConfig().catch(() => {
      // ignore
    });
  }, [fetchConfig]);

  useEffect(() => {
    if (requestLogModalOpen && !requestLogTouched) {
      setRequestLogDraft(requestLogEnabled);
    }
  }, [requestLogModalOpen, requestLogTouched, requestLogEnabled]);

  useEffect(() => {
    return () => {
      if (versionTapTimer.current) {
        clearTimeout(versionTapTimer.current);
      }
    };
  }, []);

  useEffect(() => {
    setModelsRequestLoading(false);
    setSyncingModelCatalog(false);
    fetchModels();
    return () => {
      modelsRequestId.current += 1;
      catalogRequestId.current += 1;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auth.connectionStatus, auth.apiBase, auth.managementKey]);

  const connectionTone =
    auth.connectionStatus === 'connected'
      ? styles.toneOk
      : auth.connectionStatus === 'error'
        ? styles.toneError
        : styles.toneIdle;

  const links = [
    {
      href: 'https://github.com/router-for-me/CLIProxyAPI',
      label: t('system_info.link_main_repo'),
      icon: <IconGithub size={18} />,
    },
    {
      href: 'https://github.com/router-for-me/Cli-Proxy-API-Management-Center',
      label: t('system_info.link_webui_repo'),
      icon: <IconCode size={18} />,
    },
    {
      href: 'https://help.router-for.me/',
      label: t('system_info.link_docs'),
      icon: <IconBookOpen size={18} />,
    },
  ];

  return (
    <div className={styles.container}>
      <PageHeader title={t('system_info.title')} description={t('system_info.about_title')} />

      <section className={styles.section}>
        <div className={styles.sectionHead}>
          <h2 className={styles.sectionTitle}>{t('system_info.version_title')}</h2>
        </div>
        <div className={styles.card}>
          <button
            type="button"
            className={`${styles.row} ${styles.tapRow}`}
            onClick={handleInfoVersionTap}
          >
            <span className={styles.label}>{t('footer.version')}</span>
            <span className={styles.value}>{appVersion}</span>
          </button>
          <div className={styles.row}>
            <span className={styles.label}>{t('footer.api_version')}</span>
            <span className={styles.valueGroup}>
              <span className={styles.value}>{apiVersion}</span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => void handleVersionCheck()}
                loading={checkingVersion}
                aria-label={t('system_info.version_check_button')}
              >
                {t('system_info.version_check_button')}
              </Button>
            </span>
          </div>
          <div className={styles.row}>
            <span className={styles.label}>{t('footer.build_date')}</span>
            <span className={styles.valuePlain}>{buildTime}</span>
          </div>
        </div>
      </section>

      <section className={styles.section}>
        <div className={styles.sectionHead}>
          <h2 className={styles.sectionTitle}>{t('system_info.connection_title')}</h2>
        </div>
        <div className={styles.card}>
          <div className={styles.row}>
            <span className={styles.label}>{t('connection.status')}</span>
            <span className={`${styles.status} ${connectionTone}`}>
              <span className={styles.dot} aria-hidden="true" />
              {t(`common.${auth.connectionStatus}_status`)}
            </span>
          </div>
          <div className={styles.row}>
            <span className={styles.label}>{t('system_info.api_address')}</span>
            <span className={styles.value}>{auth.apiBase || '-'}</span>
          </div>
          {config?.serverId && (
            <div className={styles.row}>
              <span className={styles.label}>
                {t('config_management.visual.serverExtras.serverId.label')}
              </span>
              <code className={styles.value}>{config.serverId}</code>
            </div>
          )}
        </div>
      </section>

      <section className={styles.section}>
        <div className={styles.sectionHead}>
          <h2 className={styles.sectionTitle}>{t('system_info.quick_links_title')}</h2>
        </div>
        <div className={styles.card}>
          {links.map((link) => (
            <a
              key={link.href}
              href={link.href}
              target="_blank"
              rel="noopener noreferrer"
              className={`${styles.row} ${styles.linkRow}`}
            >
              <span className={styles.linkIcon}>{link.icon}</span>
              <span className={styles.linkTitle}>{link.label}</span>
              <IconExternalLink size={14} />
            </a>
          ))}
        </div>
      </section>

      <section className={styles.section}>
        <div className={styles.sectionHead}>
          <h2 className={styles.sectionTitle}>
            {t('system_info.models_title')}
            {/* When to use which of the two buttons on the right. */}
            <InfoTip content={t('system_info.models_desc')} label={t('system_info.models_title')} />
          </h2>
          <div className={styles.modelsActions}>
            {models.length > 0 && <span className={styles.count}>{models.length}</span>}
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => void fetchModels({ forceRefresh: true, notify: true })}
              loading={modelsLoading}
              disabled={syncingModelCatalog || auth.connectionStatus !== 'connected'}
            >
              <span className={styles.modelsActionLabel}>
                {!modelsLoading && <IconRefreshCw size={16} />}
                {t('system_info.models_refresh_button')}
              </span>
            </Button>
            {/* The catalog is shared by every user of the backend: say so before it is pressed. */}
            <Tooltip content={t('system_info.models_catalog_refresh_hint')}>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => void handleCatalogRefresh()}
                loading={syncingModelCatalog}
                disabled={modelsLoading || auth.connectionStatus !== 'connected'}
              >
                <span className={styles.modelsActionLabel}>
                  {!syncingModelCatalog && <IconDownload size={16} />}
                  {t('system_info.models_catalog_refresh_button')}
                </span>
              </Button>
            </Tooltip>
            {/* Sources are edited only in the config editor; this just jumps there. */}
            <Link className="btn btn-ghost btn-sm" to="/config?field=modelCatalog">
              <span className={styles.modelsActionLabel}>
                <IconSlidersHorizontal size={16} />
                {t('system_info.models_catalog_sources_link')}
              </span>
            </Link>
          </div>
        </div>
        <div className={styles.card}>
          {modelStatus && models.length === 0 && (
            <div
              className={`${styles.note} ${modelStatus.type === 'error' ? styles.toneError : styles.toneWarn}`}
            >
              {modelStatus.message}
            </div>
          )}
          {modelsLoading && models.length === 0 ? (
            <div className={styles.note}>{t('common.loading')}</div>
          ) : models.length === 0 ? (
            modelStatus ? null : (
              <div className={styles.note}>{t('system_info.models_empty')}</div>
            )
          ) : (
            groupedModels.map((group) => {
              const iconSrc = getIconForCategory(group.id);
              return (
                <div key={group.id} className={`${styles.row} ${styles.groupRow}`}>
                  <div className={styles.groupHead}>
                    {iconSrc && <img src={iconSrc} alt="" className={styles.groupIcon} />}
                    <span className={styles.groupTitle}>{group.label}</span>
                    <span className={styles.count}>
                      {t('system_info.models_count', { count: group.items.length })}
                    </span>
                  </div>
                  <div className={styles.modelTags}>
                    {group.items.map((model) => (
                      <span
                        key={`${model.name}-${model.alias ?? 'default'}`}
                        className={styles.modelTag}
                        title={model.description || ''}
                      >
                        <span className={styles.modelName}>{model.name}</span>
                        {(model.alias || model.displayName) && (
                          <span className={styles.modelAlias}>
                            {model.alias || model.displayName}
                          </span>
                        )}
                      </span>
                    ))}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </section>

      <section className={styles.section}>
        <div className={styles.sectionHead}>
          <h2 className={styles.sectionTitle}>{t('system_info.clear_login_title')}</h2>
        </div>
        <div className={styles.card}>
          <div className={styles.row}>
            <p className={styles.note}>{t('system_info.clear_login_desc')}</p>
            <Button variant="danger" size="sm" onClick={handleClearLoginStorage}>
              {t('system_info.clear_login_button')}
            </Button>
          </div>
        </div>
      </section>

      <Modal
        open={requestLogModalOpen}
        onClose={handleRequestLogClose}
        title={t('basic_settings.request_log_title')}
        footer={
          <>
            <Button variant="secondary" onClick={handleRequestLogClose} disabled={requestLogSaving}>
              {t('common.cancel')}
            </Button>
            <Button
              onClick={handleRequestLogSave}
              loading={requestLogSaving}
              disabled={!canEditRequestLog || !requestLogDirty}
            >
              {t('common.save')}
            </Button>
          </>
        }
      >
        <div className="request-log-modal">
          <div className="status-badge warning">{t('basic_settings.request_log_warning')}</div>
          <ToggleSwitch
            label={t('basic_settings.request_log_enable')}
            labelPosition="left"
            checked={requestLogDraft}
            disabled={!canEditRequestLog || requestLogSaving}
            onChange={(value) => {
              setRequestLogDraft(value);
              setRequestLogTouched(true);
            }}
          />
        </div>
      </Modal>
    </div>
  );
}
