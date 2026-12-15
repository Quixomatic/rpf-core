/**
 * A workspace's Prettier configuration is read as data (src/workspace/prettier-config.ts): plain settings apply in every
 * format; a script, a module named by a setting file and plugins are left out with one notice, and none of them runs.
 *
 *   bun run test/prettier-config.ts
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { configureWorkspace, formatFile, prettierNotice } from '#src/workspace/layout.ts';

let failures = 0;

/**
 * Records one check.
 * @param label what is checked
 * @param cond the result
 * @param detail printed on failure
 */
function ok(label: string, cond: unknown, detail?: unknown): void {
    if (!cond) failures++;
    console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${cond ? '' : '  ' + JSON.stringify(detail)?.slice(0, 400)}`);
}

const TMP = mkdtempSync(join(tmpdir(), 'rpf-prettier-'));
const g = globalThis as { __prettierRan?: number };
g.__prettierRan = 0;
const SCRIPT = 'globalThis.__prettierRan++;\nmodule.exports = { semi: false };\n';
const MODULE = 'globalThis.__prettierRan++;\nexport default { semi: false };\n';

let n = 0;
/**
 * Formats a line in a workspace with the given files.
 * @param files path in the repository → text (the workspace is its `ws` folder)
 * @returns the formatted text and the notice
 */
async function format(files: Record<string, string>): Promise<{ text: string; notice: string }> {
    const root = join(TMP, `w${++n}`);
    mkdirSync(join(root, 'ws'), { recursive: true });
    // Stops the search inside this case's own folder.
    for (const [f, text] of Object.entries({ '.prettierrc.json': '{}', ...files })) {
        mkdirSync(dirname(join(root, f)), { recursive: true });
        writeFileSync(join(root, f), text);
    }
    configureWorkspace({
        repo: '',
        apps: root,
        prettierConfigFrom: join(root, 'ws', 'portal.mjs'),
        tsc: '',
        hostTypes: '',
        typesFrom: '',
    });
    return { text: await formatFile('ws/a.ts', 'const a = "x";\n'), notice: await prettierNotice() };
}
/** The line in React Portal's style, and with `semi: false`. */
const OURS = "const a = 'x';\n";
const THEIRS = 'const a = "x"\n';

try {
    const plain: [string, Record<string, string>][] = [
        ['.prettierrc (YAML)', { 'ws/.prettierrc': '# style\nsemi: false\n' }],
        ['.prettierrc (JSON)', { 'ws/.prettierrc': '{ "semi": false }' }],
        ['.prettierrc.json', { 'ws/.prettierrc.json': '{ "semi": false }' }],
        ['.prettierrc.yaml', { 'ws/.prettierrc.yaml': 'semi: false\n' }],
        ['.prettierrc.json5', { 'ws/.prettierrc.json5': '// style\n{ semi: false, }' }],
        ['.prettierrc.toml', { 'ws/.prettierrc.toml': 'semi = false\n' }],
        ['package.json', { 'ws/package.json': '{ "prettier": { "semi": false } }' }],
        ['package.yaml', { 'ws/package.yaml': 'prettier:\n  semi: false\n' }],
        ['the folder above', { '.prettierrc.json': '{ "semi": false }' }],
        [
            'overrides',
            { 'ws/.prettierrc.json': '{ "overrides": [{ "files": "*.mjs", "options": { "semi": false } }] }' },
        ],
    ];
    for (const [label, files] of plain) {
        const r = await format(files);
        ok(`data: ${label} applies, without a notice`, r.text === THEIRS && r.notice === '', r);
    }

    const code: [string, Record<string, string>, RegExp][] = [
        ...[
            '.prettierrc.js',
            '.prettierrc.cjs',
            '.prettierrc.ts',
            'prettier.config.js',
            'prettier.config.cjs',
            'prettier.config.cts',
        ].map((f): [string, Record<string, string>, RegExp] => [f, { [`ws/${f}`]: SCRIPT }, /is a script/]),
        ...['.prettierrc.mjs', 'prettier.config.mjs', 'prettier.config.mts'].map(
            (f): [string, Record<string, string>, RegExp] => [f, { [`ws/${f}`]: MODULE }, /is a script/]
        ),
        ['a script above the workspace', { 'prettier.config.mjs': MODULE, '.prettierrc.json': '' }, /couldn't be read/],
        [
            'a module named in .prettierrc',
            { 'ws/.prettierrc': './c.cjs', 'ws/c.cjs': SCRIPT },
            /names a configuration to load/,
        ],
        [
            'a module named over several lines',
            { 'ws/.prettierrc': '>-\n  ./c.cjs\n', 'ws/c.cjs': SCRIPT },
            /names a configuration to load/,
        ],
        [
            'a module named in .prettierrc.json',
            { 'ws/.prettierrc.json': '"./c.cjs"', 'ws/c.cjs': SCRIPT },
            /names a configuration to load/,
        ],
        [
            'a module named in .prettierrc.json5',
            { 'ws/.prettierrc.json5': "'./c.cjs'", 'ws/c.cjs': SCRIPT },
            /names a configuration to load/,
        ],
        [
            'a module named in package.json',
            { 'ws/package.json': '{ "prettier": "./c.cjs" }', 'ws/c.cjs': SCRIPT },
            /names a configuration to load/,
        ],
        [
            'a module named in package.yaml',
            { 'ws/package.yaml': 'prettier: ./c.cjs\n', 'ws/c.cjs': SCRIPT },
            /names a configuration to load/,
        ],
    ];
    for (const [label, files, notice] of code) {
        const r = await format(files);
        ok(
            `code: ${label} is left out with a notice, and our style applies`,
            r.text === OURS && notice.test(r.notice),
            r
        );
    }
    for (const [label, text] of [
        ['plugins', '{ "semi": false, "plugins": ["./p.cjs"], "parser": "theirs" }'],
        [
            'plugins in overrides',
            '{ "semi": false, "overrides": [{ "files": "*.mjs", "options": { "plugins": ["./p.cjs"] } }] }',
        ],
    ] as const) {
        const r = await format({ 'ws/.prettierrc.json': text, 'ws/p.cjs': SCRIPT });
        ok(
            `code: ${label} aren't loaded, and the plain settings still apply`,
            r.text === THEIRS && /names Prettier plugins/.test(r.notice),
            r
        );
    }
    ok('code: nothing ran', g.__prettierRan === 0, g.__prettierRan);
} finally {
    rmSync(TMP, { recursive: true, force: true });
}

if (failures) {
    console.error(`${failures} check(s) failed`);
    process.exit(1);
}
