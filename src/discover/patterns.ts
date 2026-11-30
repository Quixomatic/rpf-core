import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import type { ForgeClient } from '#src/client.ts';
import {
    DISCOVERY_TTL_MS,
    cacheFile,
    cut,
    hasFeature,
    instanceInfo,
    readCache,
    tokens,
    writeCache,
    type InstanceInfo,
} from './instance.ts';

/**
 * Patterns (.plans/forge-portal-builder.md §3): curated pages that say how the portals compose a page or a piece,
 * with its primitives, options, data, real example pages and pitfalls. The instance serves them as the docs collection
 * `patterns` (paths pat/<id>, each with its frontmatter in a ```yaml pattern fence); a workspace may add its own in
 * patterns/*.md (frontmatter as written). find_pattern ranks both against an intent; the orientation lists them.
 *
 * The frontmatter parser is the same YAML subset as the repository's docs:patterns script (scripts/docs-patterns/
 * patterns-lib.mjs, which seeds the fences): forge-core's test parses every docs/patterns page with both and compares.
 */

/** One example page of a pattern. */
export interface PatternExample {
    portal: string;
    page: string;
    note?: string;
}

/** One pattern, parsed. */
export interface Pattern {
    id: string;
    title: string;
    area: string;
    intents: string[];
    primitives: string[];
    data: unknown;
    options: unknown;
    examples: PatternExample[];
    related: string[];
    /** Every pitfall (find_pattern returns the first 3). */
    pitfalls: string[];
    /** instance: the patterns collection; workspace: patterns/*.md of the workspace. */
    source: 'instance' | 'workspace';
    /** pat/<id> on the instance, patterns/<file> in the workspace. */
    path: string;
}

/* ---------------- frontmatter (the YAML subset of patterns-lib.mjs) ---------------- */

/**
 * Parses a flow value: [a, b], { k: v, k2: [x] }, 'quoted', "quoted", numbers, true / false, or a bare string.
 * @param text the value text
 * @returns the value
 * @throws on unbalanced brackets or a missing separator
 */
export function parseFlow(text: string): unknown {
    let i = 0;
    const s = String(text);
    const ws = () => {
        while (i < s.length && /\s/.test(s[i]!)) i++;
    };
    const scalar = (raw: string): unknown => {
        const t = raw.trim();
        if (t === 'true') return true;
        if (t === 'false') return false;
        if (t === 'null' || t === '~') return null;
        if (/^-?\d+(\.\d+)?$/.test(t)) return Number(t);
        return t;
    };
    const value = (stops: string): unknown => {
        ws();
        const c = s[i];
        if (c === '[') {
            i++;
            const out: unknown[] = [];
            ws();
            if (s[i] === ']') {
                i++;
                return out;
            }
            for (;;) {
                out.push(value(',]'));
                ws();
                if (s[i] === ',') {
                    i++;
                    continue;
                }
                if (s[i] === ']') {
                    i++;
                    return out;
                }
                throw new Error(`expected , or ] at ${i} in ${s}`);
            }
        }
        if (c === '{') {
            i++;
            const out: Record<string, unknown> = {};
            ws();
            if (s[i] === '}') {
                i++;
                return out;
            }
            for (;;) {
                ws();
                const keyStart = i;
                let key: string;
                if (s[i] === '"' || s[i] === "'") key = String(value(':'));
                else {
                    while (i < s.length && s[i] !== ':') i++;
                    key = s.slice(keyStart, i).trim();
                }
                ws();
                if (s[i] !== ':') throw new Error(`expected : after "${key}" in ${s}`);
                i++;
                out[key] = value(',}');
                ws();
                if (s[i] === ',') {
                    i++;
                    continue;
                }
                if (s[i] === '}') {
                    i++;
                    return out;
                }
                throw new Error(`expected , or } at ${i} in ${s}`);
            }
        }
        if (c === '"' || c === "'") {
            const q = c;
            i++;
            let out = '';
            while (i < s.length && s[i] !== q) {
                if (s[i] === '\\' && q === '"' && i + 1 < s.length) i++;
                out += s[i++];
            }
            i++;
            return out;
        }
        const start = i;
        while (i < s.length && !stops.includes(s[i]!)) i++;
        return scalar(s.slice(start, i));
    };
    const v = value('');
    ws();
    if (i < s.length) throw new Error(`unexpected "${s.slice(i)}" in ${s}`);
    return v;
}

