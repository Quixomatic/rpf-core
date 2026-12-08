import { createHash } from 'node:crypto';
import type { ForgeClient } from '#src/client.ts';
import { kitModules } from '#src/orient.ts';
import {
    DISCOVERY_TTL_MS,
    cacheFile,
    cut,
    fallbackNote,
    hasFeature,
    instanceInfo,
    readCache,
    tokens,
    writeCache,
    type InstanceInfo,
} from './instance.ts';

/**
 * The primitive catalog (.plans/forge-portal-builder.md §4.2): the host kit plus every active component record, with
 * exports, props / option keys, area and where-used counts, from GET /catalog (React Portal 1.74+), cached in
 * .forge/catalog.json keyed by the instance and its React Portal version. Older instances get a fallback catalog
 * from rpf's bundled host-kit manifest (module ids only) and GET /components. search_catalog ranks it with tokens and
 * a small synonym list, so "modal" finds components:dialog and "grid of records" finds app/data-table.
 */

/** One catalog entry, host-kit module or component record, in one shape. */
export interface CatalogEntry {
    /** components:dialog for the kit, the uniqueId (app/list-view) for records. */
    id: string;
    /** host-kit, or the record's kind (widget, primitive, block, layout, utility). */
    kind: string;
    name: string;
    area: string;
    summary: string;
    /** Export names. */
    exports: string[];
    /** The kit module's main props, a record's option keys. */
    keys: string[];
    usedOn?: number;
    scope?: string;
    buildState?: string;
    placeable?: boolean;
}

/** The catalog as the tools use it. */
export interface Catalog {
    /** instance: GET /catalog; fallback: the bundled kit manifest + GET /components. */
    source: 'instance' | 'fallback';
    reactPortal: string;
    hash: string;
    entries: CatalogEntry[];
    note?: string;
    /** The instance's search synonyms (React Portal 1.90+, GET /catalog); searchCatalog falls back to its own. */
    synonyms?: string[][];
    /** The instance's whole-query phrase groups (same). */
    phrases?: string[][];
}

/** React Portal's own scope: its pieces rank first at equal matches and are summarized by area. */
const RP_SCOPE = 'x_312987_portal';

/** What GET /components honors. */
const COMPONENT_LIMIT = 300;

/**
 * A summary that only repeats the import specifier (the manifest's fallback for records without a description) says
 * nothing: dropped.
 */
const usefulSummary = (s: unknown, id: string) => {
    const t = cut(s, 240);
    return t === `components:${id}` || t === `utilities:${id}` ? '' : t;
};

/**
 * Normalizes GET /catalog.
 * @param raw the route's data ({ reactPortal, hash, hostKit, components })
 * @returns the catalog
 */
export function normalizeCatalog(raw: any): Catalog {
    const entries: CatalogEntry[] = [];
    for (const h of Array.isArray(raw && raw.hostKit) ? raw.hostKit : []) {
        if (!h || !h.id) continue;
        entries.push({
            id: String(h.id),
            kind: 'host-kit',
            name: String(h.name || h.id),
            area: String(h.area || ''),
            summary: cut(h.summary, 240),
            exports: (Array.isArray(h.exports) ? h.exports : []).map((e: any) => String(e && e.name ? e.name : e)),
            keys: (Array.isArray(h.props) ? h.props : []).map(String),
        });
    }
    for (const c of Array.isArray(raw && raw.components) ? raw.components : []) {
        if (!c || !c.uniqueId) continue;
        entries.push({
            id: String(c.uniqueId),
            kind: String(c.kind || 'unknown'),
            name: String(c.name || c.uniqueId),
            area: String(c.area || ''),
            summary: usefulSummary(c.summary, String(c.uniqueId)),
            exports: (Array.isArray(c.exports) ? c.exports : []).map(String),
            keys: (Array.isArray(c.optionKeys) ? c.optionKeys : []).map(String),
            usedOn: Number(c.usedOn) || 0,
            scope: c.scope ? String(c.scope) : undefined,
            buildState: c.buildState ? String(c.buildState) : undefined,
            placeable: c.placeable === undefined ? undefined : !!c.placeable,
        });
    }
    const groups = (v: unknown): string[][] | undefined =>
        Array.isArray(v) && v.length && v.every((g) => Array.isArray(g) && g.every((w) => typeof w === 'string'))
            ? (v as string[][])
            : undefined;
    const synonyms = groups(raw && raw.synonyms);
    const phrases = groups(raw && raw.phrases);
    return {
        source: 'instance',
        reactPortal: String((raw && raw.reactPortal) || ''),
        hash: String((raw && raw.hash) || hashOf(entries)),
        entries,
        ...(synonyms ? { synonyms } : {}),
        ...(phrases ? { phrases } : {}),
    };
}

