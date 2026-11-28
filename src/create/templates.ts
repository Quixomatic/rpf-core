/**
 * The per-kind component templates (.plans/forge-portal-builder.md §4a.2): one set used by every creation path, so a
 * component starts with all the files its kind needs whether it came from `rpf new component`, `rpf init --component
 * --new`, Forge's new-project wizard, the MCP's `scaffold_component` or the instance's `create_component` (Studio,
 * the REST API, Forge). A widget gets `main.tsx` (reading `useServer()` with a pending state), `server.js`,
 * `options.schema.json`, `styles.css` and a `component.json` with `placeable` and `serverMode: "on-demand"`;
 * layouts render `<Region>`s and `<SidePanelRegion>`; blocks use `useBlock()`.
 *
 * The templates are original code for rpf (MIT): they import only the host kit and `@portal/runtime`.
 *
 * This file is the source of the instance's starters too: scripts/gen-shared.mjs copies it verbatim to
 * src/server/source/starters.ts (`npm run build` checks the copy), so it must stay import-free and Rhino-safe: no
 * array spread, no array destructuring, no String#trimEnd.
 */

/**
 * One part of a component id (`<namespace>/<key>`).
 * @param uid the id
 * @param i 0 = namespace, 1 = key
 * @returns the part ('' when missing)
 */
function idPart(uid: string, i: number): string {
    return String(uid || '').split('/')[i] || '';
}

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
    if (extra.length) {
        lines.push(' *');
        for (let i = 0; i < extra.length; i++) lines.push(extra[i] ? ` * ${extra[i]}` : ' *');
    }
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
    const ns = idPart(uid, 0);
    const key = idPart(uid, 1);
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
        ]).replace(/\s+$/, ''),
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
    const key = idPart(uid, 1);
    const C = pascalFromKey(key);
    return {
        'main.tsx': [
            `import type { ReactNode } from 'react';`,
            ``,
            header(uid, 'primitive', description, name, [
                `Import it as \`import { ${C} } from 'components:${uid}';\`. Named exports are what importers get;`,
                'the default export is only Studio’s preview.',
            ]).replace(/\s+$/, ''),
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
    const key = idPart(uid, 1);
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
            ]).replace(/\s+$/, ''),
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
    const ns = idPart(uid, 0);
    const key = idPart(uid, 1);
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
            ]).replace(/\s+$/, ''),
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
    const key = idPart(uid, 1);
    const C = pascalFromKey(key);
    return {
        'main.tsx': [
            `import { useMemo } from 'react';`,
            ``,
            header(uid, 'utility', description, name, [
                `Import it as \`import { use${C} } from 'utilities:${uid}';\`. Export every hook and helper by name.`,
            ]).replace(/\s+$/, ''),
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
