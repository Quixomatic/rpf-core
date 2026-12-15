import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { parsePortalData } from './portal-data.ts';
import { prettierChoice, type PrettierChoice } from './prettier-config.ts';

/**
 * A workspace folder on disk: where named workspaces live, Prettier, reading and writing file trees. Text files
 * only; images are written as bytes by pull.ts.
 *
 * Where things are is configured by the front end (configureWorkspace): forge-mcp points at the React Portal repo
 * (apps/<name>, the repo's .prettierrc.json, its TypeScript and the host's types); rpforge works from the current
 * folder or --dir. Unconfigured, a bare workspace name is a folder under the current directory.
 */

export interface WorkspaceRoots {
    /** The repository the workspaces live in ('' = none): labels in messages are relative to it. */
    repo: string;
    /** Where a bare workspace name points (apps/ in the React Portal repo; '' = the current directory). */
    apps: string;
    /** A file path whose nearest Prettier config is used ('' = React Portal's style, built in). */
    prettierConfigFrom: string;
    /** TypeScript's lib/tsc.js for `check --tsc` ('' = resolve the `typescript` package, if installed). */
    tsc: string;
    /** A folder of .d.ts files (the host runtime and kit types) for `check --tsc` ('' = none). */
    hostTypes: string;
    /** A node_modules folder whose @types (React) `check --tsc` uses ('' = none). */
    typesFrom: string;
}

export const roots: WorkspaceRoots = {
    repo: '',
    apps: '',
    prettierConfigFrom: '',
    tsc: '',
    hostTypes: '',
    typesFrom: '',
};

export function configureWorkspace(o: Partial<WorkspaceRoots>): void {
    Object.assign(roots, o);
    prettierConfig = null;
}

export const MANIFEST = 'forge.workspace.json';
export const FORGE_DIR = '.forge';

/**
 * Marks a complete .forge/base/ of a component workspace (a portal workspace's base always has portal.mjs).
 */
export const BASE_MARK = '.base';

/**
 * Workspace files that never mirror an instance record (rpforge init writes the dotfiles; stage.json holds the
 * component stage's presets, .plans/component-workspaces.md §5; tsconfig.json is the editor's config, types.ts).
 */
export const LOCAL_ONLY = new Set([
    'README.md',
    MANIFEST,
    '.gitignore',
    '.prettierrc.json',
    'stage.json',
    'tsconfig.json',
    BASE_MARK,
]);

/**
 * React Portal's code style (the repo's .prettierrc.json): semicolons, single quotes, 4 spaces, 120 columns, es5
 * trailing commas, LF. Generated portal.mjs bytes and the workspace hashes depend on it, and on the exact Prettier
 * version (3.6.1, pinned).
 */
export const REACT_PORTAL_STYLE = {
    semi: true,
    singleQuote: true,
    jsxSingleQuote: false,
    useTabs: false,
    tabWidth: 4,
    printWidth: 120,
    trailingComma: 'es5',
    bracketSpacing: true,
    bracketSameLine: false,
    arrowParens: 'always',
    quoteProps: 'as-needed',
    endOfLine: 'lf',
};

let prettierMod: any = null;
let prettierConfig: PrettierChoice | null = null;

async function prettier(): Promise<any> {
    if (!prettierMod) prettierMod = await import('prettier');
    if (!prettierConfig)
        prettierConfig = roots.prettierConfigFrom
            ? await prettierChoice(roots.prettierConfigFrom, prettierMod)
            : { options: null, notice: '' };
    return prettierMod;
}

/** The Prettier version in use (doctor). */
export async function prettierVersion(): Promise<string> {
    return (await prettier()).version;
}

/** What rpf left out of the workspace's Prettier configuration, to tell the person once ('' for nothing). */
export async function prettierNotice(): Promise<string> {
    await prettier();
    return prettierConfig!.notice;
}

/** Format one generated file the way `npm run format` would (by its extension). */
export async function formatFile(path: string, content: string): Promise<string> {
    const p = await prettier();
    return p.format(content, {
        ...(prettierConfig!.options ?? REACT_PORTAL_STYLE),
        filepath: join(roots.apps || process.cwd(), path),
    });
}

/** True when a and b are the same after the repo's Prettier (false when Prettier can't parse either). */
export async function samePrettier(path: string, a: string, b: string): Promise<boolean> {
    try {
        return (await formatFile(path, a)) === (await formatFile(path, b));
    } catch {
        return false;
    }
}

/**
 * Folders at a workspace's root that are the user's own and never mirror an instance record: `references/` (design
 * references, .plans/forge-portal-builder.md §7.2) and `.plans/` (plan files, §6.2). Status, push and pull skip them,
 * and so does the dev server's watcher; the `.gitignore` extra ignores them too.
 */
export const LOCAL_DIRS = new Set(['references', '.plans']);

/**
 * Every file under dir (relative, forward slashes), skipping .forge/, node_modules, .git and .claude (agent skills)
 * anywhere, and the root's LOCAL_DIRS (references/, .plans/).
 */
export function listFiles(dir: string): string[] {
    const out: string[] = [];
    if (!existsSync(dir)) return out;
    const walk = (d: string) => {
        for (const name of readdirSync(d).sort()) {
            const full = join(d, name);
            if (statSync(full).isDirectory()) {
                if (name === FORGE_DIR || name === 'node_modules' || name === '.git' || name === '.claude') continue;
                if (d === dir && LOCAL_DIRS.has(name)) continue;
                walk(full);
            } else out.push(relative(dir, full).split(sep).join('/'));
        }
    };
    walk(dir);
    return out;
}

export function writeText(dir: string, rel: string, content: string): void {
    const full = join(dir, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content, 'utf8');
}

export function writeBytes(dir: string, rel: string, content: Uint8Array): void {
    const full = join(dir, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
}

export function readText(dir: string, rel: string): string | null {
    const full = join(dir, rel);
    return existsSync(full) ? readFileSync(full, 'utf8') : null;
}

/** .forge/ ignores itself, so it stays out of git wherever the workspace lives. */
export function ensureForgeDir(dir: string): string {
    const f = join(dir, FORGE_DIR);
    mkdirSync(f, { recursive: true });
    if (!existsSync(join(f, '.gitignore'))) writeFileSync(join(f, '.gitignore'), '*\n', 'utf8');
    return f;
}

/**
 * Loads a portal.mjs as data, always the current content. Never through import() or evaluation: the file is parsed and
 * only its literals are read (portal-data.ts), so opening a workspace runs nothing from it.
 * @param file the portal.mjs
 * @returns the portal definition
 * @throws PortalDataError (line and column) when the file holds anything but one plain `export default` value
 */
export async function importPortal(file: string): Promise<any> {
    return importPortalSource(readFileSync(file));
}

/**
 * The same for a portal.mjs already read (a git revision, a snapshot).
 * @param source the file's bytes
 * @returns the portal definition
 * @throws PortalDataError as importPortal
 */
export async function importPortalSource(source: Uint8Array): Promise<any> {
    return parsePortalData(Buffer.from(source).toString('utf8'));
}
