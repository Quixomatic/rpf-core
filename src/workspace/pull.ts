import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import type { ForgeClient } from '#src/client.ts';
import { appKind, appLabel, manifestApp, offerableSets } from '#src/apps.ts';
import { canonicalJson, sha256 } from './normalize.ts';
import { fetchImage, fetchSnapshot, type Snapshot } from './snapshot.ts';
import { serialize } from './serialize.ts';
import {
    BASE_MARK,
    ensureForgeDir,
    formatFile,
    importPortal,
    listFiles,
    MANIFEST,
    roots,
    writeBytes,
    writeText,
} from './layout.ts';
import { instanceKey, readManifest, writeManifest, type Manifest } from './manifest.ts';
import { localComponentIds, trackedComponents } from './tracked.ts';
import { compareDirs, type Comparison } from './compare.ts';
import { analyze, componentDir, fileHash, FORMATTED, report, type SnapshotSource } from './status.ts';
import { resync, resyncPlan } from './resolve.ts';
import { gitPull } from './git-sync.ts';
import { decompose } from './units.ts';
import { workspaceTypes } from './types.ts';

/**
 * workspace_pull (.plans/forge-local-workspace.md §3): read one portal through GET /workspace/snapshot and
 * write it as apps/<name>/ (or `out`).
 *
 * - fresh: the folder doesn't exist or is empty: every file is written, plus the manifest and .forge/base/.
 * - adopt: the folder has files but no manifest (apps/saleswon/ today): nothing is overwritten. The instance
 *   becomes the base (manifest + .forge/base/), and the local differences are reported.
 * - resync: the folder has a manifest. Three-way (status.ts, resolve.ts): instance changes are taken, local
 *   changes kept, conflicts left local with the instance copy in .forge/conflicts/; records deleted on the
 *   instance are removed locally (reported); records removed locally are restored unless keepRemoved.
 *
 * Component workspaces (.plans/component-workspaces.md §2): `app` + `components` instead of a portal, or a folder
 * whose manifest says `kind: "component"`. The same three modes; the files are components/ only (no portal.mjs,
 * themes or assets), and the manifest tracks the app, the update set and the component list.
 *
 * Never writes to the instance.
 */

export interface PullArgs {
    /** The portal (slug or sys_id). Absent: a component workspace (app + components, or the folder's manifest). */
    portal?: string;
    /** Component workspaces: the owning application (scope name or sys_id). */
    app?: string;
    /** Component workspaces: uniqueIds to add to the tracked list and pull. */
    components?: string[];
    out?: string;
    name?: string;
    updateSet?: string;
    ignore?: string[];
    images?: string[];
    mode?: 'auto' | 'fresh' | 'adopt';
    budgetKb?: number;
    /** Resync: leave records removed locally removed (default: restore them from the instance). */
    keepRemoved?: boolean;
    /**
     * An existing workspace only: report what the re-pull would do (pullPlan) and write nothing, locally or on the
     * instance.
     */
    check?: boolean;
    /**
     * An existing workspace only: fast-forward its git branch from the upstream (`git pull --ff-only`) instead of
     * pulling the instance (git-sync.ts gitPull).
     */
    git?: boolean;
    /**
     * A new workspace: the component namespace it records (forge.workspace.json `namespace`). Init passes the one the
     * author picked; global applications and plain Global need one, having no unique scope name.
     */
    namespace?: string;
    /** Refresh the editor types afterwards (types.ts: .forge/types, .forge/deps, tsconfig.json). Default true. */
    types?: boolean;
    /** With types: copy the imported records' sources into .forge/deps (default true). */
    deps?: boolean;
    /** With types: the root tsconfig.json (types.ts LocalTypesOptions.tsconfig; false = init --no-tsconfig). */
    tsconfig?: boolean;
}

function targetDir(args: PullArgs, slug: string): string {
    if (args.out) return isAbsolute(args.out) ? args.out : resolve(args.out);
    const name = args.name || slug;
    if (!name) throw new Error('A new component workspace needs a folder: pass name or out');
    if (!/^[a-z][a-z0-9-]*$/.test(name)) throw new Error(`Workspace name "${name}": lowercase letters, digits and -`);
    return roots.apps ? join(roots.apps, name) : resolve(name);
}

/**
 * The update set pushes of a pulled workspace write into: the one asked for, among the app's in-progress sets that may
 * take writes (Default sets are never offered for global applications and plain Global).
 * @param snap the snapshot (its portal's app and the app's in-progress sets)
 * @param wanted the set's name or sys_id ('' = ask)
 * @returns the set
 * @throws when none or several match, or (`update_set_required`, with the sets in details) when none was asked for
 */