/** A short content hash. */
const hashOf = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 16);

/**
 * The fallback catalog for instances without GET /catalog: the host kit's module ids from rpf's bundled kit manifest
 * (no summaries or exports: lookup_api has them) and the component records from GET /components.
 * @param components GET /components rows
 * @param kit the kit's module specifiers
 * @param reactPortal the instance's version
 * @returns the catalog
 */
export function fallbackCatalog(components: any[], kit: string[], reactPortal: string): Catalog {
    const entries: CatalogEntry[] = kit.map((id) => {
        const base = id.replace(/^(components|utilities):/, '');
        return {
            id,
            kind: 'host-kit',
            name: base.replace(/(^|-)([a-z])/g, (_m, d: string, c: string) => (d ? ' ' : '') + c.toUpperCase()),
            area: '',
            summary: '',
            exports: [],
            keys: [],
        };
    });
    for (const c of Array.isArray(components) ? components : []) {
        if (!c || !c.uniqueId) continue;
        entries.push({
            id: String(c.uniqueId),
            kind: String(c.kind || 'unknown'),
            name: String(c.name || c.uniqueId),
            area: String(c.uniqueId).split('/')[0] === 'app' ? '' : String(c.uniqueId).split('/')[0]!,
            summary: cut(String(c.description || '').split(/(?<=\.)\s/)[0], 240),
            exports: [],
            keys: (Array.isArray(c.optionKeys) ? c.optionKeys : []).map(String),
            buildState: c.buildState ? String(c.buildState) : undefined,
            placeable: c.placeable === undefined ? undefined : !!c.placeable,
        });
    }
    return {
        source: 'fallback',
        reactPortal,
        hash: hashOf(entries),
        entries,
        note: fallbackNote(
            'catalog',
            `the catalog is rpf's bundled host-kit list plus GET /components (up to ${COMPONENT_LIMIT}): no areas, exports or where-used counts. lookup_api <module> has a kit module's exports.`
        ),
    };
}

/**
 * The catalog of the instance (cached in .forge/catalog.json in a workspace, else rpf's home, for 6 hours per
 * instance and React Portal version): GET /catalog, or the fallback catalog on older instances.
 * @param client the Forge client
 * @param o the workspace (cache), the instance facts, refresh (skip the cache) and the kit manifest path
 * @returns the catalog
 */
export async function loadCatalog(
    client: ForgeClient,
    o: { dir?: string; info?: InstanceInfo; refresh?: boolean; kitManifest?: string } = {}
): Promise<Catalog> {
    const info = o.info || (await instanceInfo(client));
    const live = hasFeature(info, 'catalog');
    const file = cacheFile('catalog.json', o.dir || '', client.instance);
    const key = `${client.instance}|${info.reactPortal}|${live ? 'instance' : 'fallback'}`;
    if (!o.refresh) {
        const hit = readCache<Catalog>(file, key, DISCOVERY_TTL_MS);
        if (hit) return hit;
    }
    const cat = live
        ? normalizeCatalog(await client.get('/catalog'))
        : fallbackCatalog(
              await client.get('/components', { limit: COMPONENT_LIMIT }),
              kitModules(o.kitManifest),
              info.reactPortal
          );
    writeCache(file, key, cat);
    return cat;
}

