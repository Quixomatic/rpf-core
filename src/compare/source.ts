import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { extname, join, relative, sep } from 'node:path';
import { FORGE_DIR } from '#src/workspace/layout.ts';
import { RefError, getRef, refsDir, type RefEntry } from '#src/refs/refs.ts';
import { colorHex, firstColor, lengths } from './values.ts';

/**
 * Source facts (.plans/forge-portal-builder.md §9.3, James 2026-11-28: "if it has source code in the references it
 * doesn't have to guess"): exact values read from a reference's own code, each with the file and line it came from,
 * so ref_compare can say "reference header height 64px (src/layout/header.css:12), ours 56px" instead of inferring it
 * from a screenshot.
 *
 * Sources: a `source` reference (a linked folder or copied files), and a URL / instance capture's `dom.html` (its
 * `<style>` sheets and markup). Shapes read: CSS / SCSS / Less (custom properties, `$variables`, rules of landmark
 * selectors, `@media` breakpoints, `@font-face`), Tailwind configs (theme colors, fonts, radius, screens) and Tailwind
 * classes on landmark elements (`<header className="h-16 px-6">`), theme / token JSON, and JSX / TSX / Vue / Svelte /
 * HTML markup (landmarks, headings, nav items, routes, button copy).
 *
 * Licensing (§7.3): the facts are values and structure (a color, a height, a label, a route), never code. study-only
 * source is read for them and nothing of it goes into components.
 *
 * The facts are cached per reference in `.forge/compare/facts/<id>.json` (a linked folder is read-only), keyed by a
 * fingerprint of the files' paths, sizes and modification times.
 */

/** One value with where it came from. */
export interface SourceFact {
    name: string;
    value: string;
    /** The value with `var(--x)` and `$x` resolved (when different). */
    resolved?: string;
    file: string;
    line: number;
}

/** A declaration of a landmark rule. */
export interface RuleFact {
    /** header, nav, main, aside, footer, body, h1, h2, h3, button, link, card, input. */
    landmark: string;
    selector: string;
    property: string;
    value: string;
    resolved: string;
    /** The rule's media condition ('' when none), e.g. "(min-width: 768px)". */
    media: string;
    file: string;
    line: number;
}

/** A piece of structure: a landmark tag, a heading, a nav item, a route, button copy. */
export interface StructureFact {
    text: string;
    /** For headings the level (1–3); for nav items the link target. */
    detail?: string;
    file: string;
    line: number;
}

/** Everything read from a reference's source. */
export interface SourceFacts {
    ref: string;
    /** Files read (relative to the reference's folder). */
    files: string[];
    fingerprint: string;
    readAt: string;
    tokens: SourceFact[];
    rules: RuleFact[];
    fonts: SourceFact[];
    breakpoints: SourceFact[];
    /** Distinct colors of the tokens and rules (hex), first place each appears. */
    colors: SourceFact[];
    landmarks: StructureFact[];
    headings: StructureFact[];
    nav: StructureFact[];
    routes: StructureFact[];
    copy: StructureFact[];
    /** Some files were skipped (too many, too big). */
    truncated: boolean;
}

/** File types read. */
const STYLE_EXT = new Set(['.css', '.scss', '.sass', '.less', '.pcss']);
const MARKUP_EXT = new Set([
    '.html',
    '.htm',
    '.jsx',
    '.tsx',
    '.js',
    '.ts',
    '.mjs',
    '.cjs',
    '.vue',
    '.svelte',
    '.astro',
]);
const JSON_EXT = new Set(['.json']);
/** Folders never read. */
const SKIP_DIRS = new Set([
    'node_modules',
    '.git',
    '.forge',
    'dist',
    'build',
    '.next',
    'out',
    'coverage',
    '.turbo',
    '.cache',
    'vendor',
]);
/** Limits: files read, bytes per file. */
export const FACTS_MAX_FILES = 600;
export const FACTS_MAX_BYTES = 512 * 1024;
/** Facts kept per list (the lists are for comparing, not a dump of the codebase). */
const MAX_PER_LIST = 400;
/** The cache format; bump when the extraction changes. */
const FACTS_VERSION = 2;

