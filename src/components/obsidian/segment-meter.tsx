/**
 * Segmented quota meter in ObsidianUI's status-bar language: the same 2px-gapped
 * rounded bars and status colours as StatusBars, laid out as a gauge.
 *
 * Fills from the left with the share USED. A thin tick marks where usage would be
 * if the window were spent evenly; fill past the tick means running ahead of pace.
 */

import { cn } from '@/lib/utils';

export type MeterTone = 'up' | 'degraded' | 'down' | 'none';

const FILL: Record<MeterTone, string> = {
  up: 'bg-status-up/80',
  degraded: 'bg-status-degraded',
  down: 'bg-status-down',
  none: 'bg-status-empty',
};

export interface SegmentMeterProps {
  /** Share used, 0..100. Null renders an empty, unmeasured meter. */
  used: number | null;
  /** Share that even spending would have used by now, 0..100. */
  paceUsed?: number | null;
  tone: MeterTone;
  /** Accessible name, such as "Session window". */
  label: string;
  /** Accessible value text, such as "38% used, resets in 2h 14m". */
  valueText: string;
  segments?: number;
  className?: string;
}

export function SegmentMeter({
  used,
  paceUsed = null,
  tone,
  label,
  valueText,
  segments = 24,
  className,
}: SegmentMeterProps) {
  const filled = used === null ? 0 : Math.min(segments, Math.ceil((used / 100) * segments - 0.001));

  return (
    <div
      data-slot="segment-meter"
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={used ?? undefined}
      aria-valuetext={valueText}
      className={cn('relative flex h-2 w-full gap-[2px]', className)}
    >
      {Array.from({ length: segments }, (_, index) => (
        <span
          key={index}
          aria-hidden
          className={cn(
            'min-w-0 flex-1 rounded-[2px] transition-colors duration-300',
            index < filled ? FILL[tone] : FILL.none
          )}
        />
      ))}
      {paceUsed !== null && used !== null && (
        <span
          aria-hidden
          className="pointer-events-none absolute -top-[3px] -bottom-[3px] w-[2px] -translate-x-1/2 rounded-full bg-foreground/80 shadow-[0_0_0_2px_var(--bg-primary)]"
          style={{ left: `${Math.min(100, Math.max(0, paceUsed))}%` }}
        />
      )}
    </div>
  );
}
