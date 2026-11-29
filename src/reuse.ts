import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FORGE_DIR, importPortal, listFiles } from './workspace/layout.ts';

/**
 * The reuse report (.plans/forge-portal-builder.md §3.7): how much of a build reused what exists. Local only, from the
 * workspace against its base (`.forge/base/`, the last pull):
 *
 * - placements on new or changed pages, split into existing components and components created in this project;
 * - new components, and the lines written in new or changed component files;
 * - host-kit imports in new code (`components:<name>`, `utilities:<name>`: good) against hand-rolled equivalents a
 *   small lint list finds (a `<table>` where app/data-table or components:table fits, a hand-made dialog where
 *   components:dialog fits, …).
 *
 * Shown in Forge's Build plan tab, returned by `rpf reuse` and the MCP's `reuse_report`, and scored by the HR
 * acceptance run (§12).
 */

/** A hand-rolled equivalent of a kit piece (one lint hit). */
export interface HandRolled {
    file: string;
    line: number;
    /** What was found ("<table>"). */
    found: string;
    /** What fits instead ("app/data-table or components:table"). */
    use: string;
}

/** The report. */
export interface ReuseReport {
    /** A base to compare with exists (without one, every page and component counts as new). */
    hasBase: boolean;
    pages: { route: string; change: 'new' | 'changed' }[];
    placements: {
        total: number;
        existing: number;
        created: number;
        /** existing / total in percent (100 when there are none). */
        reusePercent: number;
        byComponent: { component: string; count: number; created: boolean }[];
    };
    components: { created: string[]; changed: string[] };
    lines: { written: number; files: number };
    kit: { imports: number; modules: string[] };
    handRolled: HandRolled[];
    /** One-line verdicts for the agent and the tab. */
    summary: string[];
}

