import {
    COMPONENT_NAMESPACE_RE,
    REACT_PORTAL_SCOPE,
    defaultNamespaceFor,
    keyFromName,
    namespaceProblem,
    namespaceRefusal,
} from './create/component-id.ts';

/**
 * Applications as React Portal's tooling shows them: the kind of owner, its display label, which update sets may be
 * offered for writes and which namespace a new workspace suggests.
 *
 * The instance resolves applications (sys_id, a unique scope name, or `global` for plain Global) and answers with
 * `kind` and `label` on every row. This module only reads those fields, deriving them for older instances whose rows
 * lack them. It never resolves a scope name to an application itself: a scope name is not unique (every global
 * application's scope name is `global`), so lookups go by id.
 */

/** The four kinds of owner a portal or component can have. */
export type AppKind = 'react-portal' | 'scoped' | 'global-app' | 'global';

/** The kinds, for validation. */
export const APP_KINDS: AppKind[] = ['react-portal', 'scoped', 'global-app', 'global'];

/** The id the instance uses for plain Global (no application). */
export const PLAIN_GLOBAL_ID = 'global';

/** An application row as `/apps`, snapshots and forge.workspace.json carry it (every field optional for old rows). */
export interface AppLike {
    id?: string;
    scope?: string;
    name?: string;
    kind?: string;
    label?: string;
    reactPortal?: boolean;
}

/** An update set row as `/update-sets` lists it. */
export interface SetLike {
    id?: string;
    name?: string;
    isDefault?: boolean;
    writable?: boolean;
}

/**
 * The kind of an application: its own `kind` when the instance sent one, else derived from its id and scope (older
 * instances and manifests): id `global` is plain Global, any other row with scope `global` is a global application.
 * @param app an application row
 * @returns the kind
 */
export function appKind(app: AppLike | null | undefined): AppKind {
    const a = app || {};
    if (a.kind && (APP_KINDS as string[]).includes(a.kind)) return a.kind as AppKind;
    const id = String(a.id || '');
    const scope = String(a.scope || '');
    if (id === PLAIN_GLOBAL_ID) return 'global';
    if (a.reactPortal || scope === REACT_PORTAL_SCOPE) return 'react-portal';
    if (scope === 'global') return id ? 'global-app' : 'global';
    return 'scoped';
}

/**
 * Whether a kind is one of the two Global kinds (a global application or plain Global): they have no Default update
 * set to write into, need a named one, run server scripts as ES5 and pick a component namespace of their own.
 * @param kind the kind, or an application row
 * @returns true for `global-app` and `global`
 */
export function isGlobalKind(kind: AppKind | AppLike | null | undefined): boolean {
    const k = typeof kind === 'string' ? kind : appKind(kind);
    return k === 'global-app' || k === 'global';
}

/**
 * The display label of an application: the instance's `label`, else "React Portal", "<name>",
 * "<name> · Global app" or "Global (no application)". Never a bare `global`.
 * @param app an application row
 * @returns the label
 */
export function appLabel(app: AppLike | null | undefined): string {
    const a = app || {};
    if (a.label) return String(a.label);
    const kind = appKind(a);
    const name = String(a.name || '').trim();
    if (kind === 'global') return 'Global (no application)';
    if (kind === 'react-portal') return 'React Portal';
    if (kind === 'global-app') return `${name || String(a.id || 'Unnamed')} · Global app`;
    return name || String(a.scope || a.id || '');
}

/**
 * A short badge for a kind, shown beside the label in pickers ('' for scoped apps, whose scope name is the hint).
 * @param kind the kind
 * @returns 'React Portal', 'Global app', 'Global' or ''
 */
export function kindBadge(kind: AppKind): string {
    if (kind === 'react-portal') return 'React Portal';
    if (kind === 'global-app') return 'Global app';
    if (kind === 'global') return 'Global';
    return '';
}

/**
 * The picker hint of an application: the badge for the Global kinds and React Portal, the scope name for scoped apps.
 * @param app an application row
 * @returns the hint
 */
export function appHint(app: AppLike): string {
    const kind = appKind(app);
    return kind === 'scoped' ? String(app.scope || '') : kindBadge(kind);
}

/**
 * The value a request names the application with: its sys_id (plain Global: `global`). Ids are authoritative; a
 * scope name is ambiguous for every global application.
 * @param app an application row
 * @returns the id, or the scope name for an old row without one
 */
