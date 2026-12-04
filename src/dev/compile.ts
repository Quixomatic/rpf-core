import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { createHash } from 'node:crypto';

/**
 * Local component compiler for `rpf dev` (.plans/rpf-dev-and-forge.md §4). esbuild bundles a component folder into
 * one CommonJS-style module that requires its host specifiers (react, @portal/runtime, components:*, utilities:*)
 * from the dev host's registry at evaluation time. That mirrors the instance compiler's observable behavior (a
 * Sucrase CJS linker against a host module table): a named import the host doesn't provide is `undefined` rather
 * than an ES-module link error, JSX is the classic runtime with `React` available in every file, and relative
 * imports can't leave the component folder.
 *
 * esbuild is loaded lazily (a native binary; only `rpf dev` needs it).
 */

/** Host modules the dev host's registry provides, besides components:* and utilities:*. */
export const HOST_SPECIFIERS = new Set([
    'react',
    'react-dom',
    'react-dom/client',
    'react/jsx-runtime',
    'react/jsx-dev-runtime',
    '@portal/runtime',
]);

/** components:<ns>/<key> and utilities:<ns>/<key>: record imports (the public rule, docs/concepts/record-imports). */
export const RECORD_IMPORT = /^(components|utilities):[a-z][a-z0-9_-]{0,39}\/[a-z][a-z0-9-]{0,79}$/;
/** components:<name> / utilities:<name>: host kit modules. */
const KIT_IMPORT = /^(components|utilities):[a-z][a-z0-9-]*$/;

/** Entry file names, in the order the instance looks for the client script. */
const ENTRIES = ['main.tsx', 'main.ts', 'main.jsx', 'main.js'];

export interface CompileInput {
    uniqueId: string;
    /** The component folder (workspace or library cache). */
    dir: string;
}

export interface CompileDiagnostic {
    file?: string;
    line?: number;
    column?: number;
    message: string;
}

export interface CompileResult {
    uniqueId: string;
    ok: boolean;
    /** The served ES module (see dev-host protocol CompiledModule); '' when !ok. */
    module: string;
    /** Author CSS: styles.css then imported .css, in import order. */
    css: string;
    /** Host specifiers required (kit, runtime, record imports). */
    deps: string[];
    /** Record imports only (components:<ns>/<key>, utilities:<ns>/<key>). */
    records: string[];
    /** Class-like tokens from every reachable code file (for the portal sheet). */
    candidates: string[];
    /** Content hash of module + css (changes when the output changes). */
    hash: string;
    errors: CompileDiagnostic[];
    warnings: CompileDiagnostic[];
    ms: number;
}

let esbuildMod: any = null;
/** esbuild, imported on first use. */
async function esbuild(): Promise<any> {
    if (!esbuildMod) esbuildMod = await import('esbuild');
    return esbuildMod;
}

/**
 * Stops esbuild's service process if it was started (the next compile starts it again). An update calls this
 * first: on Windows the running esbuild.exe can't be deleted, which leaves npm's old copy behind.
 */
export async function stopEsbuild(): Promise<void> {
    try {
        await esbuildMod?.stop?.();
    } catch {
        // Already stopped.
    }
}

/** Characters that end a candidate outside square brackets: quotes, backtick, braces, angle brackets, = ; \ */
const BREAKS = '"\'`{}<>=;\\';

/**
 * Class-name candidates, after the public description of the instance's extractor (compiler.md "Class
 * extraction"): whitespace, quotes and `{}<>=;\` end a token outside square brackets; keep tokens of 2–160
 * characters that could be utilities. Generous on purpose: Tailwind ignores what it doesn't know. Quotes inside
 * brackets are kept, as Tailwind's own extractor does for the host kit's classes (the host's candidates come from
 * the Tailwind CLI).
 * @param text one source file
 * @returns unique candidate tokens
 */