function pickUpdateSet(snap: Snapshot, wanted: string): { id: string; name: string } {
    const sets = offerableSets(snap.updateSets, appKind(snap.portal.app));
    if (wanted) {
        const hit = sets.filter((s) => s.name === wanted || s.id === wanted);
        if (hit.length !== 1)
            throw new Error(
                `Update set "${wanted}": ${hit.length} in-progress sets of ${appLabel(snap.portal.app)} match (in progress: ${sets.map((s) => s.name).join(', ') || 'none'})`
            );
        return hit[0];
    }
    // details.updateSets lets a front end ask (rpforge pull prompts for one); the message is the same for all.
    throw Object.assign(
        new Error(
            `Which update set should pushes of ${snap.portal.slug || 'these components'} write into? Pass updateSet: one of the in-progress sets of ${appLabel(snap.portal.app)}: ${sets.map((s) => `"${s.name}"`).join(', ') || 'none (create one first)'}`
        ),
        {
            code: 'update_set_required',
            details: {
                app: appLabel(snap.portal.app),
                appId: snap.portal.app.id,
                updateSets: sets.map((s) => ({ id: s.id, name: s.name })),
            },
        }
    );
}

/**
 * Pulls (see the module comment), then refreshes the workspace's editor types (types.ts) unless `types: false`. A
 * dry run (check) and the git fast-forward write no types. A types failure never fails the pull: it comes back as
 * `types.error`.
 * @param client the instance client
 * @param args the pull's arguments
 * @returns the pull's report, with `types`
 */
export async function pull(client: ForgeClient, args: PullArgs): Promise<Record<string, unknown>> {
    const result = await pullRecords(client, args);
    if (args.git || args.check || args.types === false || typeof result.dir !== 'string') return result;
    try {
        result.types = await workspaceTypes(client, {
            workspace: result.dir,
            deps: args.deps,
            tsconfig: args.tsconfig,
        });
    } catch (e) {
        result.types = { error: String((e as Error).message || e) };
    }
    return result;
}

