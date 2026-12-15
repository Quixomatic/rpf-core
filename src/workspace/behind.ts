import { appLabel } from '#src/apps.ts';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ForgeClient } from '#src/client.ts';
import { canonicalJson, sha256 } from './normalize.ts';
import type { Snapshot } from './snapshot.ts';
import { serialize } from './serialize.ts';
import { FORGE_DIR, importPortal, listFiles, LOCAL_ONLY, MANIFEST, prettierNotice } from './layout.ts';
import { instanceKey, isComponentManifest, readManifest, type InstanceState, type Manifest } from './manifest.ts';
import { decompose, isIgnored, isUnitKey } from './units.ts';
import { gitSync, type GitSync } from './git-sync.ts';
import {
    componentDir,
    componentSnapshotSource,
    fileHash,
    recordOfPath,
    snapshotSource,
    workspaceDir,
    type SnapshotSource,
} from './status.ts';

/**
 * workspace_behind (.plans/forge-repull.md): is the workspace behind its instance? A cheap check for polling and
 * for "before you edit or push": one metadata read of the instance (GET /workspace/snapshot with content=false, no
 * file content), compared record by record with the base the manifest holds (each record's server hash, each image's
 * sha256). Locally, the files are compared with .forge/base/ (or the manifest's hashes) to say which incoming
 * changes land on a record that is also edited here (a collision: the pull keeps the local side and lists it as a
 * conflict for resolve).
 *
 * The server hash covers only the fields a workspace owns, so compiles (builds, instance CSS) never count. It can
 * still name a record whose rendered files turn out equal (a field list change after a React Portal upgrade): the
 * pull's plan (pullPlan, full content) is the exact list, and a pull moves the base so the record stops showing.
 *
 * Never writes, locally or on the instance.
 */

export type BehindChange = 'changed' | 'new' | 'deleted';

export interface BehindEntry {
    /** The record as the manifest keys it (page:home, component:acme/card, theme:acme, image:logo.svg). */
    key: string;
    change: BehindChange;
    table?: string;
    sysId?: string;
    updatedBy?: string;
    updatedOn?: string;
    /** The same record is edited locally too: a pull keeps the local side and lists it as a conflict. */
    localEdit: boolean;
}

export interface BehindReport {
    dir: string;
    on: string;
    portal: { slug: string; id: string };
    /** The owning application's display label (apps.ts appLabel; never a bare `global`). */
    app: string;
    syncedAt: string;
    checkedAt: string;
    /** Records the instance changed since the base (what a pull takes). */
    behind: number;
    /** Records changed locally since the base (what a push writes). */
    ahead: number;
    /** Records changed on both sides (a pull leaves them as conflicts for resolve). */
    collisions: number;
    changes: BehindEntry[];
    /** Local record keys changed since the base. */
    local: string[];
    notes: string[];
    next: string;
    /** The workspace's git repo against its upstream (absent fields when there is no remote; git-sync.ts). */
    git: GitSync;
    ms: number;
}

export interface BehindOptions {
    /** A snapshot source (tests); default: the workspace's portal or component list on the client. */
    source?: SnapshotSource;
    /** Fetch the git upstream before counting (default true; false reads the last fetch). */
    fetchGit?: boolean;
}

/** The record a manifest key groups under: source files belong to their component. */
function groupOf(key: string): string {
    const m = /^file:([^:]+):/.exec(key);
    return m ? `component:${m[1]}` : key;
}

/**
 * Local record keys changed since the base, from local reads only: portal.mjs units against .forge/base/portal.mjs
 * (or the manifest's unit hashes), and files against .forge/base/ (or the manifest's per-file hashes).
 * @param dir the workspace folder
 * @param inst the manifest's state for the instance
 * @param manifest the manifest
 */
