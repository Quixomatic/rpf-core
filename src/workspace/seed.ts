import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { canonicalJson, sha256 } from './normalize.ts';
import { importPortal, listFiles, writeText, FORGE_DIR } from './layout.ts';
import { decompose, headerOf, writePortal } from './units.ts';
import { readManifest, writeManifest, type InstanceState, type Manifest } from './manifest.ts';
import { recordOfPath } from './status.ts';
import { uidOfKey } from './records.ts';
import { RECORD_IMPORT_STATEMENT_SOURCE } from '#src/create/component-id.ts';

/**
 * Seeding an app pack (a workspace folder: portal.mjs, components/, themes/, assets/) onto an instance that doesn't
 * have its portal yet (.plans/rp-cli.md §4.5). The front end creates an empty draft portal (create_portal, source
 * empty) in the target app and update set, then calls `trackEmpty`: the instance goes into the manifest with an
 * EMPTY base, so every record of the pack reads as new and a force push creates it (the records the empty draft
 * already has, its portal, Home page and three menus, are overwritten to match the files; instance records the pack
 * doesn't list are left alone). Nothing here talks to the instance.
 */

/** The records create_portal { source: { kind: 'empty' } } makes besides the portal itself. */
export const EMPTY_DRAFT_KEYS = ['page:home', 'menu:primary', 'menu:footer', 'menu:account'];

/** Value imports of component records (groups: namespace, key), the shared id rules. */
const IMPORT = new RegExp(RECORD_IMPORT_STATEMENT_SOURCE, 'gm');
const SITE_PATH = (slug: string) => new RegExp(`/site/${slug.replace(/[-]/g, '\\-')}(?=[/"'?#]|$)`, 'g');

export interface PackInventory {
    dir: string;
    slug: string;
    name: string;
    app: string;
    updateSet: string;
    /** Structure records by kind (portal, page, variant, panel, menu, item, placement, …, criteria lists). */
    units: Record<string, number>;
    /** Unit keys the empty draft already has (overwritten by the push). */
    draftKeys: string[];
    /** Unit keys of records the push creates. */
    createKeys: string[];
    /** Records the empty draft has that the pack doesn't list (left on the instance). */
    draftLeftovers: string[];
    components: { uid: string; files: number; kind: string }[];
    sourceFiles: number;
    themes: string[];
    images: string[];
    /** Components the pack uses but doesn't carry (placements, layouts, imports): must exist on the target. */
    dependencies: string[];
    /** User criteria named by availableFor / notAvailableFor (resolved by name on the target). */
    criteria: string[];
    /** The React Portal version the pack was last synced with (the manifest's newest; '' = unknown). */
    reactPortal: string;
    /** Instances the pack's manifest already tracks. */
    tracked: string[];
    /** Problems that stop a seed before anything is asked of the instance. */
    problems: string[];
    /** Hash of everything the seed would send (the pack's files and the target names). */
    fingerprint: string;
}

function cmpVersion(a: string, b: string): number {
    const pa = String(a || '').split('.');
    const pb = String(b || '').split('.');
    for (let i = 0; i < 3; i++) {
        const d = (parseInt(pa[i], 10) || 0) - (parseInt(pb[i], 10) || 0);
        if (d) return d;
    }
    return 0;
}

export function newerVersion(a: string, b: string): string {
    if (!a) return b;
    if (!b) return a;
    return cmpVersion(a, b) >= 0 ? a : b;
}

export { cmpVersion as compareVersions };

/** Every string in a value (depth-limited). */
function strings(v: unknown, out: string[], depth = 0): void {
    if (depth > 12) return;
    if (typeof v === 'string') out.push(v);
    else if (Array.isArray(v)) for (const x of v) strings(x, out, depth + 1);
    else if (v && typeof v === 'object') for (const x of Object.values(v)) strings(x, out, depth + 1);
}