/**
 * Splits a pattern page into its frontmatter data, body and raw frontmatter text.
 * @param text the page (--- frontmatter --- then the body)
 * @returns data, body, raw and error ('' when it parsed)
 */
export function parsePatternFrontmatter(text: string): {
    data: Record<string, unknown>;
    body: string;
    raw: string;
    error: string;
} {
    const src = String(text).replace(/\r\n/g, '\n');
    const m = src.match(/^---\n([\s\S]*?)\n---\n?/);
    if (!m) return { data: {}, body: src, raw: '', error: '' };
    const data: Record<string, unknown> = {};
    let error = '';
    const lines = m[1]!.split('\n');
    for (let n = 0; n < lines.length; n++) {
        const line = lines[n]!;
        if (!line.trim() || /^\s*#/.test(line)) continue;
        const kv = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
        if (!kv) {
            error = error || `line ${n + 2}: expected "key: value"`;
            continue;
        }
        const rest = kv[2]!.trim();
        try {
            if (rest) {
                data[kv[1]!] = parseFlow(rest);
                continue;
            }
            // A block list: following "  - item" lines.
            const list: unknown[] = [];
            while (n + 1 < lines.length && /^\s+-\s/.test(lines[n + 1]!)) {
                n++;
                list.push(parseFlow(lines[n]!.replace(/^\s+-\s+/, '')));
            }
            data[kv[1]!] = list;
        } catch (e) {
            error = error || `${kv[1]}: ${(e as Error).message}`;
        }
    }
    return { data, body: src.slice(m[0].length), raw: m[1]!, error };
}

/* ---------------- pages → patterns ---------------- */

const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined || v === null || v === '' ? [] : [v]);
const strings = (v: unknown): string[] => list(v).map((x) => String(x));

/**
 * The pitfalls of a pattern: its frontmatter's `pitfalls` list, else the numbered or bulleted items under a
 * "Pitfalls" heading or bold label in the body (wrapped lines joined).
 * @param data the frontmatter
 * @param body the page body
 * @returns the pitfalls, in order
 */
