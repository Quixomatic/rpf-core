/**
 * Workspace types (src/workspace/types.ts): the generated files and their mappings, checked with TypeScript itself.
 *
 * - writeLocalTypes: .forge/types (base config, host declarations, stubs, the React packages), the root tsconfig.json
 *   (written once, linked after, never touching an own config or a jsconfig.json, init's skip remembered), the stale
 *   .forge/tsconfig.json of older check --tsc runs removed, unchanged files not rewritten.
 * - recordSpecifiers / workspaceImports: every import form.
 * - refreshDeps against a fake client: two hops, missing records, unsafe paths, read-only copies, a refresh replacing
 *   the old set, a denied read keeping it.
 * - typesStatus: up to date after a write, stale after an edit, imports not copied yet.
 * - TypeScript's language service over the fixture (the editor's view): components:<ns>/<key> resolves to the
 *   workspace folder, then .forge/deps; the host kit and @portal/runtime to their declarations; react/jsx-runtime to
 *   the copied @types/react; no diagnostics; completions and go-to-definition land in the right files.
 *
 *   bun run test/types.ts
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import ts from 'typescript';
import {
    BASE_CONFIG,
    DEPS_DIR,
    isTypePackageFile,
    readDepsIndex,
    recordSpecifiers,
    refreshDeps,
    ROOT_CONFIG_TEXT,
    tscConfigFor,
    typesStatus,
    typeOnlySpecifiers,
    workspaceImports,
    workspaceTypes,
    writeLocalTypes,
} from '#src/workspace/types.ts';
import { LOCAL_ONLY } from '#src/workspace/layout.ts';
import { tscCheck } from '#src/workspace/check.ts';
import { declareModuleLine, importTargets, specifierAt } from '#src/workspace/import-targets.ts';

let failures = 0;

/**
 * Records one check.
 * @param label what is checked
 * @param cond the result
 * @param detail printed on failure
 */
function ok(label: string, cond: unknown, detail?: unknown): void {
    if (!cond) failures++;
    console.log(
        `${cond ? 'PASS' : 'FAIL'}  ${label}${cond ? '' : '  ' + String(JSON.stringify(detail)).slice(0, 600)}`
    );
}

/**
 * Writes a file, creating its folders.
 * @param root the base folder
 * @param rel the relative path
 * @param text the content
 */
function put(root: string, rel: string, text: string): void {
    const full = join(root, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, text, 'utf8');
}

/** A component folder of the workspace (component.json marks it as one). */
function component(root: string, id: string, main: string): void {
    put(root, `components/@${id}/component.json`, JSON.stringify({ kind: 'widget' }) + '\n');
    put(root, `components/@${id}/main.tsx`, main);
}

const LOCAL_MAIN = [
    "import { useState } from 'react';",
    "import { Button } from 'components:button';",
    "import { cn } from 'utilities:cn';",
    "import { usePortal } from '@portal/runtime';",
    "import { Hello, type HelloProps } from 'components:acme/dep-a';",
    "import { Shared } from 'components:acme/shared';",
    "import './styles.css';",
    '',
    '/** The fixture widget. */',
    'export default function Widget(props: HelloProps) {',
    '    const [n, setN] = useState(0);',
    '    const portal = usePortal();',
    '    return (',
    '        <div className={cn("a", "b")}>',
    '            <Hello name={props.name} />',
    '            <Shared />',
    '            <Button onClick={() => setN(n + 1)}>{String(portal)}</Button>',
    '        </div>',
    '    );',
    '}',
    '',
].join('\n');

/** A fake Forge client answering GET /component/source from a map (id → files), recording what it was asked. */
function fakeSource(records: Record<string, { path: string; content: string }[]>, deny = false) {
    const asked: string[] = [];
    return {
        asked,
        client: {
            get: async (path: string, q: any) => {
                if (path !== '/component/source') throw new Error('unexpected GET ' + path);
                asked.push(q.ref);
                if (deny)
                    throw Object.assign(new Error('Studio author access needed'), { status: 403, code: 'forbidden' });
                const files = records[q.ref];
                if (!files) throw Object.assign(new Error('No component ' + q.ref), { status: 404, code: 'not_found' });
                return { id: 'x', uniqueId: q.ref, revision: '7', kind: 'widget', files };
            },
        } as any,
    };
}