/** The pull itself: the git fast-forward, the dry run, or the fresh / adopt / resync write. */
async function pullRecords(client: ForgeClient, args: PullArgs): Promise<Record<string, unknown>> {
    const started = Date.now();
    if (args.git) {
        const where = args.out
            ? isAbsolute(args.out)
                ? args.out
                : resolve(args.out)
            : args.name
              ? targetDir(args, '')
              : '';
        if (!where || !readManifest(where)) throw new Error('git: name an existing workspace (out or name)');
        return { mode: 'git', dir: where, ...gitPull(where) };
    }
    if (args.check) {
        const where = args.out
            ? isAbsolute(args.out)
                ? args.out
                : resolve(args.out)
            : args.name
              ? targetDir(args, '')
              : // The default folder of a portal pulled by slug (<workspaces folder>/<slug>).
                args.portal && /^[a-z][a-z0-9-]*$/.test(args.portal)
                ? targetDir(args, args.portal)
                : '';
        if (!where || !readManifest(where))
            throw new Error('check: name an existing workspace (out or name); a first pull has nothing to compare');
        return pullPlan(client, { workspace: where, keepRemoved: args.keepRemoved });
    }
    // A component workspace: no portal, and an app / component list or a folder that is one already.
    const asked = args.out
        ? isAbsolute(args.out)
            ? args.out
            : resolve(args.out)
        : args.name
          ? targetDir(args, '')
          : '';
    const askedManifest = asked ? readManifest(asked) : null;
    const componentMode =
        !args.portal &&
        (!!args.app || !!(args.components || []).length || (!!askedManifest && askedManifest.kind === 'component'));
    if (!args.portal && !componentMode)
        throw new Error('pull needs a portal, or an app and components (a component workspace)');
    if (componentMode && askedManifest && askedManifest.kind !== 'component')
        throw new Error(`${asked} is a portal workspace: pull components into a component workspace (another folder)`);
    let snap: Snapshot;
    let dir: string;
    if (componentMode) {
        dir = targetDir(args, '');
        const prior0 = askedManifest ? Object.values(askedManifest.instances)[0] : undefined;
        const app = args.app || (prior0 && prior0.app.id) || '';
        if (!app) throw new Error('A new component workspace needs its application (app: scope name or sys_id)');
        const wanted = trackedComponents(dir, prior0, args.components || []);
        snap = await fetchSnapshot(client, { app, components: wanted }, { budgetKb: args.budgetKb });
        if (snap.foreign && snap.foreign.length)
            throw new Error(
                `Not in ${appLabel(snap.portal.app)}: ${snap.foreign.map((f) => `${f.uid} (${f.app})`).join(', ')}. A component workspace holds one application's components: pull those into a workspace of their own app`
            );
        const local = new Set(localComponentIds(dir));
        const unknown = (args.components || []).filter((u) => (snap.missing || []).includes(u) && !local.has(u));
        if (unknown.length)
            throw new Error(
                `No component ${unknown.join(', ')} on the instance (rpf new component creates one locally)`
            );
    } else {
        snap = await fetchSnapshot(client, args.portal as string, { budgetKb: args.budgetKb });
        dir = targetDir(args, snap.portal.slug);
    }
    const key = instanceKey(snap.instance);
    const manifest: Manifest = readManifest(dir) || {
        format: 1,
        ...(componentMode ? { kind: 'component' as const } : {}),
        ignore: [],
        images: [],
        instances: {},
    };
    if (!componentMode && manifest.kind === 'component')
        throw new Error(`${dir} is a component workspace: it holds no portal (pull the portal into another folder)`);
    const hasManifest = existsSync(join(dir, MANIFEST));
    const existing = existsSync(dir) ? listFiles(dir) : [];
    const mode = hasManifest ? 'resync' : existing.length ? 'adopt' : 'fresh';
    if (args.mode === 'fresh' && mode !== 'fresh')
        throw new Error(`${dir} is not empty: a fresh pull needs an empty or new folder (mode: auto adopts it)`);
    if (args.mode === 'adopt' && mode !== 'adopt') throw new Error(`${dir}: nothing to adopt (mode ${mode})`);
    const prior = manifest.instances[key];
    if (componentMode && prior && prior.app.id !== snap.portal.app.id)
        throw new Error(`${dir} tracks components of ${appLabel(prior.app)}, not ${appLabel(snap.portal.app)}`);
    if (!componentMode && prior && prior.portal.id !== snap.portal.id)
        throw new Error(
            `${dir} tracks portal ${prior.portal.slug} (${prior.portal.id}) on ${key}, not ${snap.portal.slug}`
        );

    // Settings: arguments, then the manifest, then (adopt) the local portal.mjs.
    let localPortal: any = null;
    if (!componentMode && existing.includes('portal.mjs')) {
        try {
            localPortal = await importPortal(join(dir, 'portal.mjs'));
        } catch (e) {
            if (mode === 'adopt') throw new Error(`portal.mjs doesn't load: ${(e as Error).message}`);
        }
    }
    if (localPortal && localPortal.slug && localPortal.slug !== snap.portal.slug)
        throw new Error(`${dir}/portal.mjs is portal "${localPortal.slug}", not "${snap.portal.slug}"`);
    const updateSet = pickUpdateSet(
        snap,
        args.updateSet || (prior && prior.updateSet.name) || (localPortal && localPortal.updateSet) || ''
    );
    for (const k of args.ignore || []) if (!manifest.ignore.includes(k)) manifest.ignore.push(k);
    for (const n of args.images || []) if (!manifest.images.includes(n)) manifest.images.push(n);
    if (mode === 'adopt')
        for (const p of existing)
            if (p.startsWith('assets/') && !manifest.images.includes(p.slice(7))) manifest.images.push(p.slice(7));

    const s = serialize(snap, { updateSet: updateSet.name, ignore: manifest.ignore });
    const unknownIgnores = manifest.ignore.filter((k) => !s.ignored.includes(k));

    // Prettier for generated files.
    for (const [p, c] of s.files) if (FORMATTED.test(p)) s.files.set(p, await formatFile(p, c));
    const forge = ensureForgeDir(dir);
    const base = join(forge, 'base');

    // Resync: three-way. Instance changes are taken, local changes kept, conflicts reported (resolve.ts).
    if (mode === 'resync') {
        if (!prior)
            throw new Error(
                `${dir} tracks ${Object.keys(manifest.instances).join(', ')}, not ${key}: pull ${key} into another folder`
            );
        prior.updateSet = updateSet;
        await writeManifest(dir, manifest);
        const a = await analyze(dir, client, { snapshot: snap, full: true });
        const r = await resync(client, a, {
            keepRemoved: args.keepRemoved,
            instState: {
                url: snap.instance,
                app: manifestApp(snap.portal.app),
                updateSet,
                reactPortal: snap.reactPortal,
                syncedAt: new Date().toISOString(),
                syncedBy: 'pull',
                user: snap.user,
                schemaHash: sha256(canonicalJson(snap.schema)),
                dependencies: s.dependencies,
                ...(componentMode ? { components: presentComponents(dir, snap) } : {}),
            },
        });
        writeFileSync(join(forge, 'snapshot.json'), JSON.stringify(snap), 'utf8');
        return {
            mode,
            dir,
            ...(componentMode ? { kind: 'component', app: snap.portal.app } : { portal: snap.portal }),
            updateSet,
            reactPortal: snap.reactPortal,
            ...r,
            unknownIgnores,
            hashMismatches: s.hashMismatches,
            notes: s.notes.concat(a.notes),
            ms: Date.now() - started,
        };
    }

    // Images: the ones any pulled file names, plus the manifest's list.
    const text = [...s.files.values()].join('\n');
    const wanted = snap.images.filter((im) => manifest.images.includes(im.name) || text.includes(im.name));
    const missingIncludes = manifest.images.filter((n) => !snap.images.some((im) => im.name === n));
    const images: Record<string, Uint8Array> = {};
    const imageNotes: string[] = [];
    for (const im of wanted) {
        let got: Awaited<ReturnType<typeof fetchImage>>;
        try {
            got = await fetchImage(client, snap.portal.slug, im.name);
        } catch (e: any) {
            // An image row with no attachment (e.g. a create that failed halfway): nothing to pull. Status then
            // shows the local file as new, and the next push fills the row.
            if (e && e.code === 'not_found') {
                imageNotes.push(`${im.name}: no attachment on the instance; skipped`);
                continue;
            }
            throw e;
        }
        const bytes = Buffer.from(got.base64, 'base64');
        const h = sha256(bytes);
        if (im.sha256 && h !== im.sha256)
            imageNotes.push(`${im.name}: content sha256 ${h} ≠ attachment hash ${im.sha256}`);
        images[im.name] = bytes;
    }

    // File-space hashes in the manifest (status.ts fileHash; hashVersion 2) and a unit hash per structure record.
    for (const [k, rec] of Object.entries(s.records)) {
        if (!rec.files) continue;
        const prefix = k.startsWith('component:') ? componentDir(k.slice(10)) : `themes/${k.slice(6)}/`;
        for (const name of Object.keys(rec.files))
            rec.files[name] = fileHash(prefix + name, s.files.get(prefix + name)!);
    }
    const units = decompose(s.portal).units;
    const comps = componentMode ? presentComponents(dir, snap) : [];
    for (const [k, rec] of Object.entries(s.records)) if (units.has(k)) rec.unit = units.get(k)!.hash;

    // The instance rendering: .forge/base/ (what status compares against), and the raw snapshot.
    rmSync(base, { recursive: true, force: true });
    for (const [p, c] of s.files) writeText(base, p, c);
    for (const [n, b] of Object.entries(images)) writeBytes(base, 'assets/' + n, b);
    // A component workspace has no portal.mjs to show the base is there: a marker file does.
    if (componentMode) writeText(base, BASE_MARK, 'base\n');
    writeFileSync(join(forge, 'snapshot.json'), JSON.stringify(snap), 'utf8');

    let comparison: Comparison | null = null;
    let written = 0;
    if (mode === 'adopt') comparison = await compareDirs(base, dir);
    else {
        for (const [p, c] of s.files) {
            writeText(dir, p, c);
            written++;
        }
        for (const [n, b] of Object.entries(images)) {
            writeBytes(dir, 'assets/' + n, b);
            written++;
        }
    }

    const imgState: Manifest['instances'][string]['images'] = {};
    for (const im of wanted) {
        // Skipped above (no attachment): not in the base, so a push treats it as a create and fills the row.
        if (!images[im.name]) continue;
        imgState[im.name] = {
            id: im.id,
            scope: im.scope,
            sha256: sha256(images[im.name]),
            size: images[im.name].length,
            modCount: im.modCount,
        };
    }
    manifest.instances[key] = {
        url: snap.instance,
        app: manifestApp(snap.portal.app),
        updateSet,
        // A component workspace has no portal: empty ids keep every portal-keyed lookup harmless.
        portal: { slug: snap.portal.slug, id: snap.portal.id },
        ...(componentMode ? { components: comps } : {}),
        reactPortal: snap.reactPortal,
        syncedAt: new Date().toISOString(),
        syncedBy: mode === 'adopt' ? 'adopt' : 'pull',
        user: snap.user,
        schemaHash: sha256(canonicalJson(snap.schema)),
        records: s.records,
        images: imgState,
        dependencies: s.dependencies,
        hashVersion: 2,
    };
    if (args.namespace && !manifest.namespace) manifest.namespace = args.namespace;
    await writeManifest(dir, manifest);

    const count = (prefix: string) => Object.keys(s.records).filter((k) => k.startsWith(prefix)).length;
    return {
        mode,
        dir,
        ...(componentMode
            ? { kind: 'component', app: snap.portal.app, components: comps, usage: snap.usage }
            : { portal: snap.portal }),
        updateSet,
        reactPortal: snap.reactPortal,
        counts: {
            components: count('component:'),
            sourceFiles: count('file:'),
            pages: count('page:'),
            variants: count('variant:'),
            panels: count('panel:'),
            menus: count('menu:'),
            items: count('item:'),
            placements: count('placement:'),
            criteriaLists: count('criteria:'),
            theme: count('theme:'),
            images: wanted.length,
            files: s.files.size + wanted.length,
        },
        written,
        ignored: s.ignored,
        unknownIgnores,
        imagesNotPulled: snap.images.filter((im) => !wanted.includes(im)).map((im) => im.name),
        missingIncludes,
        dependencies: Object.keys(s.dependencies).length,
        hashMismatches: s.hashMismatches,
        notes: s.notes.concat(imageNotes),
        differences: comparison ? brief(comparison) : undefined,
        ms: Date.now() - started,
    };
}