/** Landmarks a selector's subject (its last compound) can name, in the order they are tested. */
const SELECTOR_LANDMARKS: [string, RegExp][] = [
    ['header', /(^|[^a-z-])(header|\.[\w-]*header[\w-]*|\[role=["']?banner["']?\]|\.top-?bar|\.app-?bar|\.navbar)$/i],
    ['nav', /(^|[^a-z-])(nav|\.[\w-]*(nav|menu|sidebar)[\w-]*|\[role=["']?navigation["']?\])$/i],
    ['main', /(^|[^a-z-])(main|\.main|\.content|\[role=["']?main["']?\])$/i],
    ['footer', /(^|[^a-z-])(footer|\.[\w-]*footer[\w-]*|\[role=["']?contentinfo["']?\])$/i],
    ['body', /(^|[^a-z-])(body|html|:root|:host)$/i],
    ['h1', /(^|[^a-z-])h1$/i],
    ['h2', /(^|[^a-z-])h2$/i],
    ['h3', /(^|[^a-z-])h3$/i],
    ['button', /(^|[^a-z-])(button|\.btn[\w-]*|\.button[\w-]*)$/i],
    ['link', /(^|[^a-z-])a$/i],
    ['card', /(^|[^a-z-])(\.([\w-]*-)?card|article)$/i],
    ['input', /(^|[^a-z-])(input|textarea|select|\.input[\w-]*|\.form-control)$/i],
];

/** Properties kept from landmark rules. */
const RULE_PROPS = new Set([
    'font-family',
    'font-size',
    'font-weight',
    'line-height',
    'letter-spacing',
    'text-transform',
    'color',
    'background',
    'background-color',
    'border-radius',
    'padding',
    'padding-top',
    'padding-bottom',
    'padding-left',
    'padding-right',
    'gap',
    'height',
    'min-height',
    'max-width',
    'width',
    'grid-template-columns',
    'box-shadow',
    'border',
    'border-bottom',
]);

/* ---------------- Reading the files ---------------- */

/**
 * The folder a reference's facts come from and the files to read there.
 * @returns the base folder and the relative paths (sorted), and whether the list was cut
 */
function sourceFiles(dir: string, r: RefEntry): { base: string; files: string[]; truncated: boolean } {
    const base =
        r.source.path && existsSync(r.source.path) ? realpathSync.native(r.source.path) : join(refsDir(dir), r.id);
    if (!existsSync(base)) throw new RefError('missing', `The reference folder ${base} is gone`);
    const files: string[] = [];
    let truncated = false;
    const walk = (d: string) => {
        let names: string[];
        try {
            names = readdirSync(d).sort();
        } catch {
            return;
        }
        for (const name of names) {
            if (files.length >= FACTS_MAX_FILES) {
                truncated = true;
                return;
            }
            const full = join(d, name);
            let st;
            try {
                st = statSync(full);
            } catch {
                continue;
            }
            if (st.isDirectory()) {
                if (!SKIP_DIRS.has(name) && !name.startsWith('.')) walk(full);
                continue;
            }
            const ext = extname(name).toLowerCase();
            // ref.json is the reference's own metadata, styles.json the computed-style layer: neither is source.
            if (d === base && (name === 'ref.json' || name === 'styles.json')) continue;
            if (!STYLE_EXT.has(ext) && !MARKUP_EXT.has(ext) && !JSON_EXT.has(ext)) continue;
            if (/\.min\.(js|css)$/i.test(name) || /\.d\.ts$/i.test(name) || name === 'package-lock.json') continue;
            if (st.size > FACTS_MAX_BYTES) {
                truncated = true;
                continue;
            }
            files.push(relative(base, full).split(sep).join('/'));
        }
    };
    walk(base);
    return { base, files, truncated };
}

/** A fingerprint of the files (path, size, modification time) for the cache. */
function fingerprintOf(base: string, files: string[]): string {
    const h = createHash('sha256').update(`v${FACTS_VERSION}\n`);
    for (const f of files) {
        try {
            const st = statSync(join(base, f));
            h.update(`${f}\t${st.size}\t${Math.round(st.mtimeMs)}\n`);
        } catch {
            h.update(`${f}\t-\n`);
        }
    }
    return h.digest('hex').slice(0, 24);
}

/** Where a reference's facts are cached. */
export const factsCacheFile = (dir: string, id: string) => join(dir, FORGE_DIR, 'compare', 'facts', `${id}.json`);

/**
 * A reference's source facts, read now or from the cache when no file changed.
 * @param dir the workspace folder
 * @param id the reference id
 * @param o fresh: ignore the cache
 * @throws RefError for an unknown reference or one with nothing to read (an image reference)
 */
export function referenceFacts(dir: string, id: string, o: { fresh?: boolean } = {}): SourceFacts {
    const r = getRef(dir, id);
    if (!r) throw new RefError('not_found', `No reference "${id}" (ref_list lists them)`);
    if (r.kind === 'image') throw new RefError('no_source', `"${id}" is an image reference: it has no source to read`);
    const { base, files, truncated } = sourceFiles(dir, r);
    if (!files.length)
        throw new RefError(
            'no_source',
            `"${id}" has no source files to read (CSS, SCSS, Tailwind config, JSX/TSX, HTML, theme JSON)`
        );
    const fingerprint = fingerprintOf(base, files);
    const cache = factsCacheFile(dir, id);
    if (!o.fresh && existsSync(cache))
        try {
            const c = JSON.parse(readFileSync(cache, 'utf8')) as SourceFacts;
            if (c.fingerprint === fingerprint) return c;
        } catch {
            // A broken cache is rebuilt.
        }
    const texts = files.map((f) => ({ file: f, text: readFileSync(join(base, f), 'utf8') }));
    const facts = extractFacts(texts, { ref: id, fingerprint });
    facts.truncated = facts.truncated || truncated;
    try {
        mkdirSync(join(dir, FORGE_DIR, 'compare', 'facts'), { recursive: true });
        writeFileSync(cache, JSON.stringify(facts, null, 2) + '\n');
    } catch {
        // The cache is an optimization: a read-only workspace still gets the facts.
    }
    return facts;
}

/* ---------------- Extraction ---------------- */

/** The 1-based line of an offset in a text. */
function lineAt(text: string, offset: number): number {
    let n = 1;
    for (let i = 0; i < offset && i < text.length; i++) if (text.charCodeAt(i) === 10) n++;
    return n;
}

/** Comments replaced by spaces (newlines kept), so offsets and line numbers stay right. */
function blankComments(css: string): string {
    return css
        .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
        .replace(/(^|[^:"'])\/\/[^\n]*/g, (m, p) => p + ' '.repeat(m.length - p.length));
}

/** One CSS declaration as the walker finds it. */
interface Decl {
    selector: string;
    media: string;
    prop: string;
    value: string;
    line: number;
}

/**
 * Walks a style sheet (CSS, SCSS, Less, nesting included): every declaration with its full selector (nested
 * selectors joined, `&` replaced), the enclosing media condition and its line. `@font-face` blocks come back with the
 * selector "@font-face"; keyframes are skipped.
 * @param css the sheet
 * @param lineOffset added to every line (a `<style>` block inside an HTML file)
 */
export function walkCss(css: string, lineOffset = 0): Decl[] {
    const text = blankComments(css);
    const out: Decl[] = [];
    // A stack of open blocks: { selector, media, skip }.
    const stack: { selector: string; media: string; skip: boolean }[] = [];
    let buf = '';
    let bufStart = 0;
    const top = () => stack[stack.length - 1];
    const declare = (raw: string, at: number) => {
        const s = raw.trim();
        const colon = s.indexOf(':');
        if (colon <= 0) return;
        const prop = s.slice(0, colon).trim().toLowerCase();
        const value = s
            .slice(colon + 1)
            .replace(/!important\s*$/i, '')
            .trim();
        if (!value || !/^(--|\$|@)?[a-z][\w-]*$/i.test(prop)) return;
        const t = top();
        if (t?.skip) return;
        // Leading whitespace is part of `raw`: the line is where the property name starts.
        const lead = raw.length - raw.trimStart().length;
        out.push({
            selector: t?.selector || '',
            media: t?.media || '',
            prop,
            value,
            line: lineAt(text, at + lead) + lineOffset,
        });
    };
    for (let i = 0; i < text.length; i++) {
        const ch = text[i]!;
        if (ch === '{') {
            const head = buf.trim();
            const parent = top();
            let selector = parent?.selector || '';
            let media = parent?.media || '';
            let skip = !!parent?.skip;
            if (head.startsWith('@')) {
                if (/^@(-\w+-)?keyframes\b/i.test(head)) skip = true;
                else if (/^@media\b/i.test(head))
                    media = [media, head.replace(/^@media\s*/i, '').trim()].filter(Boolean).join(' and ');
                else if (/^@font-face\b/i.test(head)) selector = '@font-face';
            } else if (head) {
                // Nested selectors: each part joined with each parent part; `&` stands for the parent.
                const parents = selector ? selector.split(',').map((p) => p.trim()) : [''];
                selector = head
                    .split(',')
                    .map((part) => part.trim())
                    .flatMap((part) =>
                        parents.map((p) => (part.includes('&') ? part.replace(/&/g, p) : p ? `${p} ${part}` : part))
                    )
                    .join(', ');
            }
            stack.push({ selector, media, skip });
            buf = '';
            bufStart = i + 1;
        } else if (ch === '}') {
            if (buf.trim()) declare(buf, bufStart);
            stack.pop();
            buf = '';
            bufStart = i + 1;
        } else if (ch === ';') {
            const head = buf.trim();
            // Top-level `$var: value;` (SCSS) and `@var: value;` (Less) are tokens too.
            if (!head.startsWith('@') || /^@[\w-]+\s*:/.test(head)) declare(buf, bufStart);
            buf = '';
            bufStart = i + 1;
        } else {
            if (!buf) bufStart = i;
            buf += ch;
        }
    }
    return out;
}

/** The landmark a selector's subject names ('' for none). Pseudo states (hover, focus, before…) are skipped. */
export function selectorLandmark(selector: string): string {
    const parts = selector.split(',').map((s) => s.trim());
    for (const part of parts) {
        if (
            /:(hover|focus|active|visited|disabled|focus-visible|focus-within|checked)|::?(before|after|placeholder|selection)/i.test(
                part
            )
        )
            continue;
        // The subject: the last compound, without attribute or pseudo noise at its end.
        const subject = (
            part
                .split(/\s+|>|\+|~/)
                .filter(Boolean)
                .pop() || ''
        ).replace(/:not\([^)]*\)/g, '');
        for (const [name, re] of SELECTOR_LANDMARKS) if (re.test(subject)) return name;
        // A compound like `header.site` or `.btn.primary`: test each simple selector.
        for (const simple of subject.match(/[.#]?[\w-]+|\[[^\]]+\]/g) || [])
            for (const [name, re] of SELECTOR_LANDMARKS) if (re.test(simple)) return name;
    }
    return '';
}

/**
 * Resolves `var(--x, fallback)`, `$x` and `@x` references against the tokens (up to five levels).
 * @param value a CSS value
 * @param tokens token values by name (`--x`, `$x`, `@x`)
 */
export function resolveValue(value: string, tokens: Map<string, string>): string {
    let v = value;
    for (let depth = 0; depth < 5; depth++) {
        const next = v
            .replace(
                /var\(\s*(--[\w-]+)\s*(?:,\s*([^()]*(?:\([^()]*\)[^()]*)*))?\)/g,
                (m, name, fb) => tokens.get(name) ?? (fb !== undefined ? fb.trim() : m)
            )
            .replace(/(\$[\w-]+)/g, (m) => tokens.get(m) ?? m)
            .replace(/(^|[\s(,])(@[\w-]+)/g, (m, p, name) => (tokens.has(name) ? p + tokens.get(name) : m));
        if (next === v) break;
        v = next;
    }
    return v;
}

/** Tailwind's default spacing scale step (0.25rem = 4px). */
const TW_STEP = 4;
const TW_TEXT: Record<string, string> = {
    xs: '12px',
    sm: '14px',
    base: '16px',
    lg: '18px',
    xl: '20px',
    '2xl': '24px',
    '3xl': '30px',
    '4xl': '36px',
    '5xl': '48px',
    '6xl': '60px',
};
const TW_WEIGHT: Record<string, string> = {
    thin: '100',
    extralight: '200',
    light: '300',
    normal: '400',
    medium: '500',
    semibold: '600',
    bold: '700',
    extrabold: '800',
    black: '900',
};
const TW_RADIUS: Record<string, string> = {
    none: '0px',
    sm: '4px',
    '': '4px',
    md: '6px',
    lg: '8px',
    xl: '12px',
    '2xl': '16px',
    '3xl': '24px',
    full: '9999px',
};

/**
 * CSS declarations from Tailwind utility classes (the default scale), for landmark elements whose markup carries
 * them: `h-16` → height 64px, `px-6` → padding-left/right 24px, `text-sm`, `font-semibold`, `rounded-lg`, `gap-4`,
 * arbitrary values like `h-[72px]`. Responsive and state variants (`md:h-20`, `hover:…`) are skipped.
 * @param classes the class list
 */
export function tailwindDecls(classes: string): { prop: string; value: string; cls: string }[] {
    const out: { prop: string; value: string; cls: string }[] = [];
    const len = (v: string) => {
        const arb = v.match(/^\[(.+)\]$/);
        if (arb) return arb[1]!.replace(/_/g, ' ');
        if (v === 'px') return '1px';
        const n = Number(v);
        return Number.isFinite(n) ? `${n * TW_STEP}px` : '';
    };
    for (const cls of classes.split(/\s+/).filter(Boolean)) {
        if (cls.includes(':')) continue;
        let m: RegExpMatchArray | null;
        if ((m = cls.match(/^(h|min-h|max-w|w)-(.+)$/))) {
            const v = len(m[2]!);
            const prop = { h: 'height', 'min-h': 'min-height', 'max-w': 'max-width', w: 'width' }[m[1]!]!;
            if (v) out.push({ prop, value: v, cls });
        } else if ((m = cls.match(/^(p|px|py|pt|pb|pl|pr|gap)-(.+)$/))) {
            const v = len(m[2]!);
            if (!v) continue;
            const props: Record<string, string[]> = {
                p: ['padding'],
                px: ['padding-left', 'padding-right'],
                py: ['padding-top', 'padding-bottom'],
                pt: ['padding-top'],
                pb: ['padding-bottom'],
                pl: ['padding-left'],
                pr: ['padding-right'],
                gap: ['gap'],
            };
            for (const prop of props[m[1]!]!) out.push({ prop, value: v, cls });
        } else if ((m = cls.match(/^text-(xs|sm|base|lg|[2-6]?xl)$/)))
            out.push({ prop: 'font-size', value: TW_TEXT[m[1]!]!, cls });
        else if ((m = cls.match(/^text-\[(\d+(?:\.\d+)?(?:px|rem))\]$/)))
            out.push({ prop: 'font-size', value: m[1]!, cls });
        else if ((m = cls.match(/^font-(thin|extralight|light|normal|medium|semibold|bold|extrabold|black)$/)))
            out.push({ prop: 'font-weight', value: TW_WEIGHT[m[1]!]!, cls });
        else if ((m = cls.match(/^rounded(?:-(none|sm|md|lg|xl|2xl|3xl|full))?$/)))
            out.push({ prop: 'border-radius', value: TW_RADIUS[m[1] || '']!, cls });
        else if ((m = cls.match(/^(bg|text)-\[(#[0-9a-f]{3,8})\]$/i)))
            out.push({ prop: m[1] === 'bg' ? 'background-color' : 'color', value: m[2]!, cls });
    }
    return out;
}

/** Landmark tags in markup. */
const LANDMARK_TAGS: Record<string, string> = {
    header: 'header',
    nav: 'nav',
    main: 'main',
    aside: 'aside',
    footer: 'footer',
};

/** Text of an element written on one line (`<h1 class="x">My cases</h1>`), JSX expressions dropped. */
function innerText(raw: string): string {
    return raw
        .replace(/<[^>]+>/g, ' ')
        .replace(/\{[^}]*\}/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&nbsp;/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

/**
 * Extracts the facts from file texts (the cache wraps this; tests call it directly).
 * @param files the files: path relative to the reference and text
 * @param meta the reference id and the fingerprint
 */
export function extractFacts(
    files: { file: string; text: string }[],
    meta: { ref: string; fingerprint: string }
): SourceFacts {
    const facts: SourceFacts = {
        ref: meta.ref,
        files: files.map((f) => f.file),
        fingerprint: meta.fingerprint,
        readAt: new Date().toISOString(),
        tokens: [],
        rules: [],
        fonts: [],
        breakpoints: [],
        colors: [],
        landmarks: [],
        headings: [],
        nav: [],
        routes: [],
        copy: [],
        truncated: false,
    };
    const push = <T>(list: T[], v: T) => {
        if (list.length < MAX_PER_LIST) list.push(v);
        else facts.truncated = true;
    };
    // Style sheets first (their tokens resolve values elsewhere), then markup, JSON and configs.
    const sheets: { file: string; decls: Decl[] }[] = [];
    for (const { file, text } of files) {
        const ext = extname(file).toLowerCase();
        if (STYLE_EXT.has(ext)) sheets.push({ file, decls: walkCss(text) });
        else if (ext === '.html' || ext === '.htm' || ext === '.vue' || ext === '.svelte' || ext === '.astro')
            for (const m of text.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) {
                const start = (m.index ?? 0) + m[0].indexOf('>') + 1;
                sheets.push({ file, decls: walkCss(m[1]!, lineAt(text, start) - 1) });
            }
    }
    const tokens = new Map<string, string>();
    for (const s of sheets)
        for (const d of s.decls)
            if (d.prop.startsWith('--') || d.prop.startsWith('$') || d.prop.startsWith('@')) {
                // The first definition wins for resolving (light theme / :root before dark overrides, usually).
                if (!tokens.has(d.prop)) tokens.set(d.prop, d.value);
                push(facts.tokens, { name: d.prop, value: d.value, file: s.file, line: d.line });
            }
    // Tailwind configs and token JSON add tokens too (named tw.<key> and json paths).
    for (const { file, text } of files) {
        if (/(^|\/)tailwind\.config\.(js|cjs|mjs|ts)$/.test(file)) tailwindConfigFacts(file, text, facts, tokens, push);
        else if (extname(file).toLowerCase() === '.json' && /token|theme|color|design|palette|brand/i.test(file))
            jsonTokenFacts(file, text, facts, tokens, push);
    }
    for (const t of facts.tokens) {
        const r = resolveValue(t.value, tokens);
        if (r !== t.value) t.resolved = r;
    }
    for (const s of sheets)
        for (const d of s.decls) {
            if (d.selector === '@font-face') {
                if (d.prop === 'font-family')
                    push(facts.fonts, {
                        name: '@font-face',
                        value: d.value.replace(/^['"]|['"]$/g, ''),
                        file: s.file,
                        line: d.line,
                    });
                continue;
            }
            if (d.prop === 'font-family')
                push(facts.fonts, {
                    name: d.selector || 'font-family',
                    value: resolveValue(d.value, tokens),
                    file: s.file,
                    line: d.line,
                });
            if (d.media)
                for (const bp of d.media.matchAll(/(min|max)-width\s*:\s*([\d.]+(?:px|em|rem))/g))
                    if (!facts.breakpoints.some((b) => b.value === `${bp[1]}-width: ${bp[2]}`))
                        push(facts.breakpoints, {
                            name: 'media',
                            value: `${bp[1]}-width: ${bp[2]}`,
                            file: s.file,
                            line: d.line,
                        });
            if (!RULE_PROPS.has(d.prop)) continue;
            const landmark = selectorLandmark(d.selector);
            if (!landmark) continue;
            push(facts.rules, {
                landmark,
                selector: d.selector,
                property: d.prop,
                value: d.value,
                resolved: resolveValue(d.value, tokens),
                media: d.media,
                file: s.file,
                line: d.line,
            });
        }
    for (const { file, text } of files) {
        const ext = extname(file).toLowerCase();
        if (MARKUP_EXT.has(ext)) markupFacts(file, text, facts, push);
    }
    // The palette: distinct colors from tokens and rules, first place each appears.
    const seen = new Set<string>();
    const addColor = (name: string, value: string, file: string, line: number) => {
        const c = firstColor(value);
        const hex = c ? colorHex(c) : '';
        if (!hex || hex === 'transparent' || seen.has(hex)) return;
        seen.add(hex);
        push(facts.colors, { name, value: hex, file, line });
    };
    for (const t of facts.tokens) addColor(t.name, t.resolved || t.value, t.file, t.line);
    for (const r of facts.rules) addColor(`${r.landmark} ${r.property}`, r.resolved, r.file, r.line);
    return facts;
}

/** Tokens from a Tailwind config: theme colors, font families, radius, spacing and screens (`key: 'value'` lines). */
function tailwindConfigFacts(
    file: string,
    text: string,
    facts: SourceFacts,
    tokens: Map<string, string>,
    push: <T>(list: T[], v: T) => void
): void {
    const lines = text.split(/\r?\n/);
    // The innermost section name a line sits in (colors, fontFamily, borderRadius, screens, spacing…).
    const sections: string[] = [];
    lines.forEach((raw, i) => {
        const line = raw.replace(/\/\/.*$/, '');
        const open = line.match(/([\w-]+|['"][^'"]+['"])\s*:\s*\{\s*$/);
        if (open) sections.push(open[1]!.replace(/['"]/g, ''));
        const family = line.match(/^\s*([\w-]+|['"][^'"]+['"])\s*:\s*\[\s*(['"][^\]]+)\]/);
        if (family && sections.includes('fontFamily')) {
            const name = `tw.font-${family[1]!.replace(/['"]/g, '')}`;
            const value = family[2]!.replace(/['"]/g, '').trim();
            tokens.set(name, value);
            push(facts.tokens, { name, value, file, line: i + 1 });
            push(facts.fonts, { name, value, file, line: i + 1 });
        }
        for (const m of line.matchAll(/([\w-]+|['"][^'"]+['"])\s*:\s*['"]([^'"]+)['"]/g)) {
            const key = m[1]!.replace(/['"]/g, '');
            const value = m[2]!;
            if (!firstColor(value) && !lengths(value)) continue;
            const where = sections.filter((s) => s !== 'theme' && s !== 'extend').join('.');
            const name = `tw.${where ? where + '.' : ''}${key}`;
            tokens.set(name, value);
            push(facts.tokens, { name, value, file, line: i + 1 });
            if (where.startsWith('screens'))
                push(facts.breakpoints, { name, value: `min-width: ${value}`, file, line: i + 1 });
        }
        const closes = (line.match(/\}/g) || []).length - (line.match(/\{/g) || []).length + (open ? 1 : 0);
        for (let k = 0; k < closes && sections.length; k++) sections.pop();
    });
}

/** Tokens from a theme / design-token JSON file: every leaf that is a color, a length or a font stack. */
function jsonTokenFacts(
    file: string,
    text: string,
    facts: SourceFacts,
    tokens: Map<string, string>,
    push: <T>(list: T[], v: T) => void
): void {
    let json: any;
    try {
        json = JSON.parse(text);
    } catch {
        return;
    }
    let cursor = 0;
    const walk = (v: any, path: string[]) => {
        if (path.length > 8) return;
        if (v && typeof v === 'object' && !Array.isArray(v)) {
            for (const [k, child] of Object.entries(v)) walk(child, [...path, k]);
            return;
        }
        if (typeof v !== 'string' && typeof v !== 'number') return;
        const value = String(v);
        const key = path[path.length - 1] || '';
        // `value` / `$value` leaves (design-token formats) are named by their parent.
        const named = /^\$?value$/.test(key) ? path.slice(0, -1) : path;
        const isFont = /font|family/i.test(named.join('.')) && /[a-z]/i.test(value) && !lengths(value);
        if (!firstColor(value) && !lengths(value) && !isFont) return;
        if (typeof v === 'number' && !/size|radius|space|spacing|gap|height|width|weight/i.test(named.join('.')))
            return;
        // The line: the next occurrence of the key after the previous fact (JSON keeps source order).
        const at = text.indexOf(`"${key}"`, cursor);
        if (at >= 0) cursor = at + key.length;
        const name = `json.${named.join('.')}`;
        tokens.set(name, value);
        push(facts.tokens, { name, value, file, line: at >= 0 ? lineAt(text, at) : 1 });
        if (isFont) push(facts.fonts, { name, value, file, line: at >= 0 ? lineAt(text, at) : 1 });
    };
    walk(json, []);
}

/**
 * Structure from markup (HTML, JSX/TSX, Vue, Svelte): landmark tags (with Tailwind classes on them as rules),
 * headings, nav items (links inside a nav, and `{ label, href }` objects in nav / menu / route files), routes and
 * button copy.
 */
function markupFacts(file: string, text: string, facts: SourceFacts, push: <T>(list: T[], v: T) => void): void {
    const lines = text.split(/\r?\n/);
    let navDepth = 0;
    const navFile = /nav|menu|sidebar|header|route|links/i.test(file);
    lines.forEach((line, i) => {
        const at = i + 1;
        for (const m of line.matchAll(/<(header|nav|main|aside|footer)\b([^>]*)>?/g)) {
            push(facts.landmarks, { text: LANDMARK_TAGS[m[1]!]!, file, line: at });
            const cls = (m[2] || '').match(/class(?:Name)?\s*=\s*["'{`]+([^"'`}]+)/);
            if (cls)
                for (const d of tailwindDecls(cls[1]!))
                    push(facts.rules, {
                        landmark: m[1] === 'aside' ? 'nav' : m[1]!,
                        selector: `<${m[1]} class="${d.cls}">`,
                        property: d.prop,
                        value: d.value,
                        resolved: d.value,
                        media: '',
                        file,
                        line: at,
                    });
        }
        if (/<nav\b/.test(line)) navDepth++;
        for (const m of line.matchAll(/<h([1-3])\b[^>]*>([\s\S]*?)<\/h\1>/g)) {
            const t = innerText(m[2]!);
            if (t) push(facts.headings, { text: t, detail: m[1]!, file, line: at });
        }
        for (const m of line.matchAll(/<(button|Button)\b[^>]*>([^<]*?)<\/\1>/g)) {
            const t = innerText(m[2]!);
            if (t && t.length <= 60) push(facts.copy, { text: t, file, line: at });
        }
        if (navDepth > 0)
            for (const m of line.matchAll(/<(a|Link|NavLink|RouterLink|router-link)\b([^>]*)>([\s\S]*?)<\/\1>/g)) {
                const t = innerText(m[3]!);
                const href = (m[2]!.match(/(?:href|to)\s*=\s*["'{]+([^"'}]+)/) || [])[1];
                if (t && t.length <= 60)
                    push(facts.nav, { text: t, ...(href ? { detail: href } : {}), file, line: at });
            }
        if (/<\/nav>/.test(line)) navDepth = Math.max(0, navDepth - 1);
        if (navFile) {
            const label = line.match(/\b(?:label|title|name|text)\s*:\s*['"]([^'"]{1,60})['"]/);
            const target = line.match(/\b(?:href|to|path|url|route)\s*:\s*['"]([^'"]+)['"]/);
            if (label && target) push(facts.nav, { text: label[1]!, detail: target[1]!, file, line: at });
        }
        for (const m of line.matchAll(/<Route\b[^>]*\bpath\s*=\s*["'{]+([^"'}]+)/g))
            push(facts.routes, { text: m[1]!, file, line: at });
        if (/route|router|routes|pages/i.test(file))
            for (const m of line.matchAll(/\bpath\s*:\s*['"]([^'"]+)['"]/g))
                push(facts.routes, { text: m[1]!, file, line: at });
    });
    // File-system routes (Next.js app/ and pages/, SvelteKit routes/): the folder is the route.
    const fsRoute = file.match(
        /(?:^|\/)(?:app|pages|routes)\/(.*?)(?:\/)?(?:page|index|\+page)\.(?:jsx?|tsx?|svelte|vue|astro)$/
    );
    if (fsRoute) push(facts.routes, { text: '/' + fsRoute[1]!.replace(/\([^)]*\)\/?/g, ''), file, line: 1 });
}
