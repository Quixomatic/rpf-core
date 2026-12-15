/**
 * portal.mjs is data only (src/workspace/portal-data.ts): what the old evaluation returned for plain files comes back
 * the same, every kind of code is refused with its line and column, nothing in a file runs, and `__proto__` can't change
 * an object. Also reads every portal.mjs this repo ships.
 *
 *   bun run test/portal-data.ts [more portal.mjs files to read]
 */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readStructure } from '#src/dev/structure.ts';
import { importPortal, importPortalSource } from '#src/workspace/layout.ts';
import { parsePortalData, PortalDataError } from '#src/workspace/portal-data.ts';

let failures = 0;

/**
 * Records one check.
 * @param label what is checked
 * @param cond the result
 * @param detail printed on failure
 */
function ok(label: string, cond: unknown, detail?: unknown): void {
    if (!cond) failures++;
    console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${cond ? '' : '  ' + JSON.stringify(detail)}`);
}

/** The refusal for a text (null when it was read). */
function refusal(text: string): PortalDataError | null {
    try {
        parsePortalData(text);
        return null;
    } catch (e) {
        if (e instanceof PortalDataError) return e;
        throw e;
    }
}

/* ---------------- What is read ---------------- */

const PLAIN = `// a comment
/* and another */
export default {
    slug: 'hr', "name": "HR 'portal'", active: true, hidden: false, theme: null,
    order: -1, ratio: .5, big: 1_000, plus: +2, hex: 0x10, 7: 'numeric key', 'kebab-key': \`no
substitution\`,
    pages: [{ route: 'home', widgets: [['a', 1], []] },], // trailing commas
    paren: ('x'),
};
`;
ok(
    'data: comments, quotes, numbers, templates, nesting and trailing commas',
    JSON.stringify(parsePortalData(PLAIN)) ===
        JSON.stringify({
            7: 'numeric key',
            slug: 'hr',
            name: "HR 'portal'",
            active: true,
            hidden: false,
            theme: null,
            order: -1,
            ratio: 0.5,
            big: 1000,
            plus: 2,
            hex: 16,
            'kebab-key': 'no\nsubstitution',
            pages: [{ route: 'home', widgets: [['a', 1], []] }],
            paren: 'x',
        }),
    parsePortalData(PLAIN)
);
ok('data: a byte order mark', (parsePortalData('﻿export default { a: 1 };') as any).a === 1);
ok('data: CRLF line endings', (parsePortalData('export default {\r\n  a: 1,\r\n};\r\n') as any).a === 1);
ok(
    'data: the last of two equal keys wins, as in JavaScript',
    (parsePortalData('export default { a: 1, a: 2 }') as any).a === 2
);

/* ---------------- What is refused ---------------- */

const REFUSED: [string, string, number, number, RegExp][] = [
    ['a function call', 'export default { a: 1,\n  b: go() }', 2, 6, /a function call isn't allowed/],
    ['a called function as the export', 'export default (() => ({}))()', 1, 16, /a function call/],
    ['an arrow function', 'export default { a: () => 1 }', 1, 21, /a function isn't/],
    ['a method', 'export default { a() {} }', 1, 18, /method or getter/],
    ['a getter', 'export default { get a() { return 1; } }', 1, 18, /method or getter/],
    ['a variable', 'export default { a: process }', 1, 21, /a variable/],
    ['undefined', 'export default { a: undefined }', 1, 21, /a variable/],
    ['shorthand', 'export default { a }', 1, 18, /a variable/],
    ['a spread in an object', 'export default { ...x }', 1, 18, /a spread/],
    ['a spread in an array', 'export default [...x]', 1, 17, /a spread/],
    ['a computed key', "export default { ['a']: 1 }", 1, 18, /computed key/],
    ['a template with code', 'export default { a: `${x}` }', 1, 21, /template string/],
    ['a tagged template', 'export default { a: x`y` }', 1, 21, /tagged template/],
    ['an operator', "export default { a: 'x' + 'y' }", 1, 21, /an operator/],
    ['a negated string', "export default { a: -'1' }", 1, 21, /an operator/],
    ['a condition', 'export default { a: 1 ? 2 : 3 }', 1, 21, /a condition/],
    ['a property lookup', 'export default { a: x.y }', 1, 21, /a property lookup/],
    ['new', 'export default { a: new Date() }', 1, 21, /"new"/],
    ['a dynamic import', "export default { a: import('x') }", 1, 21, /an import/],
    ['a regular expression', 'export default { a: /x/ }', 1, 21, /regular expression/],
    ['a BigInt', 'export default { a: 1n }', 1, 21, /BigInt/],
    ['an array hole', 'export default [1,,2]', 1, 16, /empty slot/],
    ['__proto__', 'export default { __proto__: { admin: true } }', 1, 18, /__proto__/],
    ['a quoted __proto__', 'export default { a: {\n "__proto__": null } }', 2, 2, /__proto__/],
    ['an escaped __proto__', 'export default { "\\x5f_proto__": null }', 1, 18, /__proto__/],
    ['an import', "import x from 'y';\nexport default {};", 1, 1, /an import/],
    ['a statement before the export', 'const a = 1;\nexport default { a: 1 };', 1, 1, /a variable declaration/],
    ['a statement after the export', 'export default { a: 1 };\ngo();', 2, 1, /portal.mjs holds plain data/],
    ['a named export', 'export const a = 1;', 1, 1, /a named export/],
    ['an exported function', 'export default function () {}', 1, 16, /a function/],
    ['no export', '', 1, 1, /no `export default`/],
    ['a syntax error', 'export default {\n  a: 1\n  b: 2 }', 3, 3, /Unexpected token/],
];
for (const [label, text, line, column, message] of REFUSED) {
    const e = refusal(text);
    ok(
        `refused: ${label}, with its place`,
        e &&
            e.line === line &&
            e.column === column &&
            message.test(e.message) &&
            e.message.startsWith(`portal.mjs:${line}:${column}: `),
        e && { line: e.line, column: e.column, message: e.message }
    );
}
ok('refused: the prototype is untouched', ({} as any).admin === undefined);

/* ---------------- Nothing runs ---------------- */

const TMP = mkdtempSync(join(tmpdir(), 'rpf-portal-data-'));
try {
    const g = globalThis as any;
    g.__portalRan = 0;
    const attempts = [
        'export default (() => { globalThis.__portalRan++; return {}; })()',
        'export default { a: (globalThis.__portalRan++, 1) }',
        'export default { a: globalThis.__portalRan++ }',
        'export default {};\nglobalThis.__portalRan++;',
        'export default { get a() { return globalThis.__portalRan++; } }',
        'export default `${globalThis.__portalRan++}`',
        'export default {} }; globalThis.__portalRan++; {',
    ];
    let refused = 0;
    for (const text of attempts)
        await importPortalSource(Buffer.from(text)).catch(() => {
            refused++;
        });
    ok('nothing runs: every attempt is refused and none ran', refused === attempts.length && g.__portalRan === 0, {
        refused,
        ran: g.__portalRan,
    });
    // What the dev server reads first, before it contacts the instance.
    mkdirSync(join(TMP, 'ws'));
    writeFileSync(join(TMP, 'ws', 'portal.mjs'), attempts[0]!);
    let message = '';
    await readStructure(join(TMP, 'ws'), {}).catch((e) => {
        message = String(e.message);
    });
    ok(
        'nothing runs: the dev server refuses the folder',
        /portal\.mjs:1:16: /.test(message) && g.__portalRan === 0,
        message
    );
} finally {
    rmSync(TMP, { recursive: true, force: true });
}

/* ---------------- Real files ---------------- */

const examples = join(dirname(fileURLToPath(import.meta.url)), '..', 'examples');
const shipped = readdirSync(examples, { recursive: true, encoding: 'utf8' })
    .filter((f) => /(^|[\\/])portal\.mjs$/.test(f))
    .map((f) => join(examples, f));
for (const file of [...shipped, ...process.argv.slice(2)]) {
    try {
        const now = await importPortal(file);
        // The file as JavaScript (these are our own files) gives the same value.
        const js = new Function(readFileSync(file, 'utf8').replace(/^\s*export\s+default\s+/m, 'return '))();
        ok(`real: ${file.split(/[\\/]/).slice(-4).join('/')}`, Bun.deepEquals(now, js, true));
    } catch (e) {
        ok(`real: ${file}`, false, String(e));
    }
}
ok('real: the examples were found', shipped.length > 0);

if (failures) {
    console.error(`${failures} check(s) failed`);
    process.exit(1);
}
