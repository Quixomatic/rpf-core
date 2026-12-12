import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ForgeClient } from './client.ts';
import { checkForgeApi } from './compat.ts';
import { readGuide } from './guides.ts';
import { appKind, appLabel, isGlobalKind } from './apps.ts';
import { workspaceNamespace } from './create/scaffold.ts';
import { exampleCompat, listExamples } from './examples.ts';
import { isComponentManifest, readManifest } from './workspace/manifest.ts';
import { localComponentIds } from './workspace/tracked.ts';
import { readDevSession } from './dev/agent.ts';
import { FORGE_DIR } from './workspace/layout.ts';
import { catalogSummaryText, loadCatalog, type Catalog } from './discover/catalog.ts';
import {
    loadInstancePatterns,
    patternIndexText,
    recipesText,
    workspacePatterns,
    type Pattern,
} from './discover/patterns.ts';
import { rememberStatus } from './discover/instance.ts';

/**
 * Orientation (.plans/forge-portal-builder.md §2): what an agent needs before it touches a React Portal workspace,
 * in one compact document. One function, three front ends: `rpf orient`, the MCP `orientation` tool and Forge's
 * system prompt layer 2 (so Claude Code with the CLI or MCP gets exactly what Forge's agent gets).
 *
 * Blocks: the hard rules, the workspace, the instance, the component anatomy card, the examples index, a catalog
 * summary (GET /catalog on instances with the `catalog` feature, else counts from GET /components and rpf's bundled
 * list), the pattern index and data recipes (the instance's patterns collection plus the workspace's patterns/, or a
 * pointer to real pages on older instances), and a reading list. The rules
 * and the anatomy card are extracted from the bundled skill files (forge-core/guides), so they can't drift from what
 * `rpf skills` installs. Nothing volatile (times, ports) goes into the text Forge uses, so its prompt prefix stays
 * byte-identical and cacheable.
 */

/** The block ids, in render order (also the `topic` values). */
export const ORIENT_TOPICS = [
    'rules',
    'workspace',
    'instance',
    'anatomy',
    'examples',
    'catalog',
    'patterns',
    'recipes',
    'reading',
] as const;
export type OrientTopic = (typeof ORIENT_TOPICS)[number];

/** Token budgets per block (the plan's §2.3 table; reading carries the where-to-look map too). */
export const ORIENT_BUDGETS: Record<OrientTopic, number> = {
    rules: 600,
    workspace: 200,
    instance: 150,
    anatomy: 900,
    examples: 300,
    catalog: 1200,
    patterns: 800,
    recipes: 300,
    reading: 300,
};

/** The whole document's budget (§2.3: total ≤ 4.7k tokens). */
export const ORIENT_TOTAL_BUDGET = 4700;

/** A rough token count (4 characters a token: good enough for budgets, never for billing). */
export const approxTokens = (s: string) => Math.ceil(String(s || '').length / 4);

/** One block of the orientation. */
export interface OrientBlock {
    id: OrientTopic;
    title: string;
    /** The summary that goes into the orientation. */
    text: string;
    /** The expanded text (`--topic`), when there is more than the summary. */
    full?: string;
}

/** The orientation of one workspace against one instance. */
export interface Orientation {
    rpf: string;
    /** The instance's React Portal version (null: unknown or unreachable). */
    reactPortal: string | null;
    /** The cache key: rpf version + instance version, features and user (+ catalog hash when fetched). */
    key: string;
    blocks: OrientBlock[];
}

/** Options of {@link orient}. */
export interface OrientOptions {
    /** rpf's version (part of the cache key and the header). */
    rpfVersion: string;
    /** The workspace folder ('' or absent: none). */
    dir?: string;
    /** The Forge API client (null: offline, the instance block says so). */
    client?: ForgeClient | null;
    /**
     * forge: the text goes into a cached system prompt, so volatile facts (the dev server URL) stay out and tool
     * names are the MCP ones. cli / mcp: the dev server is reported.
     */
    surface?: 'cli' | 'mcp' | 'forge';
    /** Use and write the workspace cache (.forge/orientation.json); default true. */
    cache?: boolean;
    /** The dev host's kit-manifest.json (default: found next to the build or the dev-host package). */
    kitManifest?: string;
}

