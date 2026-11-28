import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { defaultNamespaceFor, keyProblem, namespaceProblem, namespaceRefusal } from './component-id.ts';
import { formatFile } from '../workspace/layout.ts';
import { isComponentManifest, readManifest, writeManifest } from '../workspace/manifest.ts';
import { exampleCompat, exampleComponentFiles, examplesDir, findExample, renameExampleRefs } from '../examples.ts';

/**
 * The per-kind component templates (.plans/forge-portal-builder.md §4a.2): one set used by every creation path, so a
 * component starts with all the files its kind needs whether it came from `rpf new component`, `rpf init --component
 * --new`, Forge's new-project wizard or the MCP's `scaffold_component`. A widget gets `main.tsx` (reading
 * `useServer()` with a pending state), `server.js`, `options.schema.json`, `styles.css` and a `component.json` with
 * `placeable` and `serverMode: "on-demand"`; layouts render `<Region>`s and `<SidePanelRegion>`; blocks use
 * `useBlock()`.
 *
 * The templates are original code for rpf (MIT): they import only the host kit and `@portal/runtime`.
 */

/** The component kinds, in the order the CLI offers them. */
export const KINDS = ['widget', 'primitive', 'block', 'layout', 'utility'] as const;
export type Kind = (typeof KINDS)[number];

/**
 * A display name from a component key (`order-card` → `Order Card`).
 * @param key the component key
 * @returns the title-cased words
 */
export function titleFromKey(key: string): string {
    return String(key || '')
        .split('-')
        .filter(Boolean)
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
        .join(' ');
}

/**
 * A PascalCase identifier from a component key (`order-card` → `OrderCard`).
 * @param key the component key
 * @returns the identifier ('Component' when the key has no letters)
 */
export function pascalFromKey(key: string): string {
    const p = titleFromKey(key).replace(/[^A-Za-z0-9]/g, '');
    return /^[A-Za-z]/.test(p) ? p : 'Component';
}

/**
 * A single-quoted JavaScript string literal (names may hold quotes or backslashes).
 * @param s the text
 * @returns the literal, quotes included
 */
const q = (s: string) => "'" + String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'";

/** Pretty JSON as the templates write it (Prettier reformats it on write anyway). */
const json = (v: unknown) => JSON.stringify(v, null, 4) + '\n';

/** The doc comment every template's main.tsx starts its component with. */
function header(uid: string, kind: Kind, description: string, name: string, extra: string[] = []): string {
    const spec = kind === 'utility' ? `utilities:${uid}` : `components:${uid}`;
    const lines = [`/**`, ` * ${spec}: ${description || name}.`];
    if (extra.length) lines.push(' *', ...extra.map((l) => (l ? ` * ${l}` : ' *')));
    lines.push(' */');
    return lines.join('\n') + '\n';
}

/**
 * A widget: placeable, with options and a server script that runs only when the client asks (on-demand).
 * @param uid `<namespace>/<key>`
 * @param name the display name
 * @param description the description
 * @returns file name → content
 */
