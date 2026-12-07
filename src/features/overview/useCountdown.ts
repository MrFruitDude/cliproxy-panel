import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { DAY_MS, HOUR_MS, MINUTE_MS } from '@/utils/time/durations';

/**
 * Locale-aware formatters for the overview. Durations use Intl's narrow units
 * ("2h 14m", "3d 4h"), so every language reads naturally without new strings.
 */
export function formatCountdown(ms: number, locale: string): string {
  const unit = (value: number, name: 'day' | 'hour' | 'minute') =>
    new Intl.NumberFormat(locale, { style: 'unit', unit: name, unitDisplay: 'narrow' }).format(
      value
    );
  const safe = Math.max(0, ms);
  if (safe < MINUTE_MS) return unit(1, 'minute');
  const days = Math.floor(safe / DAY_MS);
  const hours = Math.floor((safe % DAY_MS) / HOUR_MS);
  const minutes = Math.floor((safe % HOUR_MS) / MINUTE_MS);
  if (days > 0) return hours > 0 ? `${unit(days, 'day')} ${unit(hours, 'hour')}` : unit(days, 'day');
  if (hours > 0)
    return minutes > 0 ? `${unit(hours, 'hour')} ${unit(minutes, 'minute')}` : unit(hours, 'hour');
  return unit(minutes, 'minute');
}

export function useCountdown() {
  const { i18n } = useTranslation();
  const locale = i18n.language || 'en';

  return useMemo(() => {
    const clockFormat = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' });
    const numberFormat = new Intl.NumberFormat(locale);
    // The project's TypeScript lib is ES2020, which predates Intl.ListFormat's typings.
    type ListFormatter = { format: (items: string[]) => string };
    const ListFormat = (
      Intl as unknown as {
        ListFormat?: new (locale: string, options: Record<string, string>) => ListFormatter;
      }
    ).ListFormat;
    let listFormat: ListFormatter | null = null;
    try {
      listFormat = ListFormat ? new ListFormat(locale, { style: 'long', type: 'conjunction' }) : null;
    } catch {
      listFormat = null;
    }
    return {
      countdown: (ms: number) => formatCountdown(ms, locale),
      clock: (ms: number) => clockFormat.format(ms),
      number: (value: number) => numberFormat.format(value),
      list: (items: string[]) => (listFormat ? listFormat.format(items) : items.join(', ')),
    };
  }, [locale]);
}
