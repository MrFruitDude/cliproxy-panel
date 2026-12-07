/**
 * Adapted from ObsidianUI's StatusBars block (MIT, github.com/Atharvsinh-codez/ObsidianUI).
 *
 * StatusBars draws one bar per day. Here each bar is one time slot of recent requests,
 * so the caller describes each slot and this component keeps StatusBars' interaction:
 * one tooltip that glides between bars, keyboard stepping with the arrow keys, a tap
 * that pins the tooltip on touch screens, and the other bars dimming around the one
 * being read.
 */

import { animate, useMotionValue, useReducedMotion, useTransform, motion } from 'motion/react';
import { useEffect, useId, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { cn } from '@/lib/utils';

export type ActivityLevel = 'up' | 'degraded' | 'down' | 'none';

export interface ActivitySlot {
  level: ActivityLevel;
  /** Read aloud for the slot and shown in the tooltip, such as "14:10 to 14:20, 12 succeeded". */
  description: string;
}

const TOOLTIP_SPRING = { type: 'spring', stiffness: 520, damping: 42, mass: 0.6 } as const;

const BAR: Record<ActivityLevel, string> = {
  up: 'bg-status-up/75',
  degraded: 'bg-status-degraded',
  down: 'bg-status-down',
  none: 'bg-status-empty',
};

export interface ActivityBarsProps {
  slots: ActivitySlot[];
  /** Accessible name for the strip, such as "Requests in the last 200 minutes". */
  label: string;
  className?: string;
  /** Bar height in pixels. */
  height?: number;
}

export function ActivityBars({ slots, label, className, height = 18 }: ActivityBarsProps) {
  const reduce = useReducedMotion();
  const uid = useId();
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [active, setActive] = useState<number | null>(null);
  const [pinned, setPinned] = useState(false);
  const [keyboard, setKeyboard] = useState(false);
  const visible = useRef(false);
  const gap = 2;

  useEffect(() => {
    const element = wrap.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const tooltipX = useMotionValue(0);
  const tooltipShift = useTransform(
    tooltipX,
    (x) => `${-Math.min(1, Math.max(0, x / (width || 1))) * 100}%`
  );

  const point = (index: number, instant: boolean) => {
    const x = ((index + 0.5) * (width + gap)) / slots.length - gap / 2;
    if (instant || !visible.current || reduce) tooltipX.jump(x);
    else animate(tooltipX, x, TOOLTIP_SPRING);
    visible.current = true;
    setActive(index);
  };
  const hide = () => {
    visible.current = false;
    setActive(null);
    setPinned(false);
    setKeyboard(false);
  };
  const indexAt = (event: ReactPointerEvent) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return Math.min(
      slots.length - 1,
      Math.max(0, Math.floor(((event.clientX - rect.left) / rect.width) * slots.length))
    );
  };

  useEffect(() => {
    if (!pinned) return;
    const away = (event: PointerEvent) => {
      if (!wrap.current?.contains(event.target as Node)) {
        visible.current = false;
        setActive(null);
        setPinned(false);
      }
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [pinned]);

  const cellId = (index: number) => `${uid}-slot-${index}`;
  const tip = active !== null ? slots[active] : null;

  return (
    <div
      ref={wrap}
      data-slot="activity-bars"
      className={cn('relative w-full min-w-0', className)}
      onPointerLeave={(event) => {
        if (event.pointerType === 'mouse' && !pinned && !keyboard) hide();
      }}
    >
      <div
        role="grid"
        aria-label={label}
        aria-readonly
        aria-activedescendant={keyboard && active !== null ? cellId(active) : undefined}
        tabIndex={0}
        data-hovering={active !== null || undefined}
        onPointerMove={(event) => {
          if (event.pointerType !== 'mouse' || pinned) return;
          const index = indexAt(event);
          if (index !== active) point(index, false);
        }}
        onPointerDown={(event) => {
          if (event.pointerType === 'mouse') return;
          const index = indexAt(event);
          if (pinned && index === active) return hide();
          point(index, true);
          setPinned(true);
        }}
        onFocus={(event) => {
          if (!event.currentTarget.matches(':focus-visible')) return;
          setKeyboard(true);
          point(active ?? slots.length - 1, true);
        }}
        onBlur={hide}
        onKeyDown={(event) => {
          if (event.key === 'Escape') return hide();
          const last = slots.length - 1;
          const from = active ?? last;
          const to =
            event.key === 'ArrowLeft'
              ? Math.max(0, from - 1)
              : event.key === 'ArrowRight'
                ? Math.min(last, from + 1)
                : event.key === 'Home'
                  ? 0
                  : event.key === 'End'
                    ? last
                    : null;
          if (to === null) return;
          event.preventDefault();
          setKeyboard(true);
          point(to, true);
        }}
        className={cn(
          'group/strip flex rounded-[3px] outline-none',
          'focus-visible:outline-1 focus-visible:outline-offset-[3px] focus-visible:outline-ring focus-visible:outline-solid'
        )}
        style={{ gap, height }}
      >
        <div role="row" className="contents">
          {slots.map((slot, index) => (
            <div
              key={index}
              id={cellId(index)}
              role="gridcell"
              aria-label={slot.description}
              data-active={active === index || undefined}
              className={cn(
                'min-w-0 flex-1 origin-bottom rounded-[2px] transition-[opacity,scale] duration-150 ease-out',
                BAR[slot.level],
                'group-data-[hovering]/strip:opacity-35 data-[active]:opacity-100 data-[active]:scale-y-[1.12] motion-reduce:data-[active]:scale-y-100'
              )}
            />
          ))}
        </div>
      </div>

      {tip && (
        <motion.div
          aria-hidden
          className="pointer-events-none absolute bottom-full z-20 mb-2 whitespace-nowrap rounded-md border border-border bg-popover px-2 py-1 text-[11.5px] leading-4 text-popover-foreground shadow-[var(--floating-shadow)]"
          style={{ left: tooltipX, x: tooltipShift }}
          initial={reduce ? false : { opacity: 0, y: 2 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.12 }}
        >
          {tip.description}
        </motion.div>
      )}
    </div>
  );
}
