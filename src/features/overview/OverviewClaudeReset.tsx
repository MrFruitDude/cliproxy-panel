import { useEffect, useRef } from 'react';
import type { AuthFileItem } from '@/types';
import { useClaudeResetGrants } from '@/features/quota/providers/claude/ClaudeResetGrants';
import { ClaudeResetGrantDialog } from '@/features/quota/providers/claude/ClaudeResetGrantDialog';

/**
 * The Quota page's banked-reset dialog, opened from an Overview row. It mounts only when
 * asked, so the Overview makes no grant reads until someone wants to spend a reset.
 * Spending, retries and the cooldown clear afterwards are the shared hook's, unchanged.
 */
export function OverviewClaudeReset({
  file,
  name,
  onClose,
  onRefresh,
}: {
  file: AuthFileItem;
  name: string;
  onClose: () => void;
  onRefresh: () => void;
}) {
  const reset = useClaudeResetGrants(file, true, false, file.name, onRefresh);
  const wasOpen = useRef(false);
  const { open, openDialog } = reset;

  useEffect(() => {
    // Nothing to open on a disconnected or replaced session: hand control straight back.
    if (reset.blocked) onClose();
    else openDialog();
    // Open once on mount; later state changes must not reopen a dialog the user closed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (open) wasOpen.current = true;
    else if (wasOpen.current) onClose();
  }, [open, onClose]);

  return (
    <ClaudeResetGrantDialog
      open={open}
      grants={reset.grants}
      selected={reset.selected}
      canRedeemGrant={reset.canRedeemGrant}
      onSelect={reset.selectGrant}
      busy={reset.busy}
      loading={reset.loading}
      pendingGrantId={reset.pendingGrantId}
      message={reset.message}
      name={name}
      onRetryRead={reset.retryRead}
      onConfirm={() => void reset.confirm()}
      onClose={reset.closeDialog}
    />
  );
}