export function appRefOf(app: AppLike): string {
    return String(app.id || app.scope || '');
}

/**
 * How portal.mjs names its application: the scope name for React Portal and scoped apps (unique, and readable), the
 * sys_id for a global application (its scope name `global` is shared), `global` for plain Global.
 * @param app an application row
 * @returns the value of portal.mjs `app`
 */
export function portalAppRef(app: AppLike): string {
    const kind = appKind(app);
    if (kind === 'global') return PLAIN_GLOBAL_ID;
    if (kind === 'global-app') return String(app.id || '');
    return String(app.scope || app.id || '');
}

/**
 * An application row with `kind` and `label` filled in (the instance's, else derived), for older instances.
 * @param app an application row
 * @returns a copy with kind and label
 */
export function withKind<T extends AppLike>(app: T): T & { kind: AppKind; label: string } {
    return { ...app, kind: appKind(app), label: appLabel(app) };
}

/**
 * The application as forge.workspace.json records it: `{ id, name, scope, kind }` (`id` authoritative).
 * @param app the snapshot's or the list's application row
 * @returns the manifest's app entry
 */
export function manifestApp(app: AppLike): { id: string; name: string; scope: string; kind: AppKind } {
    return {
        id: String(app.id || ''),
        name: String(app.name || ''),
        scope: String(app.scope || ''),
        kind: appKind(app),
    };
}

/** What {@link findApp} found. */
export interface FindAppResult<T> {
    app: T | null;
    /** Several applications share the scope name asked for: pick one by id. */
    ambiguous?: { id: string; label: string }[];
}

/**
 * Finds an application in a list by what a user typed: its sys_id, `global` (plain Global), or a scope name that
 * exactly one row of the list holds. The list is the instance's; nothing is resolved locally beyond it. Scope names
 * compare case-insensitively, as the instance's resolver does, and every spelling of `global` but the literal
 * ('Global', 'GLOBAL') names all Global owners at once, so it is ambiguous like there.
 * @param apps the rows of `/apps`
 * @param ref a sys_id, `global` or a scope name
 * @returns the row, or the rows a shared scope name matches
 */
export function findApp<T extends AppLike>(apps: T[], ref: string): FindAppResult<T> {
    const want = String(ref || '').trim();
    if (!want) return { app: null };
    const byId = apps.find((x) => String(x.id || '') === want);
    if (byId) return { app: byId };
    if (want === PLAIN_GLOBAL_ID) return { app: apps.find((x) => appKind(x) === 'global') || null };
    const lower = want.toLowerCase();
    const byScope = apps.filter((x) => String(x.scope || '').toLowerCase() === lower);
    if (byScope.length === 1 && lower !== PLAIN_GLOBAL_ID) return { app: byScope[0] || null };
    if (byScope.length > 1 || (byScope.length && lower === PLAIN_GLOBAL_ID))
        return {
            app: null,
            ambiguous: byScope
                .map((x) => ({ id: String(x.id || ''), label: appLabel(x) }))
                .sort((x, y) => x.label.localeCompare(y.label)),
        };
    return { app: null };
}

/**
 * The candidates of an instance's 400 `ambiguous_app` refusal (`{ candidates: [{ id, label }] }`), or null for any
 * other error.
 * @param e the thrown error (a ForgeError with `code` and `details`)
 * @returns the candidates, or null
 */
export function ambiguousCandidates(e: unknown): { id: string; label: string }[] | null {
    const err = e as { code?: string; details?: any } | null;
    if (!err || err.code !== 'ambiguous_app') return null;
    const d = err.details || {};
    const list = Array.isArray(d.candidates) ? d.candidates : Array.isArray(d) ? d : [];
    return list.map((c: any) => ({ id: String((c && c.id) || ''), label: String((c && (c.label || c.name)) || '') }));
}

/**
 * The message for a scope name several applications share.
 * @param ref what was asked for
 * @param candidates the applications it matches
 * @returns one line naming each by id and label
 */
export function ambiguousMessage(ref: string, candidates: { id: string; label: string }[]): string {
    return `"${ref}" names ${candidates.length} applications: name one by its sys_id (${candidates
        .map((c) => `${c.id} = ${c.label}`)
        .join('; ')})`;
}