export async function localChanges(dir: string, inst: InstanceState, manifest: Manifest): Promise<Set<string>> {
    const out = new Set<string>();
    const baseDir = join(dir, FORGE_DIR, 'base');
    // Local renames not pushed yet: the local key reads as the record's base key.
    const backTo = new Map<string, string>();
    for (const r of inst.renames || []) backTo.set(r.to, r.from);
    const keyOf = (k: string) => backTo.get(k) || k;

    // Structure units.
    if (!isComponentManifest(manifest) && existsSync(join(dir, 'portal.mjs'))) {
        let lUnits = new Map<string, { hash: string }>();
        try {
            lUnits = decompose(await importPortal(join(dir, 'portal.mjs'))).units;
        } catch {
            // portal.mjs doesn't load: status reports that; here every unit counts as edited.
            for (const k of Object.keys(inst.records)) if (isUnitKey(k)) out.add(k);
            return out;
        }
        let bUnits: Map<string, { hash: string }> | null = null;
        if (existsSync(join(baseDir, 'portal.mjs'))) {
            try {
                bUnits = decompose(await importPortal(join(baseDir, 'portal.mjs'))).units;
            } catch {
                bUnits = null;
            }
        }
        const baseHash = (k: string): string | null => {
            if (bUnits) return bUnits.has(k) ? bUnits.get(k)!.hash : null;
            const rec = inst.records[k];
            return rec ? rec.unit || '?' : null;
        };
        const keys = new Set<string>([
            ...[...lUnits.keys()].map(keyOf),
            ...(bUnits ? [...bUnits.keys()] : Object.keys(inst.records).filter(isUnitKey)),
        ]);
        const localByBase = new Map<string, string>();
        for (const [k, u] of lUnits) localByBase.set(keyOf(k), u.hash);
        for (const k of keys) {
            if (isIgnored(k, manifest.ignore)) continue;
            const l = localByBase.has(k) ? localByBase.get(k)! : null;
            if (l !== baseHash(k)) out.add(k);
        }
    }

    // Files: components, themes, images.
    const baseFiles = new Map<string, string>();
    if (existsSync(baseDir)) {
        for (const p of listFiles(baseDir))
            if (p !== 'portal.mjs' && !LOCAL_ONLY.has(p)) baseFiles.set(p, fileHash(p, readFileSync(join(baseDir, p))));
    }
    const expected = (p: string): string | null => {
        if (baseFiles.size) return baseFiles.get(p) || null;
        const pr = recordOfPath(p);
        if (pr.kind === 'image') return inst.images[pr.name] ? inst.images[pr.name].sha256 : null;
        const rec = inst.records[pr.group];
        return rec && rec.files && rec.files[pr.name] ? rec.files[pr.name] : null;
    };
    const seen = new Set<string>();
    for (const p of listFiles(dir)) {
        if (p === 'portal.mjs' || LOCAL_ONLY.has(p)) continue;
        const pr = recordOfPath(p);
        if (pr.kind === 'other') continue;
        seen.add(p);
        if (fileHash(p, readFileSync(join(dir, p))) !== expected(p)) out.add(pr.group);
    }
    const basePaths = baseFiles.size
        ? [...baseFiles.keys()]
        : Object.entries(inst.records).flatMap(([k, rec]) =>
              rec.files
                  ? Object.keys(rec.files).map(
                        (n) => (k.startsWith('component:') ? componentDir(k.slice(10)) : `themes/${k.slice(6)}/`) + n
                    )
                  : []
          );
    for (const p of basePaths) {
        if (!p || seen.has(p)) continue;
        const pr = recordOfPath(p);
        if (pr.kind !== 'other') out.add(pr.group);
    }
    return out;
}

/**
 * The instance's changes since the base, from a metadata read (see the file comment).
 * @param dir the workspace folder
 * @param inst the manifest's state for the instance
 * @param manifest the manifest
 * @param snap a content=false snapshot
 */
