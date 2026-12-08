import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  IconBot,
  IconFileText,
  IconSidebarConfig,
  IconSidebarLogs,
  IconSidebarQuota,
  IconSidebarSystem,
} from '@/components/ui/icons';
import { InfoTip } from '@/components/ui/Tooltip';
import { PageHeader } from '@/components/ui/PageHeader';
import { QuotaWindowsSection } from './components/QuotaWindowsSection';
import { useAuthStore } from '@/stores';
import { useHeaderRefresh } from '@/hooks/useHeaderRefresh';
import { formatCompactNumber, formatDateValue, formatPercent } from '@/utils/format';
import { useDashboardOverview } from './hooks/useDashboardOverview';
import { Meter } from './components/Meter';
import { Sparkline } from './components/Sparkline';
import { ThroughputChart } from './components/ThroughputChart';
import { useCountUp, useRevealGroup, useRevealOnScroll } from '@/hooks/motion';
import { providerLabel, splitWindowMinutes } from './utils';
import styles from './dashboard.module.scss';

const DASH = '—';

/** 大数字：六位以内用千分位，再往上压缩，避免撑破排版 */
const formatHeadline = (value: number): string =>
  value < 100_000 ? value.toLocaleString() : formatCompactNumber(value);

export function DashboardPage() {
  const { t, i18n } = useTranslation();
  const serverVersion = useAuthStore((state) => state.serverVersion);
  const serverBuildDate = useAuthStore((state) => state.serverBuildDate);

  const { connectionStatus, connected, config, counts, traffic, providers, credentials, refresh } =
    useDashboardOverview();

  useHeaderRefresh(refresh, connected);

  /* 静态网格走分组级联；异步内容区（图表/供应商）保持整块 reveal */
  const statsRef = useRevealGroup<HTMLElement>(0.12);
  const trafficRef = useRevealOnScroll<HTMLElement>();
  const fleetRef = useRevealOnScroll<HTMLElement>();
  const detailRef = useRevealGroup<HTMLDivElement>();
  const ctaRef = useRevealGroup<HTMLElement>();

  const animatedTotal = useCountUp(traffic.total, connected);

  const windowLabel = useMemo(() => {
    if (traffic.windowMinutes <= 0) return DASH;
    const { hours, minutes } = splitWindowMinutes(traffic.windowMinutes);
    if (hours === 0) return t('dashboard.window_m', { minutes });
    if (minutes === 0) return t('dashboard.window_h', { hours });
    return t('dashboard.window_hm', { hours, minutes });
  }, [traffic.windowMinutes, t]);

  const routingStrategy = useMemo(() => {
    const raw = config?.routingStrategy?.trim() ?? '';
    if (!raw) return DASH;
    if (raw === 'round-robin') return t('basic_settings.routing_strategy_round_robin');
    if (raw === 'weighted-round-robin') {
      return t('basic_settings.routing_strategy_weighted_round_robin');
    }
    if (raw === 'fill-first') return t('basic_settings.routing_strategy_fill_first');
    return raw;
  }, [config?.routingStrategy, t]);

  const unknownProviderLabel = t('dashboard.provider_unknown');

  const connectionLabel = t(
    connectionStatus === 'connected'
      ? 'common.connected'
      : connectionStatus === 'connecting'
        ? 'common.connecting'
        : 'common.disconnected'
  );
  const versionLabel = serverVersion ? `v${serverVersion.trim().replace(/^[vV]+/, '')}` : null;
  const headerMetaLine = [versionLabel, connectionLabel].filter(Boolean).join(' · ');

  const statTiles = [
    {
      key: 'requests',
      label: t('dashboard.hero_requests_label'),
      value: connected ? formatHeadline(animatedTotal) : DASH,
      info: null,
    },
    {
      key: 'success',
      label: t('dashboard.success_rate'),
      value: traffic.successRate === null ? DASH : formatPercent(traffic.successRate),
      info: null,
    },
    {
      key: 'credentials',
      label: t('dashboard.stat_credentials'),
      value: credentials ? credentials.total.toLocaleString() : DASH,
      info: null,
    },
    {
      key: 'providerKeys',
      label: t('dashboard.stat_provider_keys'),
      value: counts.providerKeys === null ? DASH : counts.providerKeys.toLocaleString(),
      info: t('dashboard.stat_provider_keys_hint'),
    },
    {
      key: 'models',
      label: t('dashboard.stat_models'),
      value: counts.models === null ? DASH : counts.models.toLocaleString(),
      info: t('dashboard.stat_models_hint'),
    },
  ];

  const runtimeRows: Array<{ label: string; value: string; mono?: boolean }> = [
    { label: t('dashboard.runtime_routing'), value: routingStrategy },
    { label: t('dashboard.runtime_retry'), value: String(config?.requestRetry ?? 0) },
    {
      label: t('dashboard.runtime_management_keys'),
      value: counts.managementKeys === null ? DASH : String(counts.managementKeys),
    },
    { label: t('dashboard.runtime_version'), value: serverVersion?.trim() || DASH },
    {
      label: t('dashboard.runtime_build'),
      value: formatDateValue(serverBuildDate, i18n.language) || DASH,
    },
    { label: t('dashboard.runtime_proxy'), value: config?.proxyUrl?.trim() || DASH, mono: true },
  ];

  const runtimeToggles = config
    ? [
        { label: t('dashboard.runtime_debug'), on: Boolean(config.debug) },
        { label: t('dashboard.runtime_file_logging'), on: Boolean(config.loggingToFile) },
        { label: t('dashboard.runtime_request_log'), on: Boolean(config.requestLog) },
        { label: t('dashboard.runtime_ws_auth'), on: Boolean(config.wsAuth) },
        { label: t('dashboard.runtime_model_prefix'), on: Boolean(config.forceModelPrefix) },
      ]
    : [];

  const ctaCards = [
    {
      to: '/ai-providers',
      icon: <IconBot size={16} />,
      title: t('nav.ai_providers'),
    },
    {
      to: '/auth-files',
      icon: <IconFileText size={16} />,
      title: t('nav.auth_files'),
    },
    {
      to: '/config',
      icon: <IconSidebarConfig size={16} />,
      title: t('nav.config_management'),
    },
    {
      to: '/quota',
      icon: <IconSidebarQuota size={16} />,
      title: t('nav.quota_management'),
    },
    {
      to: '/logs',
      icon: <IconSidebarLogs size={16} />,
      title: t('nav.logs'),
    },
    {
      to: '/system',
      icon: <IconSidebarSystem size={16} />,
      title: t('nav.system_info'),
    },
  ];

  return (
    <div className={styles.page}>
      <PageHeader
        title={t('nav.dashboard')}
        description={headerMetaLine || undefined}
        actions={
          <>
            <Link to="/logs" className="btn btn-ghost btn-sm">
              {t('dashboard.cta_inspect_logs')}
            </Link>
            <Link to="/ai-providers" className="btn btn-secondary btn-sm">
              {t('dashboard.cta_manage_providers')}
            </Link>
          </>
        }
      />

      {/* ---------- KPI ---------- */}
      <section className={styles.statsRow} ref={statsRef} aria-label={t('dashboard.stats_aria')}>
        {statTiles.map((tile) => (
          <article key={tile.key} className={styles.statTile} data-reveal>
            <div className={styles.statLabelRow}>
              <span className={styles.statLabel}>{tile.label}</span>
              {tile.info && <InfoTip content={tile.info} label={tile.label} />}
            </div>
            <strong className={styles.statValue}>{tile.value}</strong>
          </article>
        ))}
      </section>

      {/* ---------- Throughput ---------- */}
      <section className={styles.section} ref={trafficRef}>
        <header className={styles.sectionHead}>
          <h2 className={styles.sectionTitle}>{t('dashboard.traffic_title')}</h2>
          {traffic.windowMinutes > 0 && (
            <span className={styles.sectionMeta}>
              {t('dashboard.hero_window_meta', { window: windowLabel })}
            </span>
          )}
        </header>
        <div className={styles.panel}>
          <ThroughputChart traffic={traffic} />
        </div>
      </section>

      <QuotaWindowsSection />

      {/* ---------- Providers ---------- */}
      <section className={styles.section} ref={fleetRef}>
        <header className={styles.sectionHead}>
          <h2 className={styles.sectionTitle}>{t('dashboard.fleet_title')}</h2>
        </header>
        <div className={styles.panel}>
          {providers.length === 0 ? (
            <p className={styles.emptyNote}>{t('dashboard.fleet_empty')}</p>
          ) : (
            <ul className={styles.fleetList}>
              {providers.map((provider) => (
                <li key={provider.id} className={styles.fleetRow}>
                  <div className={styles.fleetIdentity}>
                    <span className={styles.fleetName}>
                      {providerLabel(provider.id, unknownProviderLabel)}
                    </span>
                    <span className={styles.fleetMeta}>
                      {t('dashboard.fleet_credentials', { value: provider.credentials })}
                    </span>
                  </div>
                  <Sparkline
                    points={provider.buckets.map((bucket) => bucket.success + bucket.failed)}
                    ariaLabel={t('dashboard.fleet_spark_label', {
                      provider: providerLabel(provider.id, unknownProviderLabel),
                    })}
                    className={styles.fleetSpark}
                  />
                  <div className={styles.fleetNumbers}>
                    <span className={styles.fleetTotal}>{provider.total.toLocaleString()}</span>
                    <span className={styles.fleetTotalLabel}>{t('dashboard.fleet_requests')}</span>
                  </div>
                  <div className={styles.fleetRate}>
                    <span className={styles.fleetRateValue}>
                      {provider.successRate === null ? DASH : formatPercent(provider.successRate)}
                    </span>
                    <Meter
                      value={provider.successRate}
                      ariaLabel={t('dashboard.success_rate')}
                      className={styles.fleetMeter}
                    />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      {/* ---------- Credential status + configuration ---------- */}
      <div className={styles.detailGrid} ref={detailRef}>
        <section className={styles.section} data-reveal>
          <header className={styles.sectionHead}>
            <h2 className={styles.sectionTitle}>{t('dashboard.health_title')}</h2>
            {credentials && credentials.total > 0 && (
              <Link to="/auth-files" className={styles.sectionLink}>
                {t('dashboard.health_link')}
              </Link>
            )}
          </header>
          <div className={styles.panel}>
            {!credentials || credentials.total === 0 ? (
              <p className={styles.emptyNote}>{t('dashboard.health_empty')}</p>
            ) : (
              <>
                <div className={styles.healthBar}>
                  {credentials.active > 0 && (
                    <span
                      className={`${styles.healthSegment} ${styles.healthActive}`}
                      style={{ flexGrow: credentials.active }}
                    />
                  )}
                  {credentials.unavailable > 0 && (
                    <span
                      className={`${styles.healthSegment} ${styles.healthUnavailable}`}
                      style={{ flexGrow: credentials.unavailable }}
                    />
                  )}
                  {credentials.disabled > 0 && (
                    <span
                      className={`${styles.healthSegment} ${styles.healthDisabled}`}
                      style={{ flexGrow: credentials.disabled }}
                    />
                  )}
                </div>
                <ul className={styles.healthLegend}>
                  <li>
                    <i className={`${styles.healthKey} ${styles.healthActive}`} aria-hidden="true" />
                    {t('dashboard.health_active')}
                    <b>{credentials.active.toLocaleString()}</b>
                  </li>
                  <li>
                    <i
                      className={`${styles.healthKey} ${styles.healthUnavailable}`}
                      aria-hidden="true"
                    />
                    {t('dashboard.health_unavailable')}
                    <b>{credentials.unavailable.toLocaleString()}</b>
                  </li>
                  <li>
                    <i
                      className={`${styles.healthKey} ${styles.healthDisabled}`}
                      aria-hidden="true"
                    />
                    {t('dashboard.health_disabled')}
                    <b>{credentials.disabled.toLocaleString()}</b>
                  </li>
                </ul>
                <div className={styles.typeBreakdown}>
                  <span className={styles.typeBreakdownLabel}>
                    {t('dashboard.health_by_type')}
                  </span>
                  <ul className={styles.typeList}>
                    {credentials.byType.map((entry) => (
                      <li key={entry.type} className={styles.typeChip}>
                        {providerLabel(entry.type, unknownProviderLabel)}
                        <b>{entry.count.toLocaleString()}</b>
                      </li>
                    ))}
                  </ul>
                </div>
              </>
            )}
          </div>
        </section>

        <section className={styles.section} data-reveal>
          <header className={styles.sectionHead}>
            <h2 className={styles.sectionTitle}>{t('dashboard.runtime_title')}</h2>
            <Link to="/config" className={styles.sectionLink}>
              {t('dashboard.runtime_link')}
            </Link>
          </header>
          <div className={`${styles.panel} ${styles.panelList}`}>
            <dl className={styles.specList}>
              {runtimeRows.map((row) => (
                <div key={row.label} className={styles.specRow}>
                  <dt className={styles.specLabel}>{row.label}</dt>
                  <dd className={`${styles.specValue} ${row.mono ? styles.specMono : ''}`}>
                    {row.value}
                  </dd>
                </div>
              ))}
              {runtimeToggles.map((toggle) => (
                <div key={toggle.label} className={styles.specRow}>
                  <dt className={styles.specLabel}>{toggle.label}</dt>
                  <dd className={`${styles.specValue} ${toggle.on ? '' : styles.specOff}`}>
                    {toggle.on ? t('common.yes') : t('common.no')}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        </section>
      </div>

      {/* ---------- Shortcuts ---------- */}
      <section className={styles.section} ref={ctaRef}>
        <header className={styles.sectionHead}>
          <h2 className={styles.sectionTitle}>{t('dashboard.cta_title')}</h2>
        </header>
        <div className={styles.ctaGrid}>
          {ctaCards.map((card) => (
            <Link key={card.to} to={card.to} className={styles.ctaCard} data-reveal>
              <span className={styles.ctaIcon}>{card.icon}</span>
              <span className={styles.ctaTitle}>{card.title}</span>
              <span className={styles.ctaArrow} aria-hidden="true">
                →
              </span>
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}
