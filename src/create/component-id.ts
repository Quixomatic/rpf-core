// GENERATED from react-portal/src/server/lib/component-id.ts by TurboForge scripts/sync.mjs — do not edit (edit the source, then run
// `node scripts/sync.mjs` in the TurboForge workspace). source-sha256: bd158bc4a6405dfb6d38b480c6d5318d84c4000bd7a5eea9921ac15666dfe828
/**
 * Component id rules: ONE source for every place that validates or parses a component's
 * `<namespace>/<key>` and its import specifiers (`components:<ns>/<key>`, `utilities:<ns>/<key>`).
 *
 * Pure (no Glide, no imports), so `scripts/gen-shared.mjs` copies it verbatim to the host
 * (packages/portal-host/src/runtime/component-id.js) and to forge-core (rpforge, Forge MCP), and
 * `node tests/component-id.test.mjs` runs the same cases against every copy.
 *
 * - Namespace: 1-40 characters, a lower-case letter first, then lower-case letters, digits, dashes and
 *   underscores. Underscores let an application's scope name (`x_saw_crm`) be its namespace.
 * - Key: 1-80 characters, a lower-case letter first, then lower-case letters, digits and dashes (the
 *   hyphen convention of every existing key: "Order List" → `order-list`). Matches the dictionary
 *   (key maxLength 80, unique_id 121 = 40 + '/' + 80).
 * - Restricted namespaces belong to React Portal: other applications can't create components in them
 *   (Studio, the REST API, Forge and the "RP: Normalize component definition" rule all refuse).
 */

/** A component namespace. */
export const COMPONENT_NAMESPACE_RE = /^[a-z][a-z0-9_-]{0,39}$/;
/** A component key. */
export const COMPONENT_KEY_RE = /^[a-z][a-z0-9-]{0,79}$/;
/** A whole component id, `<namespace>/<key>` (groups: namespace, key). */
export const COMPONENT_ID_RE = /^([a-z][a-z0-9_-]{0,39})\/([a-z][a-z0-9-]{0,79})$/;
/** A record import specifier (groups: prefix, `<namespace>/<key>`). */
export const RECORD_IMPORT_RE = /^(components|utilities):([a-z][a-z0-9_-]{0,39}\/[a-z][a-z0-9-]{0,79})$/;
/**
 * Source of a value import statement of a record (groups: namespace, key). Callers build their own
 * RegExp with the `gm` flags: a shared global regex keeps lastIndex between callers.
 * `import type` lines are skipped (erased at compile time, no runtime dependency).
 */
export const RECORD_IMPORT_STATEMENT_SOURCE =
    '^\\s*import\\s+(?!type\\s)[^\'"]*[\'"](?:components|utilities):([a-z][a-z0-9_-]*)\\/([a-z][a-z0-9-]*)[\'"]';

/** The namespace of React Portal's own core library (also the namespace before per-app defaults). */
export const CORE_NAMESPACE = 'app';
/** The component kinds, in the order Studio lists them. */
export const COMPONENT_KINDS = ['widget', 'layout', 'block', 'primitive', 'utility'];
/** React Portal's application scope. */
export const REACT_PORTAL_SCOPE = 'x_312987_portal';

/**
 * Namespaces only React Portal may create components in, with the reason (shown to authors after
 * 'reserved for React Portal: ', so each reason reads from React Portal's point of view).
 * Keep the list short: each entry is a promise that React Portal owns or will ship that namespace.
 */
export const RESTRICTED_NAMESPACES: { namespace: string; reason: string }[] = [
    { namespace: 'app', reason: 'its core library (app/data-table, app/field, …)' },
    { namespace: 'charts', reason: 'its chart gallery (charts/orders-overview, …)' },
    { namespace: 'sn', reason: 'kept for the ServiceNow platform wrappers it ships' },
    { namespace: 'now', reason: 'kept for the ServiceNow platform wrappers it ships' },
    { namespace: 'servicenow', reason: 'kept for the ServiceNow platform wrappers it ships' },
    { namespace: 'rp', reason: 'its own short name, kept for its future packs' },
    { namespace: 'react-portal', reason: 'its own name, kept for its future packs' },
    { namespace: REACT_PORTAL_SCOPE, reason: 'its application scope' },
    {
        namespace: 'global',
        reason: 'the scope name every global application and plain Global share: both Global kinds pick a namespace of their own',
    },
];

