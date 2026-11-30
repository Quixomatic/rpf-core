import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { ForgeClient } from '#src/client.ts';
import { rpforgeHome } from '#src/profiles/store.ts';
import { FORGE_DIR } from '#src/workspace/layout.ts';

/**
 * What the discovery tools need to know about the instance (.plans/forge-portal-builder.md §2.4, §5.3): its
 * React Portal version, the optional Forge features (`data-discovery`, `catalog`, `patterns`) and the record sample
 * policy, all from GET /status. An instance without a feature gets the tools' fallbacks; nothing else changes.
 */

/** The optional Forge features the discovery tools switch on (GET /status `features`). */
export const DISCOVERY_FEATURES = ['data-discovery', 'catalog', 'patterns'] as const;
export type DiscoveryFeature = (typeof DISCOVERY_FEATURES)[number];

/** GET /status, reduced to what the discovery tools use. */
export interface InstanceInfo {
    /** The raw status (null: it couldn't be read). */
    status: any | null;
    features: string[];
    /** React Portal's version ('' when unknown). */
    reactPortal: string;
    /**
     * Whether record values may go to the model (x_312987_portal.forge.record_samples). Instances from before the
     * property don't report it: the property's default (true) applies.
     */
    recordSamples: boolean;
    /** Why the status couldn't be read ('' when it was). */
    error: string;
}

/** How long one client's status is reused (a tool call sequence shouldn't ask before every call). */
const STATUS_TTL_MS = 60_000;
const memo = new WeakMap<ForgeClient, { at: number; info: InstanceInfo }>();

/**
 * The instance's discovery facts, from GET /status (memoized per client for a minute). Never throws.
 * @param client the Forge client
 * @param fresh skip the memo
 * @returns the facts (features [] and error set when the status couldn't be read)
 */
export async function instanceInfo(client: ForgeClient, fresh = false): Promise<InstanceInfo> {
    const hit = memo.get(client);
    if (hit && !fresh && Date.now() - hit.at < STATUS_TTL_MS) return hit.info;
    let info: InstanceInfo;
    try {
        const s: any = await client.get('/status');
        info = {
            status: s,
            features: Array.isArray(s && s.features) ? s.features.map(String) : [],
            reactPortal: String((s && s.reactPortal) || ''),
            recordSamples: !(s && s.recordSamples && s.recordSamples.enabled === false),
            error: '',
        };
    } catch (e) {
        info = {
            status: null,
            features: [],
            reactPortal: '',
            recordSamples: true,
            error: String((e as Error).message || e).slice(0, 200),
        };
    }
    memo.set(client, { at: Date.now(), info });
    return info;
}

/**
 * Seeds the memo with a status the caller already has (orientation reads /status itself).
 * @param client the Forge client
 * @param status GET /status
 */
export function rememberStatus(client: ForgeClient, status: any): void {
    if (!status) return;
    memo.set(client, {
        at: Date.now(),
        info: {
            status,
            features: Array.isArray(status.features) ? status.features.map(String) : [],
            reactPortal: String(status.reactPortal || ''),
            recordSamples: !(status.recordSamples && status.recordSamples.enabled === false),
            error: '',
        },
    });
}

/** Whether the instance has a feature. */
export const hasFeature = (info: InstanceInfo, f: DiscoveryFeature) => info.features.includes(f);

/**
 * The note a fallback result carries: which feature is missing and what the result lacks.
 * @param feature the missing feature
 * @param what what the fallback can't do
 */
export function fallbackNote(feature: DiscoveryFeature, what: string): string {
    return `This instance has no "${feature}" feature (React Portal before 1.74): ${what}`;
}

/* ---------------- caches ---------------- */

/**
 * Where a discovery cache lives: the workspace's .forge/ folder (gitignored, next to the orientation cache) when
 * there is a workspace, else rpf's home (cache/<name>-<instance hash>.json), so the CLI outside a workspace caches
 * too.
 * @param name the file name, e.g. catalog.json
 * @param dir the workspace folder ('' for none)
 * @param instance the instance URL (the home cache is per instance)
 * @returns the cache file path
 */
export function cacheFile(name: string, dir: string, instance: string): string {
    if (dir && existsSync(join(dir, 'forge.workspace.json'))) return join(dir, FORGE_DIR, name);
    const h = createHash('sha256').update(String(instance)).digest('hex').slice(0, 12);
    return join(rpforgeHome(), 'cache', name.replace(/\.json$/, '') + '-' + h + '.json');
}

/**
 * A cache entry when its key matches and it is younger than maxAgeMs.
 * @param file the cache file
 * @param key the expected key
 * @param maxAgeMs the maximum age
 * @returns the cached value, or null
 */
export function readCache<T>(file: string, key: string, maxAgeMs: number): T | null {
    try {
        const c = JSON.parse(readFileSync(file, 'utf8'));
        return c && c.key === key && Date.now() - Number(c.at || 0) < maxAgeMs ? (c.value as T) : null;
    } catch {
        return null;
    }
}

/**
 * Writes a cache entry (best effort: a read-only folder just means no cache).
 * @param file the cache file
 * @param key its key
 * @param value the value
 */
export function writeCache(file: string, key: string, value: unknown): void {
    try {
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, JSON.stringify({ key, at: Date.now(), value }) + '\n');
    } catch {
        // No cache.
    }
}

/** How long the catalog and patterns caches are used before a refetch (they change with React Portal upgrades). */
export const DISCOVERY_TTL_MS = 6 * 60 * 60 * 1000;

/* ---------------- shared text helpers ---------------- */

/**
 * Lowercase word tokens of a text, camelCase split ("DialogContent" → dialog, content), simple plural stemming
 * ("cases" → case, "entries" → entry), so ranking compares words, not spellings.
 * @param text the text
 * @returns the tokens (duplicates kept)
 */
export function tokens(text: unknown): string[] {
    const out: string[] = [];
    const spaced = String(text || '')
        .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
        .toLowerCase();
    for (const w of spaced.split(/[^a-z0-9]+/)) if (w) out.push(stem(w));
    return out;
}

/**
 * The stem of a word: plural endings dropped.
 * @param w a lowercase word
 */
export function stem(w: string): string {
    if (w.length > 4 && w.endsWith('ies')) return w.slice(0, -3) + 'y';
    if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') && !w.endsWith('us')) return w.slice(0, -1);
    return w;
}

/**
 * A string cut to n characters with an ellipsis.
 * @param s the value
 * @param n the maximum length
 */
export function cut(s: unknown, n: number): string {
    const t = String(s ?? '')
        .replace(/\s+/g, ' ')
        .trim();
    return t.length > n ? t.slice(0, n - 1) + '…' : t;
}
