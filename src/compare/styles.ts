import { sameValue, showValue } from './values.ts';

/**
 * The style layer of ref_compare (.plans/forge-portal-builder.md §9.3): a URL or instance reference's `styles.json`
 * (computed styles of landmark elements, saved by the capture browser) against the same landmarks on our dev page,
 * read with the same script (capture.ts STYLES_SCRIPT). The result is a table of mismatches: font family, size and
 * weight, colors, radius, spacing, heights.
 */

/** One landmark hit as styles.json stores it. */
export interface LandmarkHit {
    element: string;
    text: string;
    rect: { x: number; y: number; width: number; height: number };
    styles: Record<string, string>;
}

/** styles.json (and the live page read the same way). */
export interface StylesSnapshot {
    url?: string;
    title?: string;
    viewport?: { width: number; height: number };
    landmarks: Record<string, LandmarkHit[]>;
    rootVariables?: Record<string, string>;
}

/** One style mismatch. */
export interface StyleMismatch {
    landmark: string;
    property: string;
    reference: string;
    live: string;
    /** The elements compared ("header.site-header" vs "header.rp-header"). */
    referenceElement: string;
    liveElement: string;
}

/** The properties compared per landmark (the measurable ones; display or position differences show in pixels). */
export const COMPARED_PROPS = [
    'font-family',
    'font-size',
    'font-weight',
    'line-height',
    'letter-spacing',
    'text-transform',
    'color',
    'background-color',
    'border-radius',
    'padding',
    'gap',
    'height',
];

/** What the style layer found. */
export interface StyleDiff {
    mismatches: StyleMismatch[];
    /** Landmarks the reference has and the page doesn't. */
    missing: string[];
    /** Landmarks compared. */
    compared: string[];
    /** Property comparisons made / matching. */
    checks: number;
    matching: number;
}

/**
 * A computed value of a hit, with the rect's height for `height` when the style is auto (it isn't saved then).
 * Values the capture script leaves out (none, normal, auto, 0px) count as their default.
 */
function valueOf(hit: LandmarkHit, prop: string): string {
    const v = hit.styles[prop];
    if (v !== undefined) return v;
    if (prop === 'height') return `${hit.rect.height}px`;
    if (prop === 'padding' || prop === 'gap' || prop === 'border-radius' || prop === 'letter-spacing') return '0px';
    if (prop === 'text-transform') return 'none';
    return '';
}

/**
 * Compares two style snapshots landmark by landmark (the first visible hit of each).
 * @param reference the reference's styles.json
 * @param live the dev page read with the same script
 */
export function styleDiff(reference: StylesSnapshot, live: StylesSnapshot): StyleDiff {
    const out: StyleDiff = { mismatches: [], missing: [], compared: [], checks: 0, matching: 0 };
    for (const [name, hits] of Object.entries(reference.landmarks || {})) {
        const ref = hits?.[0];
        if (!ref) continue;
        const mine = live.landmarks?.[name]?.[0];
        if (!mine) {
            out.missing.push(name);
            continue;
        }
        out.compared.push(name);
        for (const prop of COMPARED_PROPS) {
            const a = valueOf(ref, prop);
            const b = valueOf(mine, prop);
            if (!a && !b) continue;
            const same = sameValue(prop, a, b);
            if (same === null) continue;
            out.checks++;
            if (same) out.matching++;
            else
                out.mismatches.push({
                    landmark: name,
                    property: prop,
                    reference: showValue(prop, a),
                    live: showValue(prop, b),
                    referenceElement: ref.element,
                    liveElement: mine.element,
                });
        }
    }
    return out;
}

/**
 * The style table as text lines for the model and the CLI ("header height: reference 64px, ours 56px").
 * @param d the style diff
 * @param max the most rows
 */
export function styleLines(d: StyleDiff, max = 40): string[] {
    const rows = d.mismatches
        .slice(0, max)
        .map((m) => `${m.landmark} ${m.property}: reference ${m.reference}, ours ${m.live}`);
    if (d.mismatches.length > max) rows.push(`… ${d.mismatches.length - max} more`);
    for (const m of d.missing) rows.push(`${m}: in the reference, not found on our page`);
    return rows;
}
