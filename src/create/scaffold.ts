import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { defaultNamespaceFor, keyProblem, namespaceProblem, namespaceRefusal } from './component-id.ts';
import { formatFile } from '#src/workspace/layout.ts';
import { isGlobalKind, suggestNamespace } from '#src/apps.ts';
import { isComponentManifest, readManifest, writeManifest } from '#src/workspace/manifest.ts';
import { exampleCompat, exampleComponentFiles, examplesDir, findExample, renameExampleRefs } from '#src/examples.ts';
import { KINDS, pascalFromKey, scaffold, titleFromKey, type Kind } from './templates.ts';

/**
 * The per-kind component templates (.plans/forge-portal-builder.md §4a.2): one set used by every creation path, so a
 * component starts with all the files its kind needs whether it came from `rpf new component`, `rpf init --component
 * --new`, Forge's new-project wizard or the MCP's `scaffold_component`. A widget gets `main.tsx` (reading
 * `useServer()` with a pending state), `server.js`, `options.schema.json`, `styles.css` and a `component.json` with
 * `placeable` and `serverMode: "on-demand"`; layouts render `<Region>`s and `<SidePanelRegion>`; blocks use
 * `useBlock()`.
 *
 * The templates are original code for rpf (MIT): they import only the host kit and `@portal/runtime`. They live in
 * templates.ts, which the instance's create_component starters are generated from (scripts/gen-shared.mjs).
 */

// The templates themselves live in templates.ts (import-free, also the instance starters' source); re-exported
// here so existing importers keep working.
export { KINDS, pascalFromKey, scaffold, titleFromKey };
export type { Kind };

/** What to edit next, per kind (returned to agents and printed by the CLI). */
export function nextSteps(kind: Kind, uid: string, componentWorkspace: boolean): string {
    const [ns, key] = uid.split('/');
    const dir = `components/@${ns}/${key}`;
    const edit =
        kind === 'widget'
            ? `edit ${dir}/main.tsx and ${dir}/server.js (serverMode "on-load" in component.json when the first render needs the data). Every widget keeps its server.js and serverMode, even unused: leave the stub (or blank its body), don't delete the file or drop serverMode; checks and the push dialog don't flag an untouched stub`
            : kind === 'layout'
              ? `edit ${dir}/main.tsx and styles.css; regions are in component.json`
              : `edit ${dir}/main.tsx`;
    const preview = componentWorkspace
        ? 'preview it on the component stage (rpf dev; agents: dev_stage { component }, then dev_open route "stage")'
        : kind === 'widget' || kind === 'block'
          ? 'place it on a page in portal.mjs and preview the page (rpf dev; agents: dev_open)'
          : kind === 'layout'
            ? 'set it as a page or portal layout in portal.mjs and preview (rpf dev; agents: dev_open)'
            : 'import it from a widget and preview that widget';
    return `next: ${edit}; ${preview}; then check (rpf check / workspace_check)`;
}

/**
 * The owning application's scope of a workspace: the one app its forge.workspace.json records across instances, or
 * '' when it records none (never pushed) or more than one.
 * @param ws the workspace folder
 * @returns the scope name or ''
 */
export function workspaceAppScope(ws: string): string {
    try {
        const m = JSON.parse(readFileSync(join(ws, 'forge.workspace.json'), 'utf8'));
        const scopes = new Set<string>();
        for (const inst of Object.values<any>((m && m.instances) || {}))
            if (inst && inst.app && inst.app.scope) scopes.add(String(inst.app.scope));
        return scopes.size === 1 ? Array.from(scopes)[0] : '';
    } catch {
        return '';
    }
}

/**
 * The component namespace of a workspace: the one its forge.workspace.json records (`namespace`, chosen at init),
 * else the owning application's default (React Portal: `app`; a scoped app: its scope name). Global applications and
 * plain Global have no default (their scope name `global` is shared): '' until the workspace records one.
 * @param ws the workspace folder
 * @returns the namespace, or ''
 */
export function workspaceNamespace(ws: string): string {
    let m: ReturnType<typeof readManifest> = null;
    try {
        m = readManifest(ws);
    } catch {
        return '';
    }
    if (!m) return '';
    if (m.namespace) return m.namespace;
    const apps = Object.values(m.instances || {})
        .map((inst) => inst && inst.app)
        .filter(Boolean);
    const ids = new Set(apps.map((a) => a.id || a.scope));
    if (ids.size !== 1 || isGlobalKind(apps[0])) return '';
    return suggestNamespace(apps[0]);
}

/**
 * The React Portal version the workspace last synced against (the manifest's `reactPortal`): the offline stand-in
 * for the instance's version when checking an example's `requires`.
 * @param ws the workspace folder
 * @returns the version, or '' when unknown
 */