/**
 * The components a component workspace tracks after a pull: the ones the instance returned plus local folders
 * (new components not pushed yet), sorted.
 * @param dir the workspace folder
 * @param snap the snapshot just read
 */
function presentComponents(dir: string, snap: Snapshot): string[] {
    const set = new Set<string>(snap.components.map((c) => c.uniqueId));
    for (const u of localComponentIds(dir)) set.add(u);
    return Array.from(set).sort();
}

function brief(c: Comparison) {
    return {
        same: c.same,
        onlyInstance: c.onlyA,
        onlyLocal: c.onlyB,
        differ: c.differ,
        portal: c.portal,
    };
}

/**
 * The re-pull's dry run (`rpf pull --check`, workspace_pull { check: true }, Forge's pull dialog): the full three-way
 * analysis a resync starts from, and its decisions (resolve.ts resyncPlan): the instance changes it takes (who and
 * when), the local removals it restores, the conflicts it leaves for resolve, and how many local changes it keeps.
 * Writes nothing, locally or on the instance.
 * @param client the Forge client (unused when source is given)
 * @param args.workspace the workspace folder
 * @param args.keepRemoved as the pull's keepRemoved
 * @param args.source a snapshot source (tests)
 */
export async function pullPlan(
    client: ForgeClient | null,
    args: { workspace: string; keepRemoved?: boolean; source?: SnapshotSource }
): Promise<Record<string, unknown>> {
    const started = Date.now();
    const a = await analyze(args.workspace, client, { full: true, source: args.source });
    const plan = resyncPlan(a, args.keepRemoved);
    const rep: any = report(a);
    const n = rep.counts || {};
    return {
        dryRun: true,
        mode: 'resync',
        dir: a.dir,
        on: a.instKey,
        ...(isComponentManifestState(a.manifest) ? { kind: 'component', app: a.inst.app } : { portal: a.inst.portal }),
        syncedAt: a.inst.syncedAt,
        upToDate: !plan.taken.length && !plan.restored.length && !plan.conflicts.length,
        take: rep.instance,
        conflicts: rep.conflicts,
        restore: plan.restored,
        // Local removals are restored unless keepRemoved; every other local change is kept.
        keptLocal: rep.local.filter((l: any) => args.keepRemoved || l.change !== 'removed'),
        renames: rep.renames,
        counts: {
            take: rep.instance.length,
            conflicts: rep.conflicts.length,
            restore: plan.restored.length,
            local: n.local || 0,
        },
        next:
            plan.taken.length || plan.restored.length || plan.conflicts.length
                ? 'workspace_pull (rpf pull) applies it; conflicts stay local for workspace_resolve'
                : 'Nothing to take: the workspace has the latest from the instance',
        notes: a.notes,
        ms: Date.now() - started,
    };
}

/** A component workspace's manifest (no portal). */
function isComponentManifestState(m: Manifest): boolean {
    return m.kind === 'component';
}
