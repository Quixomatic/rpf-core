import { useMemo } from 'react';
import { useUser } from '@portal/runtime';

/**
 * utilities:example/number-format: compact number formatting in the user's language.
 *
 * A utility: code without UI, imported as `utilities:example/number-format`. Export every hook and helper by name so
 * widgets and primitives share one implementation.
 */

/**
 * Formats a number compactly (1234 → "1.2K").
 * @param value the number (non-numbers render as "–")
 * @param locale a BCP 47 language tag (default: the runtime's)
 * @returns the formatted text
 */
export function formatCompact(value: unknown, locale?: string): string {
    const n = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(n)) return '–';
    return new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 }).format(n);
}

/**
 * A formatter bound to the signed-in user's language.
 * @returns (value) => compact text
 */
export function useCompactFormat(): (value: unknown) => string {
    const { language } = useUser();
    return useMemo(() => (value: unknown) => formatCompact(value, language || undefined), [language]);
}