const DEPS = {
    'acme/dep-a': [
        {
            path: 'main.tsx',
            content: [
                "import { Deeper } from './lib/deeper';",
                "import { b } from 'utilities:acme/dep-b';",
                '',
                '/** Hello props. */',
                'export interface HelloProps {',
                '    name: string;',
                '}',
                '',
                '/** Says hello. */',
                'export function Hello(props: HelloProps) {',
                '    return <Deeper text={b(props.name)} />;',
                '}',
                '',
            ].join('\n'),
        },
        {
            path: 'lib/deeper.tsx',
            content: 'export function Deeper(p: { text: string }) {\n    return <b>{p.text}</b>;\n}\n',
        },
        { path: '../escape.tsx', content: 'nope' },
    ],
    // Hop 2: its value import of acme/dep-c is a third hop, never copied; its type-only import of acme/dep-t is (hop 3).
    'acme/dep-b': [
        {
            path: 'main.tsx',
            content:
                "import { c } from 'utilities:acme/dep-c';\nimport type { Text } from 'utilities:acme/dep-t';\n\nexport function b(s: Text): string {\n    return c(s);\n}\n",
        },
    ],
    'acme/dep-c': [{ path: 'main.tsx', content: 'export const c = (s: string) => s;\n' }],
    // Hop 3 (types only): its own import is a fourth hop, never copied (a value import: any, no error).
    'acme/dep-t': [
        {
            path: 'main.tsx',
            content:
                "import { u } from 'utilities:acme/dep-u';\n\nexport type Text = string;\nexport const pair = (t: Text) => [t, u];\n",
        },
    ],
    'acme/dep-u': [{ path: 'main.tsx', content: 'export const u = 1;\n' }],
};