/**
 * Whether an update set may be offered for writes into an application of this kind. Both Global kinds refuse Default
 * sets (a global application has none of its own, and Global Default is never written by our tools); the instance
 * also marks such sets `writable: false`.
 * @param set the update set row
 * @param kind the application's kind
 * @returns true when the set can be picked
 */
export function isOfferableSet(set: SetLike, kind: AppKind): boolean {
    if (set.writable === false) return false;
    if (isGlobalKind(kind) && set.isDefault) return false;
    return true;
}

/**
 * The update sets a picker offers for an application of this kind (Default sets left out for both Global kinds).
 * @param sets the application's in-progress sets
 * @param kind the application's kind
 * @returns the offerable sets, in the order given
 */
export function offerableSets<T extends SetLike>(sets: T[], kind: AppKind): T[] {
    return (sets || []).filter((s) => isOfferableSet(s, kind));
}

/**
 * Why a named update set can't take writes for this kind ('' when it can).
 * @param set the update set row
 * @param app the application row
 * @returns the refusal, or ''
 */
export function setRefusal(set: SetLike, app: AppLike): string {
    if (isOfferableSet(set, appKind(app))) return '';
    return `"${set.name}" is a Default update set: ${appLabel(app)} needs a named in-progress update set of its own (pick one, or create a new one)`;
}

/**
 * The namespace a new workspace of this application suggests: React Portal's `app`, a scoped app's scope name, a
 * global application's name as a namespace ("HR Portal" → `hr-portal`), nothing for plain Global (the author types
 * one). A suggestion the namespace rules refuse becomes ''.
 * @param app the application row
 * @returns the suggested namespace, or ''
 */
export function suggestNamespace(app: AppLike): string {
    const kind = appKind(app);
    if (kind === 'global') return '';
    if (kind === 'global-app') {
        const ns = keyFromName(String(app.name || ''))
            .slice(0, 40)
            .replace(/-+$/, '');
        return COMPONENT_NAMESPACE_RE.test(ns) && !namespaceRefusal(ns, 'global') ? ns : '';
    }
    return defaultNamespaceFor(kind === 'react-portal' ? REACT_PORTAL_SCOPE : String(app.scope || ''));
}

/**
 * Why `namespace` can't be this application's namespace ('' when it can): the namespace rules, React Portal's
 * restricted namespaces, and another listed application's scope name.
 * @param namespace the namespace typed
 * @param app the owning application row
 * @param apps the instance's application rows, to catch another app's scope name (optional)
 * @returns the problem, or ''
 */
export function namespaceProblemFor(namespace: string, app: AppLike, apps: AppLike[] = []): string {
    const ns = String(namespace || '').trim();
    const owner = appKind(app) === 'react-portal' ? REACT_PORTAL_SCOPE : String(app.scope || 'global');
    const own = namespaceProblem(ns) || namespaceRefusal(ns, owner);
    if (own) return own;
    const other = apps.find((x) => x.scope && x.scope !== 'global' && x.scope === ns && x.id !== app.id);
    return other ? `"${ns}" is the scope name of ${appLabel(other)}: pick a namespace of your own` : '';
}

/** A planned dependency on React Portal, as dry runs of apply_workspace and create_portal report it. */
export interface PlannedDependency {
    action: 'create' | 'none' | 'raise';
    appId?: string;
    appLabel?: string;
    minVersion?: string;
}

/**
 * The planned dependency of a dry run: `dependency` on the plan or on the response around it (absent for plain Global
 * and React Portal's own records, and on instances that don't plan one).
 * @param res a dry run's plan or response
 * @returns the planned dependency, or null
 */
export function plannedDependency(res: any): PlannedDependency | null {
    const d = (res && res.dependency) || (res && res.plan && res.plan.dependency) || null;
    if (!d || typeof d !== 'object' || !d.action) return null;
    return d as PlannedDependency;
}

/**
 * One line describing a planned dependency on React Portal.
 * @param dep the planned dependency
 * @returns the line
 */
export function dependencyLine(dep: PlannedDependency): string {
    const who = dep.appLabel || dep.appId || 'The application';
    const min = dep.minVersion ? ` ${dep.minVersion}` : '';
    if (dep.action === 'create') return `${who} gets a dependency on React Portal${min} (minimum version)`;
    if (dep.action === 'raise') return `${who}'s dependency on React Portal is raised to${min || ' a newer version'}`;
    return `${who} already depends on React Portal${min ? ` (minimum${min})` : ''}`;
}
