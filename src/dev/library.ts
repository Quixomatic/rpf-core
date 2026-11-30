import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, normalize, relative } from 'node:path';
import type { ForgeClient } from '#src/client.ts';

/**
 * Library components for `rpf dev` (.plans/rpf-dev-and-forge.md §5): components a workspace uses but doesn't hold
 * (React Portal's `app/*`, other apps' records). Their source comes from the user's own instance through Forge
 * (`GET rp_forge/component/source`, Studio author) and is cached per revision under `.forge/dev/lib/`. Nothing of it
 * ships in the npm package; it's compiled locally like workspace components.
 */

export interface LibraryMeta {
    id: string;
    uniqueId: string;
    name: string;
    kind: string;
    serverMode: string;
    revision: number;
    regions: { name: string; acceptsContributions: boolean; label?: string }[];
    defaultOptions: Record<string, unknown>;
    optionsSchema: Record<string, unknown> | null;
}

export interface LibraryEntry {
    meta: LibraryMeta;
    /** The folder holding the component's files. */
    dir: string;
    /** 'cache' when the revision was already on disk. */
    from: 'cache' | 'instance';
}

export class Library {
    private pending = new Map<string, Promise<LibraryEntry>>();

    /**
     * @param client the profile's Forge client (tooling channel)
     * @param root the cache root (`<workspace>/.forge/dev/lib`)
     */
    constructor(
        private client: ForgeClient,
        private root: string
    ) {}

    /** The cache folder of one revision. */
    private dirOf(uid: string, revision: number): string {
        const [ns, key] = uid.split('/');
        return join(this.root, ns, key, String(revision));
    }

    /**
     * The component's meta and source folder; fetched once per run (meta) and once per revision (source).
     * Concurrent calls for the same component share one request.
     */
    ensure(uid: string): Promise<LibraryEntry> {
        let p = this.pending.get(uid);
        if (!p) {
            p = this.load(uid);
            this.pending.set(uid, p);
            // A failure isn't cached: the next request retries.
            p.catch(() => this.pending.delete(uid));
        }
        return p;
    }

    /** Forget everything (`r` in the terminal): the next ensure() re-checks revisions. */
    reset(): void {
        this.pending.clear();
    }

    private async load(uid: string): Promise<LibraryEntry> {
        const m: any = await this.client.get('/component', { ref: uid });
        const meta: LibraryMeta = {
            id: m.id,
            uniqueId: m.uniqueId || uid,
            name: m.name || uid,
            kind: m.kind,
            serverMode: m.serverMode || 'none',
            revision: Number(m.revision) || 0,
            regions: Array.isArray(m.regions) ? m.regions : [],
            defaultOptions: m.defaultOptions && typeof m.defaultOptions === 'object' ? m.defaultOptions : {},
            optionsSchema: m.optionsSchema && typeof m.optionsSchema === 'object' ? m.optionsSchema : null,
        };
        const dir = this.dirOf(uid, meta.revision);
        const marker = join(dir, '.rpf-meta.json');
        if (existsSync(marker)) return { meta, dir, from: 'cache' };
        const src: any = await this.client.get('/component/source', { ref: uid });
        for (const f of src.files || []) {
            const rel = normalize(String(f.path || ''));
            // Paths come from the instance: never let one escape the cache folder.
            if (!rel || rel.startsWith('..') || relative(dir, join(dir, rel)).startsWith('..')) continue;
            const abs = join(dir, rel);
            mkdirSync(dirname(abs), { recursive: true });
            writeFileSync(abs, f.content == null ? '' : String(f.content));
        }
        mkdirSync(dir, { recursive: true });
        writeFileSync(marker, JSON.stringify({ meta, fetchedAt: new Date().toISOString() }, null, 2));
        return { meta, dir, from: 'instance' };
    }

    /** Reads the cached meta of a revision folder (used when offline). */
    static cachedMeta(dir: string): LibraryMeta | null {
        try {
            return JSON.parse(readFileSync(join(dir, '.rpf-meta.json'), 'utf8')).meta;
        } catch {
            return null;
        }
    }
}