export function instanceChanges(dir: string, inst: InstanceState, manifest: Manifest, snap: Snapshot): BehindEntry[] {
    const ser = serialize(snap, { updateSet: inst.updateSet.name, ignore: manifest.ignore });
    const out = new Map<string, BehindEntry>();
    const byId = new Map<string, { updatedBy: string; updatedOn: string }>();
    for (const r of [...snap.records, ...snap.components, ...snap.components.flatMap((c) => c.files)])
        byId.set(r.id, { updatedBy: r.updatedBy, updatedOn: r.updatedOn });
    const add = (key: string, change: BehindChange, rec?: { table: string; id: string }) => {
        const g = groupOf(key);
        if (isIgnored(g, manifest.ignore)) return;
        const prior = out.get(g);
        // A component reads as changed when any of its rows moved; its own new / deleted wins.
        if (prior && !(g === key && change !== 'changed')) return;
        const who = rec ? byId.get(rec.id.split(',')[0]) : undefined;
        out.set(g, {
            key: g,
            change: g === key ? change : 'changed',
            ...(rec ? { table: rec.table, sysId: rec.id.split(',')[0] } : {}),
            ...(who ? { updatedBy: who.updatedBy, updatedOn: who.updatedOn } : {}),
            localEdit: false,
        });
    };
    for (const [k, r] of Object.entries(ser.records)) {
        const b = inst.records[k];
        if (!b) add(k, 'new', r);
        else if (b.hash !== r.hash) add(k, 'changed', r);
    }
    for (const [k, b] of Object.entries(inst.records)) if (!ser.records[k]) add(k, 'deleted', b);
    // Images the base tracks.
    for (const [name, b] of Object.entries(inst.images)) {
        const im = snap.images.find((x) => x.name === name);
        if (!im) add(`image:${name}`, 'deleted', { table: 'db_image', id: b.id });
        else if (im.sha256 !== b.sha256) {
            add(`image:${name}`, 'changed', { table: 'db_image', id: im.id });
            const e = out.get(`image:${name}`);
            if (e) Object.assign(e, { updatedOn: im.updatedOn });
        }
    }
    return [...out.values()].sort((a, b) => a.key.localeCompare(b.key));
}

/**
 * Is the workspace behind its instance? One metadata read; see the file comment.
 * @param client the Forge client (unused when opts.source is given)
 * @param args.workspace the workspace folder (or its name under the workspaces folder)
 */
export async function behind(
    client: ForgeClient | null,
    args: { workspace: string },
    opts: BehindOptions = {}
): Promise<BehindReport> {
    const started = Date.now();
    const dir = workspaceDir(args.workspace);
    const manifest = readManifest(dir);
    if (!manifest) throw new Error(`${dir} has no ${MANIFEST}: run workspace_pull first`);
    const keys = Object.keys(manifest.instances);
    if (!keys.length) throw new Error(`${MANIFEST} tracks no instance`);
    const first = manifest.instances[keys[0]];
    const source =
        opts.source ||
        (isComponentManifest(manifest)
            ? componentSnapshotSource(client!, dir, first)
            : snapshotSource(client!, first.portal.id));
    const snap = await source(false);
    const instKey = instanceKey(snap.instance);
    const inst = manifest.instances[instKey];
    if (!inst) throw new Error(`${MANIFEST} has no base for ${instKey} (it tracks ${keys.join(', ')}): pull first`);
    const notes = [await prettierNotice()].filter(Boolean);
    if (inst.schemaHash && inst.schemaHash !== sha256(canonicalJson(snap.schema)))
        notes.push(
            'The instance field lists changed since the sync (React Portal upgrade?): records may show as changed until the next pull'
        );
    const changes = instanceChanges(dir, inst, manifest, snap);
    const local = await localChanges(dir, inst, manifest);
    for (const c of changes) c.localEdit = local.has(c.key);
    const collisions = changes.filter((c) => c.localEdit).length;
    const g = gitSync(dir, { fetch: opts.fetchGit !== false });
    // Both upstreams behind: git first (a teammate's commits may already hold the instance changes), then the instance.
    const gitFirst = g.behind > 0 ? `${g.next} ` : '';
    const next =
        gitFirst +
        (!changes.length
            ? local.size
                ? 'Up to date with the instance; push writes the local changes.'
                : 'Up to date with the instance.'
            : collisions
              ? `Pull to take the instance changes (workspace_pull; rpf pull): ${collisions} collide with local edits and stay local as conflicts to resolve.`
              : 'Pull to take the instance changes (workspace_pull; rpf pull): local edits are kept.');
    return {
        dir,
        on: instKey,
        portal: inst.portal,
        app: appLabel(inst.app),
        syncedAt: inst.syncedAt,
        checkedAt: new Date().toISOString(),
        behind: changes.length,
        ahead: local.size,
        collisions,
        changes,
        local: [...local].sort(),
        notes,
        next,
        git: g,
        ms: Date.now() - started,
    };
}
