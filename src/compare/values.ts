/**
 * CSS value comparison for ref_compare's style and source layers (.plans/forge-portal-builder.md §9.3): two values of
 * the same property are "the same" within a tolerance a person wouldn't notice: colors within a small OKLab distance,
 * lengths within a pixel or a few percent, the same first font family, font weights within 50. Colors are parsed with
 * culori (already a forge-core dependency), so `oklch(…)` tokens compare with `#hex` and `rgb(…)` values.
 */

const {
    useMode,
    modeRgb,
    modeOklab,
    modeOklch,
    modeHsl,
    modeLab,
    modeLch,
    modeHwb,
    modeP3,
    modeLrgb,
    parse,
    converter,
    formatHex,
}: any = await import(
    // @ts-ignore culori ships no types (color/color.ts uses it untyped too)
    'culori/fn'
);
[modeRgb, modeLrgb, modeOklab, modeOklch, modeHsl, modeLab, modeLch, modeHwb, modeP3].forEach((m: any) => useMode(m));
const toOklab = converter('oklab');

/** Colors closer than this in OKLab (0–1 lightness scale) count as the same (about two just-noticeable steps). */
export const COLOR_TOLERANCE = 0.03;

/** The property groups the comparison knows. */
export type ValueKind = 'color' | 'length' | 'font-family' | 'font-weight' | 'text';

/** Properties by kind (anything else compares as text). */
const COLOR_PROPS = /(^|-)color$|^background$|^fill$|^stroke$/;
const LENGTH_PROPS =
    /^(font-size|line-height|letter-spacing|border-radius|padding|padding-(top|right|bottom|left|inline|block)|margin|gap|row-gap|column-gap|width|height|min-height|max-width|min-width|max-height|border-width)$/;

/** How a property's values compare. */
export function kindOf(prop: string): ValueKind {
    if (prop === 'font-family') return 'font-family';
    if (prop === 'font-weight') return 'font-weight';
    if (COLOR_PROPS.test(prop)) return 'color';
    if (LENGTH_PROPS.test(prop)) return 'length';
    return 'text';
}

/** A parsed color as a hex string ('' when the text isn't a color; transparent stays 'transparent'). */
export function colorHex(value: string): string {
    const text = String(value || '').trim();
    if (!text) return '';
    if (/^transparent$/i.test(text) || /rgba\(\s*0\s*,\s*0\s*,\s*0\s*,\s*0\s*\)/.test(text)) return 'transparent';
    const c: any = parse(text);
    if (!c) return '';
    if (c.alpha !== undefined && c.alpha < 0.05) return 'transparent';
    return formatHex(c) || '';
}

/** The first color in a value (`background: #fff url(…)`, `1px solid oklch(…)`), or ''. */
export function firstColor(value: string): string {
    const text = String(value || '');
    const m = text.match(
        /#[0-9a-f]{3,8}\b|(?:rgba?|hsla?|oklch|oklab|lab|lch|hwb|color)\([^)]*\)|\b(?:white|black|transparent)\b/i
    );
    return m ? m[0] : '';
}

/** The OKLab distance of two colors (Infinity when either isn't one). */
export function colorDistance(a: string, b: string): number {
    const ca: any = parse(String(a || '').trim());
    const cb: any = parse(String(b || '').trim());
    if (!ca || !cb) return Infinity;
    const la: any = toOklab(ca);
    const lb: any = toOklab(cb);
    const alpha = Math.abs((ca.alpha ?? 1) - (cb.alpha ?? 1));
    return Math.hypot(la.l - lb.l, la.a - lb.a, la.b - lb.b) + alpha;
}

/** The pixel values in a length value ("8px 16px" → [8, 16]); rem and em at 16px; null when none parse. */
export function lengths(value: string): number[] | null {
    const out: number[] = [];
    for (const m of String(value || '').matchAll(/(-?\d*\.?\d+)(px|rem|em)?\b/g)) {
        const n = Number(m[1]);
        out.push(m[2] === 'rem' || m[2] === 'em' ? n * 16 : n);
    }
    return out.length ? out : null;
}

/** A font family list's first family, unquoted and lowercased ('' for none). */
export function firstFamily(value: string): string {
    return (
        String(value || '')
            .split(',')[0]
            ?.trim()
            .replace(/^['"]|['"]$/g, '')
            .toLowerCase() || ''
    );
}

/** A font weight as a number (bold = 700, normal = 400; NaN when unknown). */
export function weightOf(value: string): number {
    const v = String(value || '')
        .trim()
        .toLowerCase();
    if (v === 'bold') return 700;
    if (v === 'normal') return 400;
    return Number(v);
}

/** Expands box shorthand lengths to four sides ([8] → [8, 8, 8, 8], [8, 16] → [8, 16, 8, 16]). */
function sides(v: number[]): number[] {
    if (v.length === 1) return [v[0]!, v[0]!, v[0]!, v[0]!];
    if (v.length === 2) return [v[0]!, v[1]!, v[0]!, v[1]!];
    if (v.length === 3) return [v[0]!, v[1]!, v[2]!, v[1]!];
    return v.slice(0, 4);
}

/**
 * Whether two values of a property match within tolerance.
 * @param prop the CSS property
 * @param reference the reference's value
 * @param live our page's computed value
 * @returns true when they match, false when they don't, null when they can't be compared (unparsable)
 */
export function sameValue(prop: string, reference: string, live: string): boolean | null {
    const kind = kindOf(prop);
    if (kind === 'color') {
        const a = colorHex(firstColor(reference) || reference);
        const b = colorHex(firstColor(live) || live);
        if (!a || !b) return null;
        if (a === 'transparent' || b === 'transparent') return a === b;
        return colorDistance(a, b) <= COLOR_TOLERANCE;
    }
    if (kind === 'length') {
        // line-height "normal" and similar keywords have no number: not comparable.
        const a = lengths(reference);
        const b = lengths(live);
        if (!a || !b) return null;
        const boxy = /^(padding|margin|border-radius)$/.test(prop);
        const pa = boxy ? sides(a) : a.slice(0, 1);
        const pb = boxy ? sides(b) : b.slice(0, 1);
        return pa.every((x, i) => {
            const y = pb[i] ?? pb[0]!;
            return Math.abs(x - y) <= Math.max(1, Math.abs(x) * 0.06);
        });
    }
    if (kind === 'font-family') {
        const a = firstFamily(reference);
        const b = firstFamily(live);
        if (!a || !b) return null;
        return a === b;
    }
    if (kind === 'font-weight') {
        const a = weightOf(reference);
        const b = weightOf(live);
        if (Number.isNaN(a) || Number.isNaN(b)) return null;
        return Math.abs(a - b) <= 50;
    }
    const a = String(reference || '')
        .trim()
        .toLowerCase();
    const b = String(live || '')
        .trim()
        .toLowerCase();
    if (!a || !b) return null;
    return a === b;
}

/** A value as shown in a mismatch row: colors as hex, others as given (trimmed to 80 characters). */
export function showValue(prop: string, value: string): string {
    if (kindOf(prop) === 'color') {
        const hex = colorHex(firstColor(value) || value);
        if (hex) return hex;
    }
    const v = String(value ?? '').trim();
    return v.length > 80 ? v.slice(0, 77) + '...' : v;
}
