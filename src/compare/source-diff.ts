import type { SourceFacts, RuleFact } from './source.ts';
import type { StylesSnapshot } from './styles.ts';
import {
    colorDistance,
    colorHex,
    COLOR_TOLERANCE,
    firstColor,
    firstFamily,
    lengths,
    sameValue,
    showValue,
} from './values.ts';

/**
 * The source layer of ref_compare: a reference's source facts (source.ts) against our live page (computed styles and
 * structure read in the dev page) and the workspace's routes. Each mismatch names the reference's file and line, so
 * the agent fixes a known value instead of guessing from a screenshot.
 */

/** What the dev page reports for the source layer (live.ts LIVE_SCRIPT). */
export interface LiveStructure {
    /** Landmark tags and roles present: header, nav, main, aside, footer. */
    landmarks: string[];
    headings: { level: number; text: string }[];
    /** Link and button texts inside navigation areas (nav, header, aside, role=navigation). */
    nav: string[];
    /** Button and link texts anywhere. */
    buttons: string[];
    /** Distinct colors in use (text, background, border), hex. */
    colors: string[];
    /** Custom properties on the root and the portal's host. */
    vars: Record<string, string>;
}

/** One mismatch between the reference's source and our page. */
export interface SourceMismatch {
    area: 'style' | 'font' | 'color' | 'token' | 'landmark' | 'heading' | 'nav' | 'route' | 'copy';
    /** What is compared ("header height", "nav item", "--radius"). */
    what: string;
    reference: string;
    live: string;
    /** Where the reference's value is: "src/layout/header.css:12". */
    at: string;
    /** The sentence the agent and the UI show. */
    message: string;
}

/** What the source layer found. */
export interface SourceDiff {
    mismatches: SourceMismatch[];
    checks: number;
    matching: number;
    /** Facts read (for the summary line). */
    facts: { tokens: number; rules: number; nav: number; headings: number; routes: number; files: number };
}

/** Properties a landmark rule is compared on, with how the live value is found. */
const COMPARABLE = new Set([
    'font-family',
    'font-size',
    'font-weight',
    'line-height',
    'letter-spacing',
    'color',
    'background',
    'background-color',
    'border-radius',
    'padding',
    'padding-top',
    'padding-right',
    'padding-bottom',
    'padding-left',
    'gap',
    'height',
    'min-height',
]);

/** Text compared loosely: lowercase, single spaces, no punctuation at the ends. */
const norm = (s: string) =>
    String(s || '')
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .replace(/^[^\w]+|[^\w]+$/g, '')
        .trim();

/**
 * Whether a media condition applies at a width and color mode (min-width / max-width in px or em, prefers-color-scheme;
 * other features count as applying).
 */
export function mediaApplies(media: string, width: number, mode: 'light' | 'dark' = 'light'): boolean {
    if (!media) return true;
    if (/print/i.test(media) && !/screen/i.test(media)) return false;
    // A color-scheme block applies in its own mode only.
    if (/prefers-color-scheme\s*:\s*dark/i.test(media) && mode !== 'dark') return false;
    if (/prefers-color-scheme\s*:\s*light/i.test(media) && mode !== 'light') return false;
    for (const m of media.matchAll(/(min|max)-width\s*:\s*([\d.]+)(px|em|rem)?/g)) {
        const px = Number(m[2]) * (m[3] === 'em' || m[3] === 'rem' ? 16 : 1);
        if (m[1] === 'min' && width < px) return false;
        if (m[1] === 'max' && width > px) return false;
    }
    return true;
}

/** The live value of a property for the first hit of a landmark ('' when the page doesn't have the landmark). */
function liveValue(live: StylesSnapshot, landmark: string, prop: string): string | null {
    const hit = live.landmarks?.[landmark]?.[0];
    if (!hit) return null;
    const s = hit.styles || {};
    const pad = lengths(s.padding || '0px') || [0];
    const sides =
        pad.length === 1
            ? [pad[0], pad[0], pad[0], pad[0]]
            : pad.length === 2
              ? [pad[0], pad[1], pad[0], pad[1]]
              : pad.length === 3
                ? [pad[0], pad[1], pad[2], pad[1]]
                : pad;
    switch (prop) {
        case 'background':
            return s['background-color'] || 'transparent';
        case 'padding-top':
            return `${sides[0]}px`;
        case 'padding-right':
            return `${sides[1]}px`;
        case 'padding-bottom':
            return `${sides[2]}px`;
        case 'padding-left':
            return `${sides[3]}px`;
        case 'height':
        case 'min-height':
            return s.height || `${hit.rect.height}px`;
        case 'padding':
        case 'gap':
        case 'border-radius':
        case 'letter-spacing':
            return s[prop] || '0px';
        default:
            return s[prop] || '';
    }
}

/**
 * The rule that decides each (landmark, property) at a width: the last applicable declaration in source order (files
 * sorted, declarations in order), as the cascade would pick between equally specific rules.
 */