/* ---------------- extraction from the bundled guides ---------------- */

/**
 * A `## <heading>` section of a Markdown text, without the heading line.
 * @param text the Markdown
 * @param heading a regex source matched against the heading text (case-insensitive)
 * @returns the section body, trimmed ('' when absent)
 */
export function markdownSection(text: string, heading: string): string {
    const re = new RegExp(`^##\\s+(?:${heading})[^\\n]*\\n([\\s\\S]*?)(?=^##\\s|(?![\\s\\S]))`, 'im');
    const m = re.exec(String(text || ''));
    return m ? m[1]!.trim() : '';
}

/**
 * The hard rules from the skill's summary section (the same text Forge's prompt has used), minus the link into the
 * reference folder, led by the two rules every task needs first.
 * @param skill the react-portal SKILL.md text
 * @returns the rules block
 */
export function rulesText(skill: string): string {
    const body = markdownSection(skill, '\\d*\\.?\\s*The hard rules')
        .split('\n')
        .filter((l) => !/^Details and reasons in \[/.test(l.trim()))
        .join('\n')
        .trim();
    const lead = [
        '- **Reuse before you invent.** Before a page or a component: `find_pattern`, then `show_example`, then',
        "  `search_catalog` (catalog below, `examples`); a new component needs a reason the pattern can't cover.",
        '- **Look it up before importing.** Every `components:` / `utilities:` / `@portal/runtime` import: `lookup_api`.',
        '- **New components start from `scaffold_component`** (CLI: `rpf new component`), never from a blank file.',
    ].join('\n');
    return body ? `${lead}\n${body}` : lead;
}

/**
 * The anatomy card from components.md (its "The anatomy card" section).
 * @param componentsMd the components.md text
 * @returns the card ('' when the section is missing)
 */
export function anatomyText(componentsMd: string): string {
    return markdownSection(componentsMd, 'The anatomy card');
}

/* ---------------- blocks ---------------- */

/** The workspace block: kind, portal, app, update set, pages, local components, references, dev server. */
function workspaceBlock(dir: string, surface: string): OrientBlock {
    const title = 'Workspace';
    if (!dir)
        return { id: 'workspace', title, text: 'No workspace here (no forge.workspace.json in this folder or above).' };
    let m: ReturnType<typeof readManifest> = null;
    try {
        m = readManifest(dir);
    } catch (e) {
        return { id: 'workspace', title, text: `forge.workspace.json can't be read: ${(e as Error).message}` };
    }
    if (!m) return { id: 'workspace', title, text: 'Not a React Portal workspace (no forge.workspace.json).' };
    const inst = Object.values(m.instances)[0];
    const comp = isComponentManifest(m);
    const lines: string[] = [];
    lines.push(`- Kind: ${comp ? 'component workspace (no portal.mjs; preview on the stage)' : 'portal workspace'}`);
    if (!comp && inst && inst.portal && inst.portal.slug) lines.push(`- Portal: ${inst.portal.slug}`);
    if (inst && inst.app && (inst.app.scope || inst.app.id)) {
        const kind = appKind(inst.app);
        lines.push(
            `- App: ${appLabel(inst.app)}${kind === 'scoped' ? ` (${inst.app.scope})` : ''}${isGlobalKind(kind) ? ` (sys_id ${inst.app.id}; server scripts run as ES5; pushes need a named update set of it)` : ''}`
        );
    }
    const ns = workspaceNamespace(dir);
    if (ns) lines.push(`- Component namespace: ${ns} (a bare key in new components becomes ${ns}/<key>)`);
    if (inst && inst.updateSet && inst.updateSet.name) lines.push(`- Update set: ${inst.updateSet.name}`);
    if (!comp) {
        try {
            const src = readFileSync(join(dir, 'portal.mjs'), 'utf8');
            const pages = (src.match(/^\s*route:\s*['"]/gm) || []).length;
            lines.push(`- Pages: ${pages} (grep \`route: '<name>'\` in portal.mjs to find one)`);
        } catch {
            lines.push('- portal.mjs: missing');
        }
    }
    const comps = localComponentIds(dir);
    const shown = comps.slice(0, 12);
    lines.push(
        `- Local components (${comps.length}): ${shown.join(', ') || 'none'}${comps.length > shown.length ? ', …' : ''}`
    );
    const refs = join(dir, 'references');
    if (existsSync(refs) && statSync(refs).isDirectory()) {
        const n = readdirSync(refs).filter((f) => !f.startsWith('.')).length;
        lines.push(`- References: ${n} item(s) in references/`);
    }
    if (surface !== 'forge') {
        const s = readDevSession(dir);
        lines.push(s ? `- Dev server: ${s.url} (rpf dev)` : '- Dev server: not running (rpf dev)');
    }
    return { id: 'workspace', title, text: lines.join('\n') };
}

/** The instance block from GET /status (never throws; unreachable is reported). */
function instanceBlock(status: any, error: string): OrientBlock {
    const title = 'Instance';
    if (!status)
        return {
            id: 'instance',
            title,
            text: `Not reachable${error ? `: ${error}` : ''}. Instance tools (docs, catalog, compile) won't work until it is; local files and examples still do.`,
        };
    const compat = checkForgeApi(status);
    const lines = [
        `- React Portal ${status.reactPortal || 'unknown'} · Forge API ${compat.level ?? 'unknown'} (${compat.state})`,
    ];
    if (status.enabled === false)
        lines.push(
            `- Forge is disabled on this instance (${status.property || 'the Forge switch'}): stop and tell the user.`
        );
    const features = Array.isArray(status.features) ? status.features.slice().sort() : [];
    if (features.length) lines.push(`- Features: ${features.join(', ')}`);
    if (status.user) {
        const caps = status.capabilities || {};
        const has = ['author', 'design', 'publish'].filter((c) => caps[c]);
        lines.push(`- User: ${status.user} (${has.length ? has.join(', ') : 'no Studio capabilities'})`);
    }
    if (status.globalHelpers) lines.push(`- Global Helpers ${status.globalHelpers}`);
    return { id: 'instance', title, text: lines.join('\n') };
}

/** The examples index: every example the instance can run, with what it teaches. */
function examplesBlock(reactPortal: string): OrientBlock {
    const all = listExamples();
    const usable = all.filter((e) => exampleCompat(e, reactPortal).ok);
    const lines = usable.map((e) => `- \`${e.id}\`${e.main ? ' (from)' : ''}: ${e.teaches}`);
    const skipped = all.length - usable.length;
    const text =
        (lines.join('\n') || 'No examples in this install.') +
        (skipped ? `\n- (${skipped} more need a newer React Portal)` : '') +
        '\nRead one: `examples { id }` (CLI: `rpf examples show <id>`). (from): start a component from it with ' +
        '`scaffold_component { id, from }` (CLI: `--from`).';
    const full = usable
        .map(
            (e) =>
                `## ${e.id}: ${e.title}\n\n${e.teaches}\n\nKind: ${e.kind}. Files:\n${e.files.map((f) => `- ${f}`).join('\n')}`
        )
        .join('\n\n');
    return { id: 'examples', title: 'Examples (rpf)', text, full };
}

/**
 * Key React Portal pieces per area, bundled with rpf as the fallback catalog until the instance serves its own
 * (`/catalog`, a later React Portal). Ids only: references, never source. rpf's tests check every id against the
 * API manifest.
 */
export const BUNDLED_CATALOG: [string, string][] = [
    [
        'Lists',
        'widgets app/list-view, app/list-card; app/data-table (RecordList), utilities:app/list-data, app/condition-builder',
    ],
    [
        'Record pages',
        'widgets app/record-header, app/record-form, app/record-tabs; app/form, app/field, app/record-card, app/quick-form',
    ],
    [
        'Related, files, activity',
        'widgets app/related-lists-card, app/attachments-card, app/activity-card; app/related-list, app/attachment-list, app/activity-stream',
    ],
    [
        'Home and search',
        'widgets app/hero-search, app/search-results, app/my-items, app/quick-links, app/kb-articles, app/catalog-tiles',
    ],
    [
        'Catalog and cart',
        'widgets app/catalog-item, app/catalog-browse, app/cart, app/cart-button; utilities:app/catalog, app/variable',
    ],
    ['Knowledge', 'widgets app/kb-home, app/kb-article, app/kb-search; utilities:app/knowledge'],
    ['Work views', 'widgets app/record-board, app/record-calendar, app/timeline-card, app/sla-card; app/visual-board'],
    [
        'Notifications, approvals',
        'widgets app/notification-bell, app/notification-feed, app/approval-summary; app/approval-item',
    ],
    [
        'Shell',
        'layouts app/app-shell, app/standard-layout, app/centered-layout, app/docs-layout; widgets app/app-header, app/app-sidebar, app/app-subheader; utilities:app/header-slots',
    ],
    ['Blocks', 'app/split, app/columns, app/grid, app/stack, app/section, app/container'],
    ['Dialogs, actions', 'app/confirm-dialog, app/field-dialog, app/action-bar; utilities:app/actions'],
    [
        'Charts, data',
        'components:chart, charts/data-chart, charts/score-tile, utilities:charts/analytics; utilities:app/graphql',
    ],
];

/** The kit manifest the host program registered (setKitManifest): the dev host build it ships or links. */
let registeredKitManifest = '';

/**
 * Registers where the dev host's kit-manifest.json is. The CLI does this at startup: it owns the dev host build
 * (assets/dev-host in the package, the linked @quixomatic/rpf-dev-host in a source run), which rpf-core can't find
 * on its own (it doesn't depend on the dev host).
 * @param file the kit-manifest.json path ('' to clear)
 */
export function setKitManifest(file: string): void {
    registeredKitManifest = file;
}

/**
 * The host kit's module specifiers from the dev host's kit-manifest.json (the kit rpf bundles).
 * @param file an explicit kit-manifest.json path
 * @returns the specifiers, sorted ([] when no manifest is found)
 */
export function kitModules(file?: string): string[] {
    const here = dirname(fileURLToPath(import.meta.url));
    // An explicit file, else the registered one, else the copy next to a bundle (<bundle>/../assets/dev-host).
    const candidates = file
        ? [file]
        : [registeredKitManifest, join(here, '..', 'assets', 'dev-host', 'kit-manifest.json')].filter(Boolean);
    for (const c of candidates) {
        try {
            if (!existsSync(c)) continue;
            const m = JSON.parse(readFileSync(c, 'utf8'));
            return Object.keys((m && m.specifiers) || {}).sort();
        } catch {
            // A broken manifest: try the next one.
        }
    }
    return [];
}

/** A compact summary of the instance's components (from GET /components). */
interface CatalogSummary {
    total: number;
    capped: boolean;
    byKind: Record<string, number>;
    byNamespace: Record<string, number>;
    /** uniqueId, kind and the description's first sentence, for --topic catalog. */
    items: { uniqueId: string; kind: string; summary: string }[];
    hash: string;
}

/** The limit GET /components honors. */
const COMPONENT_LIMIT = 300;

/**
 * Summarizes a GET /components result.
 * @param list the components
 * @returns counts per kind and namespace, the items and a content hash
 */
export function summarizeComponents(list: any[]): CatalogSummary {
    const byKind: Record<string, number> = {};
    const byNamespace: Record<string, number> = {};
    const items: CatalogSummary['items'] = [];
    for (const c of Array.isArray(list) ? list : []) {
        const uid = String((c && c.uniqueId) || '');
        if (!uid) continue;
        const kind = String(c.kind || 'unknown');
        byKind[kind] = (byKind[kind] || 0) + 1;
        const ns = uid.split('/')[0];
        byNamespace[ns] = (byNamespace[ns] || 0) + 1;
        const summary = String(c.description || '')
            .replace(/\s+/g, ' ')
            .split(/(?<=\.)\s/)[0]
            .slice(0, 140);
        items.push({ uniqueId: uid, kind, summary });
    }
    items.sort((a, b) => a.uniqueId.localeCompare(b.uniqueId));
    const hash = createHash('sha256').update(JSON.stringify(items)).digest('hex').slice(0, 16);
    return { total: items.length, capped: items.length >= COMPONENT_LIMIT, byKind, byNamespace, items, hash };
}

/** Counts as "a 12, b 3" (largest first, then by name). */
const counts = (o: Record<string, number>) =>
    Object.entries(o)
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .map(([k, n]) => `${k} ${n}`)
        .join(', ');

/** The catalog block: instance counts, the workspace app's own components, key pieces per area, the kit. */
function catalogBlock(summary: CatalogSummary | null, kit: string[], appNs: string): OrientBlock {
    const lines: string[] = [];
    if (summary) {
        lines.push(
            `- On the instance: ${summary.total}${summary.capped ? '+' : ''} active components (${counts(summary.byKind)}); namespaces: ${counts(summary.byNamespace)}`
        );
        if (appNs) {
            const own = summary.items.filter((i) => i.uniqueId.startsWith(appNs + '/'));
            if (own.length)
                lines.push(
                    `- This app's (${appNs}): ${own
                        .slice(0, 15)
                        .map((i) => `${i.uniqueId} (${i.kind})`)
                        .join(', ')}${own.length > 15 ? ', …' : ''}`
                );
        }
    } else lines.push('- Instance components: not fetched (instance unavailable); the list below is bundled with rpf.');
    lines.push(
        '- Key React Portal pieces (bundled with rpf; the instance may differ, check with `describe_component`):'
    );
    for (const [area, ids] of BUNDLED_CATALOG) lines.push(`  - ${area}: ${ids}`);
    if (kit.length)
        lines.push(
            `- Host kit (${kit.length} modules, import as written): ${kit.map((s) => s.replace(/^components:/, '')).join(', ')} (all \`components:<name>\` unless prefixed)`
        );
    lines.push(
        '- More: `search_catalog <words>`, `describe_component <id>`, `lookup_api <module>` (CLI: `rpf catalog`, `rpf api`).'
    );
    const full = summary
        ? summary.items.map((i) => `- ${i.uniqueId} (${i.kind})${i.summary ? `: ${i.summary}` : ''}`).join('\n')
        : undefined;
    return { id: 'catalog', title: 'Catalog summary', text: lines.join('\n'), full };
}

/** Characters a block may use (its token budget, with a margin for the rough count). */
const budgetChars = (id: OrientTopic) => ORIENT_BUDGETS[id] * 4 - 100;

/** The catalog block from GET /catalog (instances with the `catalog` feature). */
function liveCatalogBlock(cat: Catalog, appNs: string): OrientBlock {
    const { text, full } = catalogSummaryText(cat, appNs, budgetChars('catalog'));
    return { id: 'catalog', title: 'Catalog summary', text, full };
}

/**
 * The pattern index: the instance's patterns collection and the workspace's patterns/, else a pointer to real pages.
 * @param features the instance's features
 * @param patterns the loaded patterns (null when the instance has none or they couldn't be read)
 */
function patternsBlock(features: string[], patterns: Pattern[] | null): OrientBlock {
    if (patterns && patterns.length) {
        const { text, full } = patternIndexText(patterns, budgetChars('patterns'));
        return { id: 'patterns', title: 'Patterns', text, full };
    }
    const text = features.includes('patterns')
        ? 'This instance has a patterns collection, but it could not be read now: `find_pattern <what you build>` searches it (CLI: `rpf patterns <intent>`).'
        : "Not on this instance yet (React Portal ships its patterns collection in 1.74). Until then: the examples above for file formats, and real pages for structure: `get_portal sp`, then `show_example { portal, page }` shows how React Portal's own portals place these components.";
    return { id: 'patterns', title: 'Patterns', text };
}

/** The data recipes index: the patterns of area `data`, else the data tools. */
function recipesBlock(features: string[], patterns: Pattern[] | null): OrientBlock {
    if (patterns && patterns.some((p) => p.area === 'data'))
        return { id: 'recipes', title: 'Data recipes', text: recipesText(patterns, budgetChars('recipes')) };
    const text = features.includes('data-discovery')
        ? 'Before you use a table or a query: `data_find_tables <words>`, `describe_table <name>` (fields, types, choice labels), `data_query` (count and rows; it flags fields that do not exist, which the platform drops silently), `data_relations` (CLI: `rpf data tables|table|query|relations`). Read records in server.js with GlideRecordSecure as the visitor.'
        : 'Not on this instance yet. For a table: `describe_table <name>` (fields, types, choices); `data_query` reads rows through the Table API and checks every term; read records in server.js with GlideRecordSecure as the visitor; list pages filter with encoded queries (`fixedQuery`).';
    return { id: 'recipes', title: 'Data recipes', text };
}

/** The reading list: doc paths by intent, plus where to look for common questions. */
function readingBlock(): OrientBlock {
    const text = [
        '`read_doc <path>` (CLI: `rpf docs read <path>`); `search_docs <words>` for anything else.',
        '- Building pages: `primitives/overview`, `concepts/layouts` (heading "Layout options": a page\'s header, title, banner), `primitives/header-slots` (content in the header), `concepts/side-panels`, `concepts/page-variants`',
        '- Component code: the anatomy card, then `authoring/client-script`, `authoring/server-script`, `runtime-api/server-calls`, `authoring/options`, `runtime-api/host-kit`',
        '- Data: `runtime-api/table-data`, `authoring/server-script`',
        '- Themes: `concepts/themes`',
    ].join('\n');
    return { id: 'reading', title: 'Reading list', text };
}

/* ---------------- cache ---------------- */

interface CacheFile {
    key: string;
    /** When the catalog was fetched (ms). */
    at: number;
    catalog: CatalogSummary | null;
}

const CACHE = 'orientation.json';
/**
 * How long a cached catalog is used. Components come and go between React Portal upgrades (the key only changes
 * with the version), so the summary is refetched now and then; the rendered text changes only when it differs.
 */
export const CATALOG_TTL_MS = 6 * 60 * 60 * 1000;

/** The cached catalog for a key (null: none, stale, expired or unreadable). */
function readCache(dir: string, key: string): CatalogSummary | null {
    try {
        const c = JSON.parse(readFileSync(join(dir, FORGE_DIR, CACHE), 'utf8')) as CacheFile;
        return c && c.key === key && Date.now() - Number(c.at || 0) < CATALOG_TTL_MS ? c.catalog : null;
    } catch {
        return null;
    }
}

/** Writes the cache (best effort: a read-only folder just means no cache). */
function writeCache(dir: string, key: string, catalog: CatalogSummary | null): void {
    try {
        mkdirSync(join(dir, FORGE_DIR), { recursive: true });
        writeFileSync(
            join(dir, FORGE_DIR, CACHE),
            JSON.stringify({ key, at: Date.now(), catalog } satisfies CacheFile) + '\n'
        );
    } catch {
        // No cache.
    }
}

/**
 * The cache key of an orientation: what the instance-side blocks depend on.
 * @param rpf rpf's version
 * @param status GET /status (null: offline)
 * @returns a short hash
 */
export function orientationKey(rpf: string, status: any): string {
    const parts = status
        ? [
              rpf,
              status.reactPortal || '',
              String(status.forgeApi ?? ''),
              (Array.isArray(status.features) ? status.features.slice().sort() : []).join(','),
              status.user || '',
              status.instance || '',
          ]
        : [rpf, 'offline'];
    return createHash('sha256').update(parts.join('|')).digest('hex').slice(0, 16);
}

/* ---------------- orient ---------------- */

/**
 * Builds the orientation for a workspace (or none) against the instance (or offline). Never throws for an
 * unreachable instance: the instance block says so and the bundled blocks still come back.
 * @param o the workspace, client, surface and rpf version
 * @returns the blocks and the cache key
 */
export async function orient(o: OrientOptions): Promise<Orientation> {
    const dir = o.dir || '';
    const surface = o.surface || 'cli';
    let status: any = null;
    let error = '';
    if (o.client) {
        try {
            status = await o.client.get('/status');
        } catch (e) {
            error = String((e as Error).message || e).slice(0, 200);
        }
    } else error = 'no instance configured';
    const key = orientationKey(o.rpfVersion, status);
    const features: string[] = status && Array.isArray(status.features) ? status.features : [];
    let catalog: CatalogSummary | null = null;
    let live: Catalog | null = null;
    let patterns: Pattern[] | null = null;
    let patternsHash = '';
    const useCache = o.cache !== false && !!dir && existsSync(join(dir, 'forge.workspace.json'));
    const usable = !!(status && status.enabled !== false && o.client);
    if (usable && o.client) rememberStatus(o.client, status);
    // The instance's catalog and patterns (React Portal 1.74+), cached by the discovery tools (.forge/catalog.json,
    // .forge/patterns.json): a second orientation reads files, not the instance.
    if (usable && o.client && features.includes('catalog')) {
        try {
            live = await loadCatalog(o.client, { dir, refresh: o.cache === false, kitManifest: o.kitManifest });
        } catch {
            live = null;
        }
    }
    if (usable && o.client && features.includes('patterns')) {
        try {
            const r = await loadInstancePatterns(o.client, { dir, refresh: o.cache === false });
            patterns = r.patterns;
            patternsHash = r.hash;
        } catch {
            patterns = null;
        }
    }
    const local = workspacePatterns(dir);
    if (local.length) {
        const ids = new Set(local.map((p) => p.id));
        patterns = [...local, ...(patterns || []).filter((p) => !ids.has(p.id))].sort((a, b) =>
            a.id.localeCompare(b.id)
        );
        patternsHash += '+' + createHash('sha256').update(JSON.stringify(local)).digest('hex').slice(0, 8);
    }
    if (usable && o.client && !live) {
        catalog = useCache ? readCache(dir, key) : null;
        if (!catalog) {
            try {
                catalog = summarizeComponents(await o.client.get('/components', { limit: COMPONENT_LIMIT }));
                if (useCache) writeCache(dir, key, catalog);
            } catch {
                catalog = null;
            }
        }
    }
    // The workspace's component namespace (forge.workspace.json, else the app's default): never the scope name
    // itself, which is `global` for every global application.
    const appNs = dir ? workspaceNamespace(dir) : '';
    const skill = readGuide('react-portal/SKILL.md') || '';
    const componentsMd = readGuide('react-portal/references/components.md') || '';
    const rulesMd = readGuide('react-portal/references/rules.md') || '';
    const blocks: OrientBlock[] = [
        { id: 'rules', title: 'Hard rules', text: rulesText(skill), full: rulesMd || undefined },
        workspaceBlock(dir, surface),
        instanceBlock(status, error),
        {
            id: 'anatomy',
            title: 'Component anatomy',
            text: anatomyText(componentsMd) || 'The anatomy card is missing from this install.',
            full: componentsMd || undefined,
        },
        examplesBlock((status && status.reactPortal) || ''),
        live ? liveCatalogBlock(live, appNs) : catalogBlock(catalog, kitModules(o.kitManifest), appNs),
        patternsBlock(features, patterns),
        recipesBlock(features, patterns),
        readingBlock(),
    ];
    return {
        rpf: o.rpfVersion,
        reactPortal: (status && status.reactPortal) || null,
        key: [key, live ? live.hash : catalog ? catalog.hash : '', patternsHash].filter(Boolean).join('.'),
        blocks,
    };
}

/**
 * Renders an orientation as Markdown: every block's summary, or one block in full with `topic`.
 * @param or the orientation
 * @param topic a block id to expand
 * @returns the Markdown
 * @throws on an unknown topic
 */
export function renderOrientation(or: Orientation, topic?: string): string {
    if (topic) {
        const b = or.blocks.find((x) => x.id === topic);
        if (!b) throw new Error(`Unknown topic "${topic}": one of ${ORIENT_TOPICS.join(', ')}`);
        return `# ${b.title}\n\n${b.full || b.text}\n`;
    }
    const head = `# React Portal orientation (rpf ${or.rpf}${or.reactPortal ? ` · React Portal ${or.reactPortal}` : ''})`;
    const parts = [head];
    for (const b of or.blocks) parts.push(`## ${b.title}\n\n${b.text}`);
    parts.push(
        `Expand a block: \`orientation { topic }\` (CLI: \`rpf orient --topic <id>\`), topics: ${ORIENT_TOPICS.join(', ')}.`
    );
    return parts.join('\n\n') + '\n';
}