/* ---------------- search ---------------- */

/**
 * Words people use for the same piece (bundled, small on purpose): every word of a group finds the others. A query
 * word matches its own spelling at full weight and a synonym at 0.7.
 */
export const CATALOG_SYNONYMS: string[][] = [
    ['grid', 'table', 'datatable', 'list', 'record list', 'rows'],
    ['modal', 'dialog', 'popup', 'lightbox'],
    ['drawer', 'sheet', 'flyout', 'side panel', 'offcanvas'],
    ['kanban', 'board', 'swimlane', 'lane'],
    ['toast', 'sonner', 'snackbar', 'notify'],
    ['dropdown', 'select', 'picker', 'combobox', 'menu'],
    ['tooltip', 'hint', 'hover card', 'popover'],
    ['tab', 'tabs', 'tabbed'],
    ['accordion', 'collapsible', 'expander', 'disclosure'],
    ['chart', 'graph', 'plot', 'visualization', 'analytics'],
    ['badge', 'pill', 'tag', 'chip', 'label'],
    ['spinner', 'loading', 'skeleton', 'loader', 'progress'],
    ['date', 'calendar', 'datepicker', 'date picker', 'schedule'],
    ['editor', 'wysiwyg', 'rich text', 'richtext'],
    ['code', 'code editor', 'syntax'],
    ['stepper', 'wizard', 'steps'],
    ['toggle', 'switch', 'checkbox'],
    ['card', 'tile', 'panel'],
    ['avatar', 'profile picture', 'user photo'],
    ['upload', 'attachment', 'file', 'dropzone'],
    ['timeline', 'activity', 'history', 'feed', 'journal'],
    ['search', 'find', 'lookup', 'filter'],
    ['form', 'fields', 'input'],
    ['approval', 'approve', 'reject'],
    ['notification', 'bell', 'alert', 'inbox'],
    ['header', 'navbar', 'top bar', 'app bar'],
    ['sidebar', 'nav', 'navigation', 'side nav'],
    ['layout', 'shell', 'frame', 'template'],
    ['breadcrumb', 'breadcrumbs', 'trail'],
    ['empty', 'empty state', 'placeholder', 'no data'],
    ['kb', 'knowledge', 'article', 'faq'],
    ['catalog', 'service catalog', 'request item', 'order'],
    ['cart', 'basket', 'checkout'],
    ['chat', 'conversation', 'messenger', 'virtual agent'],
    ['split', 'resizable', 'splitter', 'pane'],
    ['columns', 'grid layout', 'stack', 'row'],
];

/**
 * Whole-query phrases people use for the same piece: a query that is one of these (after stop words) also matches the
 * others as a whole id or name ("grid of records" → app/data-table, app/list-view).
 */
export const CATALOG_PHRASES: string[][] = [
    ['data table', 'list view', 'record list', 'grid record', 'record grid', 'record table', 'table record'],
    ['date picker', 'date range picker', 'calendar picker'],
    ['rich text', 'rich text editor', 'text editor', 'wysiwyg editor'],
    ['side panel', 'drawer panel', 'slide over'],
];

/** Words that say nothing about the piece ("a grid of records" is about grid and record). */
const QUERY_STOP = new Set(['a', 'an', 'the', 'of', 'for', 'to', 'with', 'and', 'or', 'in', 'on', 'that', 'show']);

/** A synonym's weight against the query's own word. */
const SYNONYM_WEIGHT = 0.7;

/**
 * The forms of one query word: itself (weight 1), then every synonym's tokens (0.7).
 * @param word a query token
 * @param synonyms the synonym groups (the instance's when it sends them, else CATALOG_SYNONYMS)
 * @returns [token, weight] pairs (multi-word synonyms as space-joined token strings)
 */