/** Read a pack folder: what the seed would create, what it needs on the target, and what stops it. */
export async function packInventory(dir: string): Promise<PackInventory> {
    const problems: string[] = [];
    const file = join(dir, 'portal.mjs');
    if (!existsSync(file)) throw new Error(`${dir} has no portal.mjs: not an app pack`);
    let def: any;
    try {
        def = await importPortal(file);
    } catch (e) {
        throw new Error(`portal.mjs doesn't load: ${(e as Error).message}`);
    }
    if (!def || typeof def !== 'object') throw new Error('portal.mjs must export an object');
    const slug = String(def.slug || '');
    const d = decompose(def);
    if (d.duplicates.length) problems.push(`portal.mjs has duplicate keys: ${d.duplicates.join(', ')}`);
    const units: Record<string, number> = {};
    const unitKeys: string[] = [];
    const deps = new Set<string>();
    const criteria = new Set<string>();
    for (const u of d.units.values()) {
        units[u.kind] = (units[u.kind] || 0) + 1;
        unitKeys.push(u.key);
        const n: any = u.node;
        if (u.kind === 'criteria') {
            for (const c of Array.isArray(u.value) ? u.value : []) if (typeof c === 'string') criteria.add(c);
            continue;
        }
        if (u.kind === 'placement' && n && typeof n.c === 'string' && n.c) deps.add(uidOfKey(n.c));
        if ((u.kind === 'portal' || u.kind === 'page' || u.kind === 'variant') && n && typeof n.layout === 'string')
            if (n.layout && !/^[0-9a-f]{32}$/.test(n.layout)) deps.add(uidOfKey(n.layout));
    }
    const portalKey = `portal:${slug}`;
    const draftKeys = [portalKey].concat(EMPTY_DRAFT_KEYS.filter((k) => d.units.has(k)));
    const draftLeftovers = EMPTY_DRAFT_KEYS.filter((k) => !d.units.has(k));
    const createKeys = unitKeys.filter((k) => !draftKeys.includes(k)).sort();

    // Files.
    const files = listFiles(dir);
    const comps = new Map<string, { uid: string; files: number; kind: string }>();
    const themes = new Set<string>();
    const images: string[] = [];
    let sourceFiles = 0;
    const parts: string[] = [];
    for (const p of files) {
        const r = recordOfPath(p);
        if (r.kind === 'other') continue;
        parts.push(p + ':' + sha256(readFileSync(join(dir, p))));
        if (r.kind === 'component' || r.kind === 'sourceFile') {
            const uid = r.group.slice('component:'.length);
            let c = comps.get(uid);
            if (!c) {
                c = { uid, files: 0, kind: '' };
                comps.set(uid, c);
            }
            c.files++;
            if (r.kind === 'sourceFile') sourceFiles++;
            if (r.name === 'component.json') {
                try {
                    c.kind = String(JSON.parse(readFileSync(join(dir, p), 'utf8')).kind || '');
                } catch {
                    problems.push(`${p}: not valid JSON`);
                }
            }
            if (/\.(tsx?|jsx?)$/.test(p)) {
                const text = readFileSync(join(dir, p), 'utf8');
                for (const m of text.matchAll(IMPORT)) deps.add(`${m[1]}/${m[2]}`);
            }
        } else if (r.kind === 'theme') themes.add(r.group.slice('theme:'.length));
        else if (r.kind === 'image') images.push(r.name);
    }
    for (const c of comps.values()) {
        const pre = `components/@${c.uid}/`;
        if (
            !files.includes(pre + 'component.json') ||
            !(files.includes(pre + 'main.tsx') || files.includes(pre + 'main.jsx'))
        )
            problems.push(`component ${c.uid}: needs component.json and main.tsx`);
    }
    if (def.theme && typeof def.theme === 'string' && !themes.has(def.theme) && !/^[0-9a-f]{32}$/.test(def.theme))
        problems.push(
            `portal.mjs uses theme "${def.theme}", which the pack doesn't carry (themes/${def.theme}/): it must exist on the target`
        );
    const own = new Set(comps.keys());
    const dependencies = [...deps].filter((u) => !own.has(u)).sort();

    // The manifest, when there is one: the React Portal version and its dependency list.
    let reactPortal = '';
    let tracked: string[] = [];
    const m = readManifest(dir);
    if (m) {
        tracked = Object.keys(m.instances);
        for (const k of tracked) {
            reactPortal = newerVersion(reactPortal, m.instances[k].reactPortal || '');
            for (const uid of Object.keys(m.instances[k].dependencies || {}))
                if (!own.has(uid) && !dependencies.includes(uid)) dependencies.push(uid);
        }
        dependencies.sort();
    }
    if (!slug) problems.push('portal.mjs has no slug');

    return {
        dir,
        slug,
        name: String(def.name || ''),
        app: String(def.app || ''),
        updateSet: String(def.updateSet || ''),
        units,
        draftKeys,
        createKeys,
        draftLeftovers,
        components: [...comps.values()].sort((a, b) => a.uid.localeCompare(b.uid)),
        sourceFiles,
        themes: [...themes].sort(),
        images: images.sort(),
        dependencies,
        criteria: [...criteria].sort(),
        reactPortal,
        tracked,
        problems,
        fingerprint: sha256(canonicalJson({ parts: parts.sort(), portal: readFileSync(file, 'utf8') })),
    };
}

