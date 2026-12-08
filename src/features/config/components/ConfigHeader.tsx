import { Fragment } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/Button';
import { useAuthStore } from '@/stores';
import { PageHeader } from '@/components/ui/PageHeader';
import type { HeaderMetaSegment } from '../uiState';
import styles from './ConfigHeader.module.scss';

export type ConfigHeaderProps = {
  /** 描述行的段落序列（uiState.buildHeaderMeta 的产物），以 " · " 连接的正文。 */
  meta: HeaderMetaSegment[];
  /** 精确保存需要恢复时的提示文案；非空时跟在描述后面。 */
  recoveryText?: string;
  dirty: boolean;
  saving: boolean;
  saveDisabled: boolean;
  discardDisabled: boolean;
  reloadDisabled: boolean;
  onSave: () => void;
  onDiscard: () => void;
  onReload: () => void;
};

/**
 * 配置面板头部：共享 PageHeader。Save 是唯一主按钮；Discard 仅在有改动时出现；Reload 是安静的次按钮。
 * 状态文字（带语气色）放在描述行里。
 */
export function ConfigHeader({
  meta,
  recoveryText,
  dirty,
  saving,
  saveDisabled,
  discardDisabled,
  reloadDisabled,
  onSave,
  onDiscard,
  onReload,
}: ConfigHeaderProps) {
  const { t } = useTranslation();
  const supportsPlugin = useAuthStore((state) => state.supportsPlugin);
  const toneClass: Partial<Record<HeaderMetaSegment['tone'], string>> = {
    warning: styles.toneWarning,
    error: styles.toneError,
    ok: styles.toneOk,
  };

  const description = (
    <span aria-live="polite">
      {meta.map((segment, index) => {
        const text =
          segment.count !== undefined
            ? t(segment.labelKey, { count: segment.count })
            : t(segment.labelKey);
        return (
          <Fragment key={segment.key}>
            {index > 0 ? ' · ' : null}
            <span className={toneClass[segment.tone]}>{text}</span>
          </Fragment>
        );
      })}
      {recoveryText ? (
        <>
          {' · '}
          <span className={styles.toneError}>{recoveryText}</span>
        </>
      ) : null}
    </span>
  );

  return (
    <PageHeader
      title={t('config_management.title')}
      // Plugins and About left the sidebar; Settings is their home now.
      children={
        <nav className={styles.related} aria-label={t('config_management.related_label')}>
          {supportsPlugin && <Link to="/plugins">{t('nav.plugins')}</Link>}
          <Link to="/system">{t('nav.system_info')}</Link>
        </nav>
      }
      description={description}
      actions={
        <>
          <Button variant="ghost" onClick={onReload} disabled={reloadDisabled}>
            {t('config_management.reload')}
          </Button>
          {dirty ? (
            <Button variant="secondary" onClick={onDiscard} disabled={discardDisabled}>
              {t('config_management.actions.discard')}
            </Button>
          ) : null}
          <Button variant="primary" onClick={onSave} disabled={saveDisabled} loading={saving}>
            {t('config_management.actions.save')}
          </Button>
        </>
      }
    />
  );
}
