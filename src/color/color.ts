// @ts-nocheck: a line-for-line copy of plain JavaScript; its callers (theme.ts) give it types.
/**
 * Theme color maths (MIT, part of forge-core): OKLCH canonical colors, WCAG contrast checks and fixes, theme CSS
 * import / export, and the contrast-safe theme generator behind "a theme from one brand color". Built on culori
 * (MIT) through culori/fn.
 *
 * Themes store colors as canonical OKLCH: `oklch(L C H)` or `oklch(L C H / A)`, L and C with 5 decimals, H with 3.
 * Any CSS color parses (hex, rgb, hsl, hwb, lab, lch, oklab, oklch, named, display-p3) plus Tailwind v3's bare
 * "h s% l%" triplets. Values that aren't a color (var(--x), color-mix(…), transparent, currentColor) pass through
 * unchanged. Contrast is WCAG 2.x; translucent colors are composited over their background first.
 *
 * The React Portal host ships the same code as its `utilities:color` module (Studio's theme editor and portals use
 * it in the browser); this copy is what forge-core's theme helpers, the Forge MCP and rpforge run in Node. The two
 * must produce the same tokens: test/color.ts compares them when the host's copy is present.
 */
// Loaded with await import(): a bundle reaches culori only when a theme is made (theme.ts loads this lazily).
const {
    useMode,
    modeRgb,
    modeHsl,
    modeHwb,
    modeLab,
    modeLch,
    modeOklab,
    modeOklch,
    modeP3,
    modeLrgb,
    parse,
    converter,
    formatHex,
    formatHex8,
    formatRgb,
    clampChroma,
    displayable,
    wcagContrast,
} = await import('culori/fn');

// lrgb: wcagContrast / wcagLuminance convert through linear RGB.
[modeRgb, modeLrgb, modeHsl, modeHwb, modeLab, modeLch, modeOklab, modeOklch, modeP3].forEach((m) => useMode(m));

const toOklchMode = converter('oklch');
const toRgbMode = converter('rgb');
const toP3Mode = converter('p3');

/** Output formats of formatColor. */
export const COLOR_FORMATS = ['oklch', 'hsl', 'hex', 'rgb'];

const V3_HSL = /^\s*(-?[\d.]+)(deg)?\s+([\d.]+)%\s+([\d.]+)%\s*(?:\/\s*([\d.]+%?))?\s*$/;

/** A culori color object for any CSS color text (or a bare v3 "h s% l%" triplet); null when it isn't one. */
export function parseColor(value) {
    if (value === null || value === undefined) return null;
    if (typeof value === 'object' && value.mode) return value;
    const text = String(value).trim();
    if (!text) return null;
    const v3 = V3_HSL.exec(text);
    const parsed = parse(v3 ? `hsl(${v3[1]} ${v3[3]}% ${v3[4]}%${v3[5] ? ' / ' + v3[5] : ''})` : text);
    return parsed || null;
}