function forms(word: string, synonyms: string[][]): [string, number][] {
    const out: [string, number][] = [[word, 1]];
    for (const group of synonyms) {
        const toks = group.map((g) => tokens(g).join(' '));
        if (!toks.includes(word)) continue;
        for (const t of toks) if (t !== word && !out.some((o) => o[0] === t)) out.push([t, SYNONYM_WEIGHT]);
    }
    return out;
}

/** The id's meaningful words: no kit prefix (components:, utilities:) and no namespace. */
function idWords(e: CatalogEntry): string[] {
    const base = e.kind === 'host-kit' ? e.id.replace(/^[a-z]+:/, '') : e.id.split('/').slice(1).join('/') || e.id;
    return tokens(base.replace(/^[a-z]+:/, ''));
}

/** One search_catalog row. */
export interface CatalogHit {
    id: string;
    kind: string;
    name: string;
    area?: string;
    summary?: string;
    exports?: string[];
    optionKeys?: string[];
    props?: string[];
    usedOn?: number;
    /** How code uses it: the import specifier, or "placed" for widgets and layouts. */
    use: string;
    why: string[];
    score: number;
}

/**
 * How code uses an entry.
 * @param e the entry
 * @returns the import specifier, or how it's placed
 */
export function useOf(e: CatalogEntry): string {
    if (e.kind === 'host-kit') return `import from '${e.id}'`;
    if (e.kind === 'utility') return `import from 'utilities:${e.id}'`;
    if (e.kind === 'widget' || e.kind === 'layout')
        return e.kind === 'layout' ? 'a page layout (portal.mjs layout)' : 'placed on a page (portal.mjs placements)';
    return `import from 'components:${e.id}'`;
}

/**
 * Ranks the catalog for a query: per query word, its best field (exact name or id 12, id word 8, name word 7, export
 * 5, area 4, summary 2, option or prop 1), a synonym at 0.7; a whole-id or whole-name match of the query +6, of a
 * phrase synonym +10; every query word covered +3; placements add up to 2; React Portal's own pieces +2.
 * @param cat the catalog
 * @param o query, kind (host-kit or a record kind), area, limit (default 10, at most 30)
 * @returns the ranked hits
 */