function widget(uid: string, name: string, description: string): Record<string, string> {
    const [ns, key] = uid.split('/');
    const C = pascalFromKey(key);
    const files: Record<string, string> = {};
    files['main.tsx'] = [
        `import { useEffect } from 'react';`,
        `import { useServer } from '@portal/runtime';`,
        `import { Card, CardContent, CardHeader, CardTitle } from 'components:card';`,
        `import { Skeleton } from 'components:skeleton';`,
        ``,
        `type Options = { title?: string };`,
        `type Data = { message?: string };`,
        ``,
        header(uid, 'widget', description, name, [
            'server.js fills `data`. serverMode is "on-demand" (component.json): nothing runs on page load, so the',
            'effect below asks once after the first render, and `data` stays undefined until the answer arrives.',
            'When the first render needs the data, set serverMode to "on-load" and drop the effect (`pending` is then',
            'true until the page’s initialize result arrives).',
        ]).trimEnd(),
        `export default function ${C}({ options = {} }: { options?: Options }) {`,
        `    const { data, error, server } = useServer();`,
        `    useEffect(() => {`,
        `        // A failure lands in \`error\` as well; the catch only keeps it out of the console as unhandled.`,
        `        server.refresh().catch(() => {});`,
        `    }, []);`,
        `    const d = data as Data | undefined;`,
        `    return (`,
        `        <Card>`,
        `            <CardHeader>`,
        `                <CardTitle>{options.title || ${q(name)}}</CardTitle>`,
        `            </CardHeader>`,
        `            <CardContent>`,
        `                {error ? (`,
        `                    <p className="text-sm text-destructive">{error.message}</p>`,
        `                ) : d === undefined ? (`,
        `                    <Skeleton className="h-4 w-48" />`,
        `                ) : (`,
        `                    <p className="text-sm text-muted-foreground">{d.message}</p>`,
        `                )}`,
        `            </CardContent>`,
        `        </Card>`,
        `    );`,
        `}`,
        ``,
    ].join('\n');
    files['server.js'] = [
        `/**`,
        ` * Server script of components:${uid}. It runs in the component application's scope, as the visitor, each time the`,
        ` * client calls (serverMode "on-demand") or, with "on-load", also before the first render.`,
        ` *`,
        ` * - input: the call's input ({} on the first call). Untrusted: validate ids (/^[0-9a-f]{32}$/) before use.`,
        ` * - options: the placement's effective options (component.json defaults overlaid by the placement's).`,
        ` * - data: empty on every call; what you put here is useServer().data on the client. Store plain values.`,
        ` * - $sp: getParameter('sys_id') (URL params), getRecord, canReadRecord, getUser, addInfoMessage, log.`,
        ` * - Read records with GlideRecordSecure so the visitor's ACLs apply; check canWrite() before writing.`,
        ` * - No array spread here ([...a], f(...args)): use concat or loops. Test arrays with arr && arr.length.`,
        ` * - ES5 (compatibility) apps parse only ES5: var and function, no arrows, let / const or template literals.`,
        ` */`,
        `(function () {`,
        `    data.message = 'Edit components/@${ns}/${key}/server.js to fill data.';`,
        ``,
        `    // A record the visitor may read, from the page's URL params:`,
        `    // var sysId = String($sp.getParameter('sys_id') || '');`,
        `    // if (/^[0-9a-f]{32}$/.test(sysId)) {`,
        `    //     var gr = new GlideRecordSecure('task');`,
        `    //     if (gr.get(sysId)) data.number = gr.getValue('number');`,
        `    // }`,
        `})();`,
        ``,
    ].join('\n');
    files['options.schema.json'] = json({
        type: 'object',
        properties: { title: { type: 'string', title: 'Title', default: name } },
    });
    files['styles.css'] = [
        `/*`,
        ` * Optional CSS for components:${uid}, appended after Tailwind's output. Prefer Tailwind classes; use this file`,
        ` * for what they can't express (keyframes, complex selectors). Prefix class names (${ns}-${key}__part): every`,
        ` * component's CSS shares one shadow root. Theme colors are var(--card), var(--primary), never var(--color-*).`,
        ` */`,
        ``,
    ].join('\n');
    files['component.json'] = json({
        name,
        kind: 'widget',
        description,
        placeable: true,
        serverMode: 'on-demand',
        tailwind: true,
        defaults: { title: name },
    });
    return files;
}

/**
 * A primitive: named exports other components import, plus a default export Studio previews.
 * @param uid `<namespace>/<key>`
 * @param name the display name
 * @param description the description
 * @returns file name → content
 */
function primitive(uid: string, name: string, description: string): Record<string, string> {
    const [, key] = uid.split('/');
    const C = pascalFromKey(key);
    return {
        'main.tsx': [
            `import type { ReactNode } from 'react';`,
            ``,
            header(uid, 'primitive', description, name, [
                `Import it as \`import { ${C} } from 'components:${uid}';\`. Named exports are what importers get;`,
                'the default export is only Studio’s preview.',
            ]).trimEnd(),
            `export interface ${C}Props {`,
            `    children?: ReactNode;`,
            `    className?: string;`,
            `}`,
            ``,
            `/** ${name}: a bordered box (replace with the real piece). */`,
            `export function ${C}({ children, className = '' }: ${C}Props) {`,
            `    return <div className={'rounded-md border bg-card p-3 text-card-foreground ' + className}>{children}</div>;`,
            `}`,
            ``,
            `/** Shown in Studio's preview of the primitive. */`,
            `export default function ${C}Preview() {`,
            `    return <${C}>{${q(name)}}</${C}>;`,
            `}`,
            ``,
        ].join('\n'),
        'component.json': json({ name, kind: 'primitive', description, tailwind: true }),
    };
}