/** The lint list: patterns in new code that a kit piece covers (§3.7, "a small lint list"). */
const LINT: { re: RegExp; found: string; use: string }[] = [
    { re: /<table\b/, found: '<table>', use: 'app/data-table (records) or components:table' },
    {
        re: /role=["']dialog["']|<dialog\b|className=["'][^"']*\bfixed inset-0\b/,
        found: 'a hand-made dialog',
        use: 'components:dialog (or components:sheet)',
    },
    { re: /<select\b/, found: '<select>', use: 'components:select' },
    { re: /role=["']tablist["']/, found: 'hand-made tabs', use: 'components:tabs' },
    { re: /<button\b/, found: '<button>', use: 'components:button' },
    { re: /<input\b(?![^>]*type=["'](hidden|file)["'])/, found: '<input>', use: 'components:input' },
    { re: /role=["']menu["']/, found: 'a hand-made menu', use: 'components:dropdown-menu' },
    { re: /\banimate-spin\b/, found: 'a hand-made spinner', use: 'components:spinner or components:skeleton' },
];

/** Every placement of a portal definition (portal widgets, pages and their variants, panels), with the page route. */
function placementsOf(def: any): { route: string; c: string }[] {
    const out: { route: string; c: string }[] = [];
    const widgets = (list: any, route: string) => {
        for (const w of Array.isArray(list) ? list : []) if (w && typeof w.c === 'string') out.push({ route, c: w.c });
    };
    for (const p of Array.isArray(def?.pages) ? def.pages : []) {
        widgets(p.widgets, String(p.route || ''));
        for (const v of Array.isArray(p.variants) ? p.variants : []) widgets(v.widgets, String(p.route || ''));
    }
    return out;
}

/** A page's definition as comparable text. */
const pageKey = (p: any) => JSON.stringify(p);

/** The component folder a file is in (`components/@ns/key/…` → `ns/key`), or ''. */
function componentOf(rel: string): string {
    const m = rel.match(/^components\/@([^/]+)\/([^/]+)\//);
    return m ? `${m[1]}/${m[2]}` : '';
}

/**
 * Lines of `next` that aren't in `prev` (a multiset difference: moved lines don't count, new ones do).
 * @param prev the base text ('' for a new file)
 * @param next the file now
 */
function addedLines(prev: string, next: string): { line: number; text: string }[] {
    const pool = new Map<string, number>();
    for (const l of prev.split(/\r?\n/)) pool.set(l.trim(), (pool.get(l.trim()) || 0) + 1);
    const out: { line: number; text: string }[] = [];
    next.split(/\r?\n/).forEach((l, i) => {
        const k = l.trim();
        if (!k) return;
        const n = pool.get(k) || 0;
        if (n > 0) pool.set(k, n - 1);
        else out.push({ line: i + 1, text: l });
    });
    return out;
}

/**
 * Builds the reuse report of a workspace.
 * @param dir the workspace folder
 */
export async function reuseReport(dir: string): Promise<ReuseReport> {
    const baseDir = join(dir, FORGE_DIR, 'base');
    const hasBase = existsSync(baseDir);
    const load = async (f: string) => (existsSync(f) ? importPortal(f).catch(() => null) : null);
    const def = await load(join(dir, 'portal.mjs'));
    const baseDef = hasBase ? await load(join(baseDir, 'portal.mjs')) : null;

    // Pages new or changed against the base.
    const basePages = new Map<string, string>();
    for (const p of Array.isArray(baseDef?.pages) ? baseDef.pages : []) basePages.set(String(p.route), pageKey(p));
    const pages: ReuseReport['pages'] = [];
    for (const p of Array.isArray(def?.pages) ? def.pages : []) {
        const route = String(p.route || '');
        const was = basePages.get(route);
        if (was === undefined) pages.push({ route, change: 'new' });
        else if (was !== pageKey(p)) pages.push({ route, change: 'changed' });
    }

    // Component files: new folders are created components; changed files count their added lines.
    const files = listFiles(dir).filter((f) => f.startsWith('components/'));
    const baseFiles = new Set(hasBase ? listFiles(baseDir).filter((f) => f.startsWith('components/')) : []);
    const baseComponents = new Set([...baseFiles].map(componentOf).filter(Boolean));
    const created = new Set<string>();
    const changed = new Set<string>();
    let written = 0;
    let writtenFiles = 0;
    const kitModules = new Map<string, number>();
    let kitImports = 0;
    const handRolled: HandRolled[] = [];
    for (const rel of files) {
        const comp = componentOf(rel);
        if (!comp) continue;
        const isNewComp = !baseComponents.has(comp);
        const text = readFileSync(join(dir, rel), 'utf8');
        const prev = !isNewComp && baseFiles.has(rel) ? readFileSync(join(baseDir, rel), 'utf8') : '';
        if (prev === text) continue;
        if (isNewComp) created.add(comp);
        else changed.add(comp);
        if (!/\.(tsx|jsx|ts|js|css)$/.test(rel)) continue;
        const added = addedLines(prev, text);
        if (!added.length) continue;
        written += added.length;
        writtenFiles++;
        for (const a of added) {
            for (const m of a.text.matchAll(/from\s+['"]((?:components|utilities):[^'"/]+)['"]/g)) {
                kitImports++;
                kitModules.set(m[1]!, (kitModules.get(m[1]!) || 0) + 1);
            }
            if (!/\.(tsx|jsx)$/.test(rel)) continue;
            for (const l of LINT)
                if (l.re.test(a.text)) handRolled.push({ file: rel, line: a.line, found: l.found, use: l.use });
        }
    }

    // Placements on the new and changed pages: existing component or one created here.
    const touched = new Set(pages.map((p) => p.route));
    const createdKeys = new Set([...created].flatMap((uid) => [uid, uid.split('/')[1]!]));
    const counts = new Map<string, number>();
    let existing = 0;
    let made = 0;
    for (const pl of placementsOf(def)) {
        if (!touched.has(pl.route)) continue;
        counts.set(pl.c, (counts.get(pl.c) || 0) + 1);
        if (createdKeys.has(pl.c)) made++;
        else existing++;
    }
    const total = existing + made;
    const reusePercent = total ? Math.round((existing / total) * 100) : 100;
    const report: ReuseReport = {
        hasBase,
        pages,
        placements: {
            total,
            existing,
            created: made,
            reusePercent,
            byComponent: [...counts.entries()]
                .map(([component, count]) => ({ component, count, created: createdKeys.has(component) }))
                .sort((a, b) => b.count - a.count || a.component.localeCompare(b.component)),
        },
        components: { created: [...created].sort(), changed: [...changed].sort() },
        lines: { written, files: writtenFiles },
        kit: { imports: kitImports, modules: [...kitModules.keys()].sort() },
        handRolled: handRolled.slice(0, 200),
        summary: [],
    };
    report.summary = [
        hasBase ? '' : 'No .forge/base/ (never pulled): everything counts as new.',
        `${pages.length} page${pages.length === 1 ? '' : 's'} new or changed; ${total} placement${total === 1 ? '' : 's'} on them, ${existing} existing component${existing === 1 ? '' : 's'} and ${made} created here (${reusePercent}% reuse).`,
        `${created.size} new component${created.size === 1 ? '' : 's'}${created.size ? ` (${[...created].join(', ')})` : ''}; ${written} line${written === 1 ? '' : 's'} written in ${writtenFiles} file${writtenFiles === 1 ? '' : 's'}.`,
        `${kitImports} host-kit import${kitImports === 1 ? '' : 's'} in new code; ${handRolled.length} hand-rolled equivalent${handRolled.length === 1 ? '' : 's'} of kit pieces${handRolled.length ? ` (${[...new Set(handRolled.map((h) => h.found))].join(', ')})` : ''}.`,
    ].filter(Boolean);
    return report;
}