export function searchCatalog(
    cat: Catalog,
    o: { query: string; kind?: string; area?: string; limit?: number }
): CatalogHit[] {
    const q = [...new Set(tokens(o.query).filter((t) => !QUERY_STOP.has(t)))];
    const joined = q.join(' ');
    // The other phrases of a phrase group the whole query belongs to.
    // The instance's synonyms (React Portal's scripts/docs-api/synonyms.json, so the Studio Library and this search
    // agree); rpf's own copy is the fallback for older instances.
    const synonyms = cat.synonyms && cat.synonyms.length ? cat.synonyms : CATALOG_SYNONYMS;
    const phrases = cat.phrases && cat.phrases.length ? cat.phrases : CATALOG_PHRASES;
    const alts = phrases.flatMap((g) => {
        const toks = g.map((m) => tokens(m).join(' '));
        return toks.includes(joined) ? toks.filter((t) => t !== joined) : [];
    });
    const out: CatalogHit[] = [];
    for (const e of cat.entries) {
        if (o.kind && e.kind !== o.kind) continue;
        if (o.area && e.area !== o.area) continue;
        const idw = idWords(e);
        const fields: [string, string[], number][] = [
            ['id', idw, 8],
            ['name', tokens(e.name), 7],
            ['exports', e.exports.flatMap((x) => tokens(x)), 5],
            ['area', tokens(e.area), 4],
            ['summary', tokens(e.summary), 2],
            [e.kind === 'host-kit' ? 'props' : 'options', e.keys.flatMap((x) => tokens(x)), 1],
        ];
        const sets = fields.map(([, w]) => new Set(w));
        const whole = [idw.join(' '), tokens(e.name).join(' ')];
        let score = 0;
        let covered = 0;
        const why: string[] = [];
        for (const word of q) {
            let best = 0;
            let label = '';
            for (const [form, weight] of forms(word, synonyms)) {
                const parts = form.split(' ');
                // A multi-word synonym ("side panel") matches the id or name as a phrase.
                if (parts.length > 1) {
                    if (whole.some((w) => (' ' + w + ' ').includes(' ' + form + ' ')) && 8 * weight > best) {
                        best = 8 * weight;
                        label = `id or name: ${form}`;
                    }
                    continue;
                }
                if (whole.includes(form) && 12 * weight > best) {
                    best = 12 * weight;
                    label = `name: ${form}`;
                    continue;
                }
                fields.forEach(([name, , w], i) => {
                    if (sets[i]!.has(form) && w * weight > best) {
                        best = w * weight;
                        label = `${name}: ${form}`;
                    }
                });
            }
            if (best) {
                score += best;
                covered++;
                why.push(label + (label.endsWith(': ' + word) ? '' : ` (for "${word}")`));
            }
        }
        const alt = alts.find((x) => whole.includes(x));
        if (alt) {
            score += 10;
            why.push(`name: ${alt} (for "${o.query}")`);
        }
        if (!score) continue;
        if (q.length > 1 && whole.includes(joined)) score += 6;
        if (q.length > 1 && covered === q.length) score += 3;
        if (e.usedOn) score += Math.min(2, Math.log2(1 + e.usedOn) / 2);
        // React Portal's own pieces (the kit, its records) before another app's look-alike at the same match.
        if (e.kind === 'host-kit' || e.scope === RP_SCOPE) score += 2;
        out.push({
            id: e.id,
            kind: e.kind,
            name: e.name,
            ...(e.area ? { area: e.area } : {}),
            ...(e.summary ? { summary: e.summary } : {}),
            ...(e.exports.length ? { exports: e.exports.slice(0, 12) } : {}),
            ...(e.keys.length ? { [e.kind === 'host-kit' ? 'props' : 'optionKeys']: e.keys.slice(0, 15) } : {}),
            ...(e.usedOn !== undefined ? { usedOn: e.usedOn } : {}),
            use: useOf(e),
            why,
            score: Math.round(score * 10) / 10,
        });
    }
    out.sort((a, b) => b.score - a.score || (b.usedOn || 0) - (a.usedOn || 0) || a.id.localeCompare(b.id));
    return out.slice(0, Math.max(1, Math.min(30, o.limit || 10)));
}

/** search_catalog's result. */
export interface SearchCatalogResult {
    query: string;
    source: Catalog['source'];
    reactPortal: string;
    results: CatalogHit[];
    next: string;
    note?: string;
}

/**
 * search_catalog: the cached catalog, ranked.
 * @param client the Forge client
 * @param o query, kind, area, limit, the workspace and refresh
 * @returns the hits, with what to call next
 */
export async function searchCatalogLive(
    client: ForgeClient,
    o: { query: string; kind?: string; area?: string; limit?: number; dir?: string; refresh?: boolean }
): Promise<SearchCatalogResult> {
    const cat = await loadCatalog(client, { dir: o.dir, refresh: o.refresh });
    const results = searchCatalog(cat, o);
    return {
        query: o.query,
        source: cat.source,
        reactPortal: cat.reactPortal,
        results,
        next: 'lookup_api <id> for exports and props (kit modules, primitives, utilities); describe_component <id> for options and regions; where_used <id> for real placements.',
        ...(cat.note ? { note: cat.note } : {}),
        ...(!results.length
            ? { note: (cat.note ? cat.note + ' ' : '') + 'Nothing matches: try fewer or other words.' }
            : {}),
    };
}

/* ---------------- orientation summary ---------------- */