export function extractCandidates(text: string): string[] {
    const out = new Set<string>();
    // One pass: whitespace, quotes and `{}<>=;\` end a token, but only outside square brackets, so arbitrary
    // variants and values keep their quotes and spaces-free punctuation (`[&_svg:not([class*='size-'])]:size-4`).
    // Parentheses and commas never split: Tailwind v4 uses them (`h-(--rp-shell-header,3.5rem)`).
    let depth = 0;
    let cur = '';
    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (ch === '[') depth++;
        else if (ch === ']') depth = Math.max(0, depth - 1);
        const breaks = depth === 0 && (/\s/.test(ch) || BREAKS.includes(ch));
        if (breaks) {
            keep(cur, out);
            cur = '';
            continue;
        }
        // A newline inside an unbalanced bracket is prose, not a class: reset.
        if (ch === '\n') {
            depth = 0;
            keep(cur, out);
            cur = '';
            continue;
        }
        cur += ch;
    }
    keep(cur, out);
    return Array.from(out);
}

/** Adds a token when it looks like a utility (letters first, no trailing punctuation from prose). */
function keep(tok: string, out: Set<string>): void {
    let t = tok;
    // Trailing prose punctuation ("flex." in a comment) never ends a class.
    while (t.length && '.:,'.includes(t[t.length - 1])) t = t.slice(0, -1);
    if (t.length < 2 || t.length > 160) return;
    if (!/^[!-]?[a-z@*[]/.test(t)) return;
    if (/^(https?:|\/\/|\.\.?\/)/.test(t)) return;
    out.add(t);
}

/** The component's entry file, or null. */
export function entryOf(dir: string): string | null {
    for (const e of ENTRIES) if (existsSync(join(dir, e))) return e;
    return null;
}

/** Turns an esbuild message into a diagnostic with a path relative to the component folder. */
function diag(m: any, dir: string): CompileDiagnostic {
    const loc = m.location;
    return {
        file: loc && loc.file ? relative(dir, resolve(dir, loc.file)).split('\\').join('/') : undefined,
        line: loc ? loc.line : undefined,
        column: loc ? loc.column + 1 : undefined,
        message: m.text,
    };
}

/**
 * Compiles one component folder.
 * @param input the component's uniqueId and folder
 * @returns the module, CSS, deps, candidates and diagnostics (never throws for source errors)
 */
export async function compileComponent(input: CompileInput): Promise<CompileResult> {
    const t0 = Date.now();
    const dir = resolve(input.dir);
    const base: CompileResult = {
        uniqueId: input.uniqueId,
        ok: false,
        module: '',
        css: '',
        deps: [],
        records: [],
        candidates: [],
        hash: '',
        errors: [],
        warnings: [],
        ms: 0,
    };
    const entry = entryOf(dir);
    if (!entry) {
        base.errors.push({ message: 'No main.tsx (or main.ts / .jsx / .js) in the component folder' });
        base.ms = Date.now() - t0;
        return base;
    }
    const deps = new Set<string>();
    const cssParts: { file: string; text: string }[] = [];
    const styles = join(dir, 'styles.css');
    if (existsSync(styles)) cssParts.push({ file: 'styles.css', text: readFileSync(styles, 'utf8') });
    const es = await esbuild();
    let result: any;
    try {
        result = await es.build({
            absWorkingDir: dir,
            // No tsconfig.json from the folders above: the instance compiler (Sucrase) reads none, and a workspace's
            // editor config (types.ts) maps react to its type declarations, which must never reach a bundle.
            tsconfigRaw: {},
            entryPoints: [entry],
            bundle: true,
            write: false,
            format: 'cjs',
            platform: 'browser',
            target: 'es2022',
            metafile: true,
            logLevel: 'silent',
            sourcemap: 'inline',
            sourcesContent: true,
            sourceRoot: `rpf://${input.uniqueId}/`,
            // The wrapper is esbuild's banner/footer so the inline source map stays aligned.
            banner: {
                js: 'export function factory(require) { var module = { exports: {} }; var exports = module.exports;',
            },
            footer: { js: 'return module.exports; }' },
            jsx: 'transform',
            jsxFactory: 'React.createElement',
            jsxFragment: 'React.Fragment',
            inject: ['rpf:react'],
            resolveExtensions: ['.tsx', '.ts', '.jsx', '.js', '.mjs', '.json', '.css'],
            loader: { '.js': 'jsx', '.mjs': 'jsx', '.cjs': 'jsx', '.json': 'json' },
            plugins: [
                {
                    name: 'rpf-host',
                    setup(b: any) {
                        // React for classic JSX in every file, as the instance compiler injects it.
                        b.onResolve({ filter: /^rpf:react$/ }, () => ({ path: 'react-inject', namespace: 'rpf' }));
                        b.onLoad({ filter: /.*/, namespace: 'rpf' }, () => ({
                            contents: "import * as React from 'react'; export { React };",
                            loader: 'js',
                            resolveDir: dir,
                        }));
                        b.onResolve({ filter: /.*/ }, (a: any) => {
                            const p: string = a.path;
                            if (a.kind === 'entry-point') return undefined;
                            if (HOST_SPECIFIERS.has(p) || RECORD_IMPORT.test(p) || KIT_IMPORT.test(p)) {
                                deps.add(p);
                                return { path: p, external: true };
                            }
                            if (p.startsWith('.') || isAbsolute(p)) {
                                const abs = resolve(a.resolveDir || dir, p);
                                const rel = relative(dir, abs);
                                if (rel.startsWith('..') || isAbsolute(rel))
                                    return { errors: [{ text: `Import "${p}" leaves the component folder` }] };
                                return undefined;
                            }
                            return { errors: [{ text: `Unknown import "${p}"` }] };
                        });
                        // .css imports: appended to the author CSS (import order), {} in JS.
                        b.onLoad({ filter: /\.css$/ }, (a: any) => {
                            const rel = relative(dir, a.path).split('\\').join('/');
                            if (rel !== 'styles.css' && !cssParts.some((c) => c.file === rel))
                                cssParts.push({ file: rel, text: readFileSync(a.path, 'utf8') });
                            return { contents: 'module.exports = {};', loader: 'js' };
                        });
                    },
                },
            ],
        });
    } catch (e: any) {
        base.errors = (e && e.errors ? e.errors : [{ text: String(e && e.message ? e.message : e) }]).map((m: any) =>
            diag(m, dir)
        );
        base.warnings = (e && e.warnings ? e.warnings : []).map((m: any) => diag(m, dir));
        base.ms = Date.now() - t0;
        return base;
    }
    const code: string = result.outputFiles[0].text;
    const candidates = new Set<string>();
    for (const file of Object.keys(result.metafile.inputs)) {
        if (file.startsWith('rpf:')) continue;
        const abs = resolve(dir, file);
        if (!existsSync(abs) || abs.endsWith('.json')) continue;
        for (const c of extractCandidates(readFileSync(abs, 'utf8'))) candidates.add(c);
    }
    const css = cssParts.map((c) => `/* ${input.uniqueId}/${c.file} */\n${c.text}`).join('\n');
    const depList = Array.from(deps).sort();
    // deps and css are only known after the build: appended after the code (and its source map comment).
    const module =
        code + `\nexport const deps = ${JSON.stringify(depList)};\nexport const css = ${JSON.stringify(css)};\n`;
    return {
        uniqueId: input.uniqueId,
        ok: true,
        module,
        css,
        deps: depList,
        records: depList.filter((d) => RECORD_IMPORT.test(d)),
        candidates: Array.from(candidates),
        hash: createHash('sha256').update(module).digest('hex').slice(0, 16),
        errors: [],
        warnings: (result.warnings || []).map((m: any) => diag(m, dir)),
        ms: Date.now() - t0,
    };
}