/** The restriction entry of `namespace`, or null when anyone may use it. */
export function restrictedNamespace(namespace: string): { namespace: string; reason: string } | null {
    const ns = String(namespace || '')
        .trim()
        .toLowerCase();
    for (let i = 0; i < RESTRICTED_NAMESPACES.length; i++)
        if (RESTRICTED_NAMESPACES[i].namespace === ns) return RESTRICTED_NAMESPACES[i];
    return null;
}

/**
 * The default namespace for a new component of an application: React Portal's own components go to
 * `app` (its core library); a scoped application's go to its scope name (`x_saw_crm`), which no other
 * application can hold. Both Global kinds (global applications and plain Global) have no default: they all
 * share the scope name `global`, so both Global kinds pick a namespace of their own (''). A scope the
 * namespace rule can't take falls back to '' too (the author picks one).
 * @param scope the owning application's scope name ('' or unknown: React Portal)
 * @returns the namespace, or '' when the author must pick one
 */
export function defaultNamespaceFor(scope: string): string {
    const s = String(scope || '')
        .trim()
        .toLowerCase();
    if (!s || s === REACT_PORTAL_SCOPE) return CORE_NAMESPACE;
    if (s === 'global') return '';
    return COMPONENT_NAMESPACE_RE.test(s) ? s : '';
}

/**
 * A key derived from a display name: "CRM Order List" → `crm-order-list`. Lower case, runs of other
 * characters become one dash, no leading or trailing dash, at most 80 characters. The result may still
 * fail COMPONENT_KEY_RE (a name that starts with a digit): the author edits it then.
 */
export function keyFromName(name: string): string {
    return String(name || '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .substring(0, 80)
        .replace(/-+$/, '');
}

/** Why `namespace` isn't a valid namespace ('' when it is). */
export function namespaceProblem(namespace: string): string {
    const ns = String(namespace || '');
    if (!ns) return 'Namespace is required.';
    if (ns.length > 40) return 'Namespace is at most 40 characters.';
    if (!COMPONENT_NAMESPACE_RE.test(ns))
        return 'Namespace must start with a lower-case letter and use lower-case letters, digits, dashes and underscores.';
    return '';
}

/** Why `key` isn't a valid key ('' when it is). */
export function keyProblem(key: string): string {
    const k = String(key || '');
    if (!k) return 'Key is required.';
    if (k.length > 80) return 'Key is at most 80 characters.';
    if (!COMPONENT_KEY_RE.test(k))
        return 'Key must start with a lower-case letter and use lower-case letters, digits and dashes.';
    return '';
}

/** Why `kind` isn't a component kind ('' when it is). */
export function kindProblem(kind: string): string {
    return COMPONENT_KINDS.indexOf(String(kind || '')) >= 0 ? '' : `Kind must be one of ${COMPONENT_KINDS.join(', ')}.`;
}

/**
 * Whether `ownerScope` may create components in `namespace`: '' when it may, else the refusal message.
 * React Portal may use every namespace; other applications may not use a restricted one.
 */
export function namespaceRefusal(namespace: string, ownerScope: string): string {
    const r = restrictedNamespace(namespace);
    if (!r) return '';
    const owner = String(ownerScope || '')
        .trim()
        .toLowerCase();
    if (!owner || owner === REACT_PORTAL_SCOPE) return '';
    return `The "${r.namespace}" namespace is reserved for React Portal: ${r.reason}. Use your application's own namespace, such as its scope name.`;
}

/** `<namespace>/<key>`, lower case. */
export function componentId(namespace: string, key: string): string {
    return `${String(namespace || '').toLowerCase()}/${String(key || '').toLowerCase()}`;
}

/** The specifier other components import it with: `utilities:<id>` for utilities, else `components:<id>`. */
export function importSpecifier(kind: string, namespace: string, key: string): string {
    return (kind === 'utility' ? 'utilities:' : 'components:') + componentId(namespace, key);
}

/** `<namespace>/<key>` → { namespace, key }, or null when it isn't a valid id. */
export function parseComponentId(id: string): { namespace: string; key: string } | null {
    const m = COMPONENT_ID_RE.exec(String(id || ''));
    return m ? { namespace: m[1], key: m[2] } : null;
}

/**
 * The `<namespace>/<key>` ids a source file imports as values (`import … from 'components:ns/key'`),
 * in order of appearance, duplicates kept. Type-only imports are skipped.
 */
export function recordImportsOf(source: string): string[] {
    const re = new RegExp(RECORD_IMPORT_STATEMENT_SOURCE, 'gm');
    const out: string[] = [];
    let m: RegExpExecArray | null;
    while ((m = re.exec(String(source || '')))) out.push(m[1] + '/' + m[2]);
    return out;
}