/**
 * The orientation's catalog summary from GET /catalog: counts, the workspace app's own components, the most placed
 * React Portal pieces per area, other apps by namespace and the host kit, shortened until it fits the budget.
 * @param cat the catalog (source instance)
 * @param appNs the workspace app's scope ('' for none)
 * @param budgetChars the block's budget in characters
 * @returns the summary and the full list (--topic catalog)
 */
export function catalogSummaryText(cat: Catalog, appNs: string, budgetChars: number): { text: string; full: string } {
    const kit = cat.entries.filter((e) => e.kind === 'host-kit');
    const comps = cat.entries.filter((e) => e.kind !== 'host-kit');
    const byKind: Record<string, number> = {};
    for (const c of comps) byKind[c.kind] = (byKind[c.kind] || 0) + 1;
    const counts = (o: Record<string, number>) =>
        Object.entries(o)
            .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
            .map(([k, n]) => `${k} ${n}`)
            .join(', ');
    const own = comps.filter((c) => c.scope === RP_SCOPE || (!c.scope && c.id.startsWith('app/')));
    const areas: Record<string, CatalogEntry[]> = {};
    for (const c of own) if (c.area) (areas[c.area] = areas[c.area] || []).push(c);
    const others: Record<string, number> = {};
    for (const c of comps) if (!own.includes(c)) others[c.id.split('/')[0]!] = (others[c.id.split('/')[0]!] || 0) + 1;
    const head = [
        `- On the instance (React Portal ${cat.reactPortal || '?'} catalog): ${kit.length} host-kit modules, ${comps.length} active components (${counts(byKind)})`,
    ];
    if (appNs) {
        const mine = comps.filter((c) => c.id.startsWith(appNs + '/'));
        if (mine.length)
            head.push(
                `- This app's (${appNs}): ${mine
                    .slice(0, 15)
                    .map((c) => `${c.id} (${c.kind})`)
                    .join(', ')}${mine.length > 15 ? ', …' : ''}`
            );
    }
    const tail = [
        `- Host kit (import as written, \`components:<name>\`): ${kit.map((k) => k.id.replace(/^components:/, '')).join(', ')}`,
        '- Find more: `search_catalog <words>` (synonyms: "modal" finds dialog), `where_used <id>` (real placements), `lookup_api <id>`, `describe_component <id>` (CLI: `rpf catalog <words>`, `rpf usage <id>`, `rpf api <id>`).',
    ];
    if (Object.keys(others).length) tail.unshift(`- Other apps (by namespace): ${counts(others)}`);
    // Demo and gallery components are placed on demo pages, so "most placed" would list them first: never key pieces.
    const DEMO_ID = /(^|[/-])(demo|gallery|probe|test)s?($|-)/;
    const areaLines = (per: number) =>
        Object.keys(areas)
            .sort((a, b) => areas[b]!.length - areas[a]!.length || a.localeCompare(b))
            .map((a) => {
                const top = areas[a]!.filter((c) => !DEMO_ID.test(c.id))
                    .sort((x, y) => (y.usedOn || 0) - (x.usedOn || 0) || x.id.localeCompare(y.id))
                    .slice(0, per)
                    .map((c) => `${c.id}${c.kind === 'widget' ? '' : ` (${c.kind})`}`);
                return `  - ${a} (${areas[a]!.length}): ${top.join(', ')}${areas[a]!.length > per ? ', …' : ''}`;
            });
    const build = (per: number) =>
        [...head, `- React Portal pieces by area, most placed first:`, ...areaLines(per), ...tail].join('\n');
    let text = build(5);
    for (let per = 4; per >= 1 && text.length > budgetChars; per--) text = build(per);
    const full = cat.entries
        .map(
            (e) =>
                `- ${e.id} (${e.kind}${e.area ? `, ${e.area}` : ''}${e.usedOn ? `, used ${e.usedOn}×` : ''})${e.summary ? `: ${cut(e.summary, 140)}` : ''}`
        )
        .join('\n');
    return { text, full };
}