/**
 * A block: a placeable container whose drop zones admins fill.
 * @param uid `<namespace>/<key>`
 * @param name the display name
 * @param description the description
 * @returns file name → content
 */
function block(uid: string, name: string, description: string): Record<string, string> {
    const [, key] = uid.split('/');
    const C = pascalFromKey(key);
    return {
        'main.tsx': [
            `import { Region, useBlock } from '@portal/runtime';`,
            ``,
            `type Options = { gap?: string };`,
            ``,
            header(uid, 'block', description, name, [
                'Drop zones come from component.json `regions`; render each with <Region name="…" />. Spread',
                '`rootProps` on the root: it carries the placement’s CSS target, designer markers and classes.',
            ]).trimEnd(),
            `export default function ${C}() {`,
            `    const { options, rootProps } = useBlock();`,
            `    const o = options as Options;`,
            `    return (`,
            `        <div`,
            `            {...rootProps}`,
            `            className={['grid', rootProps.className].filter(Boolean).join(' ')}`,
            `            style={{ gap: o.gap || '1rem' }}`,
            `        >`,
            `            <Region name="main" />`,
            `        </div>`,
            `    );`,
            `}`,
            ``,
        ].join('\n'),
        'options.schema.json': json({
            type: 'object',
            properties: {
                gap: { type: 'string', title: 'Gap', default: '1rem', 'x-presets': ['0.5rem', '1rem', '2rem'] },
            },
        }),
        'component.json': json({
            name,
            kind: 'block',
            description,
            tailwind: true,
            regions: [{ name: 'main', label: 'Content' }],
            defaults: { gap: '1rem' },
        }),
    };
}

/**
 * A layout: the frame around pages, with regions, the side panel region and options that switch CSS only.
 * @param uid `<namespace>/<key>`
 * @param name the display name
 * @param description the description
 * @returns file name → content
 */
function layout(uid: string, name: string, description: string): Record<string, string> {
    const [ns, key] = uid.split('/');
    const C = pascalFromKey(key);
    const cls = `${ns}-${key}`.replace(/_/g, '-');
    return {
        'main.tsx': [
            `import { Region, SidePanelRegion } from '@portal/runtime';`,
            ``,
            `type Options = { contentPadding?: 'none' | 'sm' | 'md' | 'lg' };`,
            ``,
            header(uid, 'layout', description, name, [
                'Regions are declared in component.json; <Region name="…" /> renders each one (main hosts the page).',
                'Side panels open in <SidePanelRegion> (not a region). Options switch CSS through data attributes and',
                'never change the element tree, so an option change never remounts a widget.',
            ]).trimEnd(),
            `export default function ${C}({ options = {} }: { options?: Options }) {`,
            `    const pad = ['none', 'sm', 'md', 'lg'].includes(options.contentPadding as string) ? options.contentPadding : 'md';`,
            `    return (`,
            `        <div className="${cls}" data-pad={pad}>`,
            `            <Region name="header" as="header" className="${cls}__header" />`,
            `            <div className="${cls}__stage">`,
            `                <main className="${cls}__main">`,
            `                    <Region name="main" className="${cls}__content" />`,
            `                </main>`,
            `                <SidePanelRegion variant="push" />`,
            `            </div>`,
            `            <Region name="footer" as="footer" className="${cls}__footer" />`,
            `        </div>`,
            `    );`,
            `}`,
            ``,
        ].join('\n'),
        'styles.css': [
            `/* Structure only: the widgets in each region own their look. main is the only scroller. */`,
            `.${cls} {`,
            `    display: flex;`,
            `    flex-direction: column;`,
            `    height: 100dvh;`,
            `    background: var(--background);`,
            `    color: var(--foreground);`,
            `}`,
            `.${cls}__stage {`,
            `    display: flex;`,
            `    flex: 1;`,
            `    min-height: 0;`,
            `}`,
            `.${cls}__main {`,
            `    flex: 1;`,
            `    min-width: 0;`,
            `    overflow: auto;`,
            `}`,
            `.${cls}[data-pad='none'] .${cls}__content {`,
            `    padding: 0;`,
            `}`,
            `.${cls}[data-pad='sm'] .${cls}__content {`,
            `    padding: 0.75rem;`,
            `}`,
            `.${cls}[data-pad='md'] .${cls}__content {`,
            `    padding: 1.5rem;`,
            `}`,
            `.${cls}[data-pad='lg'] .${cls}__content {`,
            `    padding: 2.5rem;`,
            `}`,
            ``,
        ].join('\n'),
        'options.schema.json': json({
            type: 'object',
            properties: {
                contentPadding: {
                    type: 'string',
                    title: 'Content padding',
                    enum: ['none', 'sm', 'md', 'lg'],
                    default: 'md',
                },
            },
        }),
        'component.json': json({
            name,
            kind: 'layout',
            description,
            // Layout CSS lives in styles.css (data attributes); no Tailwind sheet needed.
            tailwind: false,
            regions: [
                { name: 'header', acceptsContributions: true },
                { name: 'main', acceptsContributions: false },
                { name: 'footer', acceptsContributions: true },
            ],
            defaults: { contentPadding: 'md' },
        }),
    };
}