function decidingRules(rules: RuleFact[], width: number, mode: 'light' | 'dark'): RuleFact[] {
    const by = new Map<string, RuleFact>();
    for (const r of rules) {
        if (!COMPARABLE.has(r.property) || !mediaApplies(r.media, width, mode)) continue;
        by.set(`${r.landmark}|${r.property}`, r);
    }
    return [...by.values()];
}

/**
 * Compares a reference's source facts with our page.
 * @param facts the reference's facts
 * @param live the dev page's computed styles (the same landmark script as styles.json) and structure
 * @param o the width compared at, and the workspace's page routes (portal.mjs) for the route check
 */
export function sourceDiff(
    facts: SourceFacts,
    live: { styles: StylesSnapshot; structure: LiveStructure },
    o: { width: number; mode?: 'light' | 'dark'; routes?: string[] }
): SourceDiff {
    const mode = o.mode || 'light';
    const out: SourceDiff = {
        mismatches: [],
        checks: 0,
        matching: 0,
        facts: {
            tokens: facts.tokens.length,
            rules: facts.rules.length,
            nav: facts.nav.length,
            headings: facts.headings.length,
            routes: facts.routes.length,
            files: facts.files.length,
        },
    };
    const check = (ok: boolean, m: Omit<SourceMismatch, 'message'> & { message?: string }) => {
        out.checks++;
        if (ok) out.matching++;
        else
            out.mismatches.push({
                ...m,
                message: m.message || `${m.what}: reference ${m.reference} (${m.at}), ours ${m.live}`,
            });
    };

    // Landmark rules: exact values from the reference's CSS and Tailwind classes.
    const checked = new Set<string>();
    for (const r of decidingRules(facts.rules, o.width, mode)) {
        checked.add(`${r.landmark}|${r.property}`);
        if (/var\(|\$[\w-]|calc\(/.test(r.resolved)) continue;
        const mine = liveValue(live.styles, r.landmark, r.property);
        if (mine === null) continue;
        const at = `${r.file}:${r.line}`;
        if (r.property === 'min-height') {
            const want = lengths(r.resolved)?.[0];
            const got = lengths(mine)?.[0];
            if (want === undefined || got === undefined) continue;
            check(got + 1 >= want, {
                area: 'style',
                what: `${r.landmark} min-height`,
                reference: r.resolved,
                live: `${got}px`,
                at,
            });
            continue;
        }
        const prop = r.property === 'background' ? 'background-color' : r.property;
        const value = r.property === 'background' ? firstColor(r.resolved) : r.resolved;
        if (!value) continue;
        const same = sameValue(prop, value, mine);
        if (same === null) continue;
        check(same, {
            area: 'style',
            what: `${r.landmark} ${r.property}`,
            reference: showValue(prop, value),
            live: showValue(prop, mine),
            at,
        });
    }

    // Fonts: the reference's main family against our body text.
    const bodyFont = live.styles.landmarks?.body?.[0]?.styles?.['font-family'] || '';
    const mainFont =
        facts.rules.find((r) => r.landmark === 'body' && r.property === 'font-family') ||
        facts.fonts.find((f) => /sans|base|body|primary/i.test(f.name)) ||
        facts.fonts.find((f) => f.name === '@font-face');
    // (Skipped when a body font-family rule was already compared above: one finding, not two.)
    if (mainFont && bodyFont && !checked.has('body|font-family')) {
        const value = 'resolved' in mainFont ? (mainFont as RuleFact).resolved : (mainFont as any).value;
        const fam = firstFamily(value);
        if (fam && !/^(var|inherit|system-ui|sans-serif|serif|monospace)/.test(fam))
            check(fam === firstFamily(bodyFont), {
                area: 'font',
                what: 'body font family',
                reference: fam,
                live: firstFamily(bodyFont),
                at: `${mainFont.file}:${mainFont.line}`,
            });
    }

    // Tokens with the same name on both sides (e.g. --radius, --primary).
    for (const t of facts.tokens) {
        if (!t.name.startsWith('--')) continue;
        const mine = live.structure.vars?.[t.name];
        if (mine === undefined) continue;
        const value = t.resolved || t.value;
        const prop = firstColor(value) ? 'color' : lengths(value) ? 'border-radius' : 'text';
        const same = sameValue(prop, value, mine);
        if (same === null) continue;
        check(same, {
            area: 'token',
            what: t.name,
            reference: showValue(prop, value),
            live: showValue(prop, mine),
            at: `${t.file}:${t.line}`,
        });
    }

    // The palette: each of the reference's first colors (tokens, and rules that apply at this width and mode) should be
    // used somewhere on our page. Colors of a dark-mode block aren't expected on a light page.
    const liveColors = (live.structure.colors || []).map(colorHex).filter((c) => c && c !== 'transparent');
    const palette: { name: string; value: string; file: string; line: number }[] = [];
    const seen = new Set<string>();
    const addColor = (name: string, value: string, file: string, line: number) => {
        const c = firstColor(value);
        const hex = c ? colorHex(c) : '';
        if (!hex || hex === 'transparent' || seen.has(hex)) return;
        seen.add(hex);
        palette.push({ name, value: hex, file, line });
    };
    for (const t of facts.tokens) addColor(t.name, t.resolved || t.value, t.file, t.line);
    // A rule compared above already has its finding (header background: reference …, ours …): not repeated here.
    for (const r of facts.rules)
        if (mediaApplies(r.media, o.width, mode) && !checked.has(`${r.landmark}|${r.property}`))
            addColor(`${r.landmark} ${r.property}`, r.resolved, r.file, r.line);
    for (const c of palette.slice(0, 24))
        check(
            liveColors.some((l) => colorDistance(l, c.value) <= COLOR_TOLERANCE),
            {
                area: 'color',
                what: `color ${c.name}`,
                reference: c.value,
                live: 'not used',
                at: `${c.file}:${c.line}`,
                message: `reference color ${c.value} (${c.name}, ${c.file}:${c.line}) is not used on our page`,
            }
        );

    // Structure: landmarks, headings, nav items, button copy.
    const liveLandmarks = new Set(live.structure.landmarks || []);
    const refLandmarks = new Map<string, { file: string; line: number }>();
    for (const l of facts.landmarks) if (!refLandmarks.has(l.text)) refLandmarks.set(l.text, l);
    for (const [tag, l] of refLandmarks)
        check(liveLandmarks.has(tag), {
            area: 'landmark',
            what: `<${tag}>`,
            reference: 'present',
            live: 'missing',
            at: `${l.file}:${l.line}`,
            message: `the reference has a <${tag}> (${l.file}:${l.line}); our page has none`,
        });
    const liveHeadings = (live.structure.headings || []).map((h) => norm(h.text));
    const seenHeadings = new Set<string>();
    for (const h of facts.headings.filter((x) => x.detail === '1' || x.detail === '2').slice(0, 12)) {
        const t = norm(h.text);
        if (!t || seenHeadings.has(t)) continue;
        seenHeadings.add(t);
        check(
            liveHeadings.some((x) => x.includes(t) || t.includes(x)),
            {
                area: 'heading',
                what: `h${h.detail} heading`,
                reference: h.text,
                live: 'missing',
                at: `${h.file}:${h.line}`,
                message: `reference h${h.detail} "${h.text}" (${h.file}:${h.line}) is not on our page`,
            }
        );
    }
    const liveNav = new Set((live.structure.nav || []).map(norm));
    const liveAll = [...liveNav, ...(live.structure.buttons || []).map(norm)];
    const seenNav = new Set<string>();
    for (const n of facts.nav.slice(0, 40)) {
        const t = norm(n.text);
        if (!t || seenNav.has(t)) continue;
        seenNav.add(t);
        check(
            liveAll.some((x) => x === t || x.includes(t)),
            {
                area: 'nav',
                what: 'nav item',
                reference: n.text,
                live: 'missing',
                at: `${n.file}:${n.line}`,
                message: `reference nav item "${n.text}"${n.detail ? ` → ${n.detail}` : ''} (${n.file}:${n.line}) is not on our page`,
            }
        );
    }
    const seenCopy = new Set<string>();
    for (const c of facts.copy.slice(0, 30)) {
        const t = norm(c.text);
        if (!t || seenCopy.has(t)) continue;
        seenCopy.add(t);
        check(
            liveAll.some((x) => x === t || x.includes(t)),
            {
                area: 'copy',
                what: 'button',
                reference: c.text,
                live: 'missing',
                at: `${c.file}:${c.line}`,
                message: `reference button "${c.text}" (${c.file}:${c.line}) is not on our page`,
            }
        );
    }

    // Routes: each reference route should have a page in the workspace (names may differ: the agent judges).
    if (o.routes) {
        const mine = o.routes.map((r) => norm(r.replace(/^\//, '').replace(/\//g, ' ')));
        const seenRoutes = new Set<string>();
        for (const r of facts.routes.slice(0, 30)) {
            const clean = r.text.replace(/^\/+|\/+$/g, '').replace(/\/?(:\w+|\[[^\]]+\]|\*)/g, '');
            const t = norm(clean.replace(/\//g, ' '));
            if (seenRoutes.has(t)) continue;
            seenRoutes.add(t);
            // The reference's home ('/') matches the portal's home page.
            const ok = !t ? true : mine.some((m) => m === t || m.includes(t) || t.includes(m));
            check(ok, {
                area: 'route',
                what: 'route',
                reference: r.text,
                live: 'no page',
                at: `${r.file}:${r.line}`,
                message: `reference route ${r.text} (${r.file}:${r.line}) has no matching page in portal.mjs`,
            });
        }
    }
    return out;
}

/**
 * The source mismatches as text lines for the model and the CLI.
 * @param d the source diff
 * @param max the most lines
 */
export function sourceLines(d: SourceDiff, max = 40): string[] {
    const rows = d.mismatches.slice(0, max).map((m) => m.message);
    if (d.mismatches.length > max) rows.push(`… ${d.mismatches.length - max} more`);
    return rows;
}
