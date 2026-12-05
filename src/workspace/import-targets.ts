import { RECORD_IMPORT_RE } from '#src/create/component-id.ts';

/**
 * Where an import of component code points inside a local workspace: the same rules as the instance compiler and
 * the workspace's editor config (types.ts), as plain data, so a front end can open the target (Forge's file view,
 * Ctrl/Cmd+click on an import). Pure: no file system access; the caller picks the first candidate that exists.
 *
 *   ./x, ../x                       x, x + .tsx .ts .jsx .js .mjs .json .css, then x/index.*, from the importing file
 *   components:<ns>/<key>           components/@<ns>/<key>/main.tsx, then .forge/deps/@<ns>/<key>/main.tsx
 *   utilities:<ns>/<key>            the same
 *   components:<name>, utilities:<name>   the host kit: its `declare module` in .forge/types/host-kit.d.ts
 *   @portal/runtime                 its `declare module` in .forge/types/portal-runtime.d.ts
 */

/** Where a record import resolves, in order (workspace-relative; `*` is `<ns>/<key>`). */
export const RECORD_TARGETS = ['components/@*/main.tsx', '.forge/deps/@*/main.tsx'];

/** The extensions a relative import tries, in the compiler's order. */
const RELATIVE_EXTENSIONS = ['.tsx', '.ts', '.jsx', '.js', '.mjs', '.json', '.css'];

/** A host kit specifier (no namespace). */
const KIT_IMPORT = /^(components|utilities):[a-z][a-z0-9-]*$/;

export interface ImportTargets {
    /** Workspace-relative files to try, in order. */
    candidates: string[];
    /**
     * The import names an ambient module: the candidate is a declaration file, and the target is its
     * `declare module '<module>'` line.
     */
    declares?: string;
}

/**
 * A workspace-relative path with `.` and `..` segments folded ('' when it climbs out of the workspace).
 * @param parts the path segments
 */
function fold(parts: string[]): string {
    const out: string[] = [];
    for (const p of parts) {
        if (!p || p === '.') continue;
        if (p === '..') {
            if (!out.length) return '';
            out.pop();
        } else out.push(p);
    }
    return out.join('/');
}

/**
 * The files an import specifier can point at, from a file of the workspace.
 * @param fromFile the importing file, workspace-relative (forward slashes)
 * @param specifier the import specifier as written
 * @returns the candidates (empty for imports with no file in the workspace: react, unknown names)
 */
export function importTargets(fromFile: string, specifier: string): ImportTargets {
    const spec = String(specifier || '').trim();
    if (spec.startsWith('./') || spec.startsWith('../')) {
        const dir = String(fromFile || '')
            .split('\\')
            .join('/')
            .split('/')
            .slice(0, -1);
        const base = fold([...dir, ...spec.split('/')]);
        if (!base) return { candidates: [] };
        return {
            candidates: [
                base,
                ...RELATIVE_EXTENSIONS.map((e) => base + e),
                ...RELATIVE_EXTENSIONS.map((e) => `${base}/index${e}`),
            ],
        };
    }
    const record = RECORD_IMPORT_RE.exec(spec);
    const id = record ? record[2] || '' : '';
    if (id) return { candidates: RECORD_TARGETS.map((t) => t.replace('*', id)) };
    if (KIT_IMPORT.test(spec)) return { candidates: ['.forge/types/host-kit.d.ts'], declares: spec };
    if (spec === '@portal/runtime') return { candidates: ['.forge/types/portal-runtime.d.ts'], declares: spec };
    return { candidates: [] };
}

/**
 * The 1-based line of `declare module '<name>'` in a declaration file's text (0 when it isn't there).
 * @param text the declaration file
 * @param name the module name
 */
export function declareModuleLine(text: string, name: string): number {
    const lines = String(text || '').split('\n');
    const heads = [`declare module '${name}'`, `declare module "${name}"`];
    const at = lines.findIndex((l) => heads.some((h) => l.startsWith(h)));
    return at + 1;
}

/**
 * The import specifier written at a column of a line of code, when the column falls inside its quotes (`from '…'`,
 * `import('…')`, `export … from '…'`, a bare `import '…'`).
 * @param line the line's text
 * @param column the 0-based column
 * @returns the specifier, or '' when the column isn't on one
 */
export function specifierAt(line: string, column: number): string {
    const re = /(?:\bfrom\s*|\bimport\s*\(\s*|^\s*import\s+)(['"])([^'"\n]+)\1/g;
    for (const m of line.matchAll(re)) {
        const spec = m[2] || '';
        const start = (m.index ?? 0) + m[0].length - spec.length - 1;
        if (column >= start - 1 && column <= start + spec.length) return spec;
    }
    return '';
}