export function workspaceReactPortal(ws: string): string {
    try {
        const m = JSON.parse(readFileSync(join(ws, 'forge.workspace.json'), 'utf8'));
        for (const inst of Object.values<any>((m && m.instances) || {}))
            if (inst && inst.reactPortal) return String(inst.reactPortal);
    } catch {
        // No manifest: unknown.
    }
    return '';
}

/**
 * Resolves a new component's id against the shared rules (create/component-id.ts): a bare key takes the workspace's
 * namespace (or the app's default), React Portal's restricted namespaces are refused, and another app's scope as the
 * namespace is allowed with a warning.
 * @param ref `<ns>/<key>`, or `<key>`
 * @param scope the workspace app's scope ('' = unknown; `global` for global applications and plain Global)
 * @param namespace the workspace's namespace (workspaceNamespace), which a bare key takes; default: the scope's
 * @returns the id, or the problem; plus a warning
 */
export function resolveNewComponentId(
    ref: string,
    scope: string,
    namespace?: string
): { uid: string; problem: string; warning: string } {
    const defaultNs = namespace || defaultNamespaceFor(scope);
    let uid = String(ref || '').replace(/^@/, '');
    if (uid && uid.indexOf('/') < 0 && defaultNs) uid = `${defaultNs}/${uid}`;
    const [ns, key, extra] = uid.split('/');
    const problem =
        !ns || !key || extra !== undefined
            ? `"${uid}": give <namespace>/<key>${defaultNs ? ` (or just <key> for ${defaultNs}/<key>)` : ''}`
            : namespaceProblem(ns) || keyProblem(key) || namespaceRefusal(ns, scope);
    // Scopes always hold "_": a namespace shaped like one that isn't this app's can collide with what that app ships.
    const warning =
        !problem && scope && ns !== scope && ns !== namespace && /^[a-z][a-z0-9]*_[a-z0-9_]+$/.test(ns)
            ? `"${ns}" looks like another application's scope (this workspace's ${scope === 'global' ? 'namespace is ' + (namespace || 'not set') : 'app is ' + scope}); ids there can collide with what that app ships`
            : '';
    return { uid, problem, warning };
}

/** What {@link copyExample} wrote and left out. */
export interface CopyResult {
    example: string;
    /** Written paths, relative to the workspace. */
    files: string[];
    /** Component ids created. */
    components: string[];
    /** Example files not copied (README, portal.mjs fragments, workspace files), with why. */
    skipped: { file: string; why: string }[];
}

/**
 * Copies an example's components and themes into a workspace (`rpf examples copy`): the `example` namespace becomes
 * `ns` (default: the workspace app's default namespace), or with `as` the one component becomes that id. portal.mjs
 * fragments and workspace files are never merged automatically: they're reported as skipped so the caller can show
 * them. Never overwrites: an existing target folder refuses the whole copy before anything is written.
 * @param ws the workspace folder
 * @param id the example id
 * @param o `as` (one component's new id), `ns` (the namespace for every component), the instance version, formatter
 * @returns what was written and skipped
 * @throws for an unknown example, an unmet requirement, `as` on a multi-component example or an existing folder
 */