/** True when the text is a color this module can read (var(), color-mix() and keywords like transparent aren't). */
export function isColor(value) {
    if (value && typeof value === 'object') return !!value.mode;
    const text = String(value || '').trim();
    if (
        !text ||
        /^(transparent|currentcolor|inherit|initial|unset)$/i.test(text) ||
        /\(\s*var\(|^var\(|color-mix/i.test(text)
    )
        return false;
    return !!parseColor(text);
}

const round = (n, d) => {
    if (n === undefined || n === null || Number.isNaN(n)) return 0;
    const v = Number(n.toFixed(d));
    return Object.is(v, -0) ? 0 : v;
};

function alphaPart(c) {
    return c.alpha === undefined || c.alpha >= 1 ? '' : ` / ${round(c.alpha, 4)}`;
}

/** The OKLCH channels { l, c, h, alpha } of a color, or null. Achromatic colors get h = 0. */
export function toOklch(value) {
    const p = parseColor(value);
    if (!p) return null;
    const o = toOklchMode(p);
    return { l: o.l || 0, c: o.c || 0, h: o.c ? o.h || 0 : 0, alpha: o.alpha === undefined ? 1 : o.alpha };
}

/**
 * Canonical stored form: oklch(L C H) with L, C to 5 decimals and H to 3 (/ A when translucent).
 * Anything that isn't a color (var(), color-mix(), keywords) is returned unchanged.
 */
export function canonicalColor(value) {
    if (!isColor(value)) return value === undefined || value === null ? '' : String(value).trim();
    const p = parseColor(value);
    const o = toOklchMode(p);
    const c = round(o.c, 5);
    return `oklch(${round(o.l, 5)} ${c} ${c === 0 ? 0 : round(o.h || 0, 3)}${alphaPart(o)})`;
}

/** In the sRGB gamut ('rgb', default) or Display P3 ('p3')? */
export function inGamut(value, gamut = 'rgb') {
    const p = parseColor(value);
    if (!p) return true;
    if (gamut === 'p3') {
        const q = toP3Mode(p);
        return [q.r, q.g, q.b].every((x) => x >= -1e-4 && x <= 1 + 1e-4);
    }
    return displayable(p);
}

/** sRGB version of a color: chroma reduced in OKLCH until it fits (hue and lightness kept). */
function toSrgb(p) {
    return displayable(p) ? toRgbMode(p) : toRgbMode(clampChroma(p, 'oklch'));
}

/**
 * Write a color in a format: 'oklch' (canonical), 'hsl', 'hex', 'rgb'. hex / rgb / hsl are sRGB formats, so
 * a wide-gamut color is chroma-clamped first. options.legacy: hsl as Tailwind v3's bare "h s% l%".
 */
export function formatColor(value, format = 'oklch', options) {
    if (!isColor(value)) return value === undefined || value === null ? '' : String(value).trim();
    const p = parseColor(value);
    if (format === 'oklch') return canonicalColor(p);
    const rgb = toSrgb(p);
    if (format === 'hex') return rgb.alpha !== undefined && rgb.alpha < 1 ? formatHex8(rgb) : formatHex(rgb);
    if (format === 'rgb') return formatRgb(rgb);
    if (format === 'hsl') {
        const h = converter('hsl')(rgb);
        const hue = h.s ? round(h.h || 0, 2) : 0;
        const hsl = `${hue} ${round((h.s || 0) * 100, 2)}% ${round((h.l || 0) * 100, 2)}%`;
        if (options && options.legacy) return hsl;
        return `hsl(${hsl}${alphaPart(rgb)})`;
    }
    return canonicalColor(p);
}

/** Composite a (possibly translucent) color over an opaque background; both culori objects. */
function composite(fg, bg) {
    const a = fg.alpha === undefined ? 1 : fg.alpha;
    const f = toRgbMode(fg);
    if (a >= 1) return { mode: 'rgb', r: f.r, g: f.g, b: f.b };
    const b = toRgbMode(bg);
    return {
        mode: 'rgb',
        r: f.r * a + b.r * (1 - a),
        g: f.g * a + b.g * (1 - a),
        b: f.b * a + b.b * (1 - a),
    };
}

/**
 * WCAG 2.x contrast ratio (1–21) of foreground on background. A translucent background is composited over
 * `base` (default white), then a translucent foreground over that. null when either isn't a color.
 */
export function contrast(foreground, background, base = '#ffffff') {
    const fg = parseColor(foreground);
    const bg0 = parseColor(background);
    if (!fg || !bg0) return null;
    const bg = composite(bg0, parseColor(base) || parseColor('#ffffff'));
    return wcagContrast(composite(fg, bg), bg);
}

/** WCAG thresholds: text needs 4.5 (AA) / 7 (AAA); UI parts and large text need 3. */
export const CONTRAST_TARGETS = { text: { AA: 4.5, AAA: 7 }, ui: { AA: 3, AAA: 4.5 } };

/** { ratio, level: 'AAA' | 'AA' | 'fail', pass, target } for a pair, kind 'text' (default) or 'ui'. */
export function contrastLevel(foreground, background, kind = 'text') {
    const ratio = typeof foreground === 'number' ? foreground : contrast(foreground, background);
    const t = CONTRAST_TARGETS[kind] || CONTRAST_TARGETS.text;
    if (ratio === null) return { ratio: null, level: 'unknown', pass: true, target: t.AA };
    const level = ratio >= t.AAA ? 'AAA' : ratio >= t.AA ? 'AA' : 'fail';
    return { ratio, level, pass: level !== 'fail', target: t.AA };
}

/**
 * The nearest foreground that reaches `target` on the background: OKLCH lightness moved (hue and chroma
 * kept, chroma clamped into sRGB), in the direction that can reach it. Returns the canonical color, or the
 * input when it already passes; the best reachable color when the target can't be met.
 */
export function fixContrast(foreground, background, target = 4.5) {
    const fg = toOklch(foreground);
    if (!fg || !parseColor(background)) return foreground;
    if ((contrast(foreground, background) || 0) >= target) return canonicalColor(foreground);
    const make = (l) => {
        const p = clampChroma(
            { mode: 'oklch', l, c: fg.c, h: fg.h, alpha: fg.alpha < 1 ? fg.alpha : undefined },
            'oklch'
        );
        return canonicalColor(p);
    };
    let best = null;
    [0, 1].forEach((end) => {
        // Binary search between the current lightness and black / white for the closest passing value.
        let lo = fg.l;
        let hi = end;
        if ((contrast(make(hi), background) || 0) < target) return;
        for (let i = 0; i < 24; i++) {
            const mid = (lo + hi) / 2;
            if ((contrast(make(mid), background) || 0) >= target) hi = mid;
            else lo = mid;
        }
        const candidate = make(hi);
        const dist = Math.abs(hi - fg.l);
        if (!best || dist < best.dist) best = { color: candidate, dist };
    });
    if (best) return best.color;
    // Unreachable: whichever end contrasts more.
    const black = make(0);
    const white = make(1);
    return (contrast(black, background) || 0) >= (contrast(white, background) || 0) ? black : white;
}

/** The candidate with the best contrast on the background (default: near-white and near-black). */
export function bestForeground(background, candidates = ['oklch(0.985 0 0)', 'oklch(0.145 0 0)']) {
    let best = candidates[0];
    let bestRatio = -1;
    candidates.forEach((c) => {
        const r = contrast(c, background) || 0;
        if (r > bestRatio) {
            bestRatio = r;
            best = c;
        }
    });
    return best;
}

/**
 * OKLCH adjustment of one color: { hue (degrees added), chroma (factor), lightness (factor) }.
 * Non-colors pass through; the result is canonical and clamped into sRGB.
 */
export function adjustColor(value, adjust) {
    const o = toOklch(value);
    if (!o || !isColor(value)) return value;
    const a = adjust || {};
    const l = Math.min(1, Math.max(0, o.l * (a.lightness === undefined ? 1 : a.lightness)));
    const c = Math.max(0, o.c * (a.chroma === undefined ? 1 : a.chroma));
    const h = (((o.h + (a.hue || 0)) % 360) + 360) % 360;
    const p = clampChroma({ mode: 'oklch', l, c, h, alpha: o.alpha < 1 ? o.alpha : undefined }, 'oklch');
    return canonicalColor(p);
}

/**
 * The theme pairs the contrast checker measures. kind 'text' = 4.5 (AA),
 * 'ui' = 3 (WCAG 1.4.11: input boundaries, focus rings, chart marks). Decorative borders (border on card)
 * aren't measured: 1.4.11 doesn't cover them, and every shadcn base palette sits near 1.3:1 there. `bg` may be a token name or a function of the token set (status tints).
 */
export const CONTRAST_PAIRS = [
    { group: 'Text', fg: 'foreground', bg: 'background', kind: 'text' },
    { group: 'Text', fg: 'card-foreground', bg: 'card', kind: 'text' },
    { group: 'Text', fg: 'popover-foreground', bg: 'popover', kind: 'text' },
    { group: 'Text', fg: 'muted-foreground', bg: 'muted', kind: 'text' },
    { group: 'Text', fg: 'muted-foreground', bg: 'background', kind: 'text' },
    { group: 'Text', fg: 'primary-foreground', bg: 'primary', kind: 'text' },
    { group: 'Text', fg: 'secondary-foreground', bg: 'secondary', kind: 'text' },
    { group: 'Text', fg: 'accent-foreground', bg: 'accent', kind: 'text' },
    { group: 'Text', fg: 'destructive-foreground', bg: 'destructive', kind: 'text' },
    { group: 'Text', fg: 'sidebar-foreground', bg: 'sidebar', kind: 'text' },
    { group: 'Text', fg: 'sidebar-primary-foreground', bg: 'sidebar-primary', kind: 'text' },
    { group: 'Text', fg: 'sidebar-accent-foreground', bg: 'sidebar-accent', kind: 'text' },
    { group: 'UI', fg: 'ring', bg: 'background', kind: 'ui' },
    { group: 'UI', fg: 'input', bg: 'background', kind: 'ui' },
    { group: 'UI', fg: 'primary', bg: 'background', kind: 'ui' },
    { group: 'UI', fg: 'chart-1', bg: 'card', kind: 'ui' },
    { group: 'UI', fg: 'chart-2', bg: 'card', kind: 'ui' },
    { group: 'UI', fg: 'chart-3', bg: 'card', kind: 'ui' },
    { group: 'UI', fg: 'chart-4', bg: 'card', kind: 'ui' },
    { group: 'UI', fg: 'chart-5', bg: 'card', kind: 'ui' },
];

/**
 * Check a resolved token set (every color a value, e.g. framework defaults + the theme's own):
 * [{ group, fg, bg, kind, fgValue, bgValue, ratio, level, pass, target }]. Pairs with a missing or non-color value are skipped.
 * A translucent background token (sidebar-accent at 6%) is composited over `background` first.
 */
export function checkContrast(tokens) {
    const t = tokens || {};
    const out = [];
    CONTRAST_PAIRS.forEach((pair) => {
        const fg = t[pair.fg];
        const bg = t[pair.bg];
        if (!isColor(fg) || !isColor(bg)) return;
        const base = isColor(t.background) ? t.background : '#ffffff';
        const ratio = contrast(fg, bg, base);
        out.push({ ...pair, fgValue: fg, bgValue: bg, ...contrastLevel(ratio, null, pair.kind) });
    });
    return out;
}

/* ---------------- Theme CSS: import and export ---------------- */

/** Tokens shared by light and dark (stored in the light set only). */
export const SHARED_TOKENS = [
    'font-sans',
    'font-serif',
    'font-mono',
    'radius',
    'letter-spacing',
    'spacing',
    'shadow-opacity',
    'shadow-blur',
    'shadow-spread',
    'shadow-offset-x',
    'shadow-offset-y',
];

/** The shadcn color tokens, in export order. */
export const COLOR_TOKENS = [
    'background',
    'foreground',
    'card',
    'card-foreground',
    'popover',
    'popover-foreground',
    'primary',
    'primary-foreground',
    'secondary',
    'secondary-foreground',
    'muted',
    'muted-foreground',
    'accent',
    'accent-foreground',
    'destructive',
    'destructive-foreground',
    'border',
    'input',
    'ring',
    'chart-1',
    'chart-2',
    'chart-3',
    'chart-4',
    'chart-5',
    'sidebar',
    'sidebar-foreground',
    'sidebar-primary',
    'sidebar-primary-foreground',
    'sidebar-accent',
    'sidebar-accent-foreground',
    'sidebar-border',
    'sidebar-ring',
    'success',
    'success-foreground',
    'warning',
    'warning-foreground',
    'info',
    'info-foreground',
];

// Variables an export derives from the tokens: never imported as tokens (they're recomputed).
const DERIVED =
    /^(color-.*|radius-(sm|md|lg|xl|2xl)|shadow(-2xs|-xs|-sm|-md|-lg|-xl|-2xl)?|tracking-(tighter|tight|wide|wider|widest)|default-font-family)$/;
// Other names for the same token (shadcn theme editor exports, Tailwind).
const RENAME = { 'shadow-x': 'shadow-offset-x', 'shadow-y': 'shadow-offset-y', 'tracking-normal': 'letter-spacing' };

/** Top-level-or-nested CSS rules: [{ selector, body }] (bodies without nested blocks), comments stripped. */
function cssRules(text) {
    const src = String(text || '').replace(/\/\*[\s\S]*?\*\//g, '');
    const out = [];
    const walk = (s, prefix) => {
        let i = 0;
        while (i < s.length) {
            const open = s.indexOf('{', i);
            if (open < 0) break;
            const selector = s.slice(i, open).split(/[;}]/).pop().trim();
            let depth = 1;
            let j = open + 1;
            while (j < s.length && depth) {
                if (s[j] === '{') depth++;
                else if (s[j] === '}') depth--;
                j++;
            }
            const body = s.slice(open + 1, j - 1);
            if (body.indexOf('{') >= 0) walk(body, selector);
            else out.push({ selector, parent: prefix || '', body });
            i = j;
        }
    };
    walk(src, '');
    return out;
}

function declarations(body) {
    const out = [];
    const re = /(--[\w-]+)\s*:\s*([^;]+);?/g;
    let m;
    while ((m = re.exec(body))) out.push([m[1].slice(2), m[2].trim()]);
    return out;
}

const DARK_SELECTOR = /(^|[\s,(])(\.dark|\[data-theme=["']?dark["']?\]|:host\(\.dark\)|\.theme-dark)\b/;
const LIGHT_SELECTOR = /(:root|:host|\.light|\[data-theme=["']?light["']?\]|html|body)/;

function importValue(name, value) {
    const v = String(value)
        .replace(/\s*!important\s*$/, '')
        .trim();
    if (SHARED_TOKENS.indexOf(name) >= 0 && name !== 'shadow-color') return v;
    return isColor(v) || V3_HSL.test(v) ? canonicalColor(V3_HSL.test(v) ? parseColor(v) : v) : v;
}

/**
 * Read theme tokens from pasted CSS or JSON:
 *   - shadcn theme CSS: `:root { … }` and `.dark { … }`, also inside `@layer base`, or `:host` /
 *     `:host(.dark)` blocks; the `--shadow-x / --shadow-y` and `--tracking-normal` names theme editors export; Tailwind v3
 *     bare `h s% l%` values;
 *   - JSON: a shadcn registry item (`cssVars.light / dark / theme`), `{ light, dark }` tokens, or a flat map.
 * Derived variables (--color-*, --radius-sm…, --shadow-sm…, --tracking-tight…) and @theme blocks are skipped.
 * Colors become canonical OKLCH; shared tokens go to the light set.
 * → { light, dark, count, custom: [names outside the known set], skipped: [derived names] }
 */
export function parseThemeCss(text, knownTokens) {
    const known = knownTokens || COLOR_TOKENS.concat(SHARED_TOKENS, ['shadow-color']);
    const light = {};
    const dark = {};
    const skipped = [];
    const put = (set, rawName, value) => {
        let name = String(rawName).replace(/^--/, '');
        name = RENAME[name] || name;
        if (DERIVED.test(name)) {
            if (skipped.indexOf(name) < 0) skipped.push(name);
            return;
        }
        const shared = SHARED_TOKENS.indexOf(name) >= 0;
        // A dark copy of a shared token (some exports repeat radius in .dark) never wins over the light one.
        if (shared && set === dark) return;
        (shared ? light : set)[name] = importValue(name, value);
    };
    const trimmed = String(text || '').trim();
    if (/^[{[]/.test(trimmed)) {
        let json;
        try {
            json = JSON.parse(trimmed);
        } catch (e) {
            throw new Error('That looks like JSON but doesn’t parse: ' + e.message);
        }
        const vars = json && json.cssVars ? json.cssVars : json;
        const hasModes = vars && (vars.light || vars.dark || vars.theme);
        if (hasModes) {
            Object.keys(vars.theme || {}).forEach((k) => put(light, k, vars.theme[k]));
            Object.keys(vars.light || {}).forEach((k) => put(light, k, vars.light[k]));
            Object.keys(vars.dark || {}).forEach((k) => put(dark, k, vars.dark[k]));
        } else Object.keys(vars || {}).forEach((k) => put(light, k, vars[k]));
    } else {
        cssRules(trimmed).forEach((rule) => {
            if (/^@theme/.test(rule.selector) || /^@theme/.test(rule.parent)) return;
            const isDark = DARK_SELECTOR.test(' ' + rule.selector);
            if (!isDark && !LIGHT_SELECTOR.test(rule.selector)) return;
            declarations(rule.body).forEach(([name, value]) => put(isDark ? dark : light, name, value));
        });
    }
    // A dark copy of a shared token never wins.
    SHARED_TOKENS.forEach((k) => delete dark[k]);
    const names = Object.keys(light).concat(Object.keys(dark));
    const custom = names.filter((n, i) => names.indexOf(n) === i && known.indexOf(n) < 0);
    return { light, dark, count: Object.keys(light).length + Object.keys(dark).length, custom, skipped };
}

function exportValue(name, value, format, legacyHsl) {
    if (!isColor(value)) return value;
    if (legacyHsl) return formatColor(value, 'hsl', { legacy: true });
    return formatColor(value, format || 'oklch');
}

/**
 * Theme CSS for any shadcn app. resolved: { light, dark } (every token concrete: runtime
 * resolveThemeTokens). options.tailwind: 4 (default; :root / .dark / @theme inline) or 3 (@layer base with
 * bare HSL); options.format (v4): 'oklch' (default), 'hsl', 'hex', 'rgb'. Custom variables are included.
 */
export function themeToCss(resolved, options) {
    const o = options || {};
    const v3 = o.tailwind === 3;
    const light = (resolved && resolved.light) || {};
    const dark = (resolved && resolved.dark) || {};
    const order = (set) => {
        const keys = Object.keys(set).filter((k) => k !== 'rp-canvas');
        const ranked = COLOR_TOKENS.concat(SHARED_TOKENS, ['shadow-color']);
        return keys.sort((a, b) => {
            const ia = ranked.indexOf(a);
            const ib = ranked.indexOf(b);
            return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib) || a.localeCompare(b);
        });
    };
    const block = (selector, set, only, indent) => {
        const pad = indent === undefined ? '  ' : indent;
        const lines = order(set)
            .filter((k) => !only || only(k))
            .map((k) => `${pad}  --${k}: ${exportValue(k, set[k], o.format, v3)};`);
        if (light['letter-spacing'] && selector === ':root')
            lines.push(`${pad}  --tracking-normal: ${light['letter-spacing']};`);
        return `${pad}${selector} {\n${lines.join('\n')}\n${pad}}`;
    };
    const darkOnly = (k) => SHARED_TOKENS.indexOf(k) < 0 && (dark[k] !== light[k] || COLOR_TOKENS.indexOf(k) >= 0);
    if (v3) {
        return `@layer base {\n${block(':root', light, null, '  ')}\n\n${block('.dark', dark, darkOnly, '  ')}\n}\n`;
    }
    const theme = ['@theme inline {']
        .concat(COLOR_TOKENS.filter((k) => light[k] !== undefined).map((k) => `  --color-${k}: var(--${k});`))
        .concat(['font-sans', 'font-serif', 'font-mono'].filter((k) => light[k]).map((k) => `  --${k}: var(--${k});`))
        .concat([
            '  --radius-sm: calc(var(--radius) - 4px);',
            '  --radius-md: calc(var(--radius) - 2px);',
            '  --radius-lg: var(--radius);',
            '  --radius-xl: calc(var(--radius) + 4px);',
        ])
        .concat(
            light['letter-spacing']
                ? [
                      '  --tracking-tighter: calc(var(--tracking-normal) - 0.05em);',
                      '  --tracking-tight: calc(var(--tracking-normal) - 0.025em);',
                      '  --tracking-wide: calc(var(--tracking-normal) + 0.025em);',
                      '  --tracking-wider: calc(var(--tracking-normal) + 0.05em);',
                      '  --tracking-widest: calc(var(--tracking-normal) + 0.1em);',
                  ]
                : []
        )
        .concat(['}']);
    return `${block(':root', light, null, '')}\n\n${block('.dark', dark, darkOnly, '')}\n\n${theme.join('\n')}\n`;
}

/* ---------------- Generators ---------------- */

const okl = (l, c, h, a) =>
    canonicalColor(`oklch(${Math.max(0, Math.min(1, l))} ${Math.max(0, c)} ${h}${a ? ' / ' + a : ''})`);

/**
 * generateTheme(spec): a full light + dark token set from a few inputs: hue (h), primary chroma (c), primary lightness in light / dark
 * (pl, pd), surface tint chroma (tint), chart hue steps, radius, fonts. Foregrounds are then fixed to the
 * target contrast.
 */
export function generateTheme(o) {
    const h = o.h;
    const tint = o.tint === undefined ? 0.008 : o.tint;
    const th = o.tintHue === undefined ? h : o.tintHue;
    const steps = o.chartSteps || [0, 45, 95, 160, 220];
    const light = {
        background: okl(o.bgL || 0.99, tint * 0.5, th),
        foreground: okl(0.2, tint * 2.2, th),
        card: okl(1, 0, 0),
        'card-foreground': okl(0.2, tint * 2.2, th),
        popover: okl(1, 0, 0),
        'popover-foreground': okl(0.2, tint * 2.2, th),
        primary: okl(o.pl, o.c, h),
        'primary-foreground': okl(0.985, 0, 0),
        secondary: okl(0.955, tint * 1.5, th),
        'secondary-foreground': okl(0.25, tint * 2.5, th),
        muted: okl(0.96, tint * 1.2, th),
        'muted-foreground': okl(0.5, tint * 3, th),
        accent: okl(0.945, o.c * 0.22, h),
        'accent-foreground': okl(0.28, o.c * 0.6, h),
        destructive: okl(0.577, 0.215, 27.3),
        'destructive-foreground': okl(0.985, 0, 0),
        border: okl(o.borderL || 0.9, tint * 1.5, th),
        input: okl(o.inputL || 0.87, tint * 1.5, th),
        ring: okl(o.pl, o.c, h),
        sidebar: okl(o.sidebarL || 0.975, tint, th),
        'sidebar-foreground': okl(0.25, tint * 2.5, th),
        'sidebar-primary': okl(o.pl, o.c, h),
        'sidebar-primary-foreground': okl(0.985, 0, 0),
        'sidebar-accent': okl(0.93, o.c * 0.2, h),
        'sidebar-accent-foreground': okl(0.22, o.c * 0.5, h),
        'sidebar-border': okl(0.9, tint * 1.5, th),
        'sidebar-ring': okl(o.pl, o.c, h),
        radius: o.radius,
        'font-sans': o.sans,
    };
    if (o.serif) light['font-serif'] = o.serif;
    if (o.mono) light['font-mono'] = o.mono;
    steps.forEach((s, i) => {
        light[`chart-${i + 1}`] = okl(o.chartL || 0.62, (o.chartC || o.c) * (i % 2 ? 0.85 : 1), (h + s) % 360);
    });
    const dark = {
        background: okl(o.bgD || 0.16, tint * 1.5, th),
        foreground: okl(0.96, tint, th),
        card: okl((o.bgD || 0.16) + 0.04, tint * 1.8, th),
        'card-foreground': okl(0.96, tint, th),
        popover: okl((o.bgD || 0.16) + 0.05, tint * 1.8, th),
        'popover-foreground': okl(0.96, tint, th),
        primary: okl(o.pd, o.c * 0.9, h),
        'primary-foreground': okl(0.17, tint * 2, th),
        secondary: okl(0.27, tint * 2, th),
        'secondary-foreground': okl(0.96, tint, th),
        muted: okl(0.26, tint * 2, th),
        'muted-foreground': okl(0.72, tint * 3, th),
        accent: okl(0.3, o.c * 0.3, h),
        'accent-foreground': okl(0.96, tint, th),
        destructive: okl(0.68, 0.19, 24),
        'destructive-foreground': okl(0.17, 0, 0),
        border: o.highContrast ? okl(0.5, tint, th) : 'oklch(1 0 0 / 0.12)',
        input: o.highContrast ? okl(0.6, tint, th) : okl(0.45, tint * 1.5, th),
        ring: okl(o.pd, o.c * 0.9, h),
        sidebar: okl((o.bgD || 0.16) - 0.02, tint * 1.5, th),
        'sidebar-foreground': okl(0.94, tint, th),
        'sidebar-primary': okl(o.pd, o.c * 0.9, h),
        'sidebar-primary-foreground': okl(0.17, tint * 2, th),
        'sidebar-accent': 'oklch(1 0 0 / 0.07)',
        'sidebar-accent-foreground': okl(0.96, tint, th),
        'sidebar-border': 'oklch(1 0 0 / 0.1)',
        'sidebar-ring': okl(o.pd, o.c * 0.9, h),
    };
    steps.forEach((s, i) => {
        dark[`chart-${i + 1}`] = okl(o.chartLD || 0.72, (o.chartC || o.c) * (i % 2 ? 0.8 : 0.9), (h + s) % 360);
    });
    // Contrast: foregrounds to the target on their backgrounds; UI parts to 3:1 for High Contrast.
    const target = o.highContrast ? 7 : 4.5;
    const pairs = [
        ['foreground', 'background'],
        ['card-foreground', 'card'],
        ['popover-foreground', 'popover'],
        ['muted-foreground', 'muted'],
        ['muted-foreground', 'background'],
        ['primary-foreground', 'primary'],
        ['secondary-foreground', 'secondary'],
        ['accent-foreground', 'accent'],
        ['destructive-foreground', 'destructive'],
        ['sidebar-foreground', 'sidebar'],
        ['sidebar-primary-foreground', 'sidebar-primary'],
    ];
    [light, dark].forEach((set) => {
        pairs.forEach(([fg, bg]) => {
            if ((contrast(set[fg], set[bg]) || 0) < target) {
                // Try the primary itself first (a stronger primary keeps a white label); else move the label.
                set[fg] = fixContrast(set[fg], set[bg], target);
            }
        });
        // UI parts (WCAG 1.4.11): input boundaries and focus rings reach 3:1 on the page; High Contrast also
        // makes decorative borders 3:1.
        (o.highContrast ? ['input', 'ring', 'border'] : ['input', 'ring']).forEach((k) => {
            if ((contrast(set[k], set.background) || 0) < 3) set[k] = fixContrast(set[k], set.background, 3);
        });
    });
    return { light, dark };
}

/**
 * A full theme (light + dark token sets) from one brand color, contrast-safe:
 *   themeFromColor('#2563eb', { tint: 'neutral' | 'tinted', contrast: 'AA' | 'AAA', radius: '0.5rem',
 *                               sans, serif, mono })
 * The brand color is the light primary (its lightness moved into a usable range when needed); dark mode
 * gets a lighter variant. Surfaces are near-neutral ('neutral') or carry a little of the brand hue
 * ('tinted'). Every foreground meets the target on its background (AA 4.5:1; AAA 7:1 plus 3:1 borders).
 */
export function themeFromColor(seed, options) {
    const o = options || {};
    const c0 = toOklch(seed);
    if (!c0) throw new Error(`"${seed}" isn't a color`);
    const chroma = Math.max(0.02, Math.min(0.3, c0.c));
    const pl = Math.max(0.32, Math.min(0.62, c0.l));
    const pd = Math.max(0.68, Math.min(0.85, c0.l + 0.2));
    return generateTheme({
        h: round(c0.h || 0, 3),
        c: chroma,
        pl,
        pd,
        tint: o.tint === 'tinted' ? Math.min(0.018, 0.004 + chroma * 0.06) : 0.002,
        radius: o.radius || '0.5rem',
        sans: o.sans || 'ui-sans-serif, system-ui, sans-serif',
        serif: o.serif,
        mono: o.mono,
        highContrast: o.contrast === 'AAA',
        borderL: o.contrast === 'AAA' ? 0.55 : undefined,
        inputL: o.contrast === 'AAA' ? 0.5 : undefined,
    });
}

/** OKLCH adjustment of every color token in { light, dark } (adjustColor per value; others untouched). */
export function adjustTheme(tokens, adjust) {
    const out = {};
    ['light', 'dark'].forEach((mode) => {
        const set = (tokens && tokens[mode]) || {};
        out[mode] = {};
        Object.keys(set).forEach((k) => {
            const v = set[k];
            out[mode][k] = SHARED_TOKENS.indexOf(k) >= 0 ? v : isColor(v) ? adjustColor(v, adjust) : v;
        });
    });
    return out;
}
