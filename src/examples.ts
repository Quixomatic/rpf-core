import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { meetsVersion } from './compat.ts';

/**
 * The examples library (.plans/forge-portal-builder.md §4c): small, complete, original React Portal setups in the
 * exact workspace file formats (a widget with server.js, a list page, a record page, a bespoke layout, a theme, a
 * component workspace…). The CLI (`rpf examples`), the MCP (`examples`, `scaffold_component { from }`) and the
 * orientation's index read the same folder, so all three agree.
 *
 * Where it is: rpf-core/examples (index.json + one folder per example). The built CLI carries it next to
 * dist/ (dist/../examples); from source this module finds it at ../../rpforge/examples. FORGE_EXAMPLES_DIR overrides.
 *
 * Every example is original code written for rpf (MIT). React Portal's own components appear only by reference (a
 * placed `c: 'list-view'`, an `import … from 'components:app/…'`), never their source.
 */

/** One example as index.json lists it. */
export interface ExampleInfo {
    id: string;
    title: string;
    /** One line: what it teaches. */
    teaches: string;
    /** widget, primitive, layout…, or portal (a portal.mjs fragment), theme, workspace, multi (several components). */
    kind: string;
    requires: { reactPortal: string };
    /** Every file of the example, relative to its folder (README.md first). */
    files: string[];
    /** For examples that scaffold_component { from } can start from: the component folder it copies. */
    main?: string;
}

/** The examples folder ('' when this install has none). */
export function examplesDir(): string {
    if (process.env.FORGE_EXAMPLES_DIR) return resolve(process.env.FORGE_EXAMPLES_DIR);
    const here = dirname(fileURLToPath(import.meta.url));
    // rpf-core's own examples/ (source runs) or the copy next to a bundle (rpf's dist/../examples): the same path.
    const c = join(here, '..', 'examples');
    if (existsSync(join(c, 'index.json'))) return c;
    return '';
}

/**
 * Every example, in index order.
 * @param dir the examples folder
 * @returns the index entries ([] when there are none)
 */
export function listExamples(dir: string = examplesDir()): ExampleInfo[] {
    if (!dir) return [];
    const index = JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8'));
    return Array.isArray(index.examples) ? index.examples : [];
}

/**
 * One example's index entry.
 * @param id the example id
 * @param dir the examples folder
 * @returns the entry, or null when there's no such example
 */
export function findExample(id: string, dir: string = examplesDir()): ExampleInfo | null {
    return listExamples(dir).find((e) => e.id === id) || null;
}

/**
 * Whether the instance can run an example.
 * @param e the example
 * @param reactPortal the instance's React Portal version ('' = unknown: allowed)
 * @returns ok, and the version it needs
 */
export function exampleCompat(e: ExampleInfo, reactPortal = ''): { ok: boolean; needs: string } {
    const needs = (e.requires && e.requires.reactPortal) || '';
    return { ok: meetsVersion(reactPortal, needs), needs };
}

/**
 * One file of an example (paths can't leave the example's folder).
 * @param id the example id
 * @param file a path from the entry's `files`
 * @param dir the examples folder
 * @returns the text, or null when there's no such file
 */
export function readExampleFile(id: string, file: string, dir: string = examplesDir()): string | null {
    const e = findExample(id, dir);
    if (!e || !e.files.includes(file)) return null;
    const full = join(dir, id, ...file.split('/'));
    return existsSync(full) ? readFileSync(full, 'utf8') : null;
}

/**
 * Every file of an example folder on disk (relative, forward slashes): the index's `files` is checked against it.
 * @param id the example id
 * @param dir the examples folder
 * @returns the paths, sorted
 */
export function exampleFilesOnDisk(id: string, dir: string = examplesDir()): string[] {
    const root = join(dir, id);
    const out: string[] = [];
    const walk = (d: string) => {
        for (const n of readdirSync(d).sort()) {
            const f = join(d, n);
            if (statSync(f).isDirectory()) walk(f);
            else out.push(relative(root, f).split(sep).join('/'));
        }
    };
    if (existsSync(root)) walk(root);
    return out;
}

/**
 * Renames an example's `example` namespace (and, for one component, its key) in a file's text: folder paths
 * (`@example/user-card`), import specifiers (`components:example/user-card`) and ids (`example/user-card`).
 * @param text the file
 * @param from `example/<key>` to rename, or `example` to move the whole namespace
 * @param to `<ns>/<key>`, or `<ns>`
 * @returns the text with every reference renamed
 */
export function renameExampleRefs(text: string, from: string, to: string): string {
    const esc = from.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
    // A trailing boundary keeps `example/card` from also renaming `example/card-row`.
    const tail = from.includes('/') ? '(?![a-z0-9-])' : '(?=/)';
    return text.replace(new RegExp(`(^|[^a-z0-9_-])${esc}${tail}`, 'g'), (_m, pre) => pre + to);
}

/**
 * The files of an example's main component, renamed to a new id: what `scaffold_component { from }` and `rpf new
 * component --from` write. component.json takes the given name and description when set.
 * @param id the example id
 * @param uid the new component's `<namespace>/<key>`
 * @param o name and description overrides, and the instance version for the `requires` check
 * @returns the component's kind and its files (name → content)
 * @throws when the example is unknown, has no single component to start from, or needs a newer React Portal
 */
export function exampleComponentFiles(
    id: string,
    uid: string,
    o: { name?: string; description?: string; reactPortal?: string; dir?: string } = {}
): { kind: string; files: Record<string, string> } {
    const dir = o.dir || examplesDir();
    const e = findExample(id, dir);
    if (!e) {
        const ids = listExamples(dir)
            .filter((x) => x.main)
            .map((x) => x.id);
        throw new Error(`No example "${id}"${ids.length ? ` (components to start from: ${ids.join(', ')})` : ''}`);
    }
    if (!e.main)
        throw new Error(
            `Example "${id}" is a ${e.kind} example, not one component: read it with examples { id: '${id}' } (rpf examples show ${id}) and copy what you need`
        );
    const c = exampleCompat(e, o.reactPortal);
    if (!c.ok)
        throw new Error(
            `Example "${id}" needs React Portal ${c.needs} on the instance (this one runs ${o.reactPortal})`
        );
    // main is components/@example/<key>
    const m = /^components\/@(example)\/([a-z][a-z0-9-]*)$/.exec(e.main);
    if (!m) throw new Error(`Example "${id}": bad main ${e.main}`);
    const prefix = e.main + '/';
    const files: Record<string, string> = {};
    let kind = '';
    for (const f of e.files) {
        if (!f.startsWith(prefix)) continue;
        let text = readFileSync(join(dir, id, ...f.split('/')), 'utf8');
        text = renameExampleRefs(text, `example/${m[2]}`, uid);
        const name = f.slice(prefix.length);
        if (name === 'component.json') {
            const meta = JSON.parse(text);
            if (o.name) meta.name = o.name;
            if (o.description !== undefined && o.description !== '') meta.description = o.description;
            kind = String(meta.kind || '');
            text = JSON.stringify(meta, null, 4) + '\n';
        }
        files[name] = text;
    }
    if (!kind) throw new Error(`Example "${id}": ${e.main} has no component.json`);
    return { kind, files };
}