const root = mkdtempSync(join(tmpdir(), 'rpf-types-'));
try {
    /* ---------- specifiers ---------- */
    const specs = recordSpecifiers(
        [
            "import a from 'components:acme/a';",
            "import type { B } from 'utilities:acme/b';",
            "export { c } from 'components:acme/c';",
            "const d = await import('components:acme/d');",
            "import e from 'components:button';",
            "import f from 'components:acme/a';",
            'import {',
            '    g,',
            "} from 'utilities:x_saw_crm/g-h';",
        ].join('\n')
    );
    ok(
        'typeOnlySpecifiers: import type and export type only',
        typeOnlySpecifiers(
            "import type { A } from 'components:acme/a';\nexport type { B } from 'utilities:acme/b';\nimport { c } from 'components:acme/c';\nimport { type D } from 'components:acme/d';\n"
        ).join() === 'acme/a,acme/b'
    );
    ok(
        'recordSpecifiers: every form, records only, once each',
        specs.join() === 'acme/a,acme/b,acme/c,acme/d,x_saw_crm/g-h',
        specs
    );

    ok(
        'isTypePackageFile: modern declarations, package.json and LICENSE; no .d.cts, legacy builds or sources',
        isTypePackageFile('/x/@tanstack/query-core/build/modern/index.d.ts') &&
            isTypePackageFile('/x/@tanstack/query-core/package.json') &&
            isTypePackageFile('/x/@dnd-kit/core/LICENSE') &&
            !isTypePackageFile('/x/@tanstack/query-core/build/modern/index.d.cts') &&
            !isTypePackageFile('/x/@tanstack/query-core/build/legacy/index.d.ts') &&
            !isTypePackageFile('/x/@tanstack/react-virtual/src/index.ts') &&
            !isTypePackageFile('/x/@types/react/README.md')
    );

    /* ---------- import targets (Forge's Ctrl/Cmd+click) ---------- */
    const from = 'components/@acme/card/lib/row.tsx';
    ok(
        'importTargets: relative, with the compiler extensions and index files',
        importTargets(from, '../util').candidates.slice(0, 3).join() ===
            'components/@acme/card/util,components/@acme/card/util.tsx,components/@acme/card/util.ts' &&
            importTargets(from, '../util').candidates.includes('components/@acme/card/util/index.tsx')
    );
    ok(
        'importTargets: a relative path out of the workspace has none',
        importTargets('a.tsx', '../../x').candidates.length === 0
    );
    ok(
        'importTargets: a record → the workspace folder, then .forge/deps',
        importTargets(from, 'utilities:app/field').candidates.join() ===
            'components/@app/field/main.tsx,.forge/deps/@app/field/main.tsx'
    );
    const kit = importTargets(from, 'components:button');
    ok(
        'importTargets: the kit and the runtime → their declare module',
        kit.candidates[0] === '.forge/types/host-kit.d.ts' &&
            kit.declares === 'components:button' &&
            importTargets(from, '@portal/runtime').declares === '@portal/runtime' &&
            importTargets(from, 'react').candidates.length === 0
    );
    ok(
        'declareModuleLine',
        declareModuleLine("// x\ndeclare module 'components:button' {\n}\n", 'components:button') === 2 &&
            declareModuleLine('', 'x') === 0
    );
    const line = "import { Field, cx } from 'components:app/field';";
    ok(
        'specifierAt: inside the quotes only',
        specifierAt(line, line.indexOf('app/field')) === 'components:app/field' &&
            specifierAt(line, line.indexOf("'")) === 'components:app/field' &&
            specifierAt(line, line.indexOf('Field')) === '' &&
            specifierAt("const m = await import('./lazy');", 26) === './lazy' &&
            specifierAt("import './styles.css';", 10) === './styles.css'
    );

    /* ---------- local types ---------- */
    const ws = join(root, 'ws');
    component(ws, 'acme/widget', LOCAL_MAIN);
    put(ws, 'components/@acme/widget/styles.css', '.a { color: red; }\n');
    component(
        ws,
        'acme/shared',
        '/** Shared bit. */\nexport function Shared() {\n    return <span>shared</span>;\n}\n'
    );
    put(ws, 'components/@acme/widget/server.js', "(function () { var x = 'components:acme/not-code'; })();\n");
    // What check --tsc used to leave behind.
    put(ws, '.forge/tsconfig.json', '{}');
    put(ws, '.forge/stubs.d.ts', '');

    ok('tsconfig.json is local only (never pushed)', LOCAL_ONLY.has('tsconfig.json'));
    const first = writeLocalTypes(ws);
    ok(
        'root tsconfig.json written',
        first.tsconfig === 'written' && readFileSync(join(ws, 'tsconfig.json'), 'utf8') === ROOT_CONFIG_TEXT,
        first
    );
    for (const f of ['tsconfig.base.json', 'portal-runtime.d.ts', 'host-kit.d.ts', 'stubs.d.ts', 'state.json'])
        ok(`.forge/types/${f}`, existsSync(join(ws, '.forge/types', f)));
    ok(
        'React types copied (with csstype)',
        ['@types/react', '@types/react-dom', 'csstype'].every((n) =>
            existsSync(join(ws, '.forge/types/node_modules', n, 'package.json'))
        ) && /^19\./.test(first.packages['@types/react']),
        first.packages
    );
    ok(
        'the libraries the kit re-exports copied (TanStack Query, Table, Virtual, dnd-kit, with their cores)',
        [
            '@tanstack/react-query',
            '@tanstack/query-core',
            '@tanstack/react-table',
            '@tanstack/table-core',
            '@tanstack/react-virtual',
            '@tanstack/virtual-core',
            '@dnd-kit/core',
            '@dnd-kit/sortable',
            '@dnd-kit/utilities',
            '@dnd-kit/accessibility',
        ].every((n) => !!first.packages[n]) &&
            !existsSync(join(ws, '.forge/types/node_modules/@tanstack/query-core/build/legacy')),
        first.packages
    );
    ok(
        'no kit-libs.d.ts (host-kit.d.ts declares utilities:dnd-kit)',
        !existsSync(join(ws, '.forge/types/kit-libs.d.ts'))
    );
    ok(
        'only declarations, package.json and licenses copied',
        !existsSync(join(ws, '.forge/types/node_modules/@types/react/README.md')) &&
            existsSync(join(ws, '.forge/types/node_modules/@types/react/LICENSE')),
        first.written
    );
    ok(
        'the old .forge/tsconfig.json and stubs are gone',
        !existsSync(join(ws, '.forge/tsconfig.json')) && !existsSync(join(ws, '.forge/stubs.d.ts'))
    );
    const base = ts.parseConfigFileTextToJson(BASE_CONFIG, readFileSync(join(ws, BASE_CONFIG), 'utf8')).config;
    const paths = base.compilerOptions.paths;
    ok(
        'paths: components:* → the workspace, then .forge/deps; no @app/* mapping',
        JSON.stringify(paths['components:*']) === '["../../components/@*/main.tsx","../../.forge/deps/@*/main.tsx"]' &&
            JSON.stringify(paths['utilities:*']) === JSON.stringify(paths['components:*']) &&
            !JSON.stringify(paths).includes('@app'),
        paths
    );
    ok(
        'paths: react and react-dom → the copies',
        paths.react[0] === './node_modules/@types/react' && !!paths['react-dom/*']
    );
    ok('check --tsc compiles with the root config once linked', tscConfigFor(ws) === 'tsconfig.json');

    const second = writeLocalTypes(ws);
    ok('a second run rewrites nothing', second.tsconfig === 'linked' && second.written.length === 0, second.written);

    // An own tsconfig.json: never touched, a warning naming the extends line.
    const own = join(root, 'own');
    component(own, 'acme/x', 'export default function X() {\n    return null;\n}\n');
    put(own, 'tsconfig.json', '{ "compilerOptions": { "strict": true } }\n');
    put(own, '.forge/types/kit-libs.d.ts', "declare module 'utilities:dnd-kit' {}");
    const o1 = writeLocalTypes(own);
    ok('the 1.0.4 kit-libs.d.ts shim is removed', !existsSync(join(own, '.forge/types/kit-libs.d.ts')));
    ok(
        'own tsconfig.json left alone, with a warning',
        o1.tsconfig === 'own' &&
            readFileSync(join(own, 'tsconfig.json'), 'utf8') === '{ "compilerOptions": { "strict": true } }\n' &&
            o1.warnings.some((w) => w.includes('"extends": "./.forge/types/tsconfig.base.json"')),
        o1
    );
    ok('check --tsc uses the base beside an own config', tscConfigFor(own) === BASE_CONFIG);

    // A jsconfig.json counts as the user's own config.
    const js = join(root, 'js');
    component(js, 'acme/x', 'export default function X() {\n    return null;\n}\n');
    put(js, 'jsconfig.json', '{}\n');
    const j1 = writeLocalTypes(js);
    ok(
        'jsconfig.json: no tsconfig.json written beside it',
        j1.tsconfig === 'own' && !existsSync(join(js, 'tsconfig.json')),
        j1
    );

    // init --no-tsconfig: skipped, and later refreshes remember it; tsconfig: true writes it after all.
    const skip = join(root, 'skip');
    component(skip, 'acme/x', 'export default function X() {\n    return null;\n}\n');
    ok('tsconfig: false skips the root config', writeLocalTypes(skip, { tsconfig: false }).tsconfig === 'skipped');
    ok(
        'the skip is remembered',
        writeLocalTypes(skip).tsconfig === 'skipped' && !existsSync(join(skip, 'tsconfig.json'))
    );
    ok(
        'leaveRoot keeps the remembered skip',
        writeLocalTypes(skip, { leaveRoot: true }).tsconfig === 'left' && writeLocalTypes(skip).tsconfig === 'skipped'
    );
    ok('tsconfig: true writes it', writeLocalTypes(skip, { tsconfig: true }).tsconfig === 'written');
    const leave = join(root, 'leave');
    component(leave, 'acme/x', 'export default function X() {\n    return null;\n}\n');
    ok(
        'leaveRoot (check --tsc) never creates tsconfig.json',
        writeLocalTypes(leave, { leaveRoot: true }).tsconfig === 'left' && !existsSync(join(leave, 'tsconfig.json'))
    );

    /* ---------- dependency copies ---------- */
    ok(
        'workspaceImports: code files only, own components included',
        workspaceImports(ws).join() === 'acme/dep-a,acme/shared',
        workspaceImports(ws)
    );
    const before = typesStatus(ws) as any;
    ok(
        'status before the deps: not up to date, deps never copied',
        !before.upToDate && before.deps.never === true,
        before
    );

    const f1 = fakeSource({ ...DEPS, 'acme/dep-a': [...DEPS['acme/dep-a'], { path: 'old-only.ts', content: '' }] });
    const d1 = await refreshDeps(f1.client, ws);
    ok(
        'two hops, then types only: dep-a, dep-b and dep-t copied; dep-c (value, hop 3) and dep-u (hop 4) not',
        d1.records === 3 &&
            f1.asked.includes('acme/dep-t') &&
            !f1.asked.includes('acme/dep-c') &&
            !f1.asked.includes('acme/dep-u'),
        { d1, asked: f1.asked }
    );
    ok('own components are never fetched', !f1.asked.includes('acme/shared'), f1.asked);
    ok(
        'a path leaving the folder is dropped',
        !existsSync(join(ws, DEPS_DIR, '@acme', 'escape.tsx')) && !existsSync(join(ws, DEPS_DIR, 'escape.tsx'))
    );
    const depMain = join(ws, DEPS_DIR, '@acme/dep-a/main.tsx');
    ok(
        'copies written (subfolders too)',
        existsSync(depMain) && existsSync(join(ws, DEPS_DIR, '@acme/dep-a/lib/deeper.tsx'))
    );
    ok('copies are read-only', !(statSync(depMain).mode & 0o200), statSync(depMain).mode.toString(8));
    const idx = readDepsIndex(ws)!;
    ok(
        'index: hops, revision, files',
        idx.records['acme/dep-a'].hop === 1 &&
            idx.records['acme/dep-b'].hop === 2 &&
            idx.records['acme/dep-t'].hop === 3 &&
            idx.records['acme/dep-a'].revision === '7',
        idx
    );

    // A refresh replaces the set (read-only files included); a missing record is reported, not fatal.
    put(
        ws,
        'components/@acme/widget/extra.ts',
        "import { gone } from 'components:acme/gone';\nexport const x = gone;\n"
    );
    const f2 = fakeSource(DEPS);
    const d2 = await refreshDeps(f2.client, ws);
    ok('refresh: missing record reported', d2.missing.join() === 'acme/gone' && d2.records === 3, d2);
    ok('refresh: files of the old set are gone', !existsSync(join(ws, DEPS_DIR, '@acme/dep-a/old-only.ts')));
    rmSync(join(ws, 'components/@acme/widget/extra.ts'));

    // No access to component source: nothing changes.
    const d3 = await refreshDeps(fakeSource(DEPS, true).client, ws);
    ok('denied: skipped, old copies kept', !!d3.skipped && existsSync(depMain), d3);

    const after = typesStatus(ws) as any;
    ok('status: up to date after the refresh', after.upToDate === true && after.stale.length === 0, after);
    writeFileSync(join(ws, BASE_CONFIG), '{}');
    const edited = typesStatus(ws) as any;
    ok('status: an edited base config is stale', !edited.upToDate && edited.stale.includes(BASE_CONFIG), edited);
    writeLocalTypes(ws);

    // The tool: local types without a client, deps skipped with a warning; check writes nothing.
    const tool: any = await workspaceTypes(null, { workspace: ws });
    ok(
        'workspace_types without an instance: local types, deps skipped',
        tool.tsconfig === 'linked' && tool.deps.skipped === 'no instance' && tool.warnings.length,
        tool
    );
    const checked: any = await workspaceTypes(null, { workspace: ws, check: true });
    ok('workspace_types check: a report', checked.upToDate === true && checked.tsconfig === 'linked', checked);

    // check --tsc: the same config, from the workspace folder; a type error in a changed file is listed by its path.
    put(ws, 'components/@acme/shared/broken.ts', "export const n: number = 'not a number';\n");
    const tsc: any = await tscCheck(fakeSource(DEPS).client, { dir: ws }, ['components/@acme/shared/broken.ts']);
    ok(
        'check --tsc: the root config, one error, in the changed file',
        tsc.config === 'tsconfig.json' &&
            tsc.errors === 1 &&
            tsc.inChangedFiles === 1 &&
            /^components\/@acme\/shared\/broken\.ts\(1,14\): error TS2322/.test(tsc.diagnostics[0]),
        tsc
    );
    ok('check --tsc: the deps existed, none fetched again', tsc.deps === undefined, tsc.deps);
    rmSync(join(ws, 'components/@acme/shared/broken.ts'));

    /* ---------- TypeScript's view (what VS Code sees) ---------- */
    const parsed = ts.getParsedCommandLineOfConfigFile(
        join(ws, 'tsconfig.json'),
        {},
        {
            ...ts.sys,
            onUnRecoverableConfigFileDiagnostic: (d) => {
                throw new Error(ts.flattenDiagnosticMessageText(d.messageText, '\n'));
            },
        }
    )!;
    const fileNames = parsed.fileNames.map((f) => f.replace(/\\/g, '/'));
    ok(
        'the root config includes the components and the declarations',
        fileNames.some((f) => f.endsWith('components/@acme/widget/main.tsx')) &&
            fileNames.some((f) => f.endsWith('.forge/types/host-kit.d.ts')) &&
            !fileNames.some((f) => f.includes('.forge/deps/')),
        fileNames
    );
    const widget = join(ws, 'components/@acme/widget/main.tsx');
    const resolveFrom = (spec: string) =>
        (ts.resolveModuleName(spec, widget, parsed.options, ts.sys).resolvedModule?.resolvedFileName || '').replace(
            /\\/g,
            '/'
        );
    ok(
        'components:acme/shared → the workspace folder',
        resolveFrom('components:acme/shared').endsWith('/components/@acme/shared/main.tsx')
    );
    ok(
        'components:acme/dep-a → .forge/deps',
        resolveFrom('components:acme/dep-a').endsWith('/.forge/deps/@acme/dep-a/main.tsx')
    );
    ok(
        'react → the copied @types/react',
        /\.forge\/types\/node_modules\/@types\/react\/(ts5\.0\/)?index\.d\.ts$/.test(resolveFrom('react')),
        resolveFrom('react')
    );
    ok(
        'react/jsx-runtime → the copied @types/react',
        /\.forge\/types\/node_modules\/@types\/react\/(ts5\.0\/)?jsx-runtime\.d\.ts$/.test(
            resolveFrom('react/jsx-runtime')
        ),
        resolveFrom('react/jsx-runtime')
    );
    ok('components:button is not a path match (its ambient declaration wins)', resolveFrom('components:button') === '');

    const versions = new Map<string, number>();
    const host: ts.LanguageServiceHost = {
        getCompilationSettings: () => parsed.options,
        getScriptFileNames: () => parsed.fileNames,
        getScriptVersion: (f) => String(versions.get(f) || 0),
        getScriptSnapshot: (f) => (existsSync(f) ? ts.ScriptSnapshot.fromString(readFileSync(f, 'utf8')) : undefined),
        getCurrentDirectory: () => ws,
        getDefaultLibFileName: (o) => ts.getDefaultLibFilePath(o),
        fileExists: ts.sys.fileExists,
        readFile: ts.sys.readFile,
        readDirectory: ts.sys.readDirectory,
        directoryExists: ts.sys.directoryExists,
        getDirectories: ts.sys.getDirectories,
    };
    const ls = ts.createLanguageService(host, ts.createDocumentRegistry());
    const program = ls.getProgram()!;
    const diags = [
        ...program.getSyntacticDiagnostics(),
        ...program.getSemanticDiagnostics(),
        ...program.getGlobalDiagnostics(),
    ]
        .filter((d) => !d.file || !d.file.fileName.includes('/node_modules/'))
        .map(
            (d) =>
                `${d.file ? d.file.fileName.split('/').slice(-3).join('/') : ''}: ${ts.flattenDiagnosticMessageText(d.messageText, ' ')}`
        );
    ok('no diagnostics over the workspace and its copies', diags.length === 0, diags.slice(0, 8));

    const text = readFileSync(widget, 'utf8');
    const at = (needle: string, offset = 0) => text.indexOf(needle) + offset;
    const defFile = (pos: number) =>
        (ls.getDefinitionAtPosition(widget, pos) || []).map((d) => d.fileName.replace(/\\/g, '/'));
    ok(
        'go to definition: Button → host-kit.d.ts',
        defFile(at('<Button') + 1).some((f) => f.endsWith('.forge/types/host-kit.d.ts')),
        defFile(at('<Button') + 1)
    );
    ok(
        'go to definition: usePortal → portal-runtime.d.ts',
        defFile(at('usePortal()')).some((f) => f.endsWith('.forge/types/portal-runtime.d.ts'))
    );
    ok(
        'go to definition: Hello → the .forge/deps copy',
        defFile(at('<Hello') + 1).some((f) => f.endsWith('.forge/deps/@acme/dep-a/main.tsx')),
        defFile(at('<Hello') + 1)
    );
    ok(
        'go to definition: Shared → the workspace component',
        defFile(at('<Shared') + 1).some((f) => f.endsWith('components/@acme/shared/main.tsx'))
    );
    const quick = ls.getQuickInfoAtPosition(widget, at('<Hello') + 1);
    ok(
        'hover: Hello shows its JSDoc',
        !!quick && ts.displayPartsToString(quick.documentation).includes('Says hello'),
        quick && quick.documentation
    );

    // Completions inside `import { | } from 'components:button'` list the kit's exports.
    const probe = join(ws, 'components/@acme/widget/probe.tsx');
    writeFileSync(probe, "import {  } from 'components:button';\n");
    versions.set(probe, 1);
    const ls2 = ts.createLanguageService(
        { ...host, getScriptFileNames: () => [...parsed.fileNames, probe] },
        ts.createDocumentRegistry()
    );
    const names = (ls2.getCompletionsAtPosition(probe, 'import { '.length, {})?.entries || []).map((e) => e.name);
    ok(
        'completions: the kit module exports Button',
        names.includes('Button') && names.includes('buttonVariants'),
        names.slice(0, 10)
    );
    const probe2 = join(ws, 'components/@acme/widget/probe2.tsx');
    writeFileSync(probe2, "import {  } from '@portal/runtime';\n");
    const ls3 = ts.createLanguageService(
        { ...host, getScriptFileNames: () => [...parsed.fileNames, probe2] },
        ts.createDocumentRegistry()
    );
    const rnames = (ls3.getCompletionsAtPosition(probe2, 'import { '.length, {})?.entries || []).map((e) => e.name);
    ok(
        'completions: @portal/runtime exports usePortal',
        rnames.includes('usePortal') && rnames.length > 20,
        rnames.length
    );
    const probe3 = join(ws, 'components/@acme/widget/probe3.tsx');
    writeFileSync(probe3, "import {  } from 'utilities:react-query';\nimport {  } from 'utilities:dnd-kit';\n");
    const ls4 = ts.createLanguageService(
        { ...host, getScriptFileNames: () => [...parsed.fileNames, probe3] },
        ts.createDocumentRegistry()
    );
    const qnames = (ls4.getCompletionsAtPosition(probe3, 'import { '.length, {})?.entries || []).map((e) => e.name);
    const dpos = "import {  } from 'utilities:react-query';\nimport { ".length;
    const dnames = (ls4.getCompletionsAtPosition(probe3, dpos, {})?.entries || []).map((e) => e.name);
    ok(
        'completions: utilities:react-query re-exports TanStack Query (useQuery)',
        qnames.includes('useQuery'),
        qnames.length
    );
    ok(
        'completions: utilities:dnd-kit has DndContext and CSS',
        dnames.includes('DndContext') && dnames.includes('CSS'),
        dnames.length
    );
} finally {
    rmSync(root, { recursive: true, force: true });
}

console.log(failures ? `\n${failures} failed` : '\nall passed');
process.exit(failures ? 1 : 0);