export function extractPitfalls(data: Record<string, unknown>, body: string): string[] {
    const own = strings(data.pitfalls).filter(Boolean);
    if (own.length) return own;
    const lines = String(body || '').split('\n');
    const start = lines.findIndex((l) => /^(#{2,4}\s+pitfalls\b|\*\*pitfalls:?\*\*:?)/i.test(l.trim()));
    if (start < 0) return [];
    const out: string[] = [];
    let cur = '';
    for (let i = start + 1; i < lines.length; i++) {
        const t = lines[i]!.trim();
        const item = t.match(/^(?:\d+[.)]|[-*])\s+(.*)$/);
        // The next heading or bold label ("**How to adapt:**") ends the list.
        if (/^#{1,6}\s/.test(t) || (!item && /^\*\*[^*]+\*\*/.test(t))) break;
        if (item) {
            if (cur) out.push(cur);
            cur = item[1]!;
        } else if (!t) {
            // A blank line ends an item; the list goes on if another item follows.
            if (cur) out.push(cur);
            cur = '';
        } else if (cur) cur += ' ' + t;
        else if (out.length) break; // a paragraph after the list
    }
    if (cur) out.push(cur);
    return out.map((p) => p.replace(/\s+/g, ' ').trim()).filter(Boolean);
}

/**
 * A pattern from its frontmatter and body.
 * @param data the frontmatter
 * @param body the body
 * @param source instance or workspace
 * @param path where it came from
 * @returns the pattern, or null when it isn't one (no id, e.g. an index page)
 */
function toPattern(
    data: Record<string, unknown>,
    body: string,
    source: Pattern['source'],
    path: string
): Pattern | null {
    if (!data || !data.id) return null;
    return {
        id: String(data.id),
        title: String(data.title || data.id),
        area: String(data.area || ''),
        intents: strings(data.intents),
        primitives: strings(data.primitives),
        data: data.data ?? null,
        options: data.options ?? null,
        examples: list(data.examples)
            .filter((e): e is Record<string, unknown> => !!e && typeof e === 'object' && !Array.isArray(e))
            .filter((e) => e.portal && e.page)
            .map((e) => ({
                portal: String(e.portal),
                page: String(e.page),
                ...(e.note ? { note: String(e.note) } : {}),
            })),
        related: strings(data.related),
        pitfalls: extractPitfalls(data, body),
        source,
        path,
    };
}

/**
 * A pattern from a seeded doc page (the instance's patterns collection): its ```yaml pattern fence.
 * @param markdown the page's markdown (GET /doc)
 * @param path its path (pat/<id>)
 * @returns the pattern, or null for pages without a fence (index pages)
 */
export function patternFromDoc(markdown: string, path: string): Pattern | null {
    const md = String(markdown || '').replace(/\r\n/g, '\n');
    const m = md.match(/```yaml pattern\n([\s\S]*?)\n```/);
    if (!m) return null;
    const { data, error } = parsePatternFrontmatter(`---\n${m[1]}\n---\n`);
    if (error) return null;
    return toPattern(data, md.slice((m.index || 0) + m[0].length), 'instance', path);
}

/**
 * A pattern from a workspace file (frontmatter as written).
 * @param text the file
 * @param rel its path in the workspace
 * @returns the pattern, or null
 */
export function patternFromFile(text: string, rel: string): Pattern | null {
    const { data, body, error } = parsePatternFrontmatter(text);
    if (error) return null;
    return toPattern(data, body, 'workspace', rel);
}

/**
 * The workspace's own patterns (patterns/**\/*.md, README and index pages skipped).
 * @param dir the workspace folder ('' for none)
 * @returns the patterns
 */
export function workspacePatterns(dir: string): Pattern[] {
    const root = dir ? join(dir, 'patterns') : '';
    if (!root || !existsSync(root)) return [];
    const out: Pattern[] = [];
    const walk = (d: string) => {
        for (const n of readdirSync(d).sort()) {
            const p = join(d, n);
            if (statSync(p).isDirectory()) walk(p);
            else if (n.endsWith('.md') && !/^(README|index)\.md$/i.test(n)) {
                const rel = relative(dir, p).split(sep).join('/');
                try {
                    const pat = patternFromFile(readFileSync(p, 'utf8'), rel);
                    if (pat) out.push(pat);
                } catch {
                    // An unreadable file: skip it.
                }
            }
        }
    };
    walk(root);
    return out;
}

/* ---------------- loading the instance's patterns ---------------- */

/** The areas pattern pages carry (patterns-lib.mjs AREA_ORDER): extra searches list every page past 20. */
const AREAS = [
    'shell',
    'layout',
    'home',
    'lists',
    'records',
    'catalog',
    'knowledge',
    'work',
    'insight',
    'people',
    'docs',
    'data',
];

/** The instance's patterns, with the hash the orientation key uses. */
export interface InstancePatterns {
    patterns: Pattern[];
    hash: string;
}

/**
 * Every pattern page of the instance's patterns collection, parsed (cached per instance and React Portal version in
 * .forge/patterns.json or rpf's home). The collection has no list route, so the pages come from docs searches: every
 * seeded pattern page says "Pattern" (its at-a-glance line), and one search per area fills a list past the search's
 * 20-row cap. Each page is then read once.
 * @param client the Forge client
 * @param o the workspace (cache), the instance facts and refresh (skip the cache)
 * @returns the patterns ([] when the instance has no patterns feature)
 */
export async function loadInstancePatterns(
    client: ForgeClient,
    o: { dir?: string; info?: InstanceInfo; refresh?: boolean } = {}
): Promise<InstancePatterns> {
    const info = o.info || (await instanceInfo(client));
    if (!hasFeature(info, 'patterns')) return { patterns: [], hash: '' };
    const file = cacheFile('patterns.json', o.dir || '', client.instance);
    const key = `${client.instance}|${info.reactPortal}`;
    if (!o.refresh) {
        const hit = readCache<InstancePatterns>(file, key, DISCOVERY_TTL_MS);
        if (hit) return hit;
    }
    const search = (q: string) =>
        client
            .get('/docs/search', { q, collection: 'patterns', limit: 20 })
            .then((r: any) => (Array.isArray(r) ? r : []))
            .catch(() => [] as any[]);
    const paths = new Set<string>();
    const first = await search('pattern');
    for (const r of first) if (r && r.path) paths.add(String(r.path));
    if (first.length >= 20)
        for (const rows of await Promise.all(AREAS.map((a) => search(a))))
            for (const r of rows) if (r && r.path) paths.add(String(r.path));
    const sorted = [...paths].sort();
    const patterns: Pattern[] = [];
    // A few reads at a time: the instance serves them one by one anyway.
    for (let i = 0; i < sorted.length; i += 6) {
        const docs = await Promise.all(
            sorted.slice(i, i + 6).map((p) =>
                client
                    .get('/doc', { path: p, collection: 'patterns' })
                    .then((d: any) => ({ p, md: String((d && d.markdown) || '') }))
                    .catch(() => ({ p, md: '' }))
            )
        );
        for (const d of docs) {
            const pat = patternFromDoc(d.md, d.p);
            if (pat) patterns.push(pat);
        }
    }
    patterns.sort((a, b) => a.id.localeCompare(b.id));
    const hash = createHash('sha256').update(JSON.stringify(patterns)).digest('hex').slice(0, 16);
    const value = { patterns, hash };
    writeCache(file, key, value);
    return value;
}

/* ---------------- ranking ---------------- */

/** Words that say nothing about what is being built. */
const STOP = new Set([
    'a',
    'an',
    'the',
    'of',
    'for',
    'to',
    'with',
    'and',
    'or',
    'in',
    'on',
    'i',
    'we',
    'want',
    'need',
    'build',
    'make',
    'create',
    'that',
    'which',
    'show',
    'some',
    'new',
]);

/** Words that make a data recipe as relevant as a UI pattern. */
const DATA_WORDS = new Set(['data', 'table', 'query', 'field', 'graphql', 'recipe', 'encoded', 'record']);

/** One ranked pattern. */
export interface RankedPattern {
    pattern: Pattern;
    score: number;
    /** What matched: intents (whole or in part), then other fields. */
    why: string[];
}

/**
 * Ranks patterns against an intent. The intents field carries the boost (the plan's "intent-field boost"): an
 * intent whose words all appear in the query scores most, a partial one less; id, title, area, primitives and data
 * tables add smaller amounts; a pattern covering every query word gets a bonus; instance docs search hits (the same
 * search search_docs ranks) add a little by rank. Unless the query is about data (or area is data), UI patterns come
 * first and the best-matching data recipe follows them in the last slot, so "my hr cases" gets the list patterns and
 * then the HR recipe.
 * @param patterns the candidates
 * @param intent what is being built ("my hr cases", "a page with tabs")
 * @param o area filter, docs search hit paths in rank order, limit
 * @returns the ranked patterns with a score above zero
 */
export function rankPatterns(
    patterns: Pattern[],
    intent: string,
    o: { area?: string; docHits?: string[]; limit?: number } = {}
): RankedPattern[] {
    const q = [...new Set(tokens(intent).filter((t) => !STOP.has(t)))];
    const qs = new Set(q);
    const aboutData = q.some((t) => DATA_WORDS.has(t)) || o.area === 'data';
    const hits = o.docHits || [];
    const out: RankedPattern[] = [];
    for (const p of patterns) {
        if (o.area && p.area !== o.area) continue;
        const why: string[] = [];
        const covered = new Set<string>();
        // Intents: the best one counts in full, every other matching one adds a point (two at most).
        let best = 0;
        let extra = 0;
        for (const phrase of p.intents) {
            const pt = [...new Set(tokens(phrase).filter((t) => !STOP.has(t)))];
            if (!pt.length) continue;
            const k = pt.filter((t) => qs.has(t)).length;
            if (!k) continue;
            pt.forEach((t) => qs.has(t) && covered.add(t));
            const s = k === pt.length ? 6 + 3 * k : 2 * k;
            if (s > best) {
                if (best) extra++;
                best = s;
            } else extra++;
            why.push(k === pt.length ? `intent "${phrase}"` : `intent "${phrase}" (in part)`);
        }
        let score = best + Math.min(2, extra);
        const field = (label: string, words: string[], weight: number) => {
            const ws = new Set(words);
            const m = q.filter((t) => ws.has(t));
            if (!m.length) return;
            m.forEach((t) => covered.add(t));
            score += weight * m.length;
            why.push(`${label}: ${m.join(', ')}`);
        };
        field('id', tokens(p.id), 3);
        field('title', tokens(p.title), 2);
        field('area', tokens(p.area), 2);
        field(
            'primitives',
            p.primitives.flatMap((x) => tokens(x)),
            1
        );
        const d: any = p.data && typeof p.data === 'object' ? p.data : {};
        field(
            'data',
            [...strings(d.tables), ...strings(d.source)].flatMap((x) => tokens(x)),
            1
        );
        const rank = hits.indexOf(p.path);
        if (rank >= 0) {
            score += Math.max(1, 4 - rank);
            why.push('docs search');
        }
        if (!score) continue;
        if (q.length > 1 && q.every((t) => covered.has(t))) score += 4;
        score += 2 * covered.size;
        out.push({ pattern: p, score: Math.round(score * 10) / 10, why: [...new Set(why)] });
    }
    out.sort((a, b) => b.score - a.score || a.pattern.id.localeCompare(b.pattern.id));
    const limit = Math.max(1, Math.min(8, o.limit || 5));
    if (aboutData) return out.slice(0, limit);
    // A UI question: UI patterns first, then the best data recipe (it says which tables and fields to use).
    const ui = out.filter((r) => r.pattern.area !== 'data');
    const recipe = out.find((r) => r.pattern.area === 'data');
    if (!recipe) return ui.slice(0, limit);
    if (!ui.length) return [recipe];
    return [...ui.slice(0, Math.max(1, limit - 1)), recipe].slice(0, limit);
}

/** One find_pattern row. */
export interface PatternHit {
    id: string;
    title: string;
    area: string;
    why: string[];
    primitives: string[];
    data: unknown;
    options?: unknown;
    examples: PatternExample[];
    pitfalls: string[];
    source: Pattern['source'];
    /** How to read the whole pattern. */
    read: string;
}

/**
 * A ranked pattern as find_pattern returns it: the first 3 pitfalls, and how to read the rest.
 * @param r the ranked pattern
 */
export function patternHit(r: RankedPattern): PatternHit {
    const p = r.pattern;
    return {
        id: p.id,
        title: p.title,
        area: p.area,
        why: r.why,
        primitives: p.primitives,
        data: p.data,
        ...(p.options ? { options: p.options } : {}),
        examples: p.examples,
        pitfalls: p.pitfalls.slice(0, 3).map((x) => cut(x, 300)),
        source: p.source,
        read: p.source === 'instance' ? `read_doc ${p.path}` : `read_file ${p.path}`,
    };
}

/** find_pattern's result. */
export interface FindPatternResult {
    intent: string;
    patterns: PatternHit[];
    /** How many patterns were searched (instance + workspace). */
    searched: number;
    note?: string;
}

/**
 * find_pattern: the instance's patterns collection plus the workspace's patterns/, ranked for an intent.
 * @param client the Forge client
 * @param o intent, area, limit and the workspace folder
 * @returns the ranked patterns
 */
export async function findPatterns(
    client: ForgeClient,
    o: { intent: string; area?: string; limit?: number; dir?: string; refresh?: boolean }
): Promise<FindPatternResult> {
    const info = await instanceInfo(client);
    const local = workspacePatterns(o.dir || '');
    let remote: Pattern[] = [];
    let docHits: string[] = [];
    let note: string | undefined;
    if (hasFeature(info, 'patterns')) {
        const [loaded, hits] = await Promise.all([
            loadInstancePatterns(client, { dir: o.dir, info, refresh: o.refresh }),
            client
                .get('/docs/search', { q: o.intent, collection: 'patterns', limit: 10 })
                .then((r: any) => (Array.isArray(r) ? r.map((x: any) => String(x.path)) : []))
                .catch(() => [] as string[]),
        ]);
        remote = loaded.patterns;
        docHits = hits;
    } else
        note =
            'This instance has no patterns collection (React Portal before 1.74)' +
            (local.length ? '; only the workspace patterns/ were searched.' : '.') +
            ' Look at real pages instead: get_portal sp, then show_example { portal, page }.';
    // A workspace pattern with an instance pattern's id replaces it (the project's own version wins).
    const ids = new Set(local.map((p) => p.id));
    const all = [...local, ...remote.filter((p) => !ids.has(p.id))];
    const ranked = rankPatterns(all, o.intent, { area: o.area, docHits, limit: o.limit });
    return {
        intent: o.intent,
        patterns: ranked.map(patternHit),
        searched: all.length,
        ...(note ? { note } : !ranked.length ? { note: 'No pattern matches: try other words, or omit area.' } : {}),
    };
}

/**
 * Finds one pattern by id (workspace first, then the instance).
 * @param client the Forge client
 * @param id the pattern id
 * @param dir the workspace
 * @returns the pattern, or null
 */
export async function getPattern(client: ForgeClient, id: string, dir = ''): Promise<Pattern | null> {
    const want = String(id).replace(/^pat\//, '');
    const local = workspacePatterns(dir).find((p) => p.id === want);
    if (local) return local;
    const info = await instanceInfo(client);
    if (!hasFeature(info, 'patterns')) return null;
    const { patterns } = await loadInstancePatterns(client, { dir, info });
    return patterns.find((p) => p.id === want) || null;
}

/* ---------------- orientation blocks ---------------- */

/** An example as "portal:page". */
const ex = (p: Pattern) => (p.examples[0] ? `${p.examples[0].portal}:${p.examples[0].page}` : '');

/**
 * The orientation's pattern index: every UI pattern (data recipes go to their own block) with one line and its
 * first example page, shortened until it fits the budget.
 * @param patterns the patterns (sorted by id)
 * @param budgetChars the block's budget in characters
 * @returns the summary and the full text (--topic patterns)
 */
export function patternIndexText(patterns: Pattern[], budgetChars: number): { text: string; full: string } {
    const ui = patterns.filter((p) => p.area !== 'data');
    const tail =
        'Before you build a page or a component: `find_pattern <what you build>`, then `show_example { pattern }` ' +
        '(CLI: `rpf patterns <intent>`, `rpf patterns show <id>`). Whole pattern: `read_doc pat/<id>`.';
    const render = (withIntents: boolean, withExample: boolean) =>
        ui
            .map((p) => {
                const bits = [`- \`${p.id}\` ${p.title}`];
                if (withIntents && p.intents.length) bits.push(`(${p.intents.slice(0, 3).join(', ')})`);
                if (withExample && ex(p)) bits.push(`· ${ex(p)}`);
                return bits.join(' ');
            })
            .join('\n');
    let body = render(true, true);
    if (body.length + tail.length > budgetChars) body = render(false, true);
    if (body.length + tail.length > budgetChars) body = render(false, false);
    if (body.length + tail.length > budgetChars) body = ui.map((p) => `\`${p.id}\``).join(', ');
    const count = `${ui.length} pattern${ui.length === 1 ? '' : 's'}`;
    const text = (ui.length ? `${count}:\n${body}\n` : 'No UI patterns yet.\n') + tail;
    const full = patterns
        .map(
            (p) =>
                `## ${p.id}: ${p.title}\n\nArea: ${p.area || '—'}. For: ${p.intents.join(', ') || '—'}.\n` +
                `Primitives: ${p.primitives.join(', ') || '—'}.\n` +
                `Examples: ${p.examples.map((e) => `${e.portal}:${e.page}${e.note ? ` (${e.note})` : ''}`).join('; ') || '—'}.` +
                (p.pitfalls.length ? `\nPitfalls:\n${p.pitfalls.map((x) => `- ${x}`).join('\n')}` : '')
        )
        .join('\n\n');
    return { text, full };
}

/**
 * The orientation's data recipes: the patterns of area `data` with their tables.
 * @param patterns the patterns
 * @param budgetChars the block's budget in characters
 * @returns the summary
 */
export function recipesText(patterns: Pattern[], budgetChars: number): string {
    const data = patterns.filter((p) => p.area === 'data');
    const tail =
        'Check a table and a query before you use them: `data_find_tables`, `describe_table`, `data_query` (it ' +
        'flags fields that do not exist, which the platform drops silently). Recipe: `read_doc pat/<id>`.';
    if (!data.length) return 'No data recipes on this instance yet.\n' + tail;
    const line = (p: Pattern, tables: boolean) => {
        const d: any = p.data && typeof p.data === 'object' ? p.data : {};
        const t = strings(d.tables).slice(0, 4);
        return `- \`${p.id}\` ${p.title}${tables && t.length ? ` (${t.join(', ')})` : ''}`;
    };
    let body = data.map((p) => line(p, true)).join('\n');
    if (body.length + tail.length > budgetChars) body = data.map((p) => line(p, false)).join('\n');
    if (body.length + tail.length > budgetChars) body = data.map((p) => `\`${p.id}\``).join(', ');
    return body + '\n' + tail;
}