export interface PackTarget {
    slug: string;
    name: string;
    app: string;
    updateSet: string;
}

/** The portal.mjs fields that name the target, and the slug's own URLs (/site/<slug>), as they will be. */
export async function retargetPortal(dir: string, t: PackTarget): Promise<{ changed: string[] }> {
    const file = join(dir, 'portal.mjs');
    const def: any = await importPortal(file);
    const changed: string[] = [];
    const oldSlug = String(def.slug || '');
    for (const k of ['slug', 'name', 'app', 'updateSet'] as const) {
        if (def[k] !== t[k]) {
            changed.push(`${k}: ${JSON.stringify(def[k] ?? null)} → ${JSON.stringify(t[k])}`);
            def[k] = t[k];
        }
    }
    let out: any = def;
    if (oldSlug && oldSlug !== t.slug) {
        // Links into the portal itself follow the new slug.
        const re = SITE_PATH(oldSlug);
        const before: string[] = [];
        strings(def, before);
        const hits = before.filter((s) => re.test(s)).length;
        if (hits) {
            out = JSON.parse(JSON.stringify(def), (_k, v) =>
                typeof v === 'string' ? v.replace(SITE_PATH(oldSlug), `/site/${t.slug}`) : v
            );
            changed.push(`${hits} link(s) /site/${oldSlug} → /site/${t.slug}`);
        }
    }
    if (changed.length) await writePortal(dir, out, headerOf(file));
    return { changed };
}

/** The same edits, without writing (for the dry run): which fields would change. */
export async function retargetPreview(dir: string, t: PackTarget): Promise<string[]> {
    const def: any = await importPortal(join(dir, 'portal.mjs'));
    const out: string[] = [];
    for (const k of ['slug', 'name', 'app', 'updateSet'] as const)
        if (def[k] !== t[k]) out.push(`${k}: ${JSON.stringify(def[k] ?? null)} → ${JSON.stringify(t[k])}`);
    if (def.slug && def.slug !== t.slug) {
        const all: string[] = [];
        strings(def, all);
        const hits = all.filter((s) => SITE_PATH(String(def.slug)).test(s)).length;
        if (hits) out.push(`${hits} link(s) /site/${def.slug} → /site/${t.slug}`);
    }
    return out;
}

/** Where a seed stands on an instance, kept in the manifest's instance entry. */
export interface SeedMark {
    at: string;
    /** True once the first (force) push wrote everything; until then a re-run of seed finishes the push. */
    done: boolean;
}

/**
 * Track a just-created empty draft: the instance goes into the manifest with no records and an empty base
 * (.forge/base/portal.mjs naming only the slug), so every record and file of the pack reads as new.
 */
export async function trackEmpty(
    dir: string,
    st: Omit<InstanceState, 'records' | 'images' | 'dependencies' | 'schemaHash' | 'hashVersion'>,
    key: string
): Promise<void> {
    const m: Manifest = readManifest(dir) || { format: 1, ignore: [], images: [], instances: {} };
    const entry: InstanceState & { seed?: SeedMark } = {
        ...st,
        schemaHash: '',
        hashVersion: 2,
        records: {},
        images: {},
        dependencies: {},
        seed: { at: new Date().toISOString(), done: false },
    };
    m.instances[key] = entry;
    writeText(join(dir, FORGE_DIR), '.gitignore', '*\n');
    writeText(
        join(dir, FORGE_DIR, 'base'),
        'portal.mjs',
        `// Empty base written by a seed: every record of the pack is new on this instance.\nexport default ${JSON.stringify({ slug: st.portal.slug })};\n`
    );
    await writeManifest(dir, m);
}

/** The seed mark of an instance entry (null when the instance wasn't seeded, or the mark is gone). */
export function seedMark(dir: string, key: string): SeedMark | null {
    const m = readManifest(dir);
    const e: any = m && m.instances[key];
    return e && e.seed && typeof e.seed === 'object' ? (e.seed as SeedMark) : null;
}

/** Mark the seed of an instance as finished (after the first push wrote everything). */
export async function markSeeded(dir: string, key: string): Promise<void> {
    const m = readManifest(dir);
    const e: any = m && m.instances[key];
    if (!m || !e) return;
    e.seed = { ...(e.seed || {}), done: true };
    await writeManifest(dir, m);
}
