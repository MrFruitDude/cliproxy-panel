import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/Button';
import { IconRefreshCw } from '@/components/ui/icons';
import { PageHeader } from '@/components/ui/PageHeader';
import { useCountUp } from '@/hooks/motion';
import styles from './QuotaHeader.module.scss';

export type QuotaHeaderProps = {
  totalCount: number;
  loadedCount: number;
  attentionCount: number;
  refreshing: boolean;
  disableControls: boolean;
  onRefreshPage: () => void;
  /** Row under the title (the provider tabs). */
  children?: ReactNode;
};

/**
 * Quota page header: the shared PageHeader with a plain count summary
 * ("9 accounts · 9 loaded · 1 needs attention") and one quiet refresh action.
 */
export function QuotaHeader(props: QuotaHeaderProps) {
  const {
    totalCount,
    loadedCount,
    attentionCount,
    refreshing,
    disableControls,
    onRefreshPage,
    children,
  } = props;
  const { t } = useTranslation();
  // While batch results land, "loaded" is the one number that counts up.
  const displayLoadedCount = useCountUp(loadedCount);

  const description = (
    <>
      {t('quota_management.meta_credentials', { count: totalCount })}
      {' · '}
      {t('quota_management.meta_loaded', { count: displayLoadedCount })}
      {attentionCount > 0 && (
        <>
          {' · '}
          <span className={styles.attention}>
            {t('quota_management.meta_attention', { count: attentionCount })}
          </span>
        </>
      )}
    </>
  );

  return (
    <PageHeader
      title={t('quota_management.title')}
      description={description}
      actions={
        <Button
          variant="secondary"
          size="sm"
          onClick={onRefreshPage}
          disabled={disableControls || refreshing}
        >
          <span className={styles.actionContent}>
            <IconRefreshCw
              size={14}
              aria-hidden="true"
              className={refreshing ? styles.spinning : undefined}
            />
            {t('quota_management.refresh_page_quotas')}
          </span>
        </Button>
      }
    >
      {children}
    </PageHeader>
  );
}
