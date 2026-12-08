import { useEffect, useRef, useState, type ChangeEvent, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { CardLayoutSwitch } from '@/components/ui/CardLayoutSwitch';
import type { CardLayout } from '@/components/ui/cardLayout';
import {
  IconEllipsis,
  IconKey,
  IconModelCluster,
  IconRefreshCw,
  IconSearch,
  IconSlidersHorizontal,
  IconTrash2,
} from '@/components/ui/icons';
import { MAX_CARD_PAGE_SIZE, MIN_CARD_PAGE_SIZE } from '@/features/authFiles/constants';
import type { AuthFilesSortMode, AuthFilesStatusFilterMode } from '@/features/authFiles/uiState';
import styles from './AuthFilesToolbar.module.scss';

export type AuthFilesToolbarProps = {
  search: string;
  onSearchChange: (value: string) => void;
  statusFilterMode: AuthFilesStatusFilterMode;
  statusFilterOptions: Array<{ value: AuthFilesStatusFilterMode; label: string }>;
  onStatusFilterChange: (mode: AuthFilesStatusFilterMode) => void;
  sortMode: AuthFilesSortMode;
  sortOptions: Array<{ value: string; label: string }>;
  onSortModeChange: (value: string) => void;
  pageSizeInput: string;
  onPageSizeInputChange: (event: ChangeEvent<HTMLInputElement>) => void;
  onPageSizeCommit: (rawValue: string) => void;
  layout: CardLayout;
  onLayoutChange: (layout: CardLayout) => void;
  /** Reload the list (and model-rule summaries). */
  refreshing: boolean;
  refreshDisabled: boolean;
  onRefresh: () => void;
  /** Global model catalog sync; omitted hides the item. */
  syncingModelCatalog?: boolean;
  modelCatalogSyncDisabled?: boolean;
  onSyncModelCatalog?: () => void;
  /** Bulk credential refresh; omitted hides the item. */
  refreshingCredentials?: boolean;
  credentialRefreshDisabled?: boolean;
  onRefreshCredentials?: () => void;
  deleteLabel: string;
  deleteDisabled: boolean;
  deleteLoading: boolean;
  onDelete: () => void;
};

/** Closes a toolbar popover on outside press or Escape; Escape returns focus to its trigger. */
function usePopoverDismiss(
  open: boolean,
  setOpen: (open: boolean) => void,
  containerRef: RefObject<HTMLDivElement | null>,
  triggerRef: RefObject<HTMLButtonElement | null>
) {
  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: MouseEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [containerRef, open, setOpen, triggerRef]);
}

/**
 * One calm toolbar row: search · status filter · sort, then quiet list actions on the right
 * (reload, display options, more actions) and the ghost-danger delete last, next to the filters
 * that scope it.
 */