/**
 * A utility: hooks and helpers without UI, imported as `utilities:<ns>/<key>`.
 * @param uid `<namespace>/<key>`
 * @param name the display name
 * @param description the description
 * @returns file name → content
 */
function utility(uid: string, name: string, description: string): Record<string, string> {
    const [, key] = uid.split('/');
    const C = pascalFromKey(key);
    return {
        'main.tsx': [
            `import { useMemo } from 'react';`,
            ``,
            header(uid, 'utility', description, name, [
                `Import it as \`import { use${C} } from 'utilities:${uid}';\`. Export every hook and helper by name.`,
            ]).trimEnd(),
            `/**`,
            ` * A memoized, trimmed copy of a string (replace with the real hook).`,
            ` * @param value the input`,
            ` * @returns the trimmed value`,
            ` */`,
            `export function use${C}(value: string): string {`,
            `    return useMemo(() => String(value || '').trim(), [value]);`,
            `}`,
            ``,
        ].join('\n'),
        'component.json': json({ name, kind: 'utility', description, tailwind: false }),
    };
}

/**
 * The files of a new component of `kind`, before formatting.
 * @param uid `<namespace>/<key>`
 * @param kind the component kind
 * @param name the display name
 * @param description the description ('' allowed)
 * @returns file name → content
 */
export function scaffold(uid: string, kind: Kind, name: string, description: string): Record<string, string> {
    if (kind === 'widget') return widget(uid, name, description);
    if (kind === 'primitive') return primitive(uid, name, description);
    if (kind === 'block') return block(uid, name, description);
    if (kind === 'layout') return layout(uid, name, description);
    return utility(uid, name, description);
}

/** What to edit next, per kind (returned to agents and printed by the CLI). */
export function nextSteps(kind: Kind, uid: string, componentWorkspace: boolean): string {
    const [ns, key] = uid.split('/');
    const dir = `components/@${ns}/${key}`;
    const edit =
        kind === 'widget'
            ? `edit ${dir}/main.tsx and ${dir}/server.js (serverMode "on-load" in component.json when the first render needs the data)`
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
 * Resolves a new component's id against the shared rules (create/component-id.ts): a bare key takes the workspace
 * app's default namespace, React Portal's restricted namespaces are refused, and another app's scope as the
 * namespace is allowed with a warning.
 * @param ref `<ns>/<key>`, or `<key>`
 * @param scope the workspace app's scope ('' = unknown)
 * @returns the id, or the problem; plus a warning
 */
export function resolveNewComponentId(ref: string, scope: string): { uid: string; problem: string; warning: string } {
    const defaultNs = defaultNamespaceFor(scope);
    let uid = String(ref || '').replace(/^@/, '');
    if (uid && uid.indexOf('/') < 0 && defaultNs) uid = `${defaultNs}/${uid}`;
    const [ns, key, extra] = uid.split('/');
    const problem =
        !ns || !key || extra !== undefined
            ? `"${uid}": give <namespace>/<key>${defaultNs ? ` (or just <key> for ${defaultNs}/<key>)` : ''}`
            : namespaceProblem(ns) || keyProblem(key) || namespaceRefusal(ns, scope);
    // Scopes always hold "_": a namespace shaped like one that isn't this app's can collide with what that app ships.
    const warning =
        !problem && scope && ns !== scope && /^[a-z][a-z0-9]*_[a-z0-9_]+$/.test(ns)
            ? `"${ns}" looks like another application's scope (this workspace is ${scope}); ids there can collide with what that app ships`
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
    const ns = o.as ? o.as.split('/')[0] : o.ns || defaultNamespaceFor(workspaceAppScope(ws)) || 'example';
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
    /** An example id (packages/rpforge/examples) to start from instead of the kind's template. */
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