export async function copyExample(
    ws: string,
    id: string,
    o: {
        as?: string;
        ns?: string;
        reactPortal?: string;
        format?: (path: string, content: string) => Promise<string>;
    } = {}
): Promise<CopyResult> {
    const dir = examplesDir();
    const e = findExample(id, dir);
    if (!e) throw new Error(`No example "${id}" (rpf examples lists them)`);
    const c = exampleCompat(e, o.reactPortal);
    if (!c.ok)
        throw new Error(
            `Example "${id}" needs React Portal ${c.needs} on the instance (this one runs ${o.reactPortal})`
        );
    const compKeys = Array.from(
        new Set(
            e.files
                .map((f) => /^components\/@example\/([a-z][a-z0-9-]*)\//.exec(f))
                .filter((m): m is RegExpExecArray => !!m)
                .map((m) => m[1])
        )
    );
    if (o.as && compKeys.length !== 1)
        throw new Error(`--as needs an example with one component; "${id}" has ${compKeys.length} (use --ns)`);
    const ns = o.as ? o.as.split('/')[0] : o.ns || workspaceNamespace(ws) || 'example';
    /** Renames every example reference in a text to the target ids. */
    const rename = (text: string) =>
        o.as ? renameExampleRefs(text, `example/${compKeys[0]}`, o.as) : renameExampleRefs(text, 'example', ns);
    /** The workspace path an example file goes to ('' = not copied). */
    const target = (f: string): string => {
        const m = /^components\/@example\/([a-z][a-z0-9-]*)\/(.+)$/.exec(f);
        if (m) return o.as ? `components/@${o.as}/${m[2]}` : `components/@${ns}/${m[1]}/${m[2]}`;
        if (/^themes\//.test(f)) return f;
        return '';
    };
    const skipped: CopyResult['skipped'] = [];
    const plan: { from: string; to: string }[] = [];
    for (const f of e.files) {
        const to = target(f);
        if (to) plan.push({ from: f, to });
        else
            skipped.push({
                file: f,
                why:
                    f === 'portal.mjs'
                        ? `a portal.mjs fragment: merge its entries into your portal.mjs by hand (rpf examples show ${id} portal.mjs)`
                        : f === 'README.md'
                          ? 'notes (rpf examples show ' + id + ')'
                          : 'a workspace file: rpf init writes your own',
            });
    }
    if (!plan.length) throw new Error(`Example "${id}" has nothing to copy into a workspace: rpf examples show ${id}`);
    const roots = Array.from(
        new Set(
            plan.map((p) =>
                p.to
                    .split('/')
                    .slice(0, p.to.startsWith('components/') ? 3 : 2)
                    .join('/')
            )
        )
    );
    for (const r of roots) if (existsSync(join(ws, ...r.split('/')))) throw new Error(`${r} already exists`);
    const format = o.format || formatFile;
    const written: string[] = [];
    for (const p of plan) {
        const text = rename(readFileSync(join(dir, id, ...p.from.split('/')), 'utf8'));
        const abs = join(ws, ...p.to.split('/'));
        mkdirSync(join(abs, '..'), { recursive: true });
        writeFileSync(abs, await format(p.to, text.endsWith('\n') ? text : text + '\n'));
        written.push(p.to);
    }
    const components = roots.filter((r) => r.startsWith('components/@')).map((r) => r.slice('components/@'.length));
    const m = readManifest(ws);
    if (m && isComponentManifest(m) && components.length) {
        for (const inst of Object.values(m.instances))
            inst.components = Array.from(new Set((inst.components || []).concat(components))).sort();
        await writeManifest(ws, m);
    }
    return { example: id, files: written, components, skipped };
}

/** Options of {@link scaffoldComponent}. */
export interface ScaffoldOptions {
    /** `<namespace>/<key>` (validated by the caller). */
    id: string;
    /** The kind (default widget; ignored with `from`, which takes the example's kind). */
    kind?: Kind;
    /** Display name (default: from the key). */
    name?: string;
    description?: string;
    /** An example id (rpf-core/examples) to start from instead of the kind's template. */
    from?: string;
    /** The instance's React Portal version, for the example's `requires` check ('' = unknown, not checked). */
    reactPortal?: string;
    /** Formats one file (default: the configured Prettier style, formatFile). */
    format?: (path: string, content: string) => Promise<string>;
}

/** What {@link scaffoldComponent} wrote. */
export interface ScaffoldResult {
    uniqueId: string;
    kind: Kind;
    /** Written paths, relative to the workspace. */
    files: string[];
    from?: string;
    /** Whether the workspace is a component workspace (the component joined its tracked list). */
    componentWorkspace: boolean;
    next: string;
}

/**
 * Writes a new component folder in a workspace: the kind's template (or an example with `from`), formatted, and in a
 * component workspace adds the id to the manifest's tracked components (.plans/component-workspaces.md §2). Refuses
 * an existing folder; never overwrites.
 * @param ws the workspace folder
 * @param o the component and where it starts from
 * @returns the written files and the next step
 * @throws when the folder exists, the example is unknown or needs a newer React Portal
 */
export async function scaffoldComponent(ws: string, o: ScaffoldOptions): Promise<ScaffoldResult> {
    const [ns, key] = o.id.split('/');
    const dir = join(ws, 'components', '@' + ns, key);
    if (existsSync(dir)) throw new Error(`components/@${ns}/${key} already exists`);
    let kind: Kind = o.kind || 'widget';
    let files: Record<string, string>;
    if (o.from) {
        const ex = exampleComponentFiles(o.from, o.id, {
            name: o.name,
            description: o.description,
            reactPortal: o.reactPortal,
        });
        kind = ex.kind as Kind;
        files = ex.files;
    } else files = scaffold(o.id, kind, o.name || titleFromKey(key), o.description || '');
    const format = o.format || formatFile;
    mkdirSync(dir, { recursive: true });
    const written: string[] = [];
    for (const [f, content] of Object.entries(files)) {
        const rp = `components/@${ns}/${key}/${f}`;
        const text = content.endsWith('\n') ? content : content + '\n';
        mkdirSync(join(dir, f, '..'), { recursive: true });
        writeFileSync(join(dir, f), await format(rp, text));
        written.push(rp);
    }
    const m = readManifest(ws);
    const componentWorkspace = !!(m && isComponentManifest(m));
    if (m && componentWorkspace) {
        for (const inst of Object.values(m.instances))
            inst.components = Array.from(new Set((inst.components || []).concat([o.id]))).sort();
        await writeManifest(ws, m);
    }
    return {
        uniqueId: o.id,
        kind,
        files: written,
        ...(o.from ? { from: o.from } : {}),
        componentWorkspace,
        next: nextSteps(kind, o.id, componentWorkspace),
    };
}