export function AuthFilesToolbar(props: AuthFilesToolbarProps) {
  const {
    search,
    onSearchChange,
    statusFilterMode,
    statusFilterOptions,
    onStatusFilterChange,
    sortMode,
    sortOptions,
    onSortModeChange,
    pageSizeInput,
    onPageSizeInputChange,
    onPageSizeCommit,
    layout,
    onLayoutChange,
    refreshing,
    refreshDisabled,
    onRefresh,
    syncingModelCatalog = false,
    modelCatalogSyncDisabled = false,
    onSyncModelCatalog,
    refreshingCredentials = false,
    credentialRefreshDisabled = false,
    onRefreshCredentials,
    deleteLabel,
    deleteDisabled,
    deleteLoading,
    onDelete,
  } = props;
  const { t } = useTranslation();

  const [displaySettingsOpen, setDisplaySettingsOpen] = useState(false);
  const displaySettingsRef = useRef<HTMLDivElement>(null);
  const displayTriggerRef = useRef<HTMLButtonElement>(null);
  usePopoverDismiss(
    displaySettingsOpen,
    setDisplaySettingsOpen,
    displaySettingsRef,
    displayTriggerRef
  );

  const [moreOpen, setMoreOpen] = useState(false);
  const moreRef = useRef<HTMLDivElement>(null);
  const moreTriggerRef = useRef<HTMLButtonElement>(null);
  usePopoverDismiss(moreOpen, setMoreOpen, moreRef, moreTriggerRef);

  const hasMoreActions = Boolean(onSyncModelCatalog || onRefreshCredentials);
  const moreBusy = syncingModelCatalog || refreshingCredentials;
  const displayLabel = t('auth_files.display_options_label');
  const moreLabel = t('auth_files.more_actions_label');
  const refreshLabel = t('common.refresh');

  return (
    <div className={styles.toolbar}>
      <div className={styles.search}>
        <Input
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder={t('auth_files.search_placeholder')}
          aria-label={t('auth_files.search_label')}
          rightElement={<IconSearch className={styles.searchIcon} size={16} />}
        />
      </div>

      <div
        className={styles.segmented}
        role="group"
        aria-label={t('auth_files.problem_filter_label')}
      >
        {statusFilterOptions.map((option) => {
          const isActive = statusFilterMode === option.value;
          return (
            <button
              key={option.value}
              type="button"
              className={`${styles.segment} ${isActive ? styles.segmentActive : ''}`}
              aria-pressed={isActive}
              onClick={() => onStatusFilterChange(option.value)}
            >
              {option.label}
            </button>
          );
        })}
      </div>

      <div className={styles.sort}>
        <Select
          value={sortMode}
          options={sortOptions}
          onChange={onSortModeChange}
          ariaLabel={t('auth_files.sort_label')}
          size="sm"
        />
      </div>

      <div className={styles.end}>
        <button
          type="button"
          className={styles.iconAction}
          onClick={onRefresh}
          disabled={refreshDisabled}
          aria-label={refreshLabel}
          aria-busy={refreshing || undefined}
          title={refreshLabel}
        >
          <IconRefreshCw size={15} className={refreshing ? styles.spinning : undefined} />
        </button>

        <div className={styles.popoverAnchor} ref={displaySettingsRef}>
          <button
            ref={displayTriggerRef}
            type="button"
            className={`${styles.iconAction} ${displaySettingsOpen ? styles.iconActionActive : ''}`}
            aria-expanded={displaySettingsOpen}
            aria-controls="auth-files-display-settings"
            aria-label={displayLabel}
            title={displayLabel}
            onClick={() => {
              setMoreOpen(false);
              setDisplaySettingsOpen((open) => !open);
            }}
          >
            <IconSlidersHorizontal size={15} />
          </button>

          {displaySettingsOpen && (
            <div
              id="auth-files-display-settings"
              className={styles.popover}
              role="group"
              aria-label={displayLabel}
            >
              <div className={styles.popoverRow}>
                <label htmlFor="auth-files-page-size">{t('auth_files.page_size_label')}</label>
                <input
                  id="auth-files-page-size"
                  className={styles.pageSizeInput}
                  type="number"
                  min={MIN_CARD_PAGE_SIZE}
                  max={MAX_CARD_PAGE_SIZE}
                  step={1}
                  value={pageSizeInput}
                  onChange={onPageSizeInputChange}
                  onBlur={(e) => onPageSizeCommit(e.currentTarget.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.currentTarget.blur();
                    }
                  }}
                />
              </div>
              <div className={styles.popoverRow}>
                <span>{t('card_layout.label')}</span>
                <CardLayoutSwitch value={layout} onChange={onLayoutChange} />
              </div>
            </div>
          )}
        </div>

        {hasMoreActions && (
          <div className={styles.popoverAnchor} ref={moreRef}>
            <button
              ref={moreTriggerRef}
              type="button"
              className={`${styles.iconAction} ${moreOpen ? styles.iconActionActive : ''}`}
              aria-expanded={moreOpen}
              aria-controls="auth-files-more-actions"
              aria-label={moreLabel}
              aria-busy={moreBusy || undefined}
              title={moreLabel}
              onClick={() => {
                setDisplaySettingsOpen(false);
                setMoreOpen((open) => !open);
              }}
            >
              {moreBusy ? <LoadingSpinner size={14} /> : <IconEllipsis size={16} />}
            </button>

            {moreOpen && (
              <div
                id="auth-files-more-actions"
                className={`${styles.popover} ${styles.actionList}`}
                role="group"
                aria-label={moreLabel}
              >
                {onSyncModelCatalog && (
                  <button
                    type="button"
                    className={styles.listAction}
                    onClick={onSyncModelCatalog}
                    disabled={modelCatalogSyncDisabled || syncingModelCatalog}
                    aria-busy={syncingModelCatalog || undefined}
                  >
                    {syncingModelCatalog ? (
                      <LoadingSpinner size={14} />
                    ) : (
                      <IconModelCluster size={15} />
                    )}
                    {t('auth_files.sync_catalog_button')}
                  </button>
                )}
                {onRefreshCredentials && (
                  <button
                    type="button"
                    className={styles.listAction}
                    onClick={onRefreshCredentials}
                    disabled={credentialRefreshDisabled || refreshingCredentials}
                    aria-busy={refreshingCredentials || undefined}
                  >
                    {refreshingCredentials ? <LoadingSpinner size={14} /> : <IconKey size={15} />}
                    {t('auth_files.refresh_all_button')}
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        <button
          type="button"
          className={styles.deleteAction}
          onClick={onDelete}
          disabled={deleteDisabled}
          aria-busy={deleteLoading || undefined}
        >
          {deleteLoading ? <LoadingSpinner size={13} /> : <IconTrash2 size={14} />}
          {deleteLabel}
        </button>
      </div>
    </div>
  );
}
